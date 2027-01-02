/** 運用の管理コマンドの本体（admin-cli.ts から呼ぶ。試験から直接呼べるよう分けている） */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { ZodError } from 'zod';
import { formatDateTime } from '@/i18n/format';
import { STATE_LABELS } from './billing/entitlements';
import { isPlanKey, LIMIT_KEYS, PLANS, type PlanLimits } from './billing/plans';
import { BILLING_SETUP_USAGE } from './billing/setup';
import { getConfig, operatorsNeedTwoFactor } from './config';
import { resealAll } from './crypto/reseal';
import type { Database } from './db/client';
import { organizations, sessions, users, userTwoFactor } from './db/schema';
import { withSystem } from './db/tenant';
import { AppError } from './errors';
import { DOCUMENT_LINK_DAYS } from './forms/deliver';
import { JobError } from './jobs/worker';
import { sendAgain, unsentMail, type MailState } from './mail/outbox';
import { raiseOpsAlert } from './ops/alerts';
import { parseUsageRecords, reconcileAiUsage } from './services/ai-reconcile';
import { recordAudit } from './services/audit';
import {
  grantManualPlan,
  reconcileBilling,
  revokeManualPlan,
  setPlanLimits,
} from './services/billing';
import {
  disableAccount,
  enableAccount,
  onlineSitesOfOwner,
  resumeSite,
  stopSite,
} from './services/suspension';
import { resetTwoFactor, twoFactorStatus } from './services/two-factor';
import { getStorage } from './storage';
import { DELETED_FILES_DAYS } from './storage/history';

const USAGE = [
  '使い方:',
  '  operator grant <メールアドレス>          運営者にする',
  '  operator revoke <メールアドレス>         運営者から外す',
  '  operator list                            運営者の一覧（2段階認証の有無を含む）',
  '  two-factor status <メールアドレス>       2段階認証が有効か、リカバリーコードの残りの数',
  '  two-factor reset <メールアドレス> <理由>  2段階認証を解除する（本人を確かめてから。すべての端末をログアウトさせ、本人にメールで知らせる）',
  '  site stop <アドレス> <理由>              サイトの公開を止める（理由は所有者にメールで送り、管理画面にも表示する）',
  '  site resume <アドレス>                   サイトの停止を解除する',
  '  account disable <メールアドレス> <理由>  アカウントを止める（すべての端末をログアウトさせ、理由を本人にメールで送る。サイトは公開されたまま）',
  '  account enable <メールアドレス>          アカウントの停止を解除する',
  '  mail list                                送信を待っているメールと、送れなかったメールの一覧（種類・日時・エラー）',
  '  mail retry <ID|all>                      送れなかったメールを送り直す（リンクの期限が切れたものを除く）',
  '  plan grant <組織のスラッグ> <プラン> [メモ]  個別の契約（請求書払いなど）を設定する（free / personal / team / enterprise）',
  '  plan limits <組織のスラッグ> [sites=150 …]  Enterprise の契約の上限を組織ごとに決める（値がなければ表示だけ、--clear でプランの値に戻す）',
  `                                           上限の名前：${LIMIT_KEYS.join('・')}`,
  '  plan revoke <組織のスラッグ>             個別の契約を今日で終える（公開サイトが止まる。決済サービスの契約が続いていれば、それに戻す）',
  BILLING_SETUP_USAGE,
  '  billing reconcile [組織のスラッグ]       決済サービスの状態と照合し、差を直して報告する',
  '  ops test-alert                           運営者への知らせ（ログとメール）を試験として出す',
  '  ops reencrypt                            保存した秘密を今の DATA_ENCRYPTION_KEY で暗号化し直す（鍵の入れ替えの途中で実行する）',
  '  files restore <日時> [--apply]           その日時から後に消したファイルを戻す（--apply がなければ数えるだけ。日時は 2026-12-24T09:00+09:00 の形）',
  '  ai reconcile <利用の記録の JSON／CSV> [--dry-run]  推論サービスの利用の記録と照合し、押さえたままの推論を確かな原価で精算する',
  '  doctor [--mail <メールアドレス>]         設定と外部のサービス（データベース・保存先・メール・決済・推論・公開のアドレス）を点検する',
  '  db doctor                                データベースの接続・権限・分離・マイグレーションを診断する（読むだけ）',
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
      if (!r.changed) return { code: 0, message: `${org.slug} は個別の契約ではありません` };
      return {
        code: 0,
        message: r.purgeAfter
          ? [
              `${org.slug} の個別の契約を終えました。公開サイトは停止中、管理画面は閲覧のみです。${formatDateTime(r.purgeAfter, 'ja', { style: 'long', dateOnly: true })}にサイト・素材を削除します`,
              r.canSubscribe
                ? 'それまでに所有者が、今の利用量が収まるプランを申し込むと、元に戻ります'
                : '今の利用量が収まるプランは画面から申し込めないので、所有者にはEnterpriseの相談を案内しています',
              'それまでは、もう一度plan grantを実行すると元に戻せます。個別に決めた上限は残らないので、plan limitsで決め直してください',
            ].join('\n')
          : `${org.slug} の個別の契約をやめました。今の状態：${STATE_LABELS[r.state]}`,
      };
    }
  } catch (err) {
    // A JobError: another operation is at work on the contract
    if (err instanceof AppError || err instanceof JobError)
      return { code: 1, message: err.message };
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
  for (const d of r.double)
    lines.push(
      `  二重の契約 ${d.orgId}：個別の契約のほかに、Stripe の契約が続いています（${d.subscriptions.join(', ')}）`,
    );
  for (const f of r.failed) lines.push(`  失敗 ${f.orgId}：${f.error}`);
  return { code: r.failed.length ? 1 : 0, message: lines.join('\n') };
}

async function reencryptCommand(db: Database): Promise<Result> {
  const r = await resealAll(db);
  await withSystem(db, (tx) =>
    recordAudit(tx, {
      orgId: null,
      actorUserId: null,
      action: 'platform.reencrypt',
      targetType: 'platform',
      targetId: null,
      data: { via: 'admin-cli', ...r },
    }),
  );
  const done = `暗号化し直した値：${r.resealed}件、すでに今の鍵の値：${r.current}件`;
  if (r.unreadable.length === 0)
    return {
      code: 0,
      message: `${done}。保存した値はすべて今の鍵で読めます。送付済みの資料のリンク（${DOCUMENT_LINK_DAYS}日間有効）が切れてから、DATA_ENCRYPTION_KEY_PREVIOUS を外してください`,
    };
  const rows = r.unreadable.map((u) => `${u.table} ${u.rows}件`).join('、');
  return {
    code: 1,
    message: `${done}。どちらの鍵でも読めない値があります（${rows}）。原因が分かるまで DATA_ENCRYPTION_KEY_PREVIOUS を外さないでください`,
  };
}

/**
 * 運営者への知らせの経路を確かめる（本番公開の前・監視の設定の後。運用手順 15・16章）。
 * 障害の知らせと同じ経路（ログ `ops.alert` と運営者全員へのメール）で、種類 `test` の知らせを出す。
 * 何も止めずに確かめられる。毎回送る（実行ごとに別のキー）。
 */
async function opsCommand(db: Database, action: string): Promise<Result> {
  if (action === 'reencrypt') return reencryptCommand(db);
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

/** Brings back files, for example those that the database needs again after it was put back to an earlier moment */
async function filesCommand(db: Database, action: string, args: string[]): Promise<Result> {
  const at = args.find((a) => !a.startsWith('--')) ?? '';
  // Without its time zone the time would mean another moment on every computer
  const since = new Date(/T.+(Z|[+-]\d\d:\d\d)$/.test(at) ? at : NaN);
  if (action !== 'restore' || Number.isNaN(since.getTime())) return { code: 2, message: USAGE };
  const { history } = getStorage();
  if (!(await history?.isKept()))
    return {
      code: 1,
      message:
        'この保存先は、消したファイルを残していません。バケットの版の保存をオンにした後に消したファイルだけを戻せます',
    };
  const apply = args.includes('--apply');
  const keys = await history!.deletedSince(since, { apply });
  if (apply && keys.length > 0)
    await withSystem(db, (tx) =>
      recordAudit(tx, {
        orgId: null,
        actorUserId: null,
        action: 'platform.files_restore',
        targetType: 'platform',
        targetId: null,
        data: { via: 'admin-cli', since: since.toISOString(), files: keys.length },
      }),
    );
  const what = `${since.toISOString()} から後に消したファイル：${keys.length} 件`;
  return {
    code: 0,
    message: [
      apply ? `${what}。すべて戻しました` : what,
      ...keys.slice(0, 20).map((key) => `  ${key}`),
      ...(keys.length > 20 ? [`  ほか ${keys.length - 20} 件`] : []),
      ...(apply || keys.length === 0
        ? []
        : [
            `戻すには --apply を付けて実行します。消してから ${DELETED_FILES_DAYS} 日を過ぎたものは戻せません`,
          ]),
    ].join('\n'),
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

/** For users who have lost both their phone and their recovery codes. The reason goes into the audit history */
async function twoFactorCommand(db: Database, action: string, args: string[]): Promise<Result> {
  const email = args[0]?.trim().toLowerCase();
  const reason = args.slice(1).join(' ').trim();
  if (!email || (action !== 'status' && !(action === 'reset' && reason)))
    return { code: 2, message: USAGE };
  const [user] = await db.select().from(users).where(eq(users.email, email));
  if (!user) return { code: 1, message: `${email} の利用者が見つかりません` };
  if (action === 'status') {
    const s = await twoFactorStatus(db, user.id);
    return {
      code: 0,
      message: s.enabledAt
        ? `${email} の2段階認証は有効です（${s.enabledAt.toISOString()} から。リカバリーコードの残り ${s.recoveryCodesLeft}個）`
        : `${email} の2段階認証は有効ではありません`,
    };
  }
  return (await resetTwoFactor(db, user.id, reason))
    ? {
        code: 0,
        message: `${email} の2段階認証を解除し、すべての端末をログアウトさせました。本人にメールで知らせます。パスワードでログインし、設定し直すよう案内してください`,
      }
    : { code: 1, message: `${email} の2段階認証は有効ではありません（何も変えていません）` };
}

/** What the person at the command line can do something about. Anything else is a fault */
function refused(err: unknown): Result {
  if (err instanceof AppError) return { code: 1, message: err.message };
  if (err instanceof ZodError) return { code: 1, message: err.issues[0]!.message };
  throw err;
}

/** Terms of use, 「利用の停止」. docs/OPERATIONS.md says when and how (chapter 13) */
async function siteCommand(db: Database, action: string, args: string[]): Promise<Result> {
  const [which, ...reason] = args;
  if (!which || (action !== 'stop' && action !== 'resume')) return { code: 2, message: USAGE };
  const by = { db, user: null };
  try {
    const { site, org, changed } =
      action === 'stop' ? await stopSite(by, which, reason.join(' ')) : await resumeSite(by, which);
    const what = `「${site.name}」（${site.address}、組織「${org.name}」${org.slug}）`;
    if (!changed)
      return {
        code: 0,
        message: `${what}は${action === 'stop' ? 'すでに同じ理由で止めています' : '止めていません'}（何も変えていません）`,
      };
    if (action === 'resume')
      return {
        code: 0,
        message: `${what}の停止を解除しました。公開していたページがあれば、数秒でまた表示されます。所有者にメールで知らせます`,
      };
    return {
      code: 0,
      message: [
        `${what}の公開を止めました。数秒で、すべてのアドレスと限定共有のリンクが閉じます。所有者に理由をメールで知らせます`,
        `解除するとき：site resume ${site.address}`,
      ].join('\n'),
    };
  } catch (err) {
    return refused(err);
  }
}

async function accountCommand(db: Database, action: string, args: string[]): Promise<Result> {
  const [which, ...reason] = args;
  if (!which || (action !== 'disable' && action !== 'enable')) return { code: 2, message: USAGE };
  const by = { db, user: null };
  try {
    if (action === 'enable') {
      const { user, changed } = await enableAccount(by, which);
      return {
        code: 0,
        message: changed
          ? `${user.email}（${user.name}）の停止を解除しました。本人にメールで知らせます。ログインし直すと使えます`
          : `${user.email}（${user.name}）は止めていません（何も変えていません）`,
      };
    }
    const { user, changed } = await disableAccount(by, which, reason.join(' '));
    const online = await onlineSitesOfOwner(db, user.id);
    return {
      code: 0,
      message: [
        changed
          ? `${user.email}（${user.name}）のアカウントを止め、すべての端末をログアウトさせました。本人に理由をメールで知らせます`
          : `${user.email}（${user.name}）はすでに同じ理由で止めています（何も変えていません）`,
        ...(online.length
          ? [
              'この人が所有する組織の次のサイトは、公開されたままです。止めるときは site stop <アドレス> <理由> を実行してください：',
            ]
          : []),
        ...online.map((s) => `  ${s.address} 「${s.name}」（${s.org}）`),
      ].join('\n'),
    };
  } catch (err) {
    return refused(err);
  }
}

/** What people ask about most. The other kinds appear by their name */
const MAIL_KINDS: Record<string, string> = {
  email_verify: 'メールアドレスの確認',
  password_reset: 'パスワードの再設定',
  invitation: 'メンバーの招待',
  share_code: '限定共有の確認コード',
  form_notify: '問い合わせの通知',
  form_document: '資料の送付',
  notify_address: '通知先の確認',
};
const MAIL_STATES: Record<MailState, string> = {
  waiting: '待機中',
  sent: '送信済み',
  failed: '失敗',
  expired: '期限切れ',
  refused: '宛先が受け付けない',
  rejected: '内容を断られた',
  replaced: '送り直せない',
};
const MAILS_SHOWN = 50;

/** While the mail service has a problem, and after it (docs/OPERATIONS.md, chapter 15) */
async function mailCommand(db: Database, action: string, which?: string): Promise<Result> {
  if (action === 'list') {
    const { waiting, failed, mails } = await unsentMail(db, MAILS_SHOWN);
    if (mails.length === 0)
      return { code: 0, message: '待っているメールも、送れなかったメールもありません' };
    const more = waiting + failed - mails.length;
    return {
      code: 0,
      message: [
        `待っているメール：${waiting}通、送れなかったメール：${failed}通（新しい順）`,
        ...mails.map((m) =>
          [
            `  ${m.id}`,
            MAIL_STATES[m.state],
            MAIL_KINDS[m.kind] ?? m.kind,
            formatDateTime(m.since, 'ja'),
            m.to,
            m.error?.replace(/\s+/g, ' ').slice(0, 300) ?? 'まだ送っていません',
          ].join('  '),
        ),
        ...(more > 0 ? [`  ほか ${more}通`] : []),
        ...(waiting ? ['待機中のメールは、約1日のあいだ自動で送り直します'] : []),
        ...(failed
          ? ['失敗したメールは、原因を直した後に mail retry <ID> か mail retry all で送り直せます']
          : []),
      ].join('\n'),
    };
  }
  if (action !== 'retry' || !which) return { code: 2, message: USAGE };
  const states = await sendAgain(db, which);
  if (which !== 'all') {
    const mail = `メール ${which} `;
    const answers: Partial<Record<string, Result>> = {
      queued: { code: 0, message: `${mail}を送信待ちに戻しました。ワーカーが送ります` },
      waiting: { code: 0, message: `${mail}は、送信を待っています。自動で送り直します` },
      sent: { code: 0, message: `${mail}は、送信済みです` },
      expired: {
        code: 1,
        message: `${mail}は、リンクや確認コードの期限が切れているため送り直せません。必要な人に、もう一度手続きしてもらってください`,
      },
      replaced: {
        code: 1,
        message: `${mail}は送り直せません。お客様が受信一覧から送り直したか、内容か送信の記録が消えています`,
      },
    };
    return (
      answers[states[which] ?? ''] ?? {
        code: 1,
        message: `${mail}が見つかりません。IDは mail list で確かめられます`,
      }
    );
  }
  const count = (state: string) => Object.values(states).filter((s) => s === state).length;
  const left = (['expired', 'refused', 'rejected', 'replaced'] as const).filter(
    (s) => count(s) > 0,
  );
  return {
    code: 0,
    message: [
      count('queued') > 0
        ? `${count('queued')}通を送信待ちに戻しました。ワーカーが順に送ります`
        : '送り直せるメールはありません',
      ...(left.length
        ? [`そのままのもの：${left.map((s) => `${MAIL_STATES[s]} ${count(s)}通`).join('、')}`]
        : []),
      ...(count('refused') > 0
        ? [
            '宛先が受け付けないメールは、アドレスが正しいときだけ mail retry <ID> で送り直してください',
          ]
        : []),
      ...(count('rejected') > 0
        ? [
            '内容を断られたメールは、同じ内容では届きません。mail list で理由を確かめ、原因を直してから mail retry <ID> で送り直してください',
          ]
        : []),
    ].join('\n'),
  };
}

export async function runAdminCommand(db: Database, argv: string[]): Promise<Result> {
  const [group, action, arg, ...rest] = argv;
  if (group === 'mail' && action) return mailCommand(db, action, arg);
  if (group === 'site' && action) return siteCommand(db, action, argv.slice(2));
  if (group === 'account' && action) return accountCommand(db, action, argv.slice(2));
  if (group === 'ai' && action)
    return aiCommand(
      db,
      action,
      [arg, ...rest].filter((x): x is string => x !== undefined),
    );
  if (group === 'ops' && action) return opsCommand(db, action);
  if (group === 'two-factor' && action)
    return twoFactorCommand(
      db,
      action,
      [arg, ...rest].filter((x): x is string => x !== undefined),
    );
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
  if (group === 'files' && action)
    return filesCommand(
      db,
      action,
      [arg, ...rest].filter((x): x is string => x !== undefined),
    );
  if (group !== 'operator' || !action) return { code: 2, message: USAGE };
  if (action === 'list') {
    const rows = await withSystem(db, (tx) =>
      tx
        .select({
          email: users.email,
          name: users.displayName,
          twoFactorSince: userTwoFactor.confirmedAt,
        })
        .from(users)
        .leftJoin(userTwoFactor, eq(userTwoFactor.userId, users.id))
        .where(eq(users.platformRole, 'operator'))
        .orderBy(users.email),
    );
    return {
      code: 0,
      message: rows.length
        ? rows
            .map((r) => `${r.email}\t${r.name}\t2段階認証：${r.twoFactorSince ? '有効' : '未設定'}`)
            .join('\n')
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
    if (!role) return { code: 0, message: `${email} を運営者から外しました` };
    if (!operatorsNeedTwoFactor(getConfig()))
      return { code: 0, message: `${email} を運営者にしました` };
    // The logins this account has now were not made for an operator: somebody else may hold one of them
    await tx.delete(sessions).where(eq(sessions.userId, user.id));
    return {
      code: 0,
      message: `${email} を運営者にしました。運営者の画面には2段階認証が必要です。ログインし直して /ops/customers を開くと、設定の画面に進みます`,
    };
  });
}
