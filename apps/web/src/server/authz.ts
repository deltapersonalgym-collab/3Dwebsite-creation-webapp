import type { MemberRole } from './db/schema';

/**
 * 権限。読み書き・検索・共有・非同期処理で同じ判定を使う。
 * 公開の承認（M09）：編集者が承認を依頼し（site.edit）、承認者が承認・差し戻し（site.approve）、
 * 公開担当が承認された版を公開する（site.publish）。
 */
export const PERMISSIONS = [
  'org.view',
  'org.manage',
  'members.manage',
  'site.view',
  'site.create',
  'site.edit',
  'site.approve',
  'site.publish',
  'facts.verify',
  'asset.upload',
  /** フォームの受信内容（個人情報を含む）を見る */
  'forms.view',
  /** フォームの通知先・CRM 連携・資料の設定 */
  'forms.manage',
  /** 閲覧の集計の方式、検索データ（Search Console）の接続 */
  'analytics.manage',
  /** サイトへの拡張の導入・更新・前の版へ戻す・無効化・削除（M07） */
  'extensions.manage',
  /** 拡張の開発者として登録・版の提出・秘密鍵の作り直し（M07） */
  'extensions.develop',
  /** 請求書の一覧・金額・ダウンロードのリンクの閲覧（D-14。所有者・管理者だけ） */
  'billing.view',
  'billing.manage',
  /** サイトのブランド（色・書体・ロゴ・アイコン）の固定と解除（M09） */
  'brand.manage',
  /** 組織の監査履歴の閲覧と書き出し（M09） */
  'audit.view',
  /** 組織のデータの書き出し（M09） */
  'org.export',
  /** 組織の削除の申請と取り消し（M09。所有者だけ） */
  'org.delete',
  /** Whether members need two-factor login (owners only) */
  'org.security',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ALL = new Set<Permission>(PERMISSIONS);
const VIEW: Permission[] = ['org.view', 'site.view'];

export const ROLE_PERMISSIONS: Record<MemberRole, ReadonlySet<Permission>> = {
  owner: ALL,
  admin: new Set(
    PERMISSIONS.filter((p) => p !== 'billing.manage' && p !== 'org.delete' && p !== 'org.security'),
  ),
  editor: new Set<Permission>([...VIEW, 'site.create', 'site.edit', 'asset.upload', 'forms.view']),
  approver: new Set<Permission>([...VIEW, 'site.approve', 'facts.verify']),
  publisher: new Set<Permission>([...VIEW, 'site.publish']),
  viewer: new Set<Permission>(VIEW),
};

export const ROLE_LABELS: Record<MemberRole, string> = {
  owner: '所有者',
  admin: '管理者',
  editor: '編集者',
  approver: '承認者',
  publisher: '公開担当',
  viewer: '閲覧のみ',
};

export function can(role: MemberRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].has(permission);
}
