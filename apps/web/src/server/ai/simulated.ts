import { readSection } from './prompts';
import { SIM_TRANSLATIONS } from './sim-translations';
import {
  AiError,
  type ChatMessage,
  type CompletionRequest,
  type CompletionResult,
  type InferenceProvider,
} from './provider';

/**
 * 模擬の推論（開発・CI 専用）。プロンプトの区切りを読み、規則で設計案・編集操作を返す。
 * 実モデルの品質を表すものではない。結果は simulated=true で記録し、ステージング・本番では起動を拒否する。
 *
 * 試験のため、依頼文に次の印があると失敗を再現する（実推論には影響しない）：
 *   [[sim:invalid_json]] 毎回壊れたJSON ／ [[sim:invalid_once]] 1回目だけ壊れたJSON
 *   [[sim:slow]] 4倍の時間をかけて返す ／ [[sim:timeout]] 時間切れ ／ [[sim:unavailable_once]] 1回目だけ接続失敗 ／ [[sim:http_500]] 毎回接続失敗
 *   [[sim:unverified_price]] 確認されていない価格を書く ／ [[sim:unrelated]] 対象外も変更する
 */
export class SimulatedProvider implements InferenceProvider {
  readonly driver = 'simulated';
  readonly model = 'simulated-rules';
  readonly revision = 'rules-2027-01-01.1';
  readonly simulated = true;
  private static seen = new Set<string>();

  constructor(private readonly opts: { latencyMs: number; timeoutMs: number }) {}

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const started = Date.now();
    const system = req.messages.find((m) => m.role === 'system')?.content ?? '';
    const user = req.messages.find((m) => m.role === 'user')?.content ?? '';
    const request = readSection(user, '依頼');
    const isRepair = req.messages.some(
      (m) => m.role === 'user' && m.content.startsWith('出力に次の問題'),
    );
    const marker = (name: string) => request.includes(`[[sim:${name}]]`);

    // Slow enough to see the steps, whatever the computer that looks is doing
    await sleep(this.opts.latencyMs * (marker('slow') ? 4 : 1), req.signal);
    if (marker('timeout')) {
      await sleep(this.opts.timeoutMs, req.signal);
      // 送った後の時間切れ（模擬）：利用量は分からない
      throw new AiError(
        'ai_timeout',
        'AIの応答が時間内に返りませんでした',
        true,
        undefined,
        undefined,
        {
          dispatched: true,
        },
      );
    }
    if (marker('http_500'))
      throw new AiError(
        'ai_unavailable',
        'AIサービスが応答できませんでした（500）',
        true,
        undefined,
        undefined,
        {
          dispatched: true,
        },
      );
    if (marker('unavailable_once') && !SimulatedProvider.seen.has(request)) {
      SimulatedProvider.seen.add(request);
      // 接続できない（模擬）：要求は届いていない
      throw new AiError(
        'ai_unavailable',
        'AIサービスに接続できませんでした（模擬）',
        true,
        undefined,
        undefined,
        {
          dispatched: false,
        },
      );
    }

    let text: string;
    if (marker('invalid_json') || (marker('invalid_once') && !isRepair)) {
      text = '了解しました。{"status": "ok", "pages": [';
    } else if (system.startsWith('【翻訳】')) {
      text = JSON.stringify(simulateTranslate(user));
    } else if (system.startsWith('【初稿】')) {
      text = JSON.stringify(simulateDraft(user, request, marker('unverified_price') && !isRepair));
    } else if (system.startsWith('【設計】')) {
      text = JSON.stringify(simulateOutline(user, request));
    } else if (system.startsWith('【見た目】')) {
      text = JSON.stringify(simulateSight(request));
    } else if (system.startsWith('【文章】')) {
      const name = readSection(user, 'このページ').split('\n')[0]!.replace('（トップ）', '');
      const sections = system.match(/sections は「(.+?)」/)?.[1]?.split(', ') ?? [];
      const sim = simulateDraft(user, request, false) as SimPlan;
      const own = sim.pages?.find((p) => p.title === name);
      const page = { key: own?.key ?? 'home', kind: own?.kind ?? 'home', sections };
      text = JSON.stringify(
        simulatePage(
          `${user}\n\n### ページ\n${JSON.stringify(page)}`,
          request,
          system,
          '',
          marker('unverified_price') && !isRepair,
        ),
      );
    } else if (system.startsWith('【P1:対象】')) {
      text = JSON.stringify(simulateLocate(user, request));
    } else if (system.startsWith('【P1:計画】')) {
      text = JSON.stringify(
        simulateBriefPlan(user, request, marker('unverified_price') && !isRepair),
      );
    } else if (system.startsWith('【P1:ページ】')) {
      const last = [...req.messages].reverse().find((m) => m.role === 'user')!.content;
      text = JSON.stringify(
        simulatePage(
          user,
          request,
          system,
          isRepair ? last : '',
          marker('unverified_price') && !isRepair,
        ),
      );
    } else {
      text = JSON.stringify(simulateEdit(user, request, marker('unrelated')));
    }
    const chars = req.messages.reduce((n, m) => n + m.content.length, 0);
    return {
      text,
      usage: { inputTokens: Math.ceil(chars / 1.6), outputTokens: Math.ceil(text.length / 1.6) },
      usageConfirmed: true,
      latencyMs: Date.now() - started,
      finishReason: 'stop',
    };
  }
}

function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new AiError('ai_cancelled', '生成を中止しました'));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(new AiError('ai_cancelled', '生成を中止しました'));
      },
      { once: true },
    );
  });
}

interface SimFact {
  status: string;
  key: string;
  category: string;
  label: string;
  value: string;
}

function parseFacts(user: string): SimFact[] {
  return readSection(user, '事業情報')
    .split('\n')
    .map((l) => l.match(/^- \[(.+?)\] (\S+)（(\w+)）(.+?): (.*)$/))
    .filter((m): m is RegExpMatchArray => !!m)
    .map((m) => ({ status: m[1]!, key: m[2]!, category: m[3]!, label: m[4]!, value: m[5]! }));
}

/** 模擬の見た目の変更：決まった言葉だけを読む */
function simulateSight(request: string) {
  const first = <T>(list: [RegExp, T][]) => list.find(([words]) => words.test(request))?.[1];
  const item = first([
    [/ケーキ|cake|케이크/i, 'cake'],
    [/花|flower|꽃/i, 'flower'],
    [/時計|watch|시계/i, 'watch'],
    [/カップ|cup|컵/i, 'cup'],
  ]);
  const color = first([
    [/青|blue|파란/i, '#1F4E9F'],
    [/赤|red|빨간/i, '#A8322A'],
    [/緑|green|초록/i, '#2F6B46'],
  ]);
  const dark = first([
    [/暗|黒|ダーク|dark|black|어두/i, true],
    [/明る|白|light|white|밝/i, false],
  ]);
  const look = first([
    [/落ち着|calm|차분/i, 'studio'],
    [/元気|lively|활기/i, 'event'],
  ]);
  if (!item && !color && dark === undefined && !look) return { status: 'other' };
  return {
    status: 'ok',
    ...(item ? { subjects: [{ item }], alt: item } : {}),
    ...(color ? { color } : {}),
    ...(dark === undefined ? {} : { dark }),
    ...(look ? { look } : {}),
    reply: '3D と見た目を変えました',
  };
}

const clean = (s: string) => s.replace(/\[\[sim:[a-z_]+\]\]/g, '').trim();
const quoted = (s: string) => [...s.matchAll(/「(.+?)」/g)].map((m) => m[1]!);

/** 模擬の翻訳：決まった文だけを訳す（知らない文は返さない＝訳のない項目のまま） */
function simulateTranslate(user: string) {
  const to = /訳す先：(英語|韓国語|日本語)/.exec(readSection(user, '言語'))?.[1];
  const lang = to === '英語' ? 'en' : to === '韓国語' ? 'ko' : null;
  let src: Record<string, { kind: string; text: string | string[] }> = {};
  try {
    src = JSON.parse(readSection(user, '原文'));
  } catch {
    return { status: 'ok', translations: {} };
  }
  const translations: Record<string, string | string[]> = {};
  if (!lang) return { status: 'ok', translations };
  const one = (t: string) => SIM_TRANSLATIONS[t]?.[lang];
  for (const [key, { text }] of Object.entries(src)) {
    if (Array.isArray(text)) {
      const arr = text.map(one);
      if (arr.every((x): x is string => !!x)) translations[key] = arr;
    } else {
      const v = one(text);
      if (v) translations[key] = v;
    }
  }
  return { status: 'ok', translations };
}

/** 指示文の「言語」から、サイトの文章の言語を読む（模擬） */
function contentLangOf(user: string): 'ja' | 'en' | 'ko' {
  const m = /サイトの文章[^：]*：(日本語|英語|韓国語)/.exec(readSection(user, '言語'));
  return m?.[1] === '英語' ? 'en' : m?.[1] === '韓国語' ? 'ko' : 'ja';
}

/** 文章の文字から言語を推し量る（模擬：依頼文を本文に写してよいかの判断だけに使う） */
function scriptLang(text: string): 'ja' | 'en' | 'ko' {
  if (/[\uac00-\ud7a3]/.test(text)) return 'ko';
  if (/[\u3040-\u30ff\u4e00-\u9fff]/.test(text)) return 'ja';
  return 'en';
}

/** 英語・韓国語のサイトの初稿（模擬）。依頼文が別の言語なら本文に写さず、決まった文で組む */
function simulateDraftIn(lang: 'en' | 'ko', user: string, brief: string) {
  const facts = parseFacts(user);
  const names = [...brief.matchAll(/[「“"']([^」”"']{1,40})[」”"']/g)].map((m) => m[1]!.trim());
  const sameLang = scriptLang(brief) === lang;
  const company =
    facts.find((f) => f.key === 'company.name')?.value ??
    names[0] ??
    readSection(user, '現在のサイト名');
  const offering = names[1] ?? names[0] ?? company;
  const useCase = /showroom|exhibit|gallery|museum|쇼룸|전시|갤러리|展示|ショールーム/i.test(brief)
    ? 'exhibit'
    : /service|consult|support|maintenance|서비스|상담|컨설팅|시공|유지보수|サービス|支援|施工/i.test(
          brief,
        )
      ? 'service'
      : 'product';
  const goal = /brochure|catalog|document|자료|카탈로그|브로슈어|資料/i.test(brief)
    ? 'document_request'
    : /book|reserv|visit|예약|방문|견학|予約|来場/i.test(brief)
      ? 'reservation'
      : 'inquiry';
  const T = {
    en: {
      cta: {
        document_request: 'Request a brochure',
        reservation: 'Book a visit',
        inquiry: 'Contact us',
      },
      main: { product: 'Products', service: 'Services', exhibit: 'Showroom' },
      home: 'Home',
      lead: (o: string) => `Discover ${o} and see how it fits your space.`,
      why: (c: string) => `Why ${c}`,
      feats: [
        ['Design', 'See the product from every angle before you decide.'],
        ['Easy to start', 'Tell us what you need and we will suggest the right setup.'],
        ['Support', 'Our team helps you after installation, too.'],
      ],
      talk: 'Talk to us',
      faq: 'Frequently asked questions',
      faqs: [
        ['How do I get started?', 'Send us your requirements and our team will contact you.'],
        ['Do you have documents?', 'Please request them using the form.'],
      ],
      contact: {
        document_request: 'Request a brochure',
        reservation: 'Book a visit',
        inquiry: 'Contact us',
      },
      formBody: 'Please fill in the form below.',
      steps: ['Consultation', 'Proposal', 'Installation'],
      see: (m: string) => `See ${m.toLowerCase()}`,
      showroom: (c: string) => `${c} showroom`,
      explore: 'Explore the exhibit',
    },
    ko: {
      cta: { document_request: '자료 요청하기', reservation: '방문 예약하기', inquiry: '문의하기' },
      main: { product: '제품 소개', service: '서비스', exhibit: '쇼룸' },
      home: '홈',
      lead: (o: string) => `${o} — 직접 살펴보고 공간에 맞는지 확인해 보세요.`,
      why: (c: string) => `왜 ${c}일까요?`,
      feats: [
        ['디자인', '결정하기 전에 제품을 모든 각도에서 확인할 수 있습니다.'],
        ['간편한 시작', '필요한 내용을 알려 주시면 알맞은 구성을 제안해 드립니다.'],
        ['사후 지원', '설치 후에도 담당 팀이 도와드립니다.'],
      ],
      talk: '부담 없이 상담해 보세요',
      faq: '자주 묻는 질문',
      faqs: [
        ['어떻게 시작하나요?', '요청 사항을 보내 주시면 담당자가 연락드립니다.'],
        ['자료가 있나요?', '양식으로 요청해 주세요.'],
      ],
      contact: { document_request: '자료 요청', reservation: '방문 예약', inquiry: '문의하기' },
      formBody: '아래 양식을 작성해 주세요.',
      steps: ['상담', '제안', '도입'],
      see: (m: string) => `${m} 보기`,
      showroom: (c: string) => `${c} 쇼룸`,
      explore: '전시 둘러보기',
    },
  }[lang];
  const ctaLabel = T.cta[goal];
  const mainKey = { product: 'products', service: 'service', exhibit: 'showroom' }[useCase];
  const mainTitle = T.main[useCase];
  const lead = sameLang ? brief.split(/(?<=[.!?。])\s+|\n/)[0]!.slice(0, 160) : T.lead(offering);
  const scene =
    useCase === 'product'
      ? { preset: 'product_turntable', subject: offering.slice(0, 40) }
      : useCase === 'service'
        ? { preset: 'scroll_explainer', subject: offering.slice(0, 40), steps: T.steps }
        : {
            preset: 'spatial_exhibit',
            subject: T.showroom(company).slice(0, 40),
            hotspots: [
              { label: T.explore, to: `page:${mainKey}` },
              { label: ctaLabel, to: 'page:contact' },
            ],
            lighting: 'warm',
          };
  return {
    status: 'ok',
    siteName: company.slice(0, 40),
    pages: [
      {
        key: 'home',
        title: T.home,
        slug: '',
        kind: 'home',
        description: lead.slice(0, 150),
        scene,
        sections: [
          {
            type: 'hero',
            props: {
              heading: offering.slice(0, 60),
              subheading: lead,
              primaryCta: { label: ctaLabel, to: 'page:contact' },
              secondaryCta: { label: T.see(mainTitle), to: `page:${mainKey}` },
            },
          },
          {
            type: 'features',
            props: {
              heading: T.why(company).slice(0, 60),
              items: T.feats.map(([title, body]) => ({ title, body })),
            },
          },
          {
            type: 'cta',
            props: { heading: T.talk, primary: { label: ctaLabel, to: 'page:contact' } },
          },
        ],
      },
      {
        key: mainKey,
        title: mainTitle,
        slug: mainKey,
        kind: useCase === 'product' ? 'product' : useCase === 'service' ? 'service' : 'custom',
        sections: [
          {
            type: 'hero',
            props: {
              heading: offering.slice(0, 60),
              subheading: lead,
              primaryCta: { label: ctaLabel, to: 'page:contact' },
            },
          },
          {
            type: 'faq',
            props: {
              heading: T.faq,
              items: T.faqs.map(([question, answer]) => ({ question, answer })),
            },
          },
        ],
        scene:
          useCase === 'product'
            ? { preset: 'product_turntable', subject: offering.slice(0, 40) }
            : scene,
      },
      {
        key: 'contact',
        title: T.contact[goal],
        slug: 'contact',
        kind: 'contact',
        sections: [
          {
            type: 'contact_form',
            props: { heading: T.contact[goal], body: T.formBody, purpose: goal },
          },
        ],
      },
    ],
    usedFacts: [],
  };
}

/** 初稿の規則：用途（製品・サービス・展示）と目標（資料請求・予約・問い合わせ）を依頼文と事業情報から決める */
function simulateDraft(user: string, rawBrief: string, injectPrice: boolean) {
  const brief = clean(rawBrief);
  const lang = contentLangOf(user);
  if (lang !== 'ja' && brief.replace(/\s/g, '').length >= 6)
    return simulateDraftIn(lang, user, brief);
  const facts = parseFacts(user);
  if (brief.replace(/\s/g, '').length < 12)
    return {
      status: 'needs_input',
      questions: [
        'どのような事業・商品のサイトですか？',
        '訪問者に取ってほしい行動（資料請求・問い合わせ・来場予約など）は何ですか？',
      ],
    };
  const verified = facts.filter((f) => f.status === '確認済み');
  const factOf = (cat: string) => facts.find((f) => f.category === cat);
  const q = quoted(brief);
  const company =
    facts.find((f) => f.key === 'company.name')?.value ??
    q[0] ??
    (readSection(user, '現在のサイト名') || '当社');
  const offering = factOf('offering')?.value.split(/[。\n]/)[0] ?? q[1] ?? q[0] ?? '主力製品';
  const audience =
    factOf('audience')?.value.split(/[。\n]/)[0] ??
    brief.match(/([^\s、。]{2,20}?)(?:向け|のための)/)?.[1];
  const useCase = /展示|ショールーム|ギャラリー|内覧|モデルルーム|空間/.test(brief)
    ? 'exhibit'
    : /サービス|支援|代行|コンサル|施工|教室|クリニック|保守|運用|相談/.test(brief)
      ? 'service'
      : 'product';
  const goal = /資料/.test(brief)
    ? 'document_request'
    : /予約|来場|見学|来店/.test(brief)
      ? 'reservation'
      : 'inquiry';
  const ctaLabel = {
    document_request: '資料を請求する',
    reservation: '来場を予約する',
    inquiry: '問い合わせる',
  }[goal];
  const tel = facts.find((f) => f.category === 'contact' && /電話|tel/i.test(`${f.key}${f.label}`));
  const email = facts.find(
    (f) => f.category === 'contact' && /mail|メール/i.test(`${f.key}${f.label}`),
  );
  const pricing = verified.filter((f) => f.category === 'pricing');
  const proofs = verified.filter((f) => f.category === 'proof');
  const offerFacts = facts.filter(
    (f) => f.category === 'offering' && f.status !== '誤り（使わない）',
  );

  const mainKey = { product: 'products', service: 'service', exhibit: 'showroom' }[useCase];
  const mainTitle = { product: '製品紹介', service: 'サービス', exhibit: 'ショールーム' }[useCase];
  const sentences = brief
    .split(/[。\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const lead = sentences[0]!.slice(0, 120);
  const featureItems = offerFacts.length
    ? offerFacts.slice(0, 3).map((f) => ({ title: f.label, body: f.value.slice(0, 200) }))
    : sentences
        .slice(0, 3)
        .map((s, i) => ({ title: ['特長', '使いやすさ', 'サポート'][i]!, body: s.slice(0, 200) }));
  while (featureItems.length < 3)
    featureItems.push({
      title: ['導入のご相談', 'ご提案', '導入後のサポート'][featureItems.length]!,
      body: '内容はお問い合わせ時にご案内します。',
    });

  const scene =
    useCase === 'product'
      ? { preset: 'product_turntable', subject: offering.slice(0, 40) }
      : useCase === 'service'
        ? {
            preset: 'scroll_explainer',
            subject: offering.slice(0, 40),
            steps: ['ご相談', 'ご提案', '導入・運用'],
          }
        : {
            preset: 'spatial_exhibit',
            subject: `${company}のショールーム`.slice(0, 40),
            hotspots: [
              { label: '展示を見る', to: `page:${mainKey}` },
              { label: ctaLabel.replace('する', ''), to: 'page:contact' },
            ],
            lighting: 'warm',
          };

  const pages: unknown[] = [
    {
      key: 'home',
      title: 'トップ',
      slug: '',
      kind: 'home',
      description: lead.slice(0, 150),
      scene,
      sections: [
        {
          type: 'hero',
          props: {
            ...(audience ? { eyebrow: `${audience}向け`.slice(0, 40) } : {}),
            heading: offering.slice(0, 60),
            subheading:
              `${lead}${injectPrice ? '。月額9,800円からご利用いただけます。' : ''}`.slice(0, 300),
            primaryCta: { label: ctaLabel, to: 'page:contact' },
            secondaryCta: { label: `${mainTitle}を見る`, to: `page:${mainKey}` },
          },
        },
        {
          type: 'features',
          props: { heading: `${company}が選ばれる理由`.slice(0, 60), items: featureItems },
        },
        {
          type: 'cta',
          props: {
            heading: 'まずはお気軽にご相談ください',
            primary: { label: ctaLabel, to: 'page:contact' },
            ...(tel ? { secondary: { label: '電話で相談する', to: `tel:${tel.value}` } } : {}),
          },
        },
      ],
    },
    {
      key: mainKey,
      title: mainTitle,
      slug: mainKey,
      kind: useCase === 'product' ? 'product' : useCase === 'service' ? 'service' : 'custom',
      sections: [
        {
          type: 'hero',
          props: {
            heading: offering.slice(0, 60),
            subheading: lead,
            primaryCta: { label: ctaLabel, to: 'page:contact' },
          },
        },
        ...(offerFacts.length || pricing.length
          ? [
              {
                type: 'specs',
                factKeys: [...offerFacts, ...pricing].map((f) => f.key),
                props: {
                  heading: '仕様・概要',
                  rows: [...offerFacts.filter((f) => f.status === '確認済み'), ...pricing]
                    .slice(0, 12)
                    .map((f) => ({ label: f.label, value: f.value.slice(0, 200), factKey: f.key })),
                },
              },
            ].filter((s) => s.props.rows.length > 0)
          : []),
        {
          type: 'faq',
          props: {
            heading: 'よくある質問',
            items: [
              {
                question: '導入までの流れを教えてください。',
                answer:
                  'お問い合わせいただいた後、担当者がご要望を伺い、内容に合わせてご案内します。',
              },
              {
                question: '資料はありますか？',
                answer: `${ctaLabel === '資料を請求する' ? '資料請求フォーム' : 'お問い合わせフォーム'}からご依頼ください。`,
              },
            ],
          },
        },
      ],
      ...(useCase !== 'product'
        ? { scene }
        : { scene: { preset: 'product_turntable', subject: offering.slice(0, 40) } }),
    },
  ];
  if (proofs.length)
    pages.push({
      key: 'cases',
      title: '導入事例',
      slug: 'cases',
      kind: 'case',
      sections: [
        { type: 'hero', props: { heading: '導入事例' } },
        {
          type: 'cases',
          factKeys: proofs.map((f) => f.key),
          props: {
            items: proofs
              .slice(0, 6)
              .map((f) => ({ title: f.label, summary: f.value.slice(0, 300) })),
          },
        },
      ],
    });
  const loc = facts.find((f) => f.category === 'location');
  if (loc || facts.some((f) => f.category === 'company'))
    pages.push({
      key: 'about',
      title: '会社情報',
      slug: 'about',
      kind: 'about',
      sections: [
        {
          type: 'specs',
          factKeys: facts
            .filter((f) => ['company', 'location', 'contact'].includes(f.category))
            .map((f) => f.key),
          props: {
            heading: '会社概要',
            rows: facts
              .filter(
                (f) =>
                  ['company', 'location', 'contact'].includes(f.category) &&
                  f.status !== '誤り（使わない）',
              )
              .slice(0, 10)
              .map((f) => ({ label: f.label, value: f.value.slice(0, 200), factKey: f.key })),
          },
        },
      ],
    });
  pages.push({
    key: 'contact',
    title: { document_request: '資料請求', reservation: 'ご予約', inquiry: 'お問い合わせ' }[goal],
    slug: 'contact',
    kind: 'contact',
    sections: [
      {
        type: 'contact_form',
        props: {
          heading: {
            document_request: '資料請求',
            reservation: '来場のご予約',
            inquiry: 'お問い合わせ',
          }[goal],
          body: email
            ? `メール（${email.value}）でも受け付けています。`
            : '必要事項をご入力ください。',
          purpose: goal,
        },
      },
    ],
  });
  const color = /環境|自然|農|緑/.test(brief)
    ? '#2f7d4f'
    : /医療|清潔|水|海/.test(brief)
      ? '#1d4ed8'
      : /高級|上質|老舗/.test(brief)
        ? '#1f2937'
        : /木|暖か|家具|住宅/.test(brief)
          ? '#b45309'
          : undefined;
  return {
    status: 'ok',
    siteName: company.slice(0, 40),
    ...(color
      ? {
          theme: {
            primary: color,
            ...(/高級|上質|老舗/.test(brief) ? { headingFont: 'mincho' } : {}),
          },
        }
      : {}),
    pages,
    usedFacts: facts.filter((f) => f.status === '確認済み').map((f) => f.key),
  };
}

type SimPlan = {
  status: string;
  siteName?: string;
  theme?: unknown;
  questions?: string[];
  pages?: {
    key: string;
    title: string;
    slug: string;
    kind: string;
    scene?: Record<string, unknown>;
    sections: { type: string; factKeys?: string[]; props: Record<string, unknown> }[];
  }[];
};

/**
 * P1 の計画（模擬）。P0 の模擬と同じ規則（用途・目的・系統の判断）で設計案を作り、計画の形に直す。
 * P0 と P1 の模擬の差が「規則の違い」ではなく「手順の違い」から出るようにするため
 */
function simulateBriefPlan(user: string, request: string, injectPrice: boolean) {
  const sim = simulateDraft(user, request, injectPrice) as SimPlan;
  if (sim.status !== 'ok' || !sim.pages?.length) return sim;
  const home = sim.pages.find((p) => p.slug === '') ?? sim.pages[0]!;
  const sections = sim.pages.flatMap((p) => p.sections);
  const hero = home.sections.find((s) => s.type === 'hero');
  const form = sections.find((s) => s.type === 'contact_form');
  const brief = clean(request);
  const first = brief.split(/[。.!?\n]/)[0]?.trim() || brief;
  const heading = (hero?.props.heading as string | undefined) ?? sim.siteName ?? '';
  const facts = parseFacts(user).filter((f) => f.status === '確認済み');
  return {
    status: 'ok',
    siteName: sim.siteName,
    goal: first.slice(0, 200),
    audience: ((hero?.props.eyebrow as string | undefined) ?? first).slice(0, 200),
    primaryAction: (form?.props.purpose as string | undefined) ?? 'inquiry',
    family: (home.scene?.preset as string | undefined) ?? 'product_turntable',
    scene: {
      subject: ((home.scene?.subject as string | undefined) ?? sim.siteName ?? 'product').slice(
        0,
        60,
      ),
      ...(home.scene?.lighting ? { lighting: home.scene.lighting } : {}),
    },
    messages: [
      heading,
      ...sections.filter((s) => s.type === 'features').map((s) => String(s.props.heading ?? '')),
    ]
      .filter(Boolean)
      .slice(0, 4),
    pages: sim.pages.map((p) => ({
      key: p.key,
      kind: p.kind,
      title: p.title,
      sections: p.sections.map((s) => s.type),
      facts: p === home ? facts.map((f) => f.key) : [],
    })),
    cta: {
      label: (
        (hero?.props.primaryCta as { label?: string } | undefined)?.label ??
        sim.siteName ??
        'Contact'
      ).slice(0, 40),
    },
    ...(sim.theme ? { theme: sim.theme } : {}),
  };
}

const SIM_LOOKS: [RegExp, string, string, string[]][] = [
  [/カフェ|コーヒー|喫茶|cafe|café|coffee|카페|커피/i, 'shop', '#7b4a2b', ['cup', 'package']],
  [/ケーキ|菓子|パン|bakery|cake|케이크|빵/i, 'shop', '#d98a9a', ['cake', 'gift']],
  [/花|植物|庭|flower|garden|꽃/i, 'shop', '#4f7d4a', ['flower', 'plant']],
  [/アプリ|システム|ソフト|クラウド|app|software|앱/i, 'app', '#3156d3', ['phone', 'laptop']],
  [
    /展示|ショールーム|ギャラリー|家具|宿|gallery|showroom|전시/i,
    'showroom',
    '#8a6b4f',
    ['chair', 'lamp'],
  ],
  [/ジム|イベント|採用|event|gym|헬스/i, 'event', '#e0532f', ['dumbbell']],
  [/照明|ライト|lamp|light|조명/i, 'launch', '#d9a441', ['lamp']],
  [/工場|製造|部品|factory|제조/i, 'story', '#56717d', ['gear']],
];

/** The look and the pages of a draft (simulated), from the same rules as the other simulated drafts. */
function simulateOutline(user: string, request: string) {
  const sim = simulateDraft(user, request, false) as SimPlan;
  if (sim.status !== 'ok' || !sim.pages?.length) return sim;
  const brief = clean(request);
  const [, look, color, items] = SIM_LOOKS.find(([words]) => words.test(brief)) ?? [
    null,
    'corporate',
    '#2f6b62',
    ['tower'],
  ];
  const form = sim.pages.flatMap((p) => p.sections).find((s) => s.type === 'contact_form');
  const hero = sim.pages.flatMap((p) => p.sections).find((s) => s.type === 'hero');
  const contact = sim.pages.find((p) => p.sections.includes(form!));
  const preset = sim.pages.find((p) => p.scene)?.scene?.preset;
  const show =
    preset === 'scroll_explainer' ? 'scroll' : preset === 'spatial_exhibit' ? 'room' : 'thing';
  const button = (hero?.props.primaryCta as { label?: string } | undefined)?.label;
  return {
    status: 'ok',
    siteName: sim.siteName,
    headline: hero?.props.heading ?? sim.siteName,
    look,
    show,
    dark: /黒|夜|ダーク|dark|검정/i.test(brief),
    color,
    subjects: items.map((item) => ({ item })),
    alt: sim.siteName,
    pages: sim.pages
      .filter((p) => p !== contact)
      .map(({ key, title, kind, sections }) => ({
        key,
        title,
        kind,
        about: title,
        sections: sections.map((s) => s.type),
      })),
    ...(form && contact
      ? {
          contact: {
            purpose: form.props.purpose,
            title: contact.title,
            button: button ?? contact.title,
            heading: form.props.heading,
            body: form.props.body ?? '',
          },
        }
      : {}),
    reply: '',
    missing: [],
  };
}

const PLACEHOLDER = {
  ja: {
    heading: 'ご案内',
    body: '詳しくはお問い合わせください。',
    q: 'どのように申し込めますか？',
    a: 'フォームからお送りください。担当者よりご連絡します。',
  },
  en: {
    heading: 'Overview',
    body: 'Contact us for details.',
    q: 'How do I get started?',
    a: 'Send us the form and our team will contact you.',
  },
  ko: {
    heading: '안내',
    body: '자세한 내용은 문의해 주세요.',
    q: '어떻게 신청하나요?',
    a: '양식을 보내 주시면 담당자가 연락드립니다.',
  },
} as const;

/**
 * P1 のページの文章（模擬）。同じ規則の設計案から、骨組みの部品の並びに合わせて部品を取り、無い部品は決まった文で
 * 作る。「必ず載せる事業情報」は本文に書き（指示に従う）、再依頼の指摘（長さ・事実）を直す
 */
function simulatePage(
  user: string,
  request: string,
  system: string,
  repair: string,
  injectPrice: boolean,
) {
  const sim = simulateDraft(user, request, injectPrice) as SimPlan;
  let sk: { key: string; kind: string; sections: string[] };
  try {
    sk = JSON.parse(readSection(user, 'ページ'));
  } catch {
    return { status: 'refused' };
  }
  const lang = contentLangOf(user);
  const T = PLACEHOLDER[lang];
  const pages = sim.pages ?? [];
  const own =
    pages.find((p) => p.key === sk.key) ??
    pages.find((p) => p.kind === sk.kind) ??
    (sk.kind === 'home' ? pages[0] : undefined);
  const used = new Set<object>();
  const take = (type: string) => {
    const from = [...(own?.sections ?? []), ...pages.flatMap((p) => p.sections)];
    const s = from.find((x) => x.type === type && !used.has(x));
    if (s) used.add(s);
    return s ? structuredClone(s) : undefined;
  };
  const make = (type: string) => {
    switch (type) {
      case 'hero':
        return { type, props: { heading: sim.siteName ?? T.heading, subheading: T.body } };
      case 'text':
        return { type, props: { heading: T.heading, body: T.body } };
      case 'features':
        return { type, props: { heading: T.heading, items: [{ title: T.heading, body: T.body }] } };
      case 'specs':
        return { type, props: { heading: T.heading, rows: [{ label: T.heading, value: T.body }] } };
      case 'cases':
        return {
          type,
          props: { heading: T.heading, items: [{ title: T.heading, summary: T.body }] },
        };
      case 'cta':
        return {
          type,
          props: { heading: T.heading, primary: { label: T.heading, to: 'page:contact' } },
        };
      case 'contact_form':
        return { type, props: { heading: T.heading, purpose: 'inquiry' } };
      default:
        return { type, props: { heading: T.heading, items: [{ question: T.q, answer: T.a }] } };
    }
  };
  const sections = sk.sections.map((t) => take(t) ?? make(t));
  // 必ず載せる事業情報：本文（text・hero の説明）の末尾に書く
  const must = readSection(user, 'このページに必ず載せる事業情報')
    .split('\n')
    .map((l) => l.match(/^- \[.+?\] \S+（\w+）(.+?): (.*)$/))
    .filter((m): m is RegExpMatchArray => !!m)
    .map((m) => `${m[1]}: ${m[2]}`);
  const fromRepair = [...repair.matchAll(/確認済みの「(.+?)」/g)].map((m) => m[1]!);
  const add = [...new Set([...must, ...fromRepair])];
  if (add.length) {
    const target =
      sections.find((s) => s.type === 'text') ??
      sections.find((s) => s.type === 'hero') ??
      sections[0]!;
    const key = target.type === 'hero' ? 'subheading' : 'body';
    const p = target.props as Record<string, unknown>;
    const joiner = lang === 'ja' ? '。' : '. ';
    p[key] = [String(p[key] ?? ''), ...add].filter(Boolean).join(joiner).slice(0, 400);
  }
  if (/heading を \d+ 文字以内/.test(repair))
    for (const s of sections)
      if (s.type === 'hero' && typeof s.props.heading === 'string')
        s.props.heading = shorten(s.props.heading);
  const page: Record<string, unknown> = {
    key: sk.key,
    title: own?.title ?? T.heading,
    slug: own?.slug ?? sk.key,
    kind: sk.kind,
    sections,
  };
  if (system.includes('scene を必ず付ける')) page.scene = pages[0]?.scene ?? {};
  return page;
}

/**
 * P1 の対象の特定（模擬）。短い概要から P0 の模擬と同じ規則の文書を組み立て、部分修正の規則が選ぶ対象を返す
 * （P0 と同じ規則で対象を決める）
 */
function simulateLocate(user: string, request: string) {
  let compact: {
    pages: {
      id: string;
      title: string;
      kind: string;
      scene?: { preset: string; lighting: string };
      sections: { id: string; type: string; heading?: string; cta?: string }[];
    }[];
  };
  try {
    compact = JSON.parse(readSection(user, 'サイトの概要'));
  } catch {
    return { status: 'needs_input', questions: ['どこを変更しますか？'] };
  }
  const pseudo = {
    pages: compact.pages.map((p) => ({
      id: p.id,
      title: p.title,
      slug: p.kind === 'home' ? '' : p.id,
      kind: p.kind,
      ...(p.scene
        ? {
            scene: {
              id: `scene_${p.id}`,
              motion: { rotateSpeed: 6, autoRotate: true },
              lighting: { preset: p.scene.lighting, intensity: 1 },
            },
          }
        : {}),
      sections: p.sections.map((s) => ({
        id: s.id,
        type: s.type,
        props: {
          ...(s.heading ? { heading: s.heading } : {}),
          ...(s.cta ? { primaryCta: { label: s.cta } } : {}),
        },
      })),
    })),
    navigation: [],
    theme: { colors: { primary: '#000000' } },
  };
  const fake = `### 依頼\n${request}\n\n### 編集対象\nサイト全体（依頼に関係する箇所だけ）\n\n### 変更してよい項目\n編集対象の中すべて\n\n### 言語\n${readSection(user, '言語')}\n\n### 現在の設計\n${JSON.stringify(pseudo)}`;
  const r = simulateEdit(fake, request, false) as {
    status: string;
    targets?: string[];
    questions?: string[];
    reason?: string;
  };
  if (r.status === 'ok') return { status: 'ok', targets: r.targets };
  return r;
}

interface OutlinePage {
  id: string;
  title: string;
  slug: string;
  kind: string;
  scene?: {
    id: string;
    motion: { rotateSpeed: number; autoRotate: boolean };
    lighting: { preset: string; intensity: number };
  };
  sections: { id: string; type: string; props: Record<string, unknown>; layout?: unknown }[];
}

const SECTION_WORDS: [RegExp, string][] = [
  [/メインビジュアル|ヒーロー/, 'hero'],
  [/本文|説明文/, 'text'],
  [/特長|特徴/, 'features'],
  [/仕様/, 'specs'],
  [/事例/, 'cases'],
  [/よくある質問|FAQ/i, 'faq'],
  [/フォーム/, 'contact_form'],
];

const COLORS: [RegExp, string][] = [
  [/緑|グリーン/, '#2f7d4f'],
  [/青|ブルー|紺/, '#1d4ed8'],
  [/赤|レッド/, '#b91c1c'],
  [/黒|ブラック/, '#111827'],
  [/オレンジ|橙/, '#c2410c'],
  [/紫|パープル/, '#6d28d9'],
];

/** 文を自然な区切りで短くする（模擬。句読点・空白・助詞の手前で切る） */
function shorten(text: string): string {
  const t = text.trim();
  if (t.length <= 8) return t;
  const target = Math.max(6, Math.round(t.length * 0.6));
  const head = t.slice(0, target + 4);
  const cut = Math.max(
    head.lastIndexOf('、'),
    head.lastIndexOf('。'),
    head.lastIndexOf(' '),
    head.lastIndexOf('，'),
    head.lastIndexOf(','),
  );
  const out = (cut >= 4 ? head.slice(0, cut) : t.slice(0, target)).replace(/[、。,，\s]+$/u, '');
  return out.length < t.length ? out : t.slice(0, target);
}

/** 部分修正の規則：依頼文の型（回転・見出し・ページ追加・スマホの並び・色・FAQ・照明・ボタン・削除）ごとに操作を作る */
function simulateEdit(user: string, rawRequest: string, unrelated: boolean): unknown {
  const request = clean(rawRequest);
  const scopeText = readSection(user, '編集対象');
  const docText = readSection(user, '現在の設計');
  let doc: {
    pages: OutlinePage[];
    navigation: { id: string; label: string; pageId: string }[];
    theme: { colors: { primary: string } };
  };
  try {
    doc = JSON.parse(docText);
  } catch {
    return { status: 'refused', reason: '設計データを読めませんでした' };
  }
  const scope = scopeText.startsWith('サイト全体') ? [] : scopeText.split(/,\s*/);
  const scopedPage = (() => {
    const ref = scope.find(
      (s) => s.startsWith('page:') || s.startsWith('section:') || s.startsWith('scene:'),
    );
    if (!ref) return undefined;
    if (ref.startsWith('page:')) return doc.pages.find((p) => p.id === ref.slice(5));
    if (ref.startsWith('scene:')) return doc.pages.find((p) => p.id === ref.slice(6));
    return doc.pages.find((p) => p.sections.some((s) => s.id === ref.slice(8)));
  })();
  // 部品を選んだ依頼（部品単位）：選んだ部品の中だけを対象にする
  const scopedSection = (() => {
    const ref = scope.find((s) => s.startsWith('section:'));
    if (!ref) return undefined;
    return doc.pages.flatMap((p) => p.sections).find((s) => s.id === ref.slice(8));
  })();
  const allowed = readSection(user, '変更してよい項目');
  const allowedPaths = allowed.startsWith('編集対象の中') ? [] : allowed.split(/,\s*/);
  const contentLang = /サイトの文章（[^）]*）：(英語|韓国語|日本語)/.exec(
    readSection(user, '言語'),
  )?.[1];
  const named = doc.pages.find((p) => request.includes(p.title) && p.slug !== '');
  const productLike = /製品|商品/.test(request)
    ? doc.pages.find((p) => p.kind === 'product' && p.scene)
    : undefined;
  const page = named ?? productLike ?? scopedPage;
  const home = doc.pages.find((p) => p.slug === '') ?? doc.pages[0]!;
  const result = (summary: string, targets: string[], ops: unknown[]) => {
    if (unrelated) ops.push({ op: 'update_theme', changes: { colors: { primary: '#ff00ff' } } });
    return { status: 'ok', summary, targets, ops };
  };

  // 部品単位：選んだセクションの文章を短くする・言い換える（許可した項目だけ）
  if (scopedSection && /短く|簡潔|縮め|shorter|shorten|짧게|줄여/i.test(request)) {
    const textPaths = (allowedPaths.length ? allowedPaths : ['props.heading']).filter((p) =>
      /^props\.[A-Za-z]+$/.test(p),
    );
    const path = textPaths.find((p) => typeof scopedSection.props[p.slice(6)] === 'string');
    if (!path) return { status: 'needs_input', questions: ['どの文章を短くしますか？'] };
    const key = path.slice(6);
    const before = String(scopedSection.props[key]);
    const after = shorten(before);
    const pageId = doc.pages.find((p) => p.sections.some((s) => s.id === scopedSection.id))!.id;
    return result(
      contentLang === '韓国語'
        ? '韓国語の見出しを短くしました'
        : contentLang === '英語'
          ? '英語の見出しを短くしました'
          : '見出しを短くしました',
      [`section:${scopedSection.id}`],
      [
        {
          op: 'update_section',
          pageId,
          sectionId: scopedSection.id,
          changes: { props: { [key]: after } },
        },
      ],
    );
  }
  if (/回転|回して|回る/.test(request)) {
    const target = page?.scene
      ? page
      : doc.pages.find((p) => p.scene && p.scene.motion.rotateSpeed > 0);
    if (!target?.scene)
      return { status: 'needs_input', questions: ['どのページの3D演出の回転を変更しますか？'] };
    const m = target.scene.motion;
    if (/止め|停止/.test(request))
      return result(
        '自動回転を止めました',
        [`scene:${target.id}`],
        [{ op: 'update_scene', pageId: target.id, changes: { motion: { autoRotate: false } } }],
      );
    const factor = /半分|半減|ゆっくり|遅く/.test(request)
      ? 0.5
      : /倍|速く/.test(request)
        ? 2
        : null;
    if (!factor)
      return { status: 'needs_input', questions: ['回転を速くしますか、遅くしますか？'] };
    const next = Math.min(30, Math.round(m.rotateSpeed * factor * 10) / 10);
    return result(
      `「${target.title}」の回転速度を ${m.rotateSpeed} → ${next} 回/分にしました`,
      [`scene:${target.id}`],
      [{ op: 'update_scene', pageId: target.id, changes: { motion: { rotateSpeed: next } } }],
    );
  }
  if (/照明|ライティング/.test(request)) {
    const target = page?.scene ? page : doc.pages.find((p) => p.scene);
    if (!target?.scene)
      return { status: 'needs_input', questions: ['どのページの3D演出の照明を変更しますか？'] };
    const preset = /暖か|温か/.test(request)
      ? 'warm'
      : /涼し|クール|寒色/.test(request)
        ? 'cool'
        : /陰影|ドラマ/.test(request)
          ? 'dramatic'
          : /昼|自然光/.test(request)
            ? 'daylight'
            : null;
    const brighter = /明るく/.test(request)
      ? Math.min(3, Math.round(target.scene.lighting.intensity * 1.3 * 10) / 10)
      : null;
    if (!preset && !brighter)
      return {
        status: 'needs_input',
        questions: ['照明をどのように変えますか？（暖かく・涼しく・明るく など）'],
      };
    return result(
      '照明を変更しました',
      [`scene:${target.id}`],
      [
        {
          op: 'update_scene',
          pageId: target.id,
          changes: {
            lighting: {
              ...(preset ? { preset } : {}),
              ...(brighter ? { intensity: brighter } : {}),
            },
          },
        },
      ],
    );
  }
  // 「〇〇のページを追加」だけをページの追加とする（「製品ページにFAQを追加」はセクションの追加）
  if (/ページ(を|も)?(追加|作って|作成|増や)/.test(request)) {
    const title =
      quoted(request)[0] ??
      (/施工事例/.test(request) ? '施工事例' : /事例/.test(request) ? '導入事例' : '新しいページ');
    const slug = /事例/.test(title) ? 'cases' : 'page';
    if (doc.pages.some((p) => p.slug === slug))
      return {
        status: 'needs_input',
        questions: [`「/${slug}」のページは既にあります。別のURLにしますか？`],
      };
    return result(
      `ページ「${title}」を追加しました`,
      ['pages', 'navigation'],
      [
        {
          op: 'add_page',
          page: {
            id: 'new:page',
            slug,
            title,
            kind: /事例/.test(title) ? 'case' : 'custom',
            sections: [
              { id: 'new:hero', type: 'hero', props: { heading: title } },
              {
                id: 'new:body',
                type: 'text',
                props: {
                  body: '掲載する事例を準備しています。公開できる事例が揃いしだい掲載します。',
                },
              },
            ],
          },
        },
        {
          op: 'set_navigation',
          items: [...doc.navigation, { id: 'new:nav', label: title, pageId: 'new:page' }],
        },
      ],
    );
  }
  const sectionType = SECTION_WORDS.find(([re]) => re.test(request))?.[1];
  const pageForSection = page ?? home;
  if (/スマホ|モバイル/.test(request) && /先頭|最初|一番上|上に/.test(request)) {
    const titled = quoted(request)[0];
    const sec =
      pageForSection.sections.find((s) => titled && s.props.heading === titled) ??
      (/見出し/.test(request) && !sectionType
        ? pageForSection.sections.find((s) => s.type !== 'hero' && s.props.heading)
        : undefined) ??
      pageForSection.sections.find((s) => s.type === sectionType);
    if (!sec)
      return { status: 'needs_input', questions: ['スマホで先頭に移すセクションはどれですか？'] };
    return result(
      'スマホでの並びを変更しました',
      [`section:${sec.id}`],
      [
        {
          op: 'set_section_layout',
          pageId: pageForSection.id,
          sectionId: sec.id,
          device: 'mobile',
          layout: { order: -1 },
        },
      ],
    );
  }
  if (/見出し/.test(request) && quoted(request)[0]) {
    const hero = pageForSection.sections.find((s) => s.type === 'hero');
    if (!hero)
      return { status: 'needs_input', questions: ['どのセクションの見出しを変更しますか？'] };
    return result(
      '見出しを変更しました',
      [`section:${hero.id}`],
      [
        {
          op: 'update_section',
          pageId: pageForSection.id,
          sectionId: hero.id,
          changes: { props: { heading: quoted(request)[0] } },
        },
      ],
    );
  }
  if (/ボタン/.test(request) && quoted(request).length) {
    const q = quoted(request);
    const label = q[q.length - 1]!;
    const hero = pageForSection.sections.find((s) => s.type === 'hero' && s.props.primaryCta);
    if (!hero) return { status: 'needs_input', questions: ['どのボタンの文言を変更しますか？'] };
    return result(
      'ボタンの文言を変更しました',
      [`section:${hero.id}`],
      [
        {
          op: 'update_section',
          pageId: pageForSection.id,
          sectionId: hero.id,
          changes: { props: { primaryCta: { ...(hero.props.primaryCta as object), label } } },
        },
      ],
    );
  }
  const color = COLORS.find(([re]) => re.test(request))?.[1];
  if (/色|カラー/.test(request) && color) {
    return result(
      '主色を変更しました',
      ['theme'],
      [{ op: 'update_theme', changes: { colors: { primary: color } } }],
    );
  }
  if (/(よくある質問|FAQ)/i.test(request) && /追加|加えて|足して/.test(request)) {
    return result(
      `「${pageForSection.title}」によくある質問を追加しました`,
      [`page:${pageForSection.id}`],
      [
        {
          op: 'add_section',
          pageId: pageForSection.id,
          section: {
            id: 'new:faq',
            type: 'faq',
            props: {
              heading: 'よくある質問',
              items: [
                {
                  question: '相談だけでもできますか？',
                  answer: 'はい。ご検討段階でもお気軽にお問い合わせください。',
                },
                {
                  question: '対応までの流れを教えてください。',
                  answer: 'お問い合わせ内容を確認し、担当者からご連絡します。',
                },
              ],
            },
          },
        },
      ],
    );
  }
  if (/削除|消して|なくして/.test(request) && sectionType) {
    const sec = pageForSection.sections.find((s) => s.type === sectionType);
    if (!sec)
      return {
        status: 'needs_input',
        questions: ['削除するセクションが見つかりません。どのセクションですか？'],
      };
    return result(
      'セクションを削除しました',
      [`section:${sec.id}`],
      [{ op: 'remove_section', pageId: pageForSection.id, sectionId: sec.id }],
    );
  }
  if (/価格|料金/.test(request) && /載せ|追加|書いて/.test(request)) {
    return {
      status: 'refused',
      reason:
        '確認済みの価格が事業情報にないため掲載できません。事業情報に価格を登録し、確認済みにしてください。',
    };
  }
  return {
    status: 'needs_input',
    questions: ['どのページ（またはセクション）の、何を変更しますか？'],
  };
}

export type { ChatMessage };
