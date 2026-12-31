import { ID_PREFIXES, SiteDocument, validateDocument } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { findUnsupportedClaims, flattenTexts } from './fact-guard';
import { editFixtureDoc, lightingFacts } from './fixtures';
import { assignIds, runDraft, runEdit } from './pipeline';
import { AiError, type CompletionRequest, type InferenceProvider } from './provider';
import { SimulatedProvider } from './simulated';

const sim = () => new SimulatedProvider({ latencyMs: 0, timeoutMs: 50 });
const base = { maxTokens: 4000, temperature: 0.2 };

/** 決まった応答を順に返す推論（試験用） */
function scripted(...texts: string[]): InferenceProvider & { requests: CompletionRequest[] } {
  const requests: CompletionRequest[] = [];
  return {
    driver: 'scripted',
    model: 'scripted',
    revision: null,
    simulated: true,
    requests,
    async complete(req) {
      requests.push(req);
      const text = texts[Math.min(requests.length - 1, texts.length - 1)]!;
      return {
        text,
        usage: { inputTokens: 100, outputTokens: 50 },
        usageConfirmed: true,
        latencyMs: 5,
        finishReason: 'stop',
      };
    },
  };
}

const allText = (doc: SiteDocument) => [...flattenTexts(doc).values()].join('\n');

describe('初稿の生成', () => {
  it('依頼と事業情報から複数ページを作り、確認済みの価格だけを載せる', async () => {
    const r = await runDraft({
      ...base,
      provider: sim(),
      facts: lightingFacts(),
      doc: editFixtureDoc(),
      brief:
        '店舗やオフィス向けのリング型LED照明「リングライト R1」を紹介し、資料請求につなげたい。',
      currentSiteName: '新しいサイト',
    });
    expect(r.status).toBe('applied');
    if (r.status !== 'applied') return;
    expect(validateDocument(r.document).ok).toBe(true);
    expect(r.document.pages.length).toBeGreaterThanOrEqual(3);
    const home = r.document.pages.find((p) => p.slug === '')!;
    expect(home.id).toBe('pg_home000001');
    expect(home.scene?.preset).toBe('product_turntable');
    const form = r.document.pages.flatMap((p) => p.sections).find((s) => s.type === 'contact_form');
    expect(form?.type === 'contact_form' && form.props.purpose).toBe('document_request');
    const text = allText(r.document);
    expect(text).toContain('39,800円');
    expect(text).not.toContain('120社');
    expect(r.totals.calls).toBe(1);
  });

  it('依頼が短すぎると確認の質問を返す', async () => {
    const r = await runDraft({
      ...base,
      provider: sim(),
      facts: [],
      doc: editFixtureDoc(),
      brief: '照明',
      currentSiteName: 'x',
    });
    expect(r.status).toBe('needs_input');
  });

  it('確認されていない価格を書いた文は除き、そのことを示す', async () => {
    const r = await runDraft({
      ...base,
      provider: sim(),
      facts: [],
      doc: editFixtureDoc(),
      brief:
        '中小企業向けの経理代行サービスの紹介サイトを作りたい。問い合わせを増やしたい。[[sim:unverified_price]]',
      currentSiteName: 'x',
    });
    expect(r.status).toBe('applied');
    if (r.status !== 'applied') return;
    expect(allText(r.document)).not.toMatch(/9,800円/);
    expect(r.notes.join()).toContain('確認されていない価格・実績');
    expect(r.document.pages.find((p) => p.slug === '')!.scene?.preset).toBe('scroll_explainer');
  });
});

describe('部分修正', () => {
  const edit = (
    instruction: string,
    scope: string[] | null = null,
    provider: InferenceProvider = sim(),
  ) =>
    runEdit({
      ...base,
      provider,
      facts: lightingFacts(),
      doc: editFixtureDoc(),
      instruction,
      scope,
    });

  it('「製品だけ半分の速さで回して」は製品ページの回転速度だけを変える', async () => {
    const r = await edit('製品だけ半分の速さで回して');
    expect(r.status).toBe('applied');
    if (r.status !== 'applied') return;
    expect(r.changes).toHaveLength(1);
    expect(r.changes[0]!.label).toBe('「リングライト R1」の3D演出の回転速度を変更');
    expect(r.document.pages[1]!.scene!.motion.rotateSpeed).toBe(3);
    expect(r.document.pages[0]!.scene!.motion.rotateSpeed).toBe(6);
  });

  it('事例ページの追加は新しいページとナビゲーションだけを変える', async () => {
    const r = await edit('施工事例のページを追加して');
    expect(r.status).toBe('applied');
    if (r.status !== 'applied') return;
    const added = r.document.pages.find((p) => p.slug === 'cases')!;
    expect(added.kind).toBe('case');
    expect(r.document.navigation.items.at(-1)!.pageId).toBe(added.id);
    expect(r.changes.map((c) => c.scope).sort()).toEqual(['navigation', 'page']);
    expect(allText(r.document)).not.toContain('120社');
  });

  it('対象外の変更を含む出力は1回だけ直させ、直らなければ保存しない', async () => {
    const err = await edit('製品だけ半分の速さで回して [[sim:unrelated]]').catch((e) => e);
    expect(err).toBeInstanceOf(AiError);
    expect(err.code).toBe('ai_out_of_scope');
    expect(err.usage.calls).toBe(2);
  });

  it('壊れた出力は再依頼で直れば保存し、直らなければ ai_invalid_output', async () => {
    const ok = await edit('製品だけ半分の速さで回して [[sim:invalid_once]]');
    expect(ok.status).toBe('applied');
    expect(ok.totals.calls).toBe(2);
    const err = await edit('製品だけ半分の速さで回して [[sim:invalid_json]]').catch((e) => e);
    expect(err.code).toBe('ai_invalid_output');
    expect(err.usage.calls).toBe(2);
    expect(err.usage.inputTokens).toBeGreaterThan(0);
  });

  it('モデルの出力は信頼しない：訳の承認・用語集・公開する言語・不正な訳のキーは、範囲が site でも保存しない（P0-08）', async () => {
    const heading = 'section:sec_hero000001.props.heading';
    const outputs = [
      // 自分の訳を「確認済み」にする
      {
        op: 'set_translations',
        lang: 'ko',
        entries: { [heading]: { v: '승인된 척', s: 'approved', h: 'x' } },
      },
      // 用語集を書き換える
      { op: 'set_glossary', items: [{ id: 'gl_ai00000001', term: '光', mode: 'keep' }] },
      // 言語を足して公開の対象にする
      { op: 'update_meta', changes: { languages: [{ lang: 'ko', publish: true }] } },
      { op: 'update_meta', changes: { name: '名前は可' }, unset: ['languages'] },
    ];
    for (const op of outputs) {
      const bad = JSON.stringify({ status: 'ok', summary: 'x', targets: ['site'], ops: [op] });
      const provider = scripted(bad);
      const err = await edit('サイトを良くして', null, provider).catch((e) => e);
      expect([JSON.stringify(op).slice(0, 40), err]).toEqual([
        JSON.stringify(op).slice(0, 40),
        expect.objectContaining({ code: 'ai_invalid_output' }),
      ]);
      // 1回だけ直させ（理由を伝える）、直らなければ保存しない。利用量は数える
      expect(provider.requests).toHaveLength(2);
      expect(JSON.stringify(provider.requests[1]!.messages.at(-1))).toMatch(
        /set_translations|set_glossary|meta\.languages/,
      );
      expect(err.usage.calls).toBe(2);
    }
  });

  it('モデルの出力の形・型・未知の操作・プロトタイプの名前は保存しない（P0-08）', async () => {
    for (const out of [
      'これは JSON ではありません',
      JSON.stringify({ status: 'ok', targets: ['site'], ops: [{ op: 'drop_database' }] }),
      JSON.stringify({
        status: 'ok',
        targets: ['section:sec_hero000001'],
        ops: [
          {
            op: 'update_section',
            pageId: 'pg_home000001',
            sectionId: 'sec_hero000001',
            changes: { props: { heading: 42 } },
          },
        ],
      }),
      '{"status":"ok","targets":["site"],"ops":[{"op":"update_theme","changes":{"__proto__":{"polluted":1}}}]}',
    ]) {
      const err = await edit('サイトを良くして', null, scripted(out)).catch((e) => e);
      expect([out.slice(0, 60), err.code ?? err.status]).toEqual([
        out.slice(0, 60),
        'ai_invalid_output',
      ]);
    }
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('利用者が選んだ対象の外は変更しない', async () => {
    const err = await edit('製品だけ半分の速さで回して', ['section:sec_hero000001']).catch(
      (e) => e,
    );
    expect(err.code).toBe('ai_out_of_scope');
  });

  it('対象が分からない依頼は質問、規則に反する依頼は理由を返す', async () => {
    expect((await edit('いい感じにして')).status).toBe('needs_input');
    const r = await edit('価格を載せて');
    expect(r.status).toBe('refused');
  });

  it('モデルが書いた未確認の実績は除き、利用者が書いていた文は残す', async () => {
    const doc = editFixtureDoc();
    (doc.pages[0]!.sections[2]!.props as { body: string }).body =
      '導入実績500社。照明設計から施工まで。';
    const out = {
      status: 'ok',
      summary: '本文を更新',
      targets: ['section:sec_text000001', 'section:sec_hero000001'],
      ops: [
        {
          op: 'update_section',
          pageId: 'pg_home000001',
          sectionId: 'sec_text000001',
          changes: {
            props: { heading: '会社について', body: '導入実績500社。照明設計から施工まで。' },
          },
        },
        {
          op: 'update_section',
          pageId: 'pg_home000001',
          sectionId: 'sec_hero000001',
          changes: { props: { subheading: '全国で導入実績300社以上。店舗向けのLED照明です。' } },
        },
      ],
    };
    const r = await runEdit({
      ...base,
      provider: scripted(JSON.stringify(out)),
      facts: lightingFacts(),
      doc,
      instruction: '文章を整えて',
      scope: null,
    });
    expect(r.status).toBe('applied');
    if (r.status !== 'applied') return;
    const t = allText(r.document);
    expect(t).toContain('導入実績500社'); // 利用者が書いていた文
    expect(t).not.toContain('300社');
    expect(t).toContain('店舗向けのLED照明です');
  });

  it('仮ID（new:…）と省略されたIDを振り、参照もそろえる', async () => {
    const out = {
      status: 'ok',
      summary: 'FAQを追加',
      targets: ['page:pg_prod000001'],
      ops: [
        {
          op: 'add_section',
          pageId: 'pg_prod000001',
          section: {
            id: 'new:faq',
            type: 'faq',
            props: { items: [{ question: '保証は？', answer: '詳しくはお問い合わせください。' }] },
          },
        },
        { op: 'move_section', pageId: 'pg_prod000001', sectionId: 'new:faq', toIndex: 1 },
      ],
    };
    const r = await runEdit({
      ...base,
      provider: scripted(JSON.stringify(out)),
      facts: [],
      doc: editFixtureDoc(),
      instruction: 'FAQ',
      scope: null,
    });
    expect(r.status).toBe('applied');
    if (r.status !== 'applied') return;
    const faq = r.document.pages[1]!.sections[1]!;
    expect(faq.type).toBe('faq');
    expect(faq.id).toMatch(/^sec_[a-z0-9]{10}$/);
    expect(faq.type === 'faq' && faq.props.items[0]!.id).toMatch(/^itm_/);
  });

  it('assignIds は targets の仮IDも置き換える', () => {
    const r = assignIds({
      ops: [{ op: 'add_page', page: { id: 'new:cases', sections: [] } }],
      targets: ['page:new:cases'],
    });
    const id = (r.ops[0] as { page: { id: string } }).page.id;
    expect(id).toMatch(/^pg_/);
    expect(r.targets).toEqual([`page:${id}`]);
  });
});

describe('裏付けのない価格・実績の検出', () => {
  const facts = lightingFacts();
  const check = (text: string) =>
    findUnsupportedClaims([{ path: 'x', text }], facts).map((v) => v.claim);
  it('確認済みの値と一致する価格は通す', () => {
    expect(check('希望小売価格は39,800円（税込）です')).toEqual([]);
    expect(check('39８00円')).toEqual([]); // 全角数字も同じ値として照合
    expect(check('42,000円')).toEqual(['42,000円']);
  });
  it('未確認・登録のない価格・実績・最上級の主張を検出する', () => {
    expect(check('月額5,000円から')).toEqual(['月額5,000円']);
    expect(check('導入実績120社')).toEqual(['導入実績120社']); // 未確認の事業情報は裏付けにならない
    expect(check('累計300台以上の実績')).not.toEqual([]);
    expect(check('業界No.1の明るさ')).toEqual(['No.1']); // 「R1」の 1 では裏付けにならない
    expect(check('消費電力24W・直径45cm')).toEqual([]);
    expect(check('初回相談は無料です')).toEqual(['無料']);
    expect(check('調光・調色に対応しています')).toEqual([]);
  });
});

describe('an ID or an address is no claim', () => {
  const facts = lightingFacts();
  /** The page of the product, its scene and its first section with IDs as they can come out by chance */
  const chance = () => {
    const doc = editFixtureDoc();
    const ids = [
      ...new Set(JSON.stringify(doc).match(/\b(?:pg|sec|scn|itm|nav|fld)_[a-z0-9]{6,24}\b/g)),
    ];
    const text = ids.reduce(
      (t, id, i) => t.replaceAll(id, `${id.split('_')[0]}_no1x${i}abcd`),
      JSON.stringify(doc),
    );
    return SiteDocument.parse(JSON.parse(text));
  };
  const edit = (doc: SiteDocument, ops: unknown[], targets: string[]) =>
    runEdit({
      provider: scripted(JSON.stringify({ status: 'ok', targets, ops, summary: 'x' })),
      doc,
      facts,
      instruction: '製品だけ半分の速さで回して',
      scope: null,
      maxRepairs: 0,
      ...base,
    });

  it('every kind of ID passes, and a wording like it does not', () => {
    for (const p of Object.values(ID_PREFIXES))
      expect(findUnsupportedClaims([{ path: 'x', text: `${p}_no1abcdefg` }], facts)).toEqual([]);
    expect(findUnsupportedClaims([{ path: 'x', text: 'no1 lamp' }], facts)).toHaveLength(1);
  });

  it('a page, a scene and a section whose ID has "no1" in it can be edited', async () => {
    const doc = chance();
    const page = doc.pages.find((p) => p.scene)!;
    const r = await edit(
      doc,
      [{ op: 'update_scene', pageId: page.id, changes: { motion: { rotateSpeed: 1 } } }],
      [`scene:${page.id}`],
    );
    expect(r.status).toBe('applied');
    const first = page.sections[0]!.id;
    const moved = await edit(
      doc,
      [{ op: 'move_section', pageId: page.id, sectionId: first, toIndex: 1 }],
      [`page:${page.id}`],
    );
    expect(moved.status).toBe('applied');
  });

  it('a link may lead to an address with such a word, and its label may not say it', async () => {
    const doc = chance();
    const page = doc.pages[0]!;
    const hero = page.sections.find((s) => s.type === 'hero')!;
    const cta = (label: string) => [
      {
        op: 'update_section',
        pageId: page.id,
        sectionId: hero.id,
        changes: {
          props: {
            primaryCta: { label, action: { type: 'url', href: 'https://example.com/no1' } },
          },
        },
      },
    ];
    const r = await edit(doc, cta('見てみる'), [`section:${hero.id}`]);
    expect(r.status === 'applied' && JSON.stringify(r.document)).toContain(
      'https://example.com/no1',
    );
    await expect(edit(doc, cta('業界No.1'), [`section:${hero.id}`])).rejects.toMatchObject({
      code: 'ai_unverified_claims',
    });
  });
});
