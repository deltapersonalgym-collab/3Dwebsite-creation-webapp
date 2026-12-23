/**
 * manifest を JSON で出す：pnpm --filter @voxigon/sample-extension manifest -- --public-url https://cal.example.com [--version 1.0.0]
 * 出力を開発者の画面（組織の「拡張の開発」）に貼り付けて登録・提出する。
 */
import { validateManifest } from '@voxigon/extension-sdk';
import { buildManifest } from './manifest';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const manifest = buildManifest({
  publicUrl: arg('public-url') ?? process.env.PUBLIC_URL ?? 'http://127.0.0.1:4020',
  version: arg('version'),
  extensionId: arg('id'),
});
const r = validateManifest(manifest);
if (!r.ok) {
  for (const i of r.issues) console.error(`${i.path || '(全体)'}: ${i.message}`);
  process.exit(1);
}
console.log(JSON.stringify(manifest, null, 2));
