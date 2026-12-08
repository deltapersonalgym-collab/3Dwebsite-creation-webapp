import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

/** scripts/build-site-runtime.mjs が出力する公開版の実行ファイル一覧 */
const RuntimeManifest = z.object({
  version: z.literal(1),
  three: z.string(),
  script: z.string(),
  styles: z.array(z.string()).min(1),
  vendorBase: z.string(),
  files: z
    .array(
      z.object({
        path: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._\-/]*$/),
        contentType: z.string(),
        size: z.number().int().nonnegative(),
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
      }),
    )
    .min(1),
});
export type RuntimeManifest = z.infer<typeof RuntimeManifest>;

export interface RuntimeBundle {
  dir: string;
  manifest: RuntimeManifest;
  read(file: string): Promise<Buffer>;
}

export class RuntimeMissingError extends Error {
  constructor(dir: string, cause: unknown) {
    super(
      `公開版の実行ファイルが見つかりません（${dir}）。pnpm build で dist/site-runtime を作成してください`,
      { cause },
    );
    this.name = 'RuntimeMissingError';
  }
}

/** 実行ファイル一覧を読み込む。一覧にないファイルは読まない */
export async function loadRuntimeBundle(dirRaw: string): Promise<RuntimeBundle> {
  const dir = path.resolve(/*turbopackIgnore: true*/ process.cwd(), dirRaw);
  let manifest: RuntimeManifest;
  try {
    manifest = RuntimeManifest.parse(
      JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8')),
    );
  } catch (err) {
    throw new RuntimeMissingError(dir, err);
  }
  const known = new Set(manifest.files.map((f) => f.path));
  return {
    dir,
    manifest,
    read: async (file) => {
      if (!known.has(file)) throw new Error(`実行ファイルの一覧にありません: ${file}`);
      return readFile(path.join(dir, file));
    },
  };
}
