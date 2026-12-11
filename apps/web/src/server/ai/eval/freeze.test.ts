import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateDocument } from '@mirai/site-schema';
import { FIXTURES } from './fixtures-i18n';
import {
  currentFreeze,
  EVAL_DOCS_DIR,
  fixturesHash,
  freezeFileOf,
  recordedFreeze,
  REPO_ROOT,
  retiredFreezes,
} from './freeze';
import { RUBRIC_V1_VERSION, RUBRIC_V2_VERSION } from './rubric';
import { datasetHash } from './suite';
import { HELDOUT_DRAFTS, HELDOUT_EDITS, HELDOUT_VERSION } from './set-heldout';
import { DEV_DRAFTS, DEV_EDITS } from './set-dev';
import { ACCEPTANCE_SUITE, HELDOUT_SUITES, resolveSet } from './suites';

const acc = ACCEPTANCE_SUITE;

describe('保留の課題の集合（R03 の判定の集合と退役した集合）', () => {
  it('R03 の判定に使う集合はちょうど 1 つ。--suite heldout はその集合、退役した heldout-2026-12-09.1 は判定に使えない', () => {
    expect(HELDOUT_SUITES.filter((s) => s.status === 'acceptance')).toHaveLength(1);
    expect(acc.version).toBe('heldout-2026-12-10.1');
    expect(acc.eligibleForR03).toBe(true);
    expect(resolveSet('heldout')).toMatchObject({ version: acc.version, eligibleForR03: true });
    const retired = resolveSet(HELDOUT_VERSION);
    expect(retired).toMatchObject({ version: 'heldout-2026-12-09.1', eligibleForR03: false });
    expect(retired.note).toMatch(/F22/);
    expect(retired.drafts).toBe(HELDOUT_DRAFTS); // 診断のために同じ課題で再現できる
    expect(retired.edits).toBe(HELDOUT_EDITS);
    expect(resolveSet('dev').eligibleForR03).toBe(false);
    expect(() => resolveSet('heldout-2026-01-01.1')).toThrow(/--suite/);
  });
});

describe('凍結（R03 の判定の集合 heldout-2026-12-10.1）', () => {
  it('課題・事業情報・固定のサイト・判定・採点の規則・変えてよい値の表・比較の決まりが凍結の記録と一致する（変えたら版を上げて記録し直す）', () => {
    const file = freezeFileOf(acc);
    expect(
      existsSync(file),
      `${path.relative(REPO_ROOT, file)} がない（pnpm ai:eval --write-freeze）`,
    ).toBe(true);
    const rec = recordedFreeze(file);
    expect({ ...currentFreeze(acc) }).toEqual({
      ...rec,
      frozenAt: undefined,
      note: undefined,
      supersedes: undefined,
      provenance: undefined,
      frozenBeforeCandidateEvaluation: undefined,
    });
    expect(rec).toMatchObject({ eligibleForR03: true, frozenBeforeCandidateEvaluation: true });
    expect(rec.supersedes).toMatchObject({ heldoutVersion: HELDOUT_VERSION });
  });

  it('事業情報もハッシュに含める（退役した集合の記録は関数のまま JSON にしていたため含まれていなかった）', () => {
    expect(fixturesHash(acc.fixtures)).not.toBe(fixturesHash(acc.fixtures, true));
    const rec = recordedFreeze(freezeFileOf(acc));
    expect(rec.fixturesSha256).toBe(fixturesHash(acc.fixtures));
  });

  it('R03 の最低条件：初稿 10 件以上・部分編集 10 件以上、3言語・3系統・素材なし・事実の不足・言語の編集・日本語の画面で韓国語を直す編集を含む', () => {
    expect(acc.drafts.length).toBeGreaterThanOrEqual(10);
    expect(acc.edits.length).toBeGreaterThanOrEqual(10);
    expect(new Set(acc.drafts.map((d) => d.lang))).toEqual(new Set(['ja', 'en', 'ko']));
    expect(new Set(acc.drafts.map((d) => d.family).filter(Boolean))).toEqual(
      new Set(['product_turntable', 'scroll_explainer', 'spatial_exhibit']),
    );
    const tags = new Set(acc.drafts.flatMap((d) => d.tags));
    for (const t of ['missing_assets', 'incomplete_facts', 'cross_lang_brief', 'unverified_claims'])
      expect(tags.has(t), t).toBe(true);
    expect(new Set(acc.edits.map((e) => e.contentLocale))).toEqual(new Set(['ja', 'en', 'ko']));
    expect(acc.edits.some((e) => e.tags.includes('ja_ui_ko_content'))).toBe(true);
    for (const e of acc.edits) {
      expect(e.split, e.id).toBe('heldout');
      expect(acc.fixtures, e.id).toContain(e.fixture);
    }
    for (const d of acc.drafts) expect(d.split, d.id).toBe('heldout');
  });

  it('判定の集合の課題は、開発用・退役した保留と ID・依頼文が重ならず、固定のサイトも開発用と別', () => {
    const others = [...DEV_DRAFTS, ...DEV_EDITS, ...HELDOUT_DRAFTS, ...HELDOUT_EDITS];
    const ids = new Set(others.map((c) => c.id));
    const texts = new Set(others.map((c) => ('brief' in c ? c.brief : c.instruction)));
    for (const c of [...acc.drafts, ...acc.edits]) {
      expect(ids.has(c.id), c.id).toBe(false);
      expect(texts.has('brief' in c ? c.brief : c.instruction), c.id).toBe(false);
    }
    const devFixtures = new Set([...DEV_EDITS, ...HELDOUT_EDITS].map((e) => e.fixture));
    for (const f of acc.fixtures) expect(devFixtures.has(f), f).toBe(false);
  });

  it('判定の集合の依頼文・固定のサイトの文は、実装（プロンプト・設計の知見・模擬の規則・試験）のソースに現れない', () => {
    const quoted = (s: string) =>
      [...s.matchAll(/[「“"]([^」”"]{6,})[」”"]/g)]
        .map((m) => m[1]!)
        .filter((x) => !/^\s*$/.test(x));
    const needles = new Set<string>();
    for (const d of acc.drafts) {
      needles.add(d.brief);
      for (const q of quoted(d.brief)) needles.add(q);
    }
    for (const e of acc.edits) {
      needles.add(e.instruction);
      for (const q of quoted(e.instruction)) needles.add(q);
    }
    const root = path.join(REPO_ROOT, 'apps/web/src');
    const allowed =
      /[/\\]ai[/\\]eval[/\\](set-heldout-2|fixtures-heldout-2|heldout-2\.test|rubric-scope)\.ts$/;
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const d of readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, d.name);
        if (d.isDirectory()) walk(p);
        else if (/\.(ts|tsx|md|json)$/.test(d.name) && !allowed.test(p)) files.push(p);
      }
    };
    walk(root);
    walk(path.join(REPO_ROOT, 'apps/web/e2e'));
    const hits: string[] = [];
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      for (const n of needles)
        if (text.includes(n)) hits.push(`${path.relative(REPO_ROOT, f)}: ${n.slice(0, 30)}`);
    }
    expect(hits).toEqual([]);
  });
});

describe('退役した保留の課題 heldout-2026-12-09.1（診断のために再現できる）', () => {
  it('凍結の記録（v1・v2）は残し、課題・事業情報・固定のサイトは記録のまま（採点の規則・比較の決まりは後の版）', () => {
    const recs = retiredFreezes();
    expect(recs.map((r) => path.basename(r.file))).toEqual([
      'heldout-freeze.json',
      'heldout-freeze-v2.json',
    ]);
    expect(recs.map((r) => r.record.rubricVersion)).toEqual([RUBRIC_V1_VERSION, RUBRIC_V2_VERSION]);
    for (const { suite, record } of recs) {
      expect(record.heldoutVersion).toBe(HELDOUT_VERSION);
      // 課題の集合のハッシュは採点の版の名前を含む：記録の版の名前で今の課題から計算すると一致する
      expect(datasetHash(suite.drafts, suite.edits, record.rubricVersion)).toBe(
        record.datasetSha256,
      );
      expect(fixturesHash(suite.fixtures, true)).toBe(record.fixturesSha256);
      const now = currentFreeze(suite);
      expect(now.counts).toEqual(record.counts);
      expect(now.coverage).toEqual(record.coverage);
      if (record.casesSha256) expect(now.casesSha256).toBe(record.casesSha256);
    }
    // 退役した集合の記録のファイルは EVAL_DOCS_DIR に残っている（書き換えない）
    for (const { file } of recs) expect(path.dirname(file)).toBe(EVAL_DOCS_DIR);
  });
});

describe('固定のサイト', () => {
  it('部分編集の固定のサイトはすべて設計スキーマに合い、訳はすべて確認済みで原文の目印つき', () => {
    for (const [k, fx] of Object.entries(FIXTURES)) {
      const doc = fx.doc();
      expect(validateDocument(doc).ok, k).toBe(true);
      expect(Object.keys(doc.translations ?? {}).length, k).toBeGreaterThan(0);
      for (const entries of Object.values(doc.translations ?? {}))
        for (const e of Object.values(entries ?? {})) expect(e.s, k).toBe('approved');
    }
  });
});
