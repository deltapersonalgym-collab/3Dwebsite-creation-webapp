import { createStarterDocument, validateDocument, type SiteLang } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { HOME } from '@/templates';
import { AiError, type CompletionRequest, type InferenceProvider } from '../provider';
import { stated } from './copy';
import { givenIn, runDesignDraft, type DesignDraftOptions, type DraftProgress } from './draft';
import { DESIGN_MAX_PAGES, readOutline } from './outline';

const BRIEF =
  '鎌倉で自家焙煎コーヒーの小さなカフェをやっています。ブレンドは1杯600円、豆の量り売りもしています。予約もできるようにしたいです。';

const OUTLINE = {
  status: 'ok',
  siteName: '長谷カフェ',
  headline: '焼きたての豆を、一杯に',
  look: 'shop',
  dark: false,
  color: '#7B4A2B',
  subjects: [{ item: 'cup', finish: 'ceramic' }, { item: 'package' }],
  alt: '棚に並んだコーヒーカップと紙袋',
  pages: [
    {
      key: 'home',
      title: '長谷カフェ',
      kind: 'home',
      about: '自家焙煎のコーヒー',
      sections: ['hero', 'features', 'text', 'cta'],
    },
    {
      key: 'menu',
      title: 'メニュー',
      kind: 'product',
      about: '品書き',
      sections: ['features', 'faq'],
    },
  ],
  contact: {
    purpose: 'reservation',
    title: 'ご予約',
    button: '席を予約する',
    heading: '席のご予約',
    body: '',
  },
  reply: '木の色の棚に、カップと豆の袋を並べました。',
  missing: ['住所'],
};
const COPY: Record<string, unknown> = {
  hero: { subheading: '鎌倉の自家焙煎のカフェです。' },
  features: {
    heading: '味わい方',
    items: [
      { title: 'ブレンド', body: '1杯600円。毎週焼いています。' },
      { title: '量り売り', body: '豆を必要なだけ。' },
      { title: '焼き菓子', body: 'コーヒーに合わせて。' },
    ],
  },
  text: { heading: '豆のこと', body: '店の奥の焙煎機で、少しずつ焼いています。' },
  cta: { heading: '席を用意して待っています' },
  faq: {
    heading: 'よくある質問',
    items: [
      { question: '予約は必要ですか？', answer: 'なくても入れます。' },
      { question: '豆だけ買えますか？', answer: '量り売りで買えます。' },
    ],
  },
};
const pageOf = (system: string, change: (type: string) => unknown = (t) => COPY[t]) => ({
  description: '鎌倉の自家焙煎のカフェ',
  sections: system
    .match(/sections は「(.+?)」/)![1]!
    .split(', ')
    .flatMap((type) => {
      const props = change(type);
      return props ? [{ type, props }] : [];
    }),
});

type Answer = (req: CompletionRequest, call: number) => unknown;
function provider(answer: Answer) {
  const calls: CompletionRequest[] = [];
  const p: InferenceProvider = {
    driver: 'test',
    model: 'test',
    revision: null,
    simulated: true,
    async complete(req) {
      calls.push({ ...req, messages: [...req.messages] });
      const a = answer(req, calls.length);
      if (req.signal?.aborted) throw new AiError('ai_cancelled', 'cancelled');
      return {
        text: typeof a === 'string' ? a : JSON.stringify(a),
        usage: { inputTokens: 100, outputTokens: 50 },
        usageConfirmed: true,
        latencyMs: 1,
        finishReason: 'stop',
      };
    },
  };
  return { p, calls };
}
const good: Answer = (req) =>
  req.schemaName === 'site_outline' ? OUTLINE : pageOf(req.messages[0]!.content);

function run(answer: Answer, more: Partial<DesignDraftOptions> = {}) {
  const { p, calls } = provider(answer);
  const lang: SiteLang = more.contentLocale ?? 'ja';
  const doc = createStarterDocument({ name: '仮の名前', lang });
  const result = runDesignDraft({
    provider: p,
    doc,
    facts: [],
    brief: BRIEF,
    currentSiteName: doc.meta.name,
    contentLocale: lang,
    responseLocale: 'ja',
    maxTokens: 4000,
    temperature: 0,
    ...more,
  });
  return { result, calls, doc };
}
async function site(answer: Answer, more?: Partial<DesignDraftOptions>) {
  const { result, calls, doc } = run(answer, more);
  const r = await result;
  if (r.status !== 'applied') throw new Error(JSON.stringify(r));
  return { ...r, calls, before: doc };
}

describe('a site from a request', () => {
  it('has a look, 3D that shows the business, its pages and a form', async () => {
    const { document: doc, summary, notes, calls, totals, before } = await site(good);
    expect(validateDocument(doc)).toMatchObject({ ok: true });
    expect(doc.meta.name).toBe('長谷カフェ');
    expect(doc.pages.map((p) => p.slug)).toEqual(['', 'menu', 'contact']);
    const [home, menu, contact] = doc.pages;
    expect(home!.id).toBe(before.pages[0]!.id);
    expect(home!.title).toBe(HOME[0]);
    expect(home!.sections[0]!.props).toMatchObject({ heading: OUTLINE.headline });
    expect(home!.scene!.alt).toBe(OUTLINE.alt);
    expect(home!.scene!.objects!.length).toBeGreaterThan(3);
    expect(home!.sections.map((s) => s.type)).toEqual(['hero', 'features', 'text', 'cta']);
    expect(home!.sections[1]!.style).toMatchObject({ variant: 'list' });
    // The page of what is sold opens with it, alone and under the name of the page
    expect(menu!.sections.map((s) => s.type)).toEqual(['hero', 'features', 'faq']);
    expect(menu!.sections[0]!.props).toMatchObject({ heading: 'メニュー' });
    expect(menu!.scene).toMatchObject({ alt: 'メニュー', motion: { autoRotate: true } });
    expect(menu!.scene!.objects!.length).toBeLessThan(home!.scene!.objects!.length);
    expect(contact!.sections.map((s) => s.type)).toEqual(['contact_form']);
    // The server decides where the buttons lead, and the words of the button are those of the outline
    expect(home!.sections[0]!.props).toMatchObject({
      primaryCta: { label: '席を予約する', action: { type: 'page', pageId: contact!.id } },
      secondaryCta: { label: 'メニュー', action: { type: 'page', pageId: menu!.id } },
    });
    expect(doc.navigation.items.map((n) => [n.pageId, n.label])).toEqual(
      doc.pages.map((p) => [p.id, p.title]),
    );
    expect(doc.theme.colors).not.toEqual(before.theme.colors);
    expect(summary).toBe(OUTLINE.reply);
    expect(notes).toContain('公開の前に足すとよい情報：住所');
    expect(calls.map((c) => c.schemaName)).toEqual(['site_outline', 'page_copy', 'page_copy']);
    expect(totals).toMatchObject({ calls: 3, inputTokens: 300, outputTokens: 150 });
  });

  it('is shown as it grows, each time as a valid site', async () => {
    const seen: DraftProgress[] = [];
    const { document: doc } = await site(good, { onProgress: (p) => void seen.push(p) });
    expect(seen.map((p) => p.step)).toEqual(['look', 'write', 'write', 'write', 'build']);
    expect(seen.map((p) => p.pages?.filter((x) => x.done).length ?? 0)).toEqual([0, 0, 1, 2, 2]);
    const grown = seen.flatMap((p) => (p.document ? [p.document] : []));
    expect(grown).toHaveLength(3);
    for (const d of grown) expect(validateDocument(d)).toMatchObject({ ok: true });
    // The look is there before any copy, and what stands there stays the same thing
    const scene = (d: typeof doc) => d.pages[0]!.scene!;
    expect(scene(grown[0]!).objects!.map((o) => o.id)).toEqual(
      scene(doc).objects!.map((o) => o.id),
    );
    expect(grown[2]!.pages[0]!.sections.map((s) => s.id)).toEqual(
      doc.pages[0]!.sections.map((s) => s.id),
    );
  });

  it('shows a page beside it without a view of its own when it is not about what is sold', async () => {
    const about = { ...OUTLINE.pages[1]!, key: 'about', title: '店のこと', kind: 'about' };
    const { document: doc } = await site((req, n) =>
      req.schemaName === 'site_outline'
        ? { ...OUTLINE, pages: [OUTLINE.pages[0], about] }
        : good(req, n),
    );
    const page = doc.pages[1]!;
    expect(page.scene).toBeUndefined();
    expect(page.sections.map((s) => s.type)).toEqual(['features', 'faq']);
    expect(page.sections[0]!.style).toMatchObject({ padTop: 72 });
  });

  it('needs more than a first view on the page of what is sold', async () => {
    const { calls } = await site((req) =>
      req.schemaName === 'site_outline'
        ? OUTLINE
        : pageOf(req.messages[0]!.content, (type) =>
            // The first answer for the menu has nothing but its first view
            req.messages[1]!.content.includes('### このページ\nメニュー') &&
            req.messages.length === 2 &&
            type !== 'hero'
              ? null
              : COPY[type],
          ),
    );
    expect(calls).toHaveLength(4);
  });

  it('lets the thing turn when the person wants to see it from all sides', async () => {
    const home = async (more: object) => {
      const { document: doc } = await site((req, n) =>
        req.schemaName === 'site_outline' ? { ...OUTLINE, ...more } : good(req, n),
      );
      return doc.pages[0]!.scene!;
    };
    expect((await home({})).motion.autoRotate).toBe(false);
    for (const look of ['shop', 'story', 'showroom'])
      expect(await home({ show: 'turn', look })).toMatchObject({
        preset: 'product_turntable',
        motion: { autoRotate: true },
      });
  });

  it('walks through the set beside the text where a service is explained', async () => {
    const { document: doc } = await site((req, n) =>
      req.schemaName === 'site_outline' ? { ...OUTLINE, show: 'scroll' } : good(req, n),
    );
    const { scene, sections } = doc.pages[0]!;
    expect(scene).toMatchObject({
      preset: 'scroll_explainer',
      display: { desktop: 'story', mobile: 'backdrop' },
      motion: { autoRotate: false, scrollLinked: true },
    });
    // One place of the camera for each section but the last, and the text leaves room for the 3D
    expect(scene!.steps!.map((s) => s.sectionId)).toEqual(sections.slice(0, -1).map((s) => s.id));
    expect(sections.find((s) => s.type === 'text')?.style?.variant).toBeUndefined();
  });

  it('shows a place as a room', async () => {
    const { document: doc } = await site((req, n) =>
      req.schemaName === 'site_outline' ? { ...OUTLINE, show: 'room' } : good(req, n),
    );
    expect(doc.pages[0]!.scene!.preset).toBe('spatial_exhibit');
  });

  it('has no two pages of one name: what is said about the visit stands below the form', async () => {
    const { document: doc } = await site((req) =>
      req.schemaName === 'site_outline'
        ? {
            ...OUTLINE,
            pages: OUTLINE.pages.map((p) =>
              p.key === 'menu' ? { ...p, key: 'visit', title: 'ご 予約' } : p,
            ),
            contact: { ...OUTLINE.contact, title: 'ご予約' },
            missing: ['住所', '料金]}}]}'],
          }
        : pageOf(req.messages[0]!.content),
    );
    expect(doc.pages.map((p) => p.title)).toEqual(['ホーム', 'ご予約']);
    const [home, contact] = doc.pages;
    expect(contact!.sections.map((s) => s.type)).toEqual(['contact_form', 'features', 'faq']);
    expect(contact!.scene).toBeUndefined();
    expect(home!.sections[0]!.props).not.toHaveProperty('secondaryCta');
  });

  it('says something new below the headline, or nothing', async () => {
    const sub = async (subheading: string, description?: string) => {
      const { document: doc } = await site((req) => {
        if (req.schemaName === 'site_outline') return OUTLINE;
        const page = pageOf(req.messages[0]!.content) as {
          sections: { type: string; props: object }[];
        };
        return {
          ...page,
          description,
          sections: page.sections.map((s) =>
            s.type === 'hero' ? { ...s, props: { ...s.props, subheading } } : s,
          ),
        };
      });
      return (doc.pages[0]!.sections[0]!.props as { subheading?: string }).subheading;
    };
    const { headline } = OUTLINE;
    expect(await sub(`${headline}。海のそばの店です。`)).toBe('海のそばの店です。');
    expect(await sub(headline, '海のそばの小さな店です')).toBe('海のそばの小さな店です');
    expect(await sub(`${headline}。`)).toBeUndefined();
  });

  it('keeps facts that nobody stated out of a table, and asks for them', async () => {
    const r = await site((req) =>
      req.schemaName === 'site_outline'
        ? {
            ...OUTLINE,
            pages: [{ ...OUTLINE.pages[0], sections: ['hero', 'features', 'specs', 'cta'] }],
          }
        : pageOf(req.messages[0]!.content, (type) =>
            type === 'specs'
              ? {
                  heading: '店のこと',
                  rows: [
                    { label: 'ブレンド', value: '1杯600円' },
                    { label: '営業時間', value: '朝から午後まで' },
                  ],
                }
              : COPY[type],
          ),
    );
    const table = r.document.pages[0]!.sections.find((s) => s.type === 'specs')!;
    expect(table.props.rows.map((row) => row.label)).toEqual(['ブレンド']);
    expect(r.notes.join()).toContain('営業時間');
  });

  it('asks again when the model copies the example', async () => {
    const { calls } = await site((req, n) =>
      req.schemaName === 'site_outline' && req.messages.length === 2
        ? { ...OUTLINE, headline: '止まった時計を、もう一度動かす' }
        : req.schemaName === 'site_outline'
          ? OUTLINE
          : good(req, n),
    );
    expect(calls).toHaveLength(4);
  });

  it('tells its story part by part where the look does', async () => {
    const { document: doc } = await site((req, n) =>
      req.schemaName === 'site_outline'
        ? { ...OUTLINE, look: 'story', show: 'scroll' }
        : good(req, n),
    );
    const { steps = [] } = doc.pages[0]!.scene!;
    const ids = doc.pages[0]!.sections.map((s) => s.id);
    expect(steps.length).toBeGreaterThan(1);
    for (const s of steps) if (s.sectionId) expect(ids).toContain(s.sectionId);
  });

  it('keeps the prices the person wrote and leaves out those nobody gave', async () => {
    expect(givenIn(BRIEF).map((f) => f.category)).toContain('pricing');
    const { document: doc } = await site((req, n) =>
      req.schemaName === 'site_outline'
        ? OUTLINE
        : pageOf(req.messages[0]!.content, (type) =>
            type === 'text' && n < 9
              ? { heading: '豆のこと', body: '豆は100gで980円。店の奥で焼いています。' }
              : COPY[type],
          ),
    );
    const text = JSON.stringify(doc);
    expect(text).toContain('600円');
    expect(text).not.toContain('980円');
  });

  it('does without a section that cannot be used instead of asking for the page again', async () => {
    const { document: doc, calls } = await site((req, n) =>
      req.schemaName === 'site_outline'
        ? OUTLINE
        : pageOf(req.messages[0]!.content, (type) =>
            type === 'text' ? { heading: '' } : good(req, n) && COPY[type],
          ),
    );
    expect(calls).toHaveLength(3);
    expect(doc.pages[0]!.sections.map((s) => s.type)).toEqual(['hero', 'features', 'cta']);
  });

  it('asks once more for a page without a first view or in another language', async () => {
    for (const broken of [
      (type: string) => (type === 'hero' ? null : COPY[type]),
      (type: string) =>
        type === 'hero'
          ? COPY.hero
          : { ...(COPY[type] as object), heading: 'About our beans and our small shop' },
    ]) {
      let asked = 0;
      const { calls } = await site((req) => {
        if (req.schemaName === 'site_outline') return OUTLINE;
        const { content } = req.messages[0]!;
        const repair = req.messages.length > 2;
        const home = req.messages[1]!.content.includes('（トップ）');
        return home && !repair && ++asked ? pageOf(content, broken) : pageOf(content);
      });
      expect(asked).toBe(1);
      expect(calls).toHaveLength(4);
    }
  });

  it('asks the person only when nothing is known', async () => {
    const { result, calls } = run(() => ({
      status: 'needs_input',
      questions: ['何のお店ですか？'],
    }));
    expect(await result).toMatchObject({ status: 'needs_input', questions: ['何のお店ですか？'] });
    expect(calls).toHaveLength(1);
  });

  it('fails with the usage so far when no outline or page can be read', async () => {
    await expect(run(() => 'すみません').result).rejects.toMatchObject({
      code: 'ai_invalid_output',
      usage: { calls: 2 },
    });
    await expect(
      run((req) => (req.schemaName === 'site_outline' ? OUTLINE : 'すみません')).result,
    ).rejects.toMatchObject({ code: 'ai_invalid_output' });
  });

  it('stops asking once it is cancelled', async () => {
    const stop = new AbortController();
    const { result, calls } = run(
      (req) => {
        stop.abort();
        return good(req, 1);
      },
      { signal: stop.signal },
    );
    await expect(result).rejects.toBeTruthy();
    expect(calls.length).toBeLessThanOrEqual(2);
  });
});

describe('a value of a table', () => {
  const SOURCE =
    'We coach beginners over 40 in Osaka, in Japanese and English. 豆の量り売り、1杯600円、木の家具。무료 상담은 오사카에서 합니다.';
  it.each<[string, boolean]>([
    ['1杯600円', true],
    ['1杯６００円', true],
    ['1杯800円', false],
    ['木の家具', true],
    ['朝から午後まで', false],
    ['Japanese and English', true],
    ['Monday to Friday', false],
    ['오사카', true],
    ['매일 오전 열 시', false],
    ['—', false],
  ])('%s: %s', (value, known) => {
    expect(stated(value, SOURCE)).toBe(known);
  });
});

describe('an outline', () => {
  const read = (change: object, lang: SiteLang = 'ja') => {
    const r = readOutline({ ...OUTLINE, ...change }, lang);
    if (!('outline' in r)) throw new Error(JSON.stringify(r));
    return r.outline;
  };

  it('survives small slips of the model', () => {
    const o = read({
      look: 'kawaii',
      color: 'brown',
      subjects: [
        { item: 'teapot' },
        { item: 'cup', color: 'white', finish: 'shiny' },
        { item: 'cup' },
      ],
      contact: undefined,
      pages: [
        {
          key: 'menu',
          title: 'メニュー',
          sections: ['cta', 'map', 'features', 'features', 'hero'],
        },
        { key: 'home', title: 'x', kind: 'home' },
        { key: 'contact', title: 'お問い合わせ', sections: ['contact_form'] },
        ...['a', 'b', 'c'].map((key) => ({ key, title: key, sections: [] })),
      ],
    });
    expect(o.look).toBe('corporate');
    expect(o.color).toMatch(/^#/);
    expect(o.subjects).toEqual([{ key: 'cup', color: undefined, finish: undefined }]);
    expect(o.contact.title).toBe('お問い合わせ');
    expect(o.pages.map((p) => p.key)).toEqual(['home', 'menu', 'a']);
    expect(o.pages).toHaveLength(DESIGN_MAX_PAGES);
    expect(o.pages[0]!.sections).toEqual(['hero', 'features', 'cta']);
    expect(o.pages[1]!.sections).toEqual(['features']);
  });

  it('puts something on the stage even when nothing named exists', () => {
    expect(read({ look: 'app', subjects: [] }).subjects).toEqual([{ key: 'phone' }]);
  });

  it('is not built on a gray', () => {
    expect(read({ color: '#888888' }).color).not.toBe('#888888');
  });
});
