import { applyOps, type EditOp, type SiteDocument } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { editFixtureDoc } from '../fixtures';
import type { InferenceProvider } from '../provider';
import { runEditP1 } from './edit';

/**
 * Parts of a site that came after the edit contract: the look of a section (`style`), pictures on 3D objects, and
 * headings with line breaks set by hand (T-122). A protected field covers them too, and a quoted heading is found
 * whether or not it is quoted with its break.
 */

type Loc = 'ja' | 'en' | 'ko';
const LANGS: Loc[] = ['ja', 'en', 'ko'];
const HOME = 'pg_home000001';
const PROD = 'pg_prod000001';
const HERO = 'sec_hero000001';
const FEAT = 'sec_feat000001';
const ASSET = '6f1f7a52-3c1b-4c0e-9f55-0a1b2c3d4e5f';
const OTHER = '0b7c2c1e-8a44-4b0f-8d3a-5f6e7d8c9b0a';
const picture = (assetId: string) => ({ assetId, version: 1 });
const frame = (assetId?: string) => ({
  id: 'obj_frame00001',
  source: { kind: 'catalog', key: 'frame' },
  position: [0, 0, 0],
  rotation: [0, 0, 0],
  scale: [1, 1, 1],
  ...(assetId ? { image: picture(assetId) } : {}),
});

async function run(doc: SiteDocument, instruction: string, page: string, ops: unknown[], loc: Loc) {
  let calls = 0;
  const provider: InferenceProvider = {
    driver: 'scripted',
    model: 'scripted',
    revision: null,
    simulated: true,
    async complete() {
      calls++;
      return {
        text: JSON.stringify({ status: 'ok', summary: 'ok', targets: [`page:${page}`], ops }),
        usage: { inputTokens: 1, outputTokens: 1 },
        usageConfirmed: true,
        latencyMs: 0,
        finishReason: 'stop',
      };
    },
  };
  try {
    const r = await runEditP1({
      provider,
      facts: [],
      doc,
      instruction,
      scope: [`page:${page}`],
      contentLocale: loc,
      responseLocale: loc,
      maxTokens: 1000,
      temperature: 0,
    });
    return { got: r.status as string, calls };
  } catch (err) {
    return { got: (err as { code?: string }).code ?? String(err), calls };
  }
}

const section = (sectionId: string, changes: Record<string, unknown>) => ({
  op: 'update_section',
  pageId: HOME,
  sectionId,
  changes,
});
const styled = () =>
  applyOps(editFixtureDoc(), [
    section(HERO, {
      style: { padTop: 80, background: { kind: 'image', asset: picture(ASSET), dim: 20 } },
    }),
    {
      op: 'update_scene',
      pageId: PROD,
      changes: {
        objects: [frame(ASSET)],
      },
    },
  ] as EditOp[]).document;

const REDESIGN: Record<Loc, (keep: string) => string> = {
  ja: (keep) => `${keep}以外を全部変えて`,
  en: (keep) => `Change everything except the ${keep}`,
  ko: (keep) => `${keep} 빼고 다 바꿔 주세요`,
};
const TEXT: Record<Loc, string> = { ja: '新しい朝', en: 'New morning', ko: '새로운 아침' };

describe('protected fields cover the look of a section', () => {
  const LAYOUT = { ja: 'レイアウト', en: 'layout', ko: '레이아웃' };
  const IMAGES = { ja: '画像', en: 'images', ko: '이미지' };
  const COLORS = { ja: '配色', en: 'colors', ko: '색상' };
  const words = (loc: Loc) => section(HERO, { props: { heading: TEXT[loc] } });
  const wrong = {
    room: section(HERO, { style: { padTop: 160 } }),
    columns: section(FEAT, { style: { columns: 2 } }),
    'picture behind the text': section(HERO, {
      style: { background: { kind: 'image', asset: picture(OTHER) } },
    }),
    'no picture any more': section(HERO, { style: { background: { kind: 'none' } } }),
    'a color of its own': section(FEAT, {
      style: { background: { kind: 'color', color: '#112233' } },
    }),
    'color of the text': section(FEAT, { style: { color: '#445566' } }),
  };
  type Wrong = keyof typeof wrong;
  const cases: [string, Record<Loc, string>, Wrong[]][] = [
    ['layout', LAYOUT, ['room', 'columns']],
    ['images', IMAGES, ['picture behind the text', 'no picture any more']],
    ['colors', COLORS, ['a color of its own', 'color of the text']],
  ];

  it.each(cases)('%s', async (_name, keep, outputs) => {
    for (const loc of LANGS) {
      const t = REDESIGN[loc](keep[loc]);
      expect(await run(styled(), t, HOME, [words(loc)], loc), t).toMatchObject({ got: 'applied' });
      for (const name of outputs)
        expect(
          (await run(styled(), t, HOME, [words(loc), wrong[name]], loc)).got,
          `${t} <- ${name}`,
        ).toBe('ai_out_of_scope');
    }
  });

  it('and the pictures on 3D objects', async () => {
    const scene = (changes: Record<string, unknown>) => ({
      op: 'update_scene',
      pageId: PROD,
      changes,
    });
    for (const loc of LANGS) {
      const t = REDESIGN[loc](IMAGES[loc]);
      const light = scene({ lighting: { intensity: 1.4 } });
      expect(await run(styled(), t, PROD, [light], loc), t).toMatchObject({ got: 'applied' });
      for (const objects of [[frame(OTHER)], [frame()], []])
        expect((await run(styled(), t, PROD, [light, scene({ objects })], loc)).got, t).toBe(
          'ai_out_of_scope',
        );
    }
  });
});

describe('a heading with a line break', () => {
  const broken: Record<Loc, [string, string]> = {
    ja: ['土と火の、\nうつわ。', '土と火の、うつわ。'],
    en: ['Clay and fire,\nmade by hand', 'Clay and fire, made by hand'],
    ko: ['흙과 불로\n빚은 그릇', '흙과 불로 빚은 그릇'],
  };
  const doc = (loc: Loc) =>
    applyOps(editFixtureDoc(), [section(FEAT, { props: { heading: broken[loc][0] } })] as EditOp[])
      .document;
  const ask: Record<Loc, (heading: string) => string> = {
    ja: (h) => `「${h}」の見出しを「${TEXT.ja}」に変えて`,
    en: (h) => `Change the heading "${h}" to "${TEXT.en}"`,
    ko: (h) => `"${h}" 제목을 "${TEXT.ko}"로 바꿔 줘`,
  };

  it('is found by its words, with or without the break', async () => {
    for (const loc of LANGS)
      for (const said of broken[loc]) {
        const t = ask[loc](said);
        const right = section(FEAT, { props: { heading: TEXT[loc] } });
        const wrong = section(HERO, { props: { heading: TEXT[loc] } });
        expect(await run(doc(loc), t, HOME, [right], loc), t).toEqual({ got: 'applied', calls: 1 });
        expect((await run(doc(loc), t, HOME, [wrong], loc)).got, t).toBe('ai_out_of_scope');
      }
  });
});
