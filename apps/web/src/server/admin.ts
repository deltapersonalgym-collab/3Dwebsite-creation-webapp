/** 運用の管理コマンドの本体（admin-cli.ts から呼ぶ。試験から直接呼べるよう分けている） */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { isPlanKey, LIMIT_KEYS, PLANS, type PlanLimits } from './billing/plans';
import { BILLING_SETUP_USAGE } from './billing/setup';
import type { Database } from './db/client';
import { organizations, users } from './db/schema';
import { withSystem } from './db/tenant';
import { AppError } from './errors';
import { raiseOpsAlert } from './ops/alerts';
import { parseUsageRecords, reconcileAiUsage } from './services/ai-reconcile';
import { recordAudit } from './services/audit';
import {
  grantManualPlan,
  reconcileBilling,
  revokeManualPlan,
  setPlanLimits,
} from './services/billing';

const USAGE = [
  '使い方:',
  '  operator grant <メールアドレス>          運営者にする',
  '  operator revoke <メールアドレス>         運営者から外す',
  '  operator list                            運営者の一覧',
  '  plan grant <組織のスラッグ> <プラン> [メモ]  個別の契約（請求書払いなど）を設定する（free / personal / team / enterprise）',
  '  plan limits <組織のスラッグ> [sites=150 …]  Enterprise の契約の上限を組織ごとに決める（値がなければ表示だけ、--clear でプランの値に戻す）',
  `                                           上限の名前：${LIMIT_KEYS.join('・')}`,
  '  plan revoke <組織のスラッグ>             個別の契約をやめる（決済サービスの契約があればその状態に戻す）',
  BILLING_SETUP_USAGE,
  '  billing reconcile [組織のスラッグ]       決済サービスの状態と照合し、差を直して報告する',
  '  ops test-alert                           運営者への知らせ（ログとメール）を試験として出す',
  '  ai reconcile <利用の記録の JSON／CSV> [--dry-run]  推論サービスの利用の記録と照合し、押さえたままの推論を確かな原価で精算する',
].join('\n');

type Result = { code: number; message: string };

async function orgBySlug(db: Database, slug: string | undefined) {
  if (!slug) return null;
  const [org] = await withSystem(db, (tx) =>
    tx.select().from(organizations).where(eq(organizations.slug, slug)),
  );
  return org ?? null;
}

/** `sites=150 storageMb=1000000` → the values. null: something in it is not a limit or not a whole number */
function parseLimits(args: string[]): Partial<PlanLimits> | null {
  const out: Partial<PlanLimits> = {};
  for (const arg of args) {
    const [name, value = ''] = arg.split('=', 2);
    const key = LIMIT_KEYS.find((k) => k === name);
    if (!key || !/^\d{1,9}$/.test(value)) return null;
    out[key] = Number(value);
  }
  return out;
}

async function planCommand(db: Database, action: string, args: string[]): Promise<Result> {
  const org = await orgBySlug(db, args[0]);
  if (!args[0]) return { code: 2, message: USAGE };
  if (!org) return { code: 1, message: `組織 ${args[0]} が見つかりません` };
  try {
    if (action === 'grant') {
      const plan = args[1];
      if (!isPlanKey(plan)) return { code: 2, message: USAGE };
      const note = args.slice(2).join(' ').trim() || null;
      const r = await grantManualPlan(db, org.id, plan, note);
      return {
        code: 0,
        message: r.changed
          ? `${org.slug} を個別の契約（${PLANS[plan].name}）にしました`
          : `${org.slug} はすでに個別の契約（${PLANS[plan].name}）です`,
      };
    }
    if (action === 'limits') {
      const clear = args.length === 2 && args[1] === '--clear';
      const values = clear ? null : parseLimits(args.slice(1));
      if (!clear && !values) return { code: 2, message: USAGE };
      const limits = await setPlanLimits(db, org.id, values);
      return {
        code: 0,
        message: [
          `${org.slug} の上限${values && !Object.keys(values).length ? '' : 'を変えました'}：`,
          ...LIMIT_KEYS.map((k) => `  ${k}=${limits[k]}`),
        ].join('\n'),
      };
    }
    if (action === 'revoke') {
      const r = await revokeManualPlan(db, org.id);
      return {
        code: 0,
        message: r.changed
          ? `${org.slug} の個別の契約をやめました`
          : `${org.slug} は個別の契約ではありません`,
      };
    }
  } catch (err) {
    if (err instanceof AppError) return { code: 1, message: err.message };
    throw err;
  }
  return { code: 2, message: USAGE };
}

async function billingCommand(db: Database, action: string, args: string[]): Promise<Result> {
  if (action !== 'reconcile') return { code: 2, message: USAGE };
  let orgId: string | undefined;
  if (args[0]) {
    const org = await orgBySlug(db, args[0]);
    if (!org) return { code: 1, message: `組織 ${args[0]} が見つかりません` };
    orgId = org.id;
  }
  const r = await reconcileBilling(db, { orgId });
  const lines = [
    `照合した組織：${r.checked}件、差があり直した組織：${r.mismatched.length}件、失敗：${r.failed.length}件`,
  ];
  for (const m of r.mismatched)
    lines.push(
      `  差 ${m.orgId}：${m.changed.join(', ') || '—'}（${m.from} → ${m.to}）${m.duplicatesCanceled.length ? ` 重複を取り消し ${m.duplicatesCanceled.join(', ')}` : ''}`,
    );
  for (const f of r.failed) lines.push(`  失敗 ${f.orgId}：${f.error}`);
  return { code: r.failed.length ? 1 : 0, message: lines.join('\n') };
}

/**
 * 運営者への知らせの経路を確かめる（本番公開の前・監視の設定の後。運用手順 15・16章）。
 * 障害の知らせと同じ経路（ログ `ops.alert` と運営者全員へのメール）で、種類 `test` の知らせを出す。
 * 何も止めずに確かめられる。毎回送る（実行ごとに別のキー）。
 */
async function opsCommand(db: Database, action: string): Promise<Result> {
  if (action !== 'test-alert') return { code: 2, message: USAGE };
  const operators = await withSystem(db, (tx) =>
    tx.select({ id: users.id }).from(users).where(eq(users.platformRole, 'operator')),
  );
  if (operators.length === 0)
    return { code: 1, message: '運営者がいません。先に operator grant で運営者を付けてください' };
  const now = new Date();
  await raiseOpsAlert(
    db,
    {
      kind: 'test',
      key: now.toISOString(),
      subject: '知らせの試験（運用のコマンド）',
      text: [
        '運用のコマンド（ops test-alert）で出した試験の知らせです。障害ではありません。',
        'このメールと、配備先のログの監視からの通知（msg: ops.alert）の両方が届くことを確かめてください。',
        `時刻：${now.toISOString()}`,
      ].join('\n'),
      details: { via: 'admin-cli' },
    },
    now,
  );
  await withSystem(db, (tx) =>
    recordAudit(tx, {
      orgId: null,
      actorUserId: null,
      action: 'platform.ops_test_alert',
      targetType: 'platform',
      targetId: null,
      data: { via: 'admin-cli', operators: operators.length },
    }),
  );
  return {
    code: 0,
    message: `試験の知らせを出しました（ログ：ops.alert、メール：運営者 ${operators.length}人。メールはワーカーが送ります）`,
  };
}

/**
 * 推論サービスの利用の記録との照合（P1-D13-5）。記録のファイル（JSON の配列か CSV：要求の ID・入力・出力のトークン数）
 * を読み、押さえたままの推論（unconfirmed・古い pending）を確かな原価で精算する。--dry-run は何も変えない
 */
async function aiCommand(db: Database, action: string, args: string[]): Promise<Result> {
  const file = args.find((a) => !a.startsWith('--'));
  if (action !== 'reconcile' || !file) return { code: 2, message: USAGE };
  const dryRun = args.includes('--dry-run');
  let parsed: ReturnType<typeof parseUsageRecords>;
  try {
    parsed = parseUsageRecords(await readFile(file, 'utf8'));
  } catch (err) {
    return { code: 1, message: `利用の記録を読めません：${(err as Error).message}` };
  }
  // 原価は推論ごとに記録した推論の時の単価で決める（今の設定の単価 aiPricing() は使わない。P1-A-002）
  const r = await reconcileAiUsage(db, parsed.records, {
    source: path.basename(file),
    dryRun,
  });
  const yen = (micro: number) => `${(micro / 1_000_000).toLocaleString('ja-JP')}円`;
  const lines = [
    `${dryRun ? '（試し：何も変えていません）' : ''}記録 ${r.records}件（読めない行 ${parsed.invalid}件）：精算 ${r.settled.length}件・精算済み ${r.alreadySettled.length}件・該当なし ${r.unmatched.length}件・衝突 ${r.conflicts.length}件・推論中 ${r.inFlight.length}件・単価が不明 ${r.pricingUnknown.length}件`,
    `戻った押さえ：${yen(r.releasedMicroYen)}。照合の後も押さえたまま：${r.remaining.calls}件・${yen(r.remaining.heldMicroYen)}`,
  ];
  for (const x of r.settled)
    lines.push(
      `  精算 ${x.callId}（${x.requestIds.join('・')}）：${yen(x.holdMicroYen)} → ${yen(x.costMicroYen)}`,
    );
  for (const d of r.conflictDetails)
    lines.push(
      `  衝突 ${d.requestIds.join('・')}：${d.reason === 'usage_mismatch' ? '同じ推論に違う利用量の記録' : '1 つの ID が複数の推論に当たる'}（推論 ${d.callIds.join('・')}。精算していません）`,
    );
  for (const x of r.pricingUnknown)
    lines.push(
      `  精算しない ${x.callId}（${x.requestIds.join('・')}、押さえ ${yen(x.holdMicroYen)}）：${x.explanation}`,
    );
  return {
    code: r.conflicts.length || r.pricingUnknown.length || parsed.invalid ? 1 : 0,
    message: lines.join('\n'),
  };
}

export async function runAdminCommand(db: Database, argv: string[]): Promise<Result> {
  const [group, action, arg, ...rest] = argv;
  if (group === 'ai' && action)
    return aiCommand(
      db,
      action,
      [arg, ...rest].filter((x): x is string => x !== undefined),
    );
  if (group === 'ops' && action) return opsCommand(db, action);
  if (group === 'plan' && action)
    return planCommand(
      db,
      action,
      [arg, ...rest].filter((x): x is string => x !== undefined),
    );
  if (group === 'billing' && action)
    return billingCommand(
      db,
      action,
      [arg, ...rest].filter((x): x is string => x !== undefined),
    );
  if (group !== 'operator' || !action) return { code: 2, message: USAGE };
  if (action === 'list') {
    const rows = await withSystem(db, (tx) =>
      tx
        .select({ email: users.email, name: users.displayName })
        .from(users)
        .where(eq(users.platformRole, 'operator'))
        .orderBy(users.email),
    );
    return {
      code: 0,
      message: rows.length
        ? rows.map((r) => `${r.email}\t${r.name}`).join('\n')
        : '運営者はいません',
    };
  }
  if ((action !== 'grant' && action !== 'revoke') || !arg) return { code: 2, message: USAGE };
  const email = arg.trim().toLowerCase();
  return withSystem(db, async (tx) => {
    const [user] = await tx.select().from(users).where(eq(users.email, email));
    if (!user)
      return {
        code: 1,
        message: `${email} の利用者が見つかりません（先にアカウントを作ってください）`,
      };
    const role = action === 'grant' ? ('operator' as const) : null;
    if (user.platformRole === role)
      return {
        code: 0,
        message: `${email} はすでに${role ? '運営者です' : '運営者ではありません'}`,
      };
    await tx
      .update(users)
      .set({ platformRole: role, updatedAt: new Date() })
      .where(eq(users.id, user.id));
    await recordAudit(tx, {
      orgId: null,
      actorUserId: null,
      action: role ? 'platform.operator_grant' : 'platform.operator_revoke',
      targetType: 'user',
      targetId: user.id,
      data: { via: 'admin-cli' },
    });
    return {
      code: 0,
      message: role ? `${email} を運営者にしました` : `${email} を運営者から外しました`,
    };
  });
}
