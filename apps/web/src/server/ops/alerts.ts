/**
 * 運営者への障害の知らせ（M10。R11「AI 停止中も…運営者に通知が届く」）。
 *
 * - 知らせは2つの経路で出す：
 *   1. ログ（`level: error`, `msg: ops.alert`）。配備先のログの監視で通知する（メールが止まっていても届く経路）。
 *   2. 運営者（`users.platform_role = operator`）へのメール。種類・キーごとに1時間に1件へまとめる（ジョブの冪等キー）。
 * - 対象は運営者が動く必要のある失敗だけ。顧客の画面で状態と再送を示している失敗（フォームの CRM・拡張の配送・
 *   DNS の設定待ち・AI の出力の検証）は知らせない。
 */
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { Database } from '../db/client';
import { emailOutbox, users, type Job } from '../db/schema';
import { withSystem } from '../db/tenant';
import { enqueueJob, type JobFailure } from '../jobs/queue';
import type { JobHandler } from '../jobs/worker';
import { log } from '../log';
import { queueEmail } from '../mail';

export const OPS_ALERT_JOB = 'ops.alert';

export interface OpsAlert {
  /** 種類（メールの kind は `ops.<種類>`） */
  kind: string;
  /** まとめる単位（例：ジョブの種別）。同じ種類・キーは1時間に1件 */
  key?: string;
  subject: string;
  text: string;
  /** ログに出す補足（識別子だけ。顧客の入力内容は入れない） */
  details?: Record<string, unknown>;
}

/** 推論サーバーの停止・混雑（再試行しても失敗したもの） */
const AI_PROVIDER_CODES = new Set(['ai_unavailable', 'ai_timeout', 'ai_rate_limited']);
/** 公開の失敗のうち、サービス側の障害（公開前の確認の不合格・権限は顧客の画面で示す） */
const PUBLISH_INFRA_CODES = new Set([
  'publish_build_failed',
  'publish_timeout',
  'runtime_missing',
  'unexpected',
]);
/** 失敗したら必ず運営者が確かめるジョブ（契約・書き出し・削除・毎日の掃除） */
const OPERATIONAL_JOBS = new Set([
  'billing.event',
  'billing.notice',
  'billing.reconcile',
  'billing.purge',
  'org.export',
  'org.export.expire',
  'org.delete',
  'storage.delete',
  'domain.certificate_remove',
  'sales.purge',
  'system.maintenance',
]);

const MANUAL = 'docs/OPERATIONS.md';

function jobLines(job: Pick<Job, 'id' | 'type' | 'orgId' | 'attempts'>, failure: JobFailure) {
  return [
    '',
    `ジョブ：${job.type}（ID ${job.id}、${job.attempts}回目で失敗）`,
    `組織ID：${job.orgId ?? 'なし'}`,
    `エラー：${failure.code ?? 'unexpected'}：${failure.message}`,
  ];
}

/**
 * 失敗したジョブ（再試行の上限に達したもの）から、運営者への知らせを決める。知らせないものは null。
 * email.send は宛先のメールの種類で決めるため、ここでは扱わない（alertOnJobFailure）。
 */
export function alertForJobFailure(
  job: Pick<Job, 'id' | 'type' | 'orgId' | 'attempts'>,
  failure: JobFailure,
): OpsAlert | null {
  const code = failure.code ?? 'unexpected';
  const details = { jobId: job.id, type: job.type, orgId: job.orgId, code };
  if (job.type === OPS_ALERT_JOB) return null; // 知らせ自体の失敗はログだけ（無限に増やさない）
  if (code === 'cancelled') return null;
  if (job.type === 'ai.run') {
    if (!AI_PROVIDER_CODES.has(code) && code !== 'unexpected') return null;
    return {
      kind: 'ai.unavailable',
      subject: '推論サーバーに接続できず、AIの依頼が失敗しています',
      text: [
        '推論サーバー（AI_BASE_URL）への接続・応答が、再試行の後も失敗しました。',
        '利用者のAIの依頼は「失敗」と表示され、下書きは変わりません。手動の編集・公開・公開サイト・問い合わせの受付は影響を受けません。',
        `推論サーバーの稼働と鍵・上限を確かめ、長引く場合はAI_ENABLED=falseで新しい依頼を止めてください（${MANUAL} 7章）。`,
        ...jobLines(job, failure),
      ].join('\n'),
      details,
    };
  }
  if (job.type === 'site.publish') {
    if (!PUBLISH_INFRA_CODES.has(code)) return null;
    return {
      kind: 'publish.failed',
      subject: '公開の作成が失敗しています',
      text: [
        '公開版の作成が、再試行の後も失敗しました。配信中の公開版はそのまま表示されています。',
        `ストレージ・公開版の実行ファイルの状態を確かめ、利用者には公開の画面からもう一度公開するよう案内してください（${MANUAL} 8章）。`,
        ...jobLines(job, failure),
      ].join('\n'),
      details,
    };
  }
  if (job.type === 'domain.certificate') {
    if (code !== 'cert_api_error' && code !== 'unexpected') return null;
    return {
      kind: 'cert.api',
      subject: '証明書の発行のAPIが失敗しています',
      text: [
        '独自ドメインの証明書の発行・確認で、配備先の証明書のAPIへの呼び出しが失敗しました。',
        `配備先の状態とFLY_API_TOKENの権限を確かめてください（${MANUAL} 8章）。`,
        ...jobLines(job, failure),
      ].join('\n'),
      details,
    };
  }
  if (OPERATIONAL_JOBS.has(job.type) || code === 'unexpected' || code === 'unknown_type') {
    return {
      kind: 'job.failed',
      key: job.type,
      subject: `ジョブが失敗しました（${job.type}）`,
      text: [
        'ジョブが再試行の上限まで失敗しました。原因を調べ、必要なら同じ内容で積み直してください。',
        `調べ方は ${MANUAL} 6章（ジョブの運用）と、ジョブの種別の章を見てください。`,
        ...jobLines(job, failure),
      ].join('\n'),
      details,
    };
  }
  return null;
}

/** 知らせを出す。ログは毎回、メールは種類・キーごとに1時間に1件。メールの知らせを積んだら true */
export async function raiseOpsAlert(db: Database, alert: OpsAlert, now = new Date()) {
  log.error('ops.alert', {
    kind: alert.kind,
    key: alert.key ?? null,
    subject: alert.subject,
    ...alert.details,
  });
  const hour = now.toISOString().slice(0, 13);
  const { created } = await withSystem(db, (tx) =>
    enqueueJob(tx, {
      type: OPS_ALERT_JOB,
      payload: {
        kind: alert.kind,
        key: alert.key ?? null,
        subject: alert.subject,
        text: alert.text,
        at: now.toISOString(),
      },
      idempotencyKey: `ops-alert:${alert.kind}:${alert.key ?? ''}:${hour}`,
      maxAttempts: 3,
    }),
  );
  return created;
}

/** ワーカーの「再試行の上限に達した」ときの処理（JobWorker の onJobFailed） */
export async function alertOnJobFailure(db: Database, job: Job, failure: JobFailure) {
  if (job.type === 'email.send') {
    // メールが送れないとき、知らせのメールも届かない可能性が高い。ログの監視が主な経路になる。
    const outboxId = String(job.payload.outboxId ?? '');
    const [mail] = await withSystem(db, (tx) =>
      tx.select({ kind: emailOutbox.kind }).from(emailOutbox).where(eq(emailOutbox.id, outboxId)),
    ).catch(() => [undefined]);
    if (mail?.kind.startsWith('ops.')) {
      log.error('ops.alert_mail_failed', { jobId: job.id, code: failure.code });
      return false;
    }
    return raiseOpsAlert(db, {
      kind: 'mail.failed',
      subject: 'メールを送れませんでした',
      text: [
        'メールの送信が、再試行の後も失敗しました（招待・承認・問い合わせの通知などが届いていません）。',
        `SMTPの事業者の状態とSMTP_URLを確かめ、復旧後に失敗したメールを確認してください（${MANUAL} 6章・15章）。`,
        ...jobLines(job, failure),
      ].join('\n'),
      details: { jobId: job.id, type: job.type, code: failure.code },
    });
  }
  const alert = alertForJobFailure(job, failure);
  if (!alert) return false;
  return raiseOpsAlert(db, alert);
}

export interface OpsAlertHandlerOptions {
  /** 試験用：宛先を、このメールアドレスの運営者に絞る（本番では指定しない） */
  only?: string[];
}

export function createOpsAlertHandler(options: OpsAlertHandlerOptions = {}): JobHandler {
  return {
    type: OPS_ALERT_JOB,
    async run({ db, job }) {
      const p = job.payload as {
        kind: string;
        key?: string | null;
        subject: string;
        text: string;
        at: string;
      };
      const test = p.kind === 'test';
      // 経路の試験（ops test-alert）は、ワーカーのログにも障害と同じ形で出す。管理コマンドは一時的な
      // 処理（ssh など）で動き、その出力は配備先のログの監視に届かないことがあるため
      if (test)
        log.error('ops.alert', {
          kind: p.kind,
          key: p.key ?? null,
          subject: p.subject,
          via: 'worker',
        });
      const sent = await withSystem(db, async (tx) => {
        const ops = await tx
          .select({ email: users.email, name: users.displayName })
          .from(users)
          .where(
            and(
              eq(users.platformRole, 'operator'),
              isNull(users.disabledAt),
              ...(options.only ? [inArray(users.email, options.only)] : []),
            ),
          );
        for (const o of ops) {
          await queueEmail(tx, {
            to: o.email,
            subject: `${test ? '［運営・試験］' : '［運営・障害］'}${p.subject}`,
            text: test
              ? `${o.name}様\n\n${p.text}\n`
              : `${o.name}様\n\n${p.text}\n\n発生：${p.at}（UTC）。同じ種類の知らせは1時間に1件にまとめています。\n`,
            kind: `ops.${p.kind}`,
          });
        }
        return ops.length;
      });
      if (sent === 0) log.error('ops.alert_no_operator', { kind: p.kind });
      return { notified: sent };
    },
  };
}

export const opsAlertHandler = createOpsAlertHandler();
