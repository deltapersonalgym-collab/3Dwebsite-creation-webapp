/**
 * プラットフォームから拡張のサーバーへ送るイベント。本文は JSON で、署名（X-Voxigon-Signature）付き。
 * 同じイベントの再送は同じ id（Idempotency-Key と同じ値）で届くので、id で重複を除く。
 */
import type { ExtensionPermission, SettingValues } from './manifest';

export interface EventBase<T extends string, D> {
  /** イベントの識別子（再送でも同じ） */
  id: string;
  type: T;
  /** ISO 8601 */
  createdAt: string;
  /** 送ったプラットフォームの拡張 API の版 */
  apiVersion: string;
  extensionId: string;
  installationId: string;
  siteId: string;
  data: D;
}

export interface InstallationData {
  version: string;
  permissions: ExtensionPermission[];
  /** 導入の設定（secret の項目は含まない。API の GET /installation で受け取る） */
  settings: SettingValues;
  status: 'active' | 'disabled';
}

export type InstallationCreatedEvent = EventBase<'installation.created', InstallationData>;
/** 版・権限・設定が変わった（前の版へ戻したときも） */
export type InstallationUpdatedEvent = EventBase<
  'installation.updated',
  InstallationData & { previousVersion: string | null }
>;
export type InstallationDisabledEvent = EventBase<'installation.disabled', InstallationData>;
export type InstallationEnabledEvent = EventBase<'installation.enabled', InstallationData>;
/** 削除された。以後アクセスの鍵は使えず、保存した顧客のデータは消す */
export type InstallationDeletedEvent = EventBase<'installation.deleted', Record<string, never>>;

export interface PublishedPage {
  path: string;
  title: string;
  url: string;
}
export type SitePublishedEvent = EventBase<
  'site.published',
  {
    publicationId: string;
    number: number;
    url: string;
    publishedAt: string;
    pages: PublishedPage[];
  }
>;

export interface FormField {
  name: string;
  label: string;
  value: string;
}
export type FormSubmittedEvent = EventBase<
  'form.submitted',
  {
    submissionId: string;
    /** フォームのセクションの ID と見出し */
    formId: string;
    formHeading: string;
    purpose: string;
    pagePath: string;
    fields: FormField[];
    submittedAt: string;
  }
>;

export type ExtensionEvent =
  | InstallationCreatedEvent
  | InstallationUpdatedEvent
  | InstallationDisabledEvent
  | InstallationEnabledEvent
  | InstallationDeletedEvent
  | SitePublishedEvent
  | FormSubmittedEvent;
export type ExtensionEventType = ExtensionEvent['type'];
