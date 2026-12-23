import { describe, expect, it } from 'vitest';
import { validateManifest, validateSettings, type ExtensionManifestInput } from './manifest';
import { runCli } from './cli';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base: ExtensionManifestInput = {
  manifestVersion: 1,
  id: 'acme.business-calendar',
  name: '営業カレンダー',
  version: '1.0.0',
  description: '営業日と休業日を表示します',
  publisher: { name: 'Acme', url: 'https://acme.example' },
  engine: '^1.0.0',
  permissions: ['site.read', 'pages.embed'],
  webhook: { url: 'https://acme.example/hooks', events: ['site.published'] },
  blocks: [
    {
      id: 'calendar',
      name: '営業カレンダー',
      url: 'https://acme.example/blocks/calendar',
      settings: [
        { key: 'months', label: '表示する月数', type: 'number', min: 1, max: 6, default: 2 },
      ],
    },
  ],
};

describe('manifest', () => {
  it('正しい manifest を既定値つきで読む', () => {
    const r = validateManifest(base);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.manifest.blocks[0]!.height).toBe(320);
    expect(r.manifest.settings).toEqual([]);
  });

  it('問題を場所と理由つきで返す（権限の不足・形式・重複）', () => {
    const r = validateManifest({
      ...base,
      id: 'Calendar',
      version: '1.0',
      engine: 'latest',
      permissions: ['site.read'],
      webhook: { url: 'http://acme.example/hooks', events: ['form.submitted'] },
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    const paths = r.issues.map((i) => i.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        'id',
        'version',
        'engine',
        'webhook.url',
        'permissions',
        'webhook.events.0',
      ]),
    );
    expect(r.issues.find((i) => i.path === 'webhook.events.0')!.message).toContain('forms.read');
    expect(r.issues.find((i) => i.path === 'permissions')!.message).toContain('pages.embed');
  });

  it('ブロックの設定に secret は使えない（公開ページの枠の URL に入るため）', () => {
    const r = validateManifest({
      ...base,
      blocks: [
        {
          id: 'calendar',
          name: '営業カレンダー',
          url: 'https://acme.example/blocks/calendar',
          settings: [{ key: 'token', label: '鍵', type: 'secret' }],
        },
      ],
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues.map((i) => i.path)).toContain('blocks.0.settings.0.type');
  });

  it('開発中の http://localhost は通し、それ以外の http・認証情報つきの URL は断る', () => {
    expect(
      validateManifest({ ...base, webhook: { url: 'http://127.0.0.1:4020/hooks', events: [] } }).ok,
    ).toBe(true);
    expect(
      validateManifest({ ...base, webhook: { url: 'https://u:p@acme.example/h', events: [] } }).ok,
    ).toBe(false);
    expect(
      validateManifest({ ...base, publisher: { name: 'A', url: 'http://localhost' } }).ok,
    ).toBe(false);
  });

  it('設定の値を検証し、既定値を補う', () => {
    const fields = [
      { key: 'title', label: '見出し', type: 'text' as const, required: true, maxLength: 10 },
      { key: 'months', label: '月数', type: 'number' as const, min: 1, max: 6, default: 2 },
      {
        key: 'style',
        label: '表示',
        type: 'select' as const,
        options: [{ value: 'list', label: '一覧' }],
      },
      { key: 'show', label: '祝日', type: 'boolean' as const },
    ];
    expect(validateSettings(fields, { title: '営業日', show: 'on' })).toEqual({
      values: { title: '営業日', months: 2, show: true },
      errors: {},
    });
    const bad = validateSettings(fields, {
      title: 'とても長い見出しの文字列',
      months: '9',
      style: 'grid',
    });
    expect(Object.keys(bad.errors).sort()).toEqual(['months', 'style', 'title']);
    expect(validateSettings(fields, {}).errors.title).toBe('見出しを入力してください');
  });

  it('CLI の validate は問題と非互換を終了コード1で知らせる', () => {
    const dir = mkdtempSync(join(tmpdir(), 'voxigon-ext-'));
    const ok = join(dir, 'ok.json');
    const ng = join(dir, 'ng.json');
    const v2 = join(dir, 'v2.json');
    writeFileSync(ok, JSON.stringify(base));
    writeFileSync(ng, JSON.stringify({ ...base, version: 'x' }));
    writeFileSync(v2, JSON.stringify({ ...base, engine: '^2.0.0' }));
    const lines: string[] = [];
    expect(runCli(['validate', ok], (s) => lines.push(s))).toBe(0);
    expect(lines[0]).toContain('OK: acme.business-calendar 1.0.0');
    expect(runCli(['validate', ng], (s) => lines.push(s))).toBe(1);
    expect(runCli(['validate', v2], (s) => lines.push(s))).toBe(1);
    expect(lines.at(-1)).toContain('互換ではありません');
    expect(runCli([], () => undefined)).toBe(2);
  });
});
