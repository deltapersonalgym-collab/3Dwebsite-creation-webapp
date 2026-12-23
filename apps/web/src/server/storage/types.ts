import type { StorageHistory } from './history';

export interface StoredObject {
  body: Buffer;
  contentType: string;
  size: number;
}

export interface ObjectHead {
  contentType: string;
  size: number;
}

export interface ListedObject {
  key: string;
  /** When it was written */
  at: Date;
}

/**
 * オブジェクトストレージの共通インターフェース。
 * キーは「org/<組織ID>/...」「published/<スナップショットID>/...」のように用途と所有者を先頭に置く。
 */
export interface ObjectStorage {
  readonly driver: 'local' | 's3';
  put(key: string, body: Buffer | Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<StoredObject | null>;
  head(key: string): Promise<ObjectHead | null>;
  delete(key: string): Promise<void>;
  /** The files in a folder and below. Its name ends with a slash */
  list(folder: string): Promise<ListedObject[]>;
  /** 稼働確認：書き込み・読み出し・削除ができること。 */
  check(): Promise<void>;
  /** Files that were deleted or replaced. Missing: the driver cannot bring them back */
  readonly history?: StorageHistory;
}

const KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._\-/]*$/;

export function assertValidKey(key: string): void {
  if (!KEY_PATTERN.test(key) || key.includes('..') || key.includes('//') || key.length > 900) {
    throw new Error(`不正なストレージキーです: ${JSON.stringify(key)}`);
  }
}

/** Without the slash at the end, `org/1` would take in the files of `org/12` */
export function assertValidFolder(folder: string): void {
  assertValidKey(folder);
  if (!folder.endsWith('/'))
    throw new Error(`不正なストレージのフォルダーです: ${JSON.stringify(folder)}`);
}
