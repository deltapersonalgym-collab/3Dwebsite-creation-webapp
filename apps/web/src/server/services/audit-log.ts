import { and, desc, eq, getTableColumns, inArray, lte, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { assertFeature, loadEntitlements } from '../billing/entitlements';
import { hasAi } from '../config';
import { csvCell } from '../csv';
import { exactTime, readExactTime } from '../db/exact-time';
import { auditEvents, sites, users } from '../db/schema';
import type { Tx } from '../db/tenant';
import { badRequest } from '../errors';
import { refusal, rule } from '../i18n-errors';
import { inOrg, requirePermission, type OrgContext } from './context';

/**
 * 監査履歴の閲覧と書き出し（M09）。組織の所有者・管理者（audit.view）だけが見られる。
 * 記録そのものは audit.ts の recordAudit が業務処理と同じトランザクションで行う。
 *
 * Viewing and exporting need the plan feature `auditLog` (T-97). Entries are recorded on every plan. After a downgrade
 * the entries of the time with the feature stay readable, newer ones do not.
 *
 * What the operators of the platform did is shown as done by their team. The name and the address of the operator stay in
 * the table, for the platform (`byOperator`).
 */

/** 操作の表示名。ここにない操作は分類の名前と操作のコードで表示する */
export const AUDIT_ACTION_LABELS: Record<string, string> = {
  'org.create': '組織を作成',
  'org.update': '組織の名前・URLを変更',
  'org.approval.require': '公開に承認を必須にした',
  'org.approval.optional': '公開の承認を任意にした',
  'org.two_factor.require': '2段階認証を必須にした',
  'org.two_factor.optional': '2段階認証を任意にした',
  'org.export.request': 'データの書き出しを依頼',
  'org.export.download': '書き出したデータをダウンロード',
  'org.deletion.request': '組織の削除を申請',
  'org.deletion.cancel': '組織の削除を取り消し',
  'member.invite': 'メンバーを招待',
  'member.invite_revoke': '招待を取り消し',
  'member.join': '招待から参加',
  'member.role_change': 'メンバーの役割を変更',
  'member.rename': 'メンバーが名前を変更',
  'member.remove': 'メンバーを外した',
  'member.withdrawn': 'メンバーが退会',
  'site.create': 'サイトを作成',
  'site.update': 'サイトの設定を変更',
  'site.subdomain.update': 'サイトのURLを変更',
  'site.revision.manual': '下書きを編集',
  'site.revision.ai': 'AIで下書きを編集',
  'site.revision.restore': '下書きを前の版に戻した',
  'site.revision.undo': '下書きの変更を取り消し',
  'site.revision.import': '下書きを取り込み',
  'site.revision.fact_sync': '事業情報の変更を下書きに反映',
  'site.revision.insight': '改善案を下書きに反映',
  'site.review.request': '公開の承認を依頼',
  'site.review.approve': '公開を承認',
  'site.review.reject': '公開を差し戻し',
  'site.review.withdraw': '承認の依頼を取り下げ',
  'site.publish.request': '公開を実行',
  'site.publish': '公開が完了',
  'site.publish.cancel': '公開を中止',
  'site.publish.restore': '前の公開版に戻した',
  'site.suspend': '運営者がサイトの公開を停止',
  'site.resume': '運営者がサイトの停止を解除',
  'site.brand.lock': 'ブランドを固定',
  'site.brand.unlock': 'ブランドの固定を解除',
  'asset.upload': '素材をアップロード',
  'asset.update': '素材の情報を変更',
  'asset.replace': '素材を差し替え',
  'asset.delete': '素材を削除',
  'asset.version_delete': '素材の以前の版を削除',
  'fact.create': '事業情報を追加',
  'fact.update': '事業情報を変更',
  'fact.delete': '事業情報を削除',
  'fact.verified': '事業情報を確認済みにした',
  'fact.rejected': '事業情報を却下',
  'fact.unverified': '事業情報を未確認に戻した',
  'domain.add': '独自ドメインを追加',
  'domain.verify': '独自ドメインを確認',
  'domain.primary': '主ドメインを変更',
  'domain.remove': '独自ドメインを削除',
  'domain.move': '独自ドメインを別のサイトへ移動',
  'domain.active': '証明書を発行',
  'domain.cert_failed': '証明書の発行に失敗',
  'share.create': '限定共有のリンクを作成',
  'share.revoke': '限定共有のリンクを無効化',
  'extension.install': '拡張を導入',
  'extension.update': '拡張を更新',
  'extension.rollback': '拡張を前の版に戻した',
  'extension.enable': '拡張を有効化',
  'extension.disable': '拡張を無効化',
  'extension.uninstall': '拡張を削除',
  'extension.settings': '拡張の設定を変更',
  'billing.checkout_started': '契約の申し込みを開始',
  'billing.plan_change_requested': 'プランの変更を依頼',
  'billing.cancel_requested': '解約を申請',
  'billing.cancel_withdrawn': '解約を取り消し',
  'billing.plan_change_withdrawn': 'プランの変更の予約を取り消し',
  'billing.after_end_changed': '契約が終わった後の扱いを変更',
  'billing.continued_free': 'Freeプランで利用を継続',
  'billing.synced': '契約の状態を決済サービスに合わせて更新',
  'billing.duplicate_canceled': '重複した申し込みを取り消して返金',
  'billing.manual_plan_granted': '個別の契約を設定',
  'billing.manual_plan_revoked': '個別の契約を終了',
  'billing.limits_set': '個別の契約の上限を変更',
  'billing.operator_reconciled': '運営者が契約の状態を照合',
  'billing.purged': '保持期間の後にサイト・素材を削除',
  'ai.run.requested': 'AIに依頼',
  'ai.run.cancelled': 'AIの処理を中止',
  'forms.settings': 'フォームの設定を変更',
  'forms.address_asked': 'フォームの通知先に確認メールを送信',
  'forms.address_accepted': 'フォームの通知先が受け取りを承諾',
  'forms.address_declined': 'フォームの通知先が受け取りを拒否',
  'forms.submission_deleted': 'フォームの受信内容を削除',
  'support.created': 'サポートに問い合わせ',
  'support.operator_replied': 'サポートが返信',
  'support.closed': 'サポートへの問い合わせを終了',
  'org.deletion.blocked': '組織の削除を中止（削除できない理由あり）',
  'site.review.outdated': '承認の依頼が無効になった',
  'site.restore.request': '前の公開版に戻す承認を依頼',
  'share.grant': '限定共有の閲覧を開始',
  'domain.released': '独自ドメインの登録を解除（別の組織が所有を確認）',
  'fact_sync.create': '事業情報の変更の反映案を作成',
  'fact_sync.apply': '事業情報の変更を反映',
  'fact_sync.auto_apply': '事業情報の変更を自動で反映',
  'fact_sync.dismiss': '事業情報の反映を見送り',
  'fact_sync.revert': '事業情報の反映を取り消し',
  'fact_sync.settings': '自動で反映する事業情報を変更',
  'insight.applied': '改善案を下書きに適用',
  'ai.proposal.applied': 'AIの提案を適用',
  'ai.proposal.discarded': 'AIの提案を破棄',
  'ai.usage_reconciled': 'AIの利用額を照合',
  'forms.delivery_retry': 'フォームの通知を再送',
  'forms.document_refresh': '配布する資料を最新の版に更新',
  'forms.webhook_secret_rotated': 'CRM連携の署名の鍵を作り直した',
  'forms.webhook_paused': 'CRMへの送信を一時停止',
  'forms.webhook_resumed': 'CRMへの送信を再開',
  'analytics.settings': 'アクセス集計の設定を変更',
  'search.authorized': 'Google Search Consoleと接続',
  'search.property_chosen': 'Google Search Consoleの対象サイトを選択',
  'search.disconnected': 'Google Search Consoleの接続を解除',
  'extension.register': '拡張を登録',
  'extension.version_submit': '拡張の新しい版を提出',
  'extension.secret_rotate': '拡張の署名の鍵を作り直した',
  'extension.suspend': '拡張の版を停止',
  'extension.unsuspend': '拡張の版の停止を解除',
  'extension.approve': '拡張の版を承認',
  'extension.reject': '拡張の版を却下',
  'extension.delist': '拡張をカタログから外した',
  'extension.relist': '拡張をカタログに戻した',
  'extension.delivery_retry': '拡張へのイベントを再送',
  'user.password_reset': 'パスワードを再設定',
};

/** 絞り込みの分類（操作のコードの前方一致） */
export const AUDIT_CATEGORIES = {
  org: { label: '組織', prefixes: ['org.'] },
  member: { label: 'メンバー', prefixes: ['member.'] },
  edit: {
    label: '下書きの編集',
    prefixes: ['site.revision.', 'site.create', 'site.update', 'site.subdomain.', 'insight.'],
  },
  review: { label: '承認', prefixes: ['site.review.'] },
  publish: { label: '公開', prefixes: ['site.publish', 'site.suspend', 'site.resume', 'share.'] },
  brand: { label: 'ブランド', prefixes: ['site.brand.'] },
  content: { label: '素材・事業情報', prefixes: ['asset.', 'fact.', 'fact_sync.'] },
  domain: { label: 'ドメイン', prefixes: ['domain.'] },
  extension: { label: '拡張', prefixes: ['extension.'] },
  billing: { label: '契約・請求', prefixes: ['billing.'] },
  ai: { label: 'AI', prefixes: ['ai.'] },
  forms: { label: 'フォーム', prefixes: ['forms.'] },
} as const;
export type AuditCategory = keyof typeof AUDIT_CATEGORIES;

export function auditActionLabel(action: string): string {
  const exact = AUDIT_ACTION_LABELS[action];
  if (exact) return exact;
  const cat = Object.values(AUDIT_CATEGORIES).find((c) =>
    c.prefixes.some((p) => action.startsWith(p)),
  );
  return cat ? `${cat.label}：${action}` : action;
}

/** Only operators do these. A new one belongs here, or customers see the name of the person */
const OPERATOR_ACTIONS = [
  'site.suspend',
  'site.resume',
  'billing.operator_reconciled',
  'billing.manual_plan_granted',
  'billing.manual_plan_revoked',
  'billing.limits_set',
  'support.operator_replied',
  'extension.approve',
  'extension.reject',
  'extension.suspend',
  'extension.unsuspend',
  'extension.delist',
  'extension.relist',
];

/**
 * Whether an operator did it, on their pages or with a command. Both sides can close a request, which says where it was
 * done (`via`). For the older entries without that it counts who is an operator today. True or false, never null
 */
export const byOperator = sql<boolean>`(${inArray(auditEvents.action, OPERATOR_ACTIONS)}
  or (${auditEvents.action} = 'support.closed' and case
    when ${auditEvents.data}->>'via' is null then exists (select 1 from ${users}
      where ${users.id} = ${auditEvents.actorUserId} and ${users.platformRole} = 'operator')
    else ${auditEvents.data}->>'via' = 'ops' end))`;

const DATE = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, rule('date_format'))
  .optional();

const AuditQuery = z.object({
  category: z.enum(Object.keys(AUDIT_CATEGORIES) as [AuditCategory, ...AuditCategory[]]).optional(),
  /** A person, or the team of the operators */
  actorUserId: z.union([z.literal('operator'), z.string().uuid()]).optional(),
  siteId: z.string().uuid().optional(),
  /** 日本時間の日付（その日を含む） */
  from: DATE,
  to: DATE,
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type AuditQueryInput = z.input<typeof AuditQuery>;

export interface AuditEventView {
  id: string;
  createdAt: string;
  action: string;
  label: string;
  /** Done by the team that runs the platform. The person is not named */
  byOperator: boolean;
  actorUserId: string | null;
  /** 記録した時点の名前。担当者がいない操作（自動処理）は null */
  actorName: string | null;
  actorEmail: string | null;
  targetType: string;
  targetId: string | null;
  /** 対象がサイトなら、そのサイトの今の名前（削除済みなら null） */
  siteName: string | null;
  /** 版の番号（下書き・承認・公開の操作） */
  revisionNumber: number | null;
  data: Record<string, unknown>;
}

const jstStart = (d: string) => new Date(`${d}T00:00:00+09:00`);

function encodeCursor(at: string, id: string) {
  return Buffer.from(`${at}|${id}`).toString('base64url');
}
function decodeCursor(cursor: string): { at: string; id: string } {
  const [time, id] = Buffer.from(cursor, 'base64url').toString().split('|');
  const at = readExactTime(time ?? '');
  if (!at || !id || !/^[0-9a-f-]{36}$/.test(id)) throw badRequest('続きの位置が正しくありません');
  return { at, id };
}

function conditions(ctx: OrgContext, q: z.output<typeof AuditQuery>): SQL[] {
  const where: SQL[] = [eq(auditEvents.orgId, ctx.orgId)];
  if (q.category) {
    const prefixes = AUDIT_CATEGORIES[q.category].prefixes;
    // Not LIKE: under row level security PostgreSQL only trusts leakproof operators such as ^@
    // with its statistics, and without them it reads the whole history of the organization
    where.push(or(...prefixes.map((p) => sql`${auditEvents.action} ^@ ${p}`))!);
  }
  if (q.actorUserId === 'operator') where.push(byOperator);
  else if (q.actorUserId)
    where.push(eq(auditEvents.actorUserId, q.actorUserId), sql`not ${byOperator}`);
  if (q.siteId)
    where.push(
      or(
        and(eq(auditEvents.targetType, 'site'), eq(auditEvents.targetId, q.siteId)),
        sql`${auditEvents.data}->>'siteId' = ${q.siteId}`,
      )!,
    );
  if (q.from) where.push(sql`${auditEvents.createdAt} >= ${jstStart(q.from).toISOString()}`);
  if (q.to) {
    const end = jstStart(q.to);
    end.setUTCDate(end.getUTCDate() + 1);
    where.push(sql`${auditEvents.createdAt} < ${end.toISOString()}`);
  }
  if (q.from && q.to && q.from > q.to) throw refusal(400, 'date_range');
  return where;
}

type Row = typeof auditEvents.$inferSelect & { byOperator: boolean };

/** Entries after this time need a higher plan. null: everything is readable. @throws 402 `plan_feature` */
async function readableUntil(tx: Tx, ctx: OrgContext): Promise<Date | null> {
  const e = await loadEntitlements(tx, ctx.orgId);
  if (e.features.auditLog) return null;
  if (!e.auditLogUntil) assertFeature(e, 'auditLog');
  return e.auditLogUntil;
}
const upTo = (until: Date | null) => (until ? lte(auditEvents.createdAt, until) : undefined);

async function toViews(tx: Tx, ctx: OrgContext, rows: Row[]): Promise<AuditEventView[]> {
  const siteIds = [
    ...new Set(
      rows
        .map((r) =>
          r.targetType === 'site' ? r.targetId : (r.data as { siteId?: unknown }).siteId,
        )
        .filter((v): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/.test(v)),
    ),
  ];
  const names = new Map(
    siteIds.length
      ? (
          await tx
            .select({ id: sites.id, name: sites.name })
            .from(sites)
            .where(and(eq(sites.orgId, ctx.orgId), inArray(sites.id, siteIds)))
        ).map((s) => [s.id, s.name])
      : [],
  );
  return rows.map((r) => {
    const data = r.data ?? {};
    const siteId =
      r.targetType === 'site' ? r.targetId : ((data as { siteId?: string }).siteId ?? null);
    // 下書きの保存の記録は版の番号を number に持つ（公開の記録の number は公開版の番号）
    const rev =
      (data as { revisionNumber?: unknown }).revisionNumber ??
      (r.targetType === 'site_revision' ? (data as { number?: unknown }).number : undefined);
    return {
      id: r.id,
      createdAt: r.createdAt.toISOString(),
      action: r.action,
      label: auditActionLabel(r.action),
      byOperator: r.byOperator,
      actorUserId: r.byOperator ? null : r.actorUserId,
      actorName: r.byOperator ? null : r.actorName,
      actorEmail: r.byOperator ? null : r.actorEmail,
      targetType: r.targetType,
      targetId: r.targetId,
      siteName: siteId ? (names.get(siteId) ?? null) : null,
      revisionNumber: typeof rev === 'number' ? rev : null,
      data,
    };
  });
}

type Actor = { userId: string; name: string | null; email: string | null };

/**
 * 絞り込みの選択肢：この組織の履歴に出てくる担当者（記録時点の名前）。The operators are not among them.
 * Jumps from person to person, backwards in the index (org_id, actor_user_id, created_at). A
 * plain DISTINCT ON reads every event of the organization, for each page of the history.
 * `until`: the end of what the plan lets the organization read.
 */
async function listActors(tx: Tx, orgId: string, until: Date | null): Promise<Actor[]> {
  const readable = until ? sql`and created_at <= ${until.toISOString()}::timestamptz` : sql``;
  const newestOf = (condition: SQL) => sql`
    select actor_user_id, actor_name, actor_email from audit_events
     where org_id = ${orgId}::uuid and ${condition} ${readable} and not ${byOperator}
     order by actor_user_id desc, created_at desc limit 1`;
  const r = await tx.execute<Actor>(sql`
    with recursive actors as (
      (${newestOf(sql`actor_user_id is not null`)})
      union all
      select next.* from actors
       cross join lateral (${newestOf(sql`actor_user_id < actors.actor_user_id`)}) next
    )
    select actor_user_id as "userId", actor_name as name, actor_email as email
      from actors limit 500`);
  return r.rows;
}

/** 監査履歴（新しい順）。続きは nextCursor で読む */
export async function listAuditEvents(ctx: OrgContext, raw: unknown) {
  requirePermission(ctx, 'audit.view');
  const q = AuditQuery.parse(raw);
  const where = conditions(ctx, q);
  if (q.cursor) {
    const c = decodeCursor(q.cursor);
    where.push(
      sql`(${auditEvents.createdAt}, ${auditEvents.id}) < (${c.at}::timestamptz, ${c.id}::uuid)`,
    );
  }
  return inOrg(ctx, async (tx) => {
    const until = await readableUntil(tx, ctx);
    const rows = await tx
      .select({
        ...getTableColumns(auditEvents),
        at: exactTime(auditEvents.createdAt),
        byOperator,
      })
      .from(auditEvents)
      .where(and(...where, upTo(until)))
      .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
      .limit(q.limit + 1);
    const page = rows.slice(0, q.limit);
    const last = page[page.length - 1];
    return {
      events: await toViews(tx, ctx, page),
      nextCursor: rows.length > q.limit && last ? encodeCursor(last.at, last.id) : null,
      actors: await listActors(tx, ctx.orgId, until),
      categories: Object.entries(AUDIT_CATEGORIES)
        .filter(([key]) => key !== 'ai' || hasAi())
        .map(([key, c]) => ({ key, label: c.label })),
      readableUntil: until?.toISOString() ?? null,
    };
  });
}

/** CSV に書き出せる最大の行数。超えるときは期間などで絞ってもらう */
export const AUDIT_CSV_MAX_ROWS = 20_000;

const jst = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

/** 監査履歴の CSV（UTF-8、BOM 付き。Excel でそのまま開ける） */
export async function auditEventsCsv(ctx: OrgContext, raw: unknown): Promise<string> {
  requirePermission(ctx, 'audit.view');
  const q = AuditQuery.parse({ ...(raw as object), cursor: undefined, limit: 1 });
  const where = conditions(ctx, q);
  const rows = await inOrg(ctx, async (tx) => {
    const found = await tx
      .select({ ...getTableColumns(auditEvents), byOperator })
      .from(auditEvents)
      .where(and(...where, upTo(await readableUntil(tx, ctx))))
      .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
      .limit(AUDIT_CSV_MAX_ROWS + 1);
    if (found.length > AUDIT_CSV_MAX_ROWS)
      throw refusal(422, 'too_many_rows', { max: AUDIT_CSV_MAX_ROWS });
    return toViews(tx, ctx, found);
  });
  const header = [
    '日時（日本時間）',
    '担当者',
    'メールアドレス',
    '操作',
    '操作コード',
    '対象の種類',
    '対象ID',
    'サイト',
    '版',
    '詳細（JSON）',
  ];
  const lines = rows.map((r) =>
    [
      jst.format(new Date(r.createdAt)),
      r.byOperator ? '運営チーム' : (r.actorName ?? (r.actorUserId ? '' : 'システム（自動処理）')),
      r.actorEmail,
      r.label,
      r.action,
      r.targetType,
      r.targetId,
      r.siteName,
      r.revisionNumber,
      JSON.stringify(r.data),
    ]
      .map(csvCell)
      .join(','),
  );
  return `\uFEFF${[header.map(csvCell).join(','), ...lines].join('\r\n')}\r\n`;
}
