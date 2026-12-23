import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  assertValidFolder,
  assertValidKey,
  type ListedObject,
  type ObjectHead,
  type ObjectStorage,
  type StoredObject,
} from './types';

const META = '.__meta.json';

/** 開発・テスト用のファイルシステム保存。ステージング・本番では設定検査で拒否される。 */
export class LocalStorage implements ObjectStorage {
  readonly driver = 'local' as const;
  private readonly root: string;

  constructor(rootDir: string) {
    this.root = path.resolve(rootDir);
  }

  private paths(key: string) {
    assertValidKey(key);
    const file = path.join(this.root, key);
    if (!file.startsWith(this.root + path.sep)) throw new Error('保存先の外を指すキーです');
    return { file, meta: `${file}${META}` };
  }

  async put(key: string, body: Buffer | Uint8Array, contentType: string): Promise<void> {
    const { file, meta } = this.paths(key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, body);
    await writeFile(meta, JSON.stringify({ contentType }));
  }

  async get(key: string): Promise<StoredObject | null> {
    const { file, meta } = this.paths(key);
    try {
      const [body, metaRaw] = await Promise.all([readFile(file), readFile(meta, 'utf8')]);
      const { contentType } = JSON.parse(metaRaw) as { contentType: string };
      return { body, contentType, size: body.length };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }

  async head(key: string): Promise<ObjectHead | null> {
    const { file, meta } = this.paths(key);
    try {
      const [s, metaRaw] = await Promise.all([stat(file), readFile(meta, 'utf8')]);
      const { contentType } = JSON.parse(metaRaw) as { contentType: string };
      return { contentType, size: s.size };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }

  async delete(key: string): Promise<void> {
    const { file, meta } = this.paths(key);
    await rm(file, { force: true });
    await rm(meta, { force: true });
  }

  async list(folder: string): Promise<ListedObject[]> {
    assertValidFolder(folder);
    const { file: dir } = this.paths(folder);
    const names = await readdir(dir, { recursive: true, withFileTypes: true }).catch(
      (err: NodeJS.ErrnoException) => {
        if (err.code === 'ENOENT') return [];
        throw err;
      },
    );
    return Promise.all(
      names
        .filter((f) => f.isFile() && !f.name.endsWith(META))
        .map(async (f) => {
          const file = path.join(f.parentPath, f.name);
          const key = path.relative(this.root, file).split(path.sep).join('/');
          return { key, at: (await stat(file)).mtime };
        }),
    );
  }

  async check(): Promise<void> {
    await mkdir(this.root, { recursive: true });
    const key = `system/health/${process.pid}-${Date.now()}`;
    await this.put(key, Buffer.from('ok'), 'text/plain');
    const got = await this.get(key);
    await this.delete(key);
    if (got?.body.toString() !== 'ok') throw new Error('ローカル保存の読み書き確認に失敗しました');
  }
}
