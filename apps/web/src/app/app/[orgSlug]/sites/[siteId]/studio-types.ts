import type { SettingField } from '@voxigon/extension-sdk';
import type { Change, EditOp, SiteDocument } from '@mirai/site-schema';

export interface RevisionMeta {
  id: string;
  number: number;
  source:
    | 'create'
    | 'manual'
    | 'ai'
    | 'restore'
    | 'undo'
    | 'import'
    | 'migration'
    | 'fact_sync'
    | 'insight';
  summary: string;
  createdAt: string;
  undoable: boolean;
  undone: boolean;
  undoOfRevisionId: string | null;
  restoredFromRevisionId: string | null;
}

export interface DraftPayload {
  site: { id: string; name: string };
  revision: { id: string; number: number };
  document: SiteDocument;
  migratedFrom: number | null;
}

export interface EditResponse {
  revision: { id: string; number: number };
  document: SiteDocument;
  changes: Change[];
  changed: boolean;
  rebased?: boolean;
}

export type Commit = (ops: EditOp[], summary?: string) => Promise<boolean>;

export const SOURCE_LABELS: Record<RevisionMeta['source'], string> = {
  create: '作成',
  manual: '編集',
  ai: 'AI編集',
  restore: '復元',
  undo: '取り消し',
  import: '取り込み',
  migration: '移行',
  fact_sync: '事業情報の反映',
  insight: '改善案',
};

/** サイトに導入した拡張のブロック（スタジオの「拡張のブロックを追加」・設定の編集に使う） */
export interface StudioExtension {
  /** 拡張の id（manifest の id） */
  extensionId: string;
  name: string;
  effective: 'active' | 'disabled' | 'suspended';
  blocks: { id: string; name: string; settings: SettingField[]; height: number }[];
}
