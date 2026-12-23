import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { SCENE_PARTS, type ScenePart } from './scene-files';

const File = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._\-/]*$/);

/** scripts/build-site-runtime.mjs が出力する公開版の実行ファイル一覧 */
const RuntimeManifest = z.object({
  version: z.literal(1),
  three: z.string(),
  script: z.string(),
  /** What the script needs before it runs. Without these names the browser finds the files by itself, only later */
  imports: z.array(File).default([]),
  /** The same for the parts of the 3D that are loaded when it starts */
  parts: z.partialRecord(z.enum(SCENE_PARTS), z.array(File)).default({}),
  styles: z.array(z.string()).min(1),
  vendorBase: z.string(),
  files: z
    .array(
      z.object({
        path: File,
        contentType: z.string(),
        size: z.number().int().nonnegative(),
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
      }),
    )
    .min(1),
});
export type RuntimeManifest = z.infer<typeof RuntimeManifest>;

/** Where a published page finds these files */
export interface RuntimeUrls {
  script: string;
  styles: string[];
  vendorBase: string;
  imports?: string[];
  parts?: Partial<Record<ScenePart, string[]>>;
}

export function runtimeUrls(manifest: RuntimeManifest): RuntimeUrls {
  const url = (file: string) => `/_m/r/${file}`;
  return {
    script: url(manifest.script),
    styles: manifest.styles.map(url),
    vendorBase: url(manifest.vendorBase),
    imports: manifest.imports.map(url),
    parts: Object.fromEntries(
      Object.entries(manifest.parts).map(([part, files]) => [part, files.map(url)]),
    ),
  };
}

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
