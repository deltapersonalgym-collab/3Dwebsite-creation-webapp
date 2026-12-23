import { applyOps, type EditOp, type SiteDocument } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { editFixtureDoc } from '../fixtures';
import type { InferenceProvider } from '../provider';
import { runEditP1 } from './edit';

/**
 * Parts of a site that came after the edit contract: the look of a section (`style`), pictures on 3D objects, and
 * headings with line breaks set by hand (T-122). A protected field covers them too, and a quoted heading is found
 * whether or not it is quoted with its break. field-places.test.ts checks the table of the places against the schema.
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

describe('P1-C-009: every place of a field is protected', () => {
  const DARK = '#112233';
  const scene = (changes: Record<string, unknown>) => ({
    op: 'update_scene',
    pageId: PROD,
    changes,
  });
  const light = scene({ lighting: { intensity: 1.4 } });
  const object = (id: string, more: Record<string, unknown> = {}) => ({
    ...frame(),
    id,
    ...more,
  });
  /** Colors, layout and short texts in all the places that the first version of the contract didn't know */
  const site = () =>
    applyOps(editFixtureDoc(), [
      section(FEAT, { style: { background: { kind: 'color', color: DARK }, color: '#445566' } }),
      section(HERO, {
        props: {
          eyebrow: 'OLD',
          overlays: [
            { id: 'ovl_first00001', text: 'OLD', tone: 'note', box: { x: 5, y: 5, w: 20 } },
          ],
        },
      }),
      scene({
        objects: [object('obj_plain00001', { material: { kind: 'matte', color: DARK } })],
        stage: { backdrop: 'spot', glow: DARK },
      }),
    ] as EditOp[]).document;

  const accepts = async (t: string, page: string, ops: unknown[], loc: Loc) =>
    expect(await run(site(), t, page, ops, loc), t).toEqual({ got: 'applied', calls: 1 });
  const rejects = async (
    t: string,
    page: string,
    ops: unknown[],
    outputs: Record<string, unknown[]>,
    loc: Loc,
  ) => {
    for (const [name, wrong] of Object.entries(outputs)) {
      expect((await run(site(), t, page, wrong, loc)).got, `${t} <- ${name}`).toBe(
        'ai_out_of_scope',
      );
      // Also next to a change that is right
      expect((await run(site(), t, page, [...ops, ...wrong], loc)).got, `${t} <- ${name}`).toBe(
        'ai_out_of_scope',
      );
    }
  };

  const objects = (...list: unknown[]) => [scene({ objects: list })];
  const plain = object('obj_plain00001', { material: { kind: 'matte', color: DARK } });
  const PICTURES = {
    'a picture on an object': objects({ ...plain, image: picture(OTHER) }),
    'a new object with a picture': objects(
      plain,
      object('obj_new0000001', { image: picture(OTHER) }),
    ),
    'a picture instead of the 3D scene': [scene({ fallbackImage: picture(OTHER) })],
  };
  it.each([
    ['ja', '画像は追加しないで、3Dを編集して'],
    ['ja', '画像は変えないで、3Dを編集して'],
    ['en', "Don't add images, update the 3D scene"],
    ['en', 'Keep the images as they are and update the 3D scene'],
    ['ko', '이미지는 추가하지 말고 3D를 수정해 주세요'],
    ['ko', '이미지는 그대로 두고 3D를 수정해 주세요'],
  ] as const)('%s: "%s" adds no picture to the 3D scene', async (loc, t) => {
    await accepts(t, PROD, [light], loc);
    await accepts(t, PROD, objects(plain, object('obj_new0000001')), loc);
    await rejects(t, PROD, [light], PICTURES, loc);
  });

  const REST = (keep: Record<Loc, string>) =>
    LANGS.map((loc) => [loc, REDESIGN[loc](keep[loc])] as const);
  const remove = (sectionId: string) => ({ op: 'remove_section', pageId: HOME, sectionId });
  const hide = (sectionId: string, device: string) => ({
    op: 'set_section_layout',
    pageId: HOME,
    sectionId,
    device,
    layout: { hidden: true },
  });
  const heading = (loc: Loc) => section(FEAT, { props: { heading: TEXT[loc] } });

  it.each(REST({ ja: '配色', en: 'colors', ko: '색상' }))(
    '%s: "%s" keeps a section that has colors of its own',
    async (loc, t) => {
      await accepts(t, HOME, [heading(loc)], loc);
      await rejects(
        t,
        HOME,
        [heading(loc)],
        {
          'the section is gone': [remove(FEAT)],
          'hidden on phones': [hide(FEAT, 'mobile')],
          'hidden on desktop': [hide(FEAT, 'desktop')],
          'another background': [
            section(FEAT, { style: { background: { kind: 'color', color: '#445566' } } }),
          ],
          'no background': [section(FEAT, { style: { background: { kind: 'none' } } })],
        },
        loc,
      );
    },
  );

  it.each([
    ...REST({ ja: '配色', en: 'colors', ko: '색상' }),
    ['ja', '色は変えないで、3Dを編集して'],
    ['en', "Don't change the colors, update the 3D scene"],
    ['ko', '색은 바꾸지 말고 3D를 수정해 주세요'],
  ] as const)('%s: "%s" keeps the colors of the 3D scene', async (loc, t) => {
    await accepts(t, PROD, [light], loc);
    await rejects(
      t,
      PROD,
      [light],
      {
        'another background': [scene({ background: { color: DARK } })],
        'another glow': [scene({ stage: { glow: '#445566' } })],
        'another object color': objects({
          ...plain,
          material: { kind: 'matte', color: '#445566' },
        }),
      },
      loc,
    );
  });

  it.each(REST({ ja: 'レイアウト', en: 'layout', ko: '레이아웃' }))(
    '%s: "%s" keeps where the 3D scene and the texts on the picture stand',
    async (loc, t) => {
      await accepts(t, PROD, [light], loc);
      await rejects(
        t,
        PROD,
        [light],
        { 'the 3D as a banner': [scene({ display: { desktop: 'banner' } })] },
        loc,
      );
      const moved = {
        op: 'set_overlay_box',
        pageId: HOME,
        sectionId: HERO,
        overlayId: 'ovl_first00001',
        device: 'desktop',
        box: { x: 60, y: 60, w: 20 },
      };
      await rejects(t, HOME, [heading(loc)], { 'a text on the picture moves': [moved] }, loc);
    },
  );

  it('what is asked for by name goes with what it holds, but a section with colors of its own is asked about', async () => {
    const asked = { got: 'needs_input', calls: 0 };
    for (const [loc, t] of [
      ['ja', '3Dを削除して。配色は変えないで'],
      ['ja', 'レイアウトは変えないで、3Dを削除して'],
      ['en', 'Keep the colors and remove the 3D scene'],
      ['ko', '색상은 그대로 두고 3D를 삭제해 주세요'],
    ] as const)
      await accepts(t, PROD, [{ op: 'set_scene', pageId: PROD, scene: null }], loc);
    for (const [loc, t] of [
      ['ja', '画像は変えないで、特長の部品を削除して'],
      ['en', 'Keep the images and remove the features section'],
      ['ko', '이미지는 그대로 두고 특징 섹션을 삭제해 주세요'],
    ] as const)
      await accepts(t, HOME, [remove(FEAT)], loc);
    for (const [loc, t, op] of [
      ['ja', '配色は変えないで、特長の部品を削除して', remove(FEAT)],
      ['ja', '配色は変えないで、特長の部品を隠して', hide(FEAT, 'desktop')],
      ['en', 'Keep the colors and remove the features section', remove(FEAT)],
      ['en', 'Keep the colors and hide the features section', hide(FEAT, 'desktop')],
      ['ko', '색상은 그대로 두고 특징 섹션을 삭제해 주세요', remove(FEAT)],
    ] as const)
      expect(await run(site(), t, HOME, [op], loc), t).toEqual(asked);
  });

  it.each(REST({ ja: '文章', en: 'text', ko: '텍스트' }))(
    '%s: "%s" keeps the short texts too',
    async (loc, t) => {
      await rejects(
        t,
        HOME,
        [heading(loc)],
        {
          'the line above the heading': [section(HERO, { props: { eyebrow: TEXT[loc] } })],
          'the text on the picture': [
            section(HERO, {
              props: {
                overlays: [
                  {
                    id: 'ovl_first00001',
                    text: TEXT[loc],
                    tone: 'note',
                    box: { x: 5, y: 5, w: 20 },
                  },
                ],
              },
            }),
          ],
        },
        loc,
      );
    },
  );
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
