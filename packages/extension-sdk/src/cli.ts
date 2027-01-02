/**
 * voxigon-ext validate <manifest.json>：manifest を検証し、この版のプラットフォームと互換かを示す。
 */
import { readFileSync } from 'node:fs';
import { validateManifest } from './manifest';
import { EXTENSION_API_VERSION, isCompatibleEngine } from './version';

export function runCli(args: string[], out: (s: string) => void = console.log): number {
  const [cmd, file] = args;
  if (cmd !== 'validate' || !file) {
    out('使い方: voxigon-ext validate <manifest.json>');
    return 2;
  }
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    out(`読み込めませんでした: ${(err as Error).message}`);
    return 1;
  }
  const r = validateManifest(json);
  if (!r.ok) {
    out(`manifest に ${r.issues.length} 件の問題があります:`);
    for (const i of r.issues) out(`  - ${i.path || '(全体)'}: ${i.message}`);
    return 1;
  }
  const m = r.manifest;
  if (!isCompatibleEngine(m.engine)) {
    out(
      `engine「${m.engine}」は拡張 API ${EXTENSION_API_VERSION} と互換ではありません（提出すると断られます）`,
    );
    return 1;
  }
  out(`OK: ${m.id} ${m.version}（拡張 API ${EXTENSION_API_VERSION} と互換）`);
  out(`  権限: ${m.permissions.join(', ') || 'なし'}`);
  out(
    `  イベント: ${m.webhook?.events.join(', ') || 'なし'}、ブロック: ${m.blocks.map((b) => b.id).join(', ') || 'なし'}`,
  );
  return 0;
}

const isMain = (() => {
  try {
    return import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('cli.js');
  } catch {
    return false;
  }
})();
if (isMain) process.exitCode = runCli(process.argv.slice(2));
