import {
  applyOps,
  createStarterDocument,
  newId,
  validateDocument,
  type EditOp,
  type SiteDocument,
} from '@mirai/site-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildTemplate, TEMPLATE_KEYS } from '@/templates';
import { lookColors, lookHome, near, SHOWS } from '@/templates/looks';
import { sayIn } from '@/templates/scenes';
import { scaleFor, standing, SUBJECT_KEYS, thingsAmong } from '@/templates/subjects';
import type { Outcome } from '../pipeline';
import { AiError, type CompletionRequest, type InferenceProvider } from '../provider';
import { runDesignDraft } from './draft';
import {
  asked,
  clausesOf,
  runDesignEdit,
  sightOf,
  type Aspect,
  type RestyleOptions,
} from './restyle';

type Reply = object | ((req: CompletionRequest) => object);
function provider(reply: Reply) {
  const calls: CompletionRequest[] = [];
  const p: InferenceProvider = {
    driver: 'test',
    model: 'test',
    revision: '1',
    simulated: true,
    complete: async (req) => {
      calls.push(req);
      return {
        text: JSON.stringify(typeof reply === 'function' ? reply(req) : reply),
        usage: { inputTokens: 100, outputTokens: 50 },
        usageConfirmed: true,
        latencyMs: 1,
        finishReason: 'stop',
      };
    },
  };
  return { p, calls };
}

/** A café as the AI makes it: a cup on steps before an arch, and the cup alone on the page of the menu. */
let cafe: SiteDocument;
beforeAll(async () => {
  const doc = createStarterDocument({ name: 'カフェ', lang: 'ja' });
  const { p } = provider((req) =>
    req.schemaName === 'site_outline'
      ? {
          status: 'ok',
          siteName: '長谷カフェ',
          headline: '朝の一杯を、海のそばで',
          look: 'shop',
          dark: false,
          show: 'thing',
          color: '#8A5A3C',
          subjects: [{ item: 'cup' }],
          alt: '湯気の立つカップ',
          pages: [
            {
              key: 'home',
              title: 'ホーム',
              kind: 'home',
              about: '',
              sections: ['hero', 'text', 'features', 'cta'],
            },
            {
              key: 'menu',
              title: 'メニュー',
              kind: 'product',
              about: '',
              sections: ['hero', 'faq'],
            },
          ],
          reply: '作りました',
        }
      : {
          sections: [
            { type: 'hero', props: { subheading: '海のそばの店です' } },
            { type: 'text', props: { heading: '豆のこと', body: '毎朝、店で焼きます。' } },
            {
              type: 'features',
              props: {
                heading: '飲みもの',
                items: [{ title: 'ブレンド', body: '深めに焼いた豆です。' }],
              },
            },
            {
              type: 'faq',
              props: {
                heading: '質問',
                items: [{ question: '予約は要りますか', answer: '要りません。' }],
              },
            },
            { type: 'cta', props: { heading: '席を取る', body: '前の日まで受け付けます。' } },
          ],
        },
  );
  const r = await runDesignDraft({
    provider: p,
    doc,
    facts: [],
    brief: '海のそばのカフェ',
    currentSiteName: 'カフェ',
    contentLocale: 'ja',
    responseLocale: 'ja',
    maxTokens: 4000,
    temperature: 0,
  });
  if (r.status !== 'applied') throw new Error(JSON.stringify(r));
  cafe = r.document;
});

const nothing = { calls: 0, inputTokens: 0, outputTokens: 0, latencyMs: 0 };
/** Changes a site. What goes to the ordinary edit is kept in `edits`. */
async function change(
  instruction: string,
  reply: Reply,
  more: Partial<RestyleOptions> = {},
  edit: (o: { doc: SiteDocument; instruction: string }) => Promise<Outcome> = async () => ({
    status: 'refused',
    reason: '-',
    totals: nothing,
  }),
) {
  const { p, calls } = provider(reply);
  const edits: string[] = [];
  const outcome = await runDesignEdit(
    {
      provider: p,
      doc: cafe,
      facts: [],
      instruction,
      scope: null,
      contentLocale: 'ja',
      responseLocale: 'ja',
      maxTokens: 4000,
      temperature: 0,
      ...more,
    },
    (o) => {
      edits.push(o.instruction);
      return edit(o);
    },
  );
  return { outcome, calls, edits };
}
async function changed(...args: Parameters<typeof change>) {
  const r = await change(...args);
  if (r.outcome.status !== 'applied') throw new Error(JSON.stringify(r.outcome));
  const { document: after } = r.outcome;
  expect(validateDocument(after)).toMatchObject({ ok: true });
  return { ...r, after, outcome: r.outcome };
}
/** All that is not the 3D or the look: the pages with their addresses, the copy, the menu, the links and the form. */
const words = (doc: SiteDocument) => ({
  ...doc,
  theme: null,
  pages: doc.pages.map(({ scene: _scene, ...page }) => ({
    ...page,
    sections: page.sections.map(({ style: _style, ...section }) => section),
  })),
});
const things = (doc: SiteDocument, page = 0) =>
  thingsAmong(doc.pages[page]!.scene!.objects!, sayIn('ja')).map((t) => t.thing);

describe('what a request is about', () => {
  const AIR: Aspect[] = ['color', 'dark', 'look'];
  it.each<[string, Aspect[], string[]?]>([
    ['3Dをケーキに変えて', ['subjects']],
    ['カップをケーキに変えて', ['subjects']],
    ['3Dの色を赤に', ['subjects']],
    ['サイトの色を青にして', ['color']],
    ['背景を暗くして', ['dark']],
    ['もっと落ち着いた雰囲気に', AIR],
    ['もっとおしゃれにして', AIR],
    ['サイト全体を、もっと高級感が出るように', AIR],
    ['暗く、落ち着いた感じに', AIR],
    ['Give it a warmer, livelier mood', AIR],
    ['Make it more modern, please', AIR],
    ['Make the whole site calmer and more elegant', AIR],
    ['더 세련되게 바꿔 주세요', AIR],
    ['背景を明るくして', ['dark']],
    ['もっと明るくして', ['dark']],
    ['Only make it brighter', ['dark']],
    ['배경을 밝게 해 주세요', ['dark']],
    ['雰囲気はそのままで、3Dをケーキに', ['subjects']],
    ['3Dをケーキに変えて。お願いします', ['subjects']],
    ['Change the 3D to a cake, thanks', ['subjects']],
    ['部屋を見て回る見せ方に', ['show']],
    ['3Dの見せ方を変えて', ['show']],
    ['3Dを部屋の家具に変えて', ['subjects', 'show']],
    ['Show the 3D while the page scrolls', ['subjects', 'show']],
    ['落ち着いた雰囲気に。色はそのままで', ['dark', 'look']],
    ['色は変えないで、3Dをケーキに', ['subjects']],
    ['3Dをケーキに変えて。3D以外はそのままで', ['subjects']],
    ['3Dはそのままで雰囲気を変えて', AIR],
    ['3Dをケーキに、見出しを「青、赤」に変えて', ['subjects'], ['見出しを「青、赤」に変えて']],
    ['Change the 3D to a cake', ['subjects']],
    [
      'Make the site dark and change the heading to "Blue"',
      ['dark'],
      ['change the heading to "Blue"'],
    ],
    ['Make it blue but keep the 3D', ['color']],
    ["Give it a calmer mood. Don't touch the colors", ['dark', 'look']],
    ['3D를 케이크로 바꿔 주세요', ['subjects']],
    ['분위기를 차분하게. 색은 그대로', ['dark', 'look']],
    ['色は青に', ['color']],
    ['メインの色を緑にして', ['color']],
    ['濃紺を基調に', ['color']],
    ['青が好きなので青にして', ['color']],
    ['もう少し明るめの色を使って', ['color']],
    ['Change the color of the site to blue', ['color']],
    ['Use a darker theme', AIR],
    ['Make the background darker', ['dark']],
    ['We would like a calmer look', AIR],
    ['사이트 색을 파란색으로 바꿔 주세요', ['color']],
    ['배경을 어둡게 해 주세요', ['dark']],
    ['3D를 보여 주는 방식을 바꿔 주세요', ['show']],
    ['쇼룸처럼 둘러보게 해 주세요', ['show']],
    ['3Dをスマホに変えて', ['subjects']],
    // Words for a color or a room that belong to something else
    ['青山店を追加して', []],
    ['赤坂に移転しました', []],
    ['赤いパッケージの商品を追加して', []],
    ['赤ワインに合う料理を足して', []],
    ['屋根の色を青に変えて', []],
    ['夜の営業時間に変えて', []],
    ['部屋の料金を1万円に変えて', []],
    ['部屋を2つ追加して', []],
    ['明るいスタッフが自慢です', []],
    ['Show our red bags first', []],
    ['We design gardens in Kyoto', []],
    ['Change the red package description', []],
    ['검색 결과를 바꿔 주세요', []],
    ['빨간 상자 상품을 추가해 주세요', []],
    ['전시 안내를 바꿔 주세요', []],
    // The arrangement on one device
    ['スマホではトップの特長を一番上に表示して', []],
    ['On mobile, show the features section first', []],
    ['모바일에서는 특징을 맨 위에 보여 주세요', []],
    ['スマホで見たときだけ背景を暗くして', []],
    // The ordinary edit knows these better
    ['スタッフ紹介をもっとおしゃれに', []],
    ['見出しをかっこよくして', []],
    ['Make the reviews more modern', []],
    ['후기를 더 세련되게', []],
    ['営業時間は10時からです', []],
    ['Only make it more modern', []],
    ['3Dの背景を暗くして', []],
    ['写真を明るくして', []],
    ['店内をもっと明るく', []],
    ['3Dの回転を半分の速さにして', []],
    ['3Dの照明を暖かく', []],
    ['3Dを消して', []],
    ['ボタンの色を赤に変えて', []],
    ['見出しを「落ち着いた雰囲気の店」に変えて', []],
    ['デザインの実績のページを追加して', []],
    ['電話番号を入れて', []],
    ['Halve the rotation speed of the 3D', []],
    ['Change the button color to red', []],
    ['3D 회전 속도를 절반으로', []],
    ['カップはそのままで', []],
    ['日本のお客様に向けて書き直して', []],
    ['日本を旅する人に向けて', []],
    ['Book a table for two', []],
    ['Change the book to a cake', ['subjects']],
    ['책을 케이크로 바꿔 주세요', ['subjects']],
  ])('%s', (instruction, aspects, rest = []) => {
    const r = asked(instruction, ['カップ', '本', 'book', '책']);
    expect([...r.aspects].sort()).toEqual([...aspects].sort());
    expect(r.rest).toEqual(rest);
  });

  it('takes a mood for the whole site only where the whole site was chosen', () => {
    expect([...asked('いい感じにして', []).aspects].sort()).toEqual(AIR);
    expect(asked('いい感じにして', [], false).aspects.size).toBe(0);
    expect([...asked('背景を暗くして', [], false).aspects]).toEqual(['dark']);
  });

  it('is not cut inside quotation marks', () => {
    expect(clausesOf('見出しを「朝、海で。」に変えて、色は青に')).toEqual([
      '見出しを「朝、海で。」に変えて',
      '色は青に',
    ]);
  });
});

describe('the things of a scene', () => {
  const at = { x: 0, y: -1, z: 0 };
  it.each(SUBJECT_KEYS)('%s is recognized, with its color and its finish', (key) => {
    for (const lang of ['ja', 'en', 'ko'] as const) {
      const put = (more: object) =>
        standing({ key, ...more }, [at.x, at.y, at.z], scaleFor(key, 2, 1), sayIn(lang));
      const plain = put({});
      const found = thingsAmong(plain, sayIn(lang));
      expect(found.map((f) => f.thing.key)).toEqual([key]);
      expect(new Set(found[0]!.ids)).toEqual(new Set(plain.map((o) => o.id)));
      // Put there again, it looks the same
      const style = (o: { material?: unknown }[]) => o.map((x) => x.material);
      expect(style(put(found[0]!.thing))).toEqual(style(plain));
      const red = put({ color: '#AA2211', finish: 'satin' });
      expect(style(put(thingsAmong(red, sayIn(lang))[0]!.thing))).toEqual(style(red));
    }
  });

  it.each(TEMPLATE_KEYS.flatMap((look) => SHOWS.map((show) => [look, show] as const)))(
    'the site says by itself how it looks: %s, %s',
    (look, show) => {
      const home = cafe.pages[0]!;
      const ops: EditOp[] = [
        {
          op: 'set_scene',
          pageId: home.id,
          scene: {
            id: newId('scene'),
            alt: 'a',
            ...lookHome(
              look,
              {
                color: '#1F4E5F',
                subjects: [{ key: 'watch' }],
                say: sayIn('ja'),
                sectionIds: [home.sections[0]!.id],
              },
              show,
            ),
          },
        },
        { op: 'update_theme', changes: { colors: lookColors(look, '#1F4E5F') } },
      ];
      const now = sightOf(applyOps(cafe, ops).document, 'ja')!;
      // A set that needs more things than there are brings its own
      expect(now.subjects.map((s) => s.key)).toContain('watch');
      expect(now.dark).toBe(look === 'launch');
      // The black stage turns anyway
      expect(now.show).toBe(
        look === 'launch' && show === 'turn'
          ? 'thing'
          : look === 'story' && show === 'thing'
            ? 'turn'
            : show,
      );
    },
  );

  it.each(TEMPLATE_KEYS)('a site from the template %s is understood', (key) => {
    const doc = buildTemplate(key, { name: 'x', lang: 'ja' });
    const now = sightOf(doc, 'ja');
    if (now) expect(now.look).toBe(key);
  });
});

describe('another thing in the 3D', () => {
  const CAKE = {
    status: 'ok',
    subjects: [{ item: 'cake' }],
    alt: 'ケーキ',
  };

  it('takes the place of the one before, on every page that showed it, and nothing else changes', async () => {
    const { after, outcome, calls, edits } = await changed('3Dをケーキに変えて', CAKE);
    expect(things(cafe)).toEqual([{ key: 'cup' }]);
    expect(things(after)).toEqual([{ key: 'cake' }]);
    expect(things(after, 1).map((t) => t.key)).toEqual(['cake']);
    expect(after.pages[0]!.scene!.alt).toBe('ケーキ');
    expect(after.theme).toEqual(cafe.theme);
    expect(after.pages.map((p) => p.sections)).toEqual(cafe.pages.map((p) => p.sections));
    expect(words(after)).toEqual(words(cafe));
    expect(outcome.summary).toBe('3Dをケーキに変えました。');
    expect(outcome.ops.map((o) => o.op)).toEqual(['set_scene', 'set_scene']);
    expect(calls).toHaveLength(1);
    expect(edits).toEqual([]);
  });

  it('reads the things also as a small model writes them', async () => {
    const { after } = await changed('3Dをケーキに変えて', {
      status: 'ok',
      subjects: { cake: { color: '#AA2211', alt: 'x' }, castle: {} },
    });
    expect(things(after)).toEqual([{ key: 'cake', color: '#AA2211' }]);
  });

  it('leaves the place as somebody has arranged it', async () => {
    const doc = structuredClone(cafe);
    const scene = doc.pages[0]!.scene!;
    const arch = scene.objects!.find(
      (o) => o.source.kind === 'catalog' && o.source.key === 'arch',
    )!;
    arch.position = [1.5, 0, -2];
    arch.material = { kind: 'gloss', color: '#123456' };
    scene.background = { color: '#654321' };
    scene.camera.distance = 9;
    const { after } = await changed('3Dをケーキに変えて', CAKE, { doc });
    const now = after.pages[0]!.scene!;
    expect(now.objects!.find((o) => o.id === arch.id)).toEqual(arch);
    expect(now.background).toEqual(scene.background);
    expect(now.camera).toEqual(scene.camera);
  });

  it('does not take along what nobody asked for', async () => {
    const { after } = await changed('3Dをケーキに変えて', {
      ...CAKE,
      look: 'event',
      dark: true,
      color: '#FF0000',
      show: 'scroll',
    });
    expect(after.theme).toEqual(cafe.theme);
    expect(after.pages[0]!.scene!.preset).toBe('product_turntable');
  });

  it('is limited to the page that was chosen', async () => {
    const home = cafe.pages[0]!.id;
    const { after } = await changed('3Dをケーキに変えて', CAKE, { scope: [`page:${home}`] });
    expect(things(after)).toEqual([{ key: 'cake' }]);
    expect(things(after, 1).map((t) => t.key)).toEqual(['cup']);
    const { outcome, calls } = await change('雰囲気を変えて', CAKE, {
      scope: [`page:${home}`],
    });
    expect(outcome).toMatchObject({ status: 'needs_input' });
    expect(calls).toHaveLength(0);
    // The background of this 3D alone is for the ordinary edit, and what was not done is said
    const dark = '背景を暗くして';
    expect((await change(dark, CAKE, { scope: [`scene:${home}`] })).edits).toEqual([dark]);
    const both = await changed(`3Dをケーキに。${dark}`, CAKE, { scope: [`page:${home}`] });
    expect(both.after.theme).toEqual(cafe.theme);
    expect(both.outcome.notes.join()).toContain('サイト全体');
  });

  it('goes together with a change of the copy', async () => {
    const heading = '甘い朝を、海のそばで';
    const { after, outcome, edits } = await changed(
      `3Dをケーキに変えて。見出しを「${heading}」に変えて`,
      CAKE,
      {},
      async ({ doc }) => {
        const home = doc.pages[0]!;
        const ops: EditOp[] = [
          {
            op: 'update_section',
            pageId: home.id,
            sectionId: home.sections[0]!.id,
            changes: { props: { heading } },
          },
        ];
        const { document, targets } = applyOps(doc, ops);
        return {
          status: 'applied',
          ops,
          document,
          targets,
          changes: [],
          summary: '見出しを変えました',
          notes: [],
          totals: { ...nothing, calls: 1, inputTokens: 7 },
        };
      },
    );
    expect(edits).toEqual([`見出しを「${heading}」に変えて`]);
    expect(things(after)).toEqual([{ key: 'cake' }]);
    expect(after.pages[0]!.sections[0]!.props).toMatchObject({ heading });
    expect(outcome.summary).toBe('3Dをケーキに変えました。 見出しを変えました');
    expect(outcome.totals).toMatchObject({ calls: 2, inputTokens: 107 });
    expect(applyOps(cafe, outcome.ops).document).toEqual(after);
  });

  it.each([
    [
      'the copy needs an answer',
      async (): Promise<Outcome> => ({ status: 'needs_input', questions: ['?'], totals: nothing }),
    ],
    [
      'the copy fails',
      async (): Promise<Outcome> => Promise.reject(new AiError('ai_invalid_output', 'x', true)),
    ],
  ])('stays when %s, and says what is left', async (_, edit) => {
    const { after, outcome } = await changed(
      '3Dをケーキに変えて。見出しを短くして',
      CAKE,
      {},
      edit,
    );
    expect(things(after)).toEqual([{ key: 'cake' }]);
    expect(outcome.notes.join()).toContain('見出しを短くして');
  });
});

describe('the thing by its name', () => {
  it('is enough, and what the 3D is called has to be true', async () => {
    const { after, calls } = await changed('カップをケーキに変えて', {
      status: 'ok',
      subjects: [{ item: 'cake' }],
      alt: '39,800円のケーキ',
    });
    expect(things(after)).toEqual([{ key: 'cake' }]);
    expect(after.pages[0]!.scene!.alt).toBe(cafe.pages[0]!.scene!.alt);
    expect(calls[0]!.messages[1]!.content).toContain('subjects：cup');
  });
});

describe('another look', () => {
  it('dark: the colors and the 3D, and no word', async () => {
    const { after } = await changed('サイト全体を暗くして', {
      status: 'ok',
      dark: true,
    });
    expect(after.theme.colors).toEqual(lookColors('shop', cafe.theme.colors.primary, true));
    expect(after.theme.typography).toEqual(cafe.theme.typography);
    expect(things(after)).toEqual([{ key: 'cup' }]);
    expect(words(after)).toEqual(words(cafe));
  });

  it('remembers the color while the site is dark', async () => {
    const dark = await changed('サイトを暗くして', { status: 'ok', dark: true });
    const { after } = await changed(
      'サイトを明るくして、背景は白く',
      { status: 'ok', dark: false },
      { doc: dark.after },
    );
    const [was, is] = [cafe, after].map((d) => d.theme.colors.primary);
    expect(near(was, is!)).toBe(true);
    expect(is).not.toBe('#ffffff');
  });

  it('a new color is also that of the things in the old one', async () => {
    const doc = structuredClone(cafe);
    for (const o of doc.pages[0]!.scene!.objects!)
      if (['カップ', '受け皿'].includes(o.name ?? ''))
        o.material = { ...o.material, color: doc.theme.colors.primary } as typeof o.material;
    const old = things(doc)[0]!.color;
    const { after } = await changed(
      'サイトの色を青にして',
      { status: 'ok', color: '#1F4E9F' },
      { doc },
    );
    expect(old).toBe(doc.theme.colors.primary);
    expect(things(after)[0]!.color).toBe('#1F4E9F');
  });

  it.each(TEMPLATE_KEYS.flatMap((look) => SHOWS.map((show) => [look, show] as const)))(
    '%s, %s: a sound site with the same words',
    async (look, show) => {
      const { after } = await changed('雰囲気を変えて、3Dの見せ方も変えて', {
        status: 'ok',
        look,
        show,
        color: '#2F6B46',
        subjects: [{ item: 'cup' }, { item: 'plant' }],
      });
      expect(words(after)).toEqual(words(cafe));
      expect(after.pages.map((p) => p.sections.map((s) => s.id))).toEqual(
        cafe.pages.map((p) => p.sections.map((s) => s.id)),
      );
      const now = sightOf(after, 'ja')!;
      expect(now.look).toBe(show === 'room' ? 'showroom' : look);
      expect(now.subjects.map((s) => s.key)).toContain('cup');
      const walks = after.pages[0]!.scene!.display.desktop === 'story';
      expect(walks).toBe(show === 'scroll');
    },
  );
});

describe('a room', () => {
  const room = async () =>
    (await changed('部屋を見て回る見せ方に', { status: 'ok', show: 'room' })).after;

  it('shows the thing between plaster forms that are no things', async () => {
    const doc = await room();
    expect(things(doc).map((t) => t.key)).toEqual(['cup']);
    const names = doc.pages[0]!.scene!.objects!.map((o) => o.name);
    expect(names.filter((n) => n === '飾り')).toHaveLength(2);
  });

  it('is left with another look', async () => {
    const { after } = await changed(
      '落ち着いた雰囲気に',
      { status: 'ok', look: 'studio' },
      { doc: await room() },
    );
    expect(sightOf(after, 'ja')).toMatchObject({ look: 'studio', show: 'thing' });
  });

  it('says so when it has no place for everything', async () => {
    const two = { status: 'ok', subjects: [{ item: 'flower' }, { item: 'cake' }] };
    const { after, outcome } = await changed('3Dを花とケーキに', two, { doc: await room() });
    expect(things(after).map((t) => t.key)).toEqual(['flower']);
    expect(outcome.notes.join()).toContain('減らしました');
  });
});

describe('what is not about the look', () => {
  it.each([
    [
      'another part is chosen',
      '3Dをケーキに変えて',
      (d: SiteDocument) => ({ scope: [`section:${d.pages[0]!.sections[1]!.id}`] }),
    ],
    [
      'another page is chosen',
      '3Dをケーキに変えて',
      (d: SiteDocument) => ({ scope: [`page:${d.pages[1]!.id}`] }),
    ],
    [
      'only some fields may change',
      '3Dをケーキに変えて',
      () => ({ allowedPaths: ['props.heading'] }),
    ],
    ['the brand is fixed', 'サイトの色を青にして', () => ({ brandLocked: true })],
    ['it is about the copy', '見出しを短くして', () => ({})],
    [
      'the 3D is a model of the customer',
      '3Dをケーキに変えて',
      (d: SiteDocument) => {
        const doc = structuredClone(d);
        doc.pages[0]!.scene!.model = { assetId: 'ast_model00001' } as never;
        return { doc };
      },
    ],
  ])('goes to the ordinary edit at once: %s', async (_, instruction, more) => {
    const { calls, edits } = await change(instruction, { status: 'other' }, more(cafe));
    expect(calls).toHaveLength(0);
    expect(edits).toEqual([instruction]);
  });

  it('goes there also when the model says so, and both are counted', async () => {
    const { outcome, edits } = await change('3Dのことを聞きたい', { status: 'other' });
    expect(edits).toEqual(['3Dのことを聞きたい']);
    expect(outcome.totals).toMatchObject({ calls: 1, inputTokens: 100, outputTokens: 50 });
  });

  it('a question of the model is passed on', async () => {
    const { outcome } = await change('3Dを変えて', {
      status: 'needs_input',
      questions: ['何にしますか'],
    });
    expect(outcome).toMatchObject({ status: 'needs_input', questions: ['何にしますか'] });
  });
});
