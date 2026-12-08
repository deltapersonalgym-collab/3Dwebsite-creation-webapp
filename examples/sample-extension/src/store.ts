/**
 * 導入ごとの状態の保存先。サンプルなのでメモリに持ち、DATA_FILE を指定したときだけファイルに書く。
 * 本番の拡張では自社のデータベースを使い、installation.deleted を受けたら顧客のデータを消す。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export interface InstallationState {
  installationId: string;
  siteId: string;
  version: string | null;
  status: 'active' | 'disabled';
  permissions: string[];
  /** 公開されたときに API で読んだ内容 */
  siteName: string | null;
  publishedUrl: string | null;
  publishedPages: number;
  lastPublishedAt: string | null;
  /** 事業情報の営業時間（facts.read があるときだけ） */
  hours: string | null;
  /** 受け取ったイベントの数（同じイベントの再送は数えない） */
  events: number;
}

interface Data {
  installations: Record<string, InstallationState>;
  /** 処理済みのイベントの id（再送の重複を除く。古いものから捨てる） */
  seen: string[];
}

const MAX_SEEN = 5000;

export class Store {
  private data: Data = { installations: {}, seen: [] };

  constructor(private readonly file?: string) {
    if (file && existsSync(file)) this.data = JSON.parse(readFileSync(file, 'utf8')) as Data;
  }

  private save() {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify(this.data, null, 2));
  }

  hasSeen(eventId: string) {
    return this.data.seen.includes(eventId);
  }

  markSeen(eventId: string) {
    this.data.seen.push(eventId);
    if (this.data.seen.length > MAX_SEEN)
      this.data.seen.splice(0, this.data.seen.length - MAX_SEEN);
    this.save();
  }

  get(installationId: string): InstallationState | undefined {
    return this.data.installations[installationId];
  }

  upsert(installationId: string, siteId: string, patch: Partial<InstallationState>) {
    const cur: InstallationState = this.data.installations[installationId] ?? {
      installationId,
      siteId,
      version: null,
      status: 'active',
      permissions: [],
      siteName: null,
      publishedUrl: null,
      publishedPages: 0,
      lastPublishedAt: null,
      hours: null,
      events: 0,
    };
    const next = { ...cur, ...patch };
    this.data.installations[installationId] = next;
    this.save();
    return next;
  }

  /** 削除の知らせを受けたら、その導入のデータを消す */
  remove(installationId: string) {
    delete this.data.installations[installationId];
    this.save();
  }

  all(): InstallationState[] {
    return Object.values(this.data.installations);
  }
}
