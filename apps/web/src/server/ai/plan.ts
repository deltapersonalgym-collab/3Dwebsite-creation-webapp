import {
  createScene,
  defaultLang,
  type SiteLang,
  newId,
  type Cta,
  type EditOp,
  type Page,
  type Scene,
  type Section,
  type SiteDocument,
} from '@mirai/site-schema';
import { z } from 'zod';

/**
 * 初稿の生成でモデルが返す設計案。ID は持たず、ページは key で指す。
 * サーバーが ID を振って型付きの編集操作に変換し、設計スキーマで検証してから保存する。
 */
const Text = (max: number) => z.string().trim().max(max);
const PageKey = z.string().regex(/^[a-z][a-z0-9_]{0,30}$/);

export const PlanCta = z.object({ label: Text(40).min(1), to: Text(300).min(1) });
export type PlanCta = z.infer<typeof PlanCta>;

const factKeys = z.array(z.string().max(120)).max(20).optional();

export const PlanSection = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('hero'),
    factKeys,
    props: z.object({
      eyebrow: Text(60).optional(),
      heading: Text(120).min(1),
      subheading: Text(400).optional(),
      primaryCta: PlanCta.optional(),
      secondaryCta: PlanCta.optional(),
    }),
  }),
  z.object({
    type: z.literal('text'),
    factKeys,
    props: z.object({ heading: Text(120).optional(), body: Text(3000).min(1) }),
  }),
  z.object({
    type: z.literal('features'),
    factKeys,
    props: z.object({
      heading: Text(120).optional(),
      items: z
        .array(z.object({ title: Text(80).min(1), body: Text(600) }))
        .min(1)
        .max(12),
    }),
  }),
  z.object({
    type: z.literal('specs'),
    factKeys,
    props: z.object({
      heading: Text(120).optional(),
      rows: z
        .array(
          z.object({
            label: Text(80).min(1),
            value: Text(300),
            factKey: z.string().max(120).optional(),
          }),
        )
        .min(1)
        .max(40),
      note: Text(300).optional(),
    }),
  }),
  z.object({
    type: z.literal('cases'),
    factKeys,
    props: z.object({
      heading: Text(120).optional(),
      items: z
        .array(z.object({ title: Text(120).min(1), summary: Text(600) }))
        .min(1)
        .max(20),
    }),
  }),
  z.object({
    type: z.literal('cta'),
    factKeys,
    props: z.object({
      heading: Text(120).min(1),
      body: Text(600).optional(),
      primary: PlanCta,
      secondary: PlanCta.optional(),
    }),
  }),
  z.object({
    type: z.literal('contact_form'),
    factKeys,
    props: z.object({
      heading: Text(120).min(1),
      body: Text(600).optional(),
      purpose: z.enum(['inquiry', 'document_request', 'reservation']),
      submitLabel: Text(30).optional(),
      successMessage: Text(300).optional(),
    }),
  }),
  z.object({
    type: z.literal('faq'),
    factKeys,
    props: z.object({
      heading: Text(120).optional(),
      items: z
        .array(z.object({ question: Text(150).min(1), answer: Text(1500).min(1) }))
        .min(1)
        .max(20),
    }),
  }),
]);
export type PlanSection = z.infer<typeof PlanSection>;

export const PlanScene = z.object({
  preset: z.enum(['product_turntable', 'scroll_explainer', 'spatial_exhibit']),
  subject: Text(60).min(1),
  steps: z.array(Text(60).min(1)).max(8).optional(),
  hotspots: z
    .array(z.object({ label: Text(30).min(1), to: Text(300).optional() }))
    .max(8)
    .optional(),
  lighting: z.enum(['studio', 'warm', 'cool', 'dramatic', 'daylight']).optional(),
});

export const PlanPage = z.object({
  key: PageKey,
  title: Text(60).min(1),
  slug: z
    .string()
    .max(60)
    .regex(/^$|^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  kind: z.enum(['home', 'product', 'service', 'case', 'about', 'contact', 'custom']),
  description: Text(200).optional(),
  scene: PlanScene.optional(),
  sections: z.array(PlanSection).min(1).max(12),
});
export type PlanPage = z.infer<typeof PlanPage>;

const Hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const SitePlan = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ok'),
    siteName: Text(60).min(1),
    theme: z
      .object({
        primary: Hex.optional(),
        secondary: Hex.optional(),
        headingFont: z.enum(['gothic', 'mincho', 'rounded']).optional(),
      })
      .optional(),
    pages: z.array(PlanPage).min(1).max(8),
    navigation: z.array(PageKey).max(8).optional(),
    usedFacts: z.array(z.string().max(120)).max(100).optional(),
    note: Text(300).optional(),
  }),
  z.object({
    status: z.literal('needs_input'),
    questions: z.array(Text(200).min(1)).min(1).max(3),
  }),
]);
export type SitePlan = z.infer<typeof SitePlan>;

export class PlanError extends Error {
  constructor(
    message: string,
    public readonly issues: string[] = [],
  ) {
    super(message);
    this.name = 'PlanError';
  }
}

/** フォームの項目・送信の文（サイトの既定の言語で入れる） */
const FORM_TEXT = {
  ja: {
    name: 'お名前',
    company: '会社名',
    email: 'メールアドレス',
    tel: '電話番号',
    when: 'ご希望の日時',
    question: 'ご質問・ご要望（任意）',
    message: 'お問い合わせ内容',
    home: 'トップ',
    purpose: {
      inquiry: {
        submitLabel: '送信する',
        successMessage: 'お問い合わせを受け付けました。担当者よりご連絡します。',
      },
      document_request: {
        submitLabel: '資料を請求する',
        successMessage: '資料請求を受け付けました。担当者よりご連絡します。',
      },
      reservation: {
        submitLabel: '予約を申し込む',
        successMessage: 'お申し込みを受け付けました。担当者より日時をご連絡します。',
      },
    },
  },
  en: {
    name: 'Name',
    company: 'Company',
    email: 'Email',
    tel: 'Phone',
    when: 'Preferred date and time',
    question: 'Questions or requests (optional)',
    message: 'Message',
    home: 'Home',
    purpose: {
      inquiry: {
        submitLabel: 'Send',
        successMessage: 'Thank you for your message. We will get back to you shortly.',
      },
      document_request: {
        submitLabel: 'Request a brochure',
        successMessage: 'Thank you for your request. We will send the materials shortly.',
      },
      reservation: {
        submitLabel: 'Request a booking',
        successMessage: 'Thank you for your request. We will confirm the date and time with you.',
      },
    },
  },
  ko: {
    name: '이름',
    company: '회사명',
    email: '이메일',
    tel: '전화번호',
    when: '희망 일시',
    question: '질문·요청 사항(선택)',
    message: '문의 내용',
    home: '홈',
    purpose: {
      inquiry: {
        submitLabel: '보내기',
        successMessage: '문의를 접수했습니다. 담당자가 연락드리겠습니다.',
      },
      document_request: {
        submitLabel: '자료 요청하기',
        successMessage: '자료 요청을 접수했습니다. 담당자가 연락드리겠습니다.',
      },
      reservation: {
        submitLabel: '예약 신청하기',
        successMessage: '신청을 접수했습니다. 담당자가 일시를 안내해 드리겠습니다.',
      },
    },
  },
} as const;

function formFields(purpose: 'inquiry' | 'document_request' | 'reservation', lang: SiteLang) {
  const T = FORM_TEXT[lang];
  const f = (
    name: string,
    label: string,
    type: 'text' | 'email' | 'tel' | 'textarea',
    required: boolean,
  ) => ({ id: newId('field'), name, label, type, required });
  const base = [
    f('name', T.name, 'text', true),
    f('company', T.company, 'text', false),
    f('email', T.email, 'email', true),
  ];
  if (purpose === 'reservation')
    return [...base, f('tel', T.tel, 'tel', true), f('message', T.when, 'textarea', true)];
  if (purpose === 'document_request') return [...base, f('message', T.question, 'textarea', false)];
  return [...base, f('message', T.message, 'textarea', true)];
}

/** 設計案のCTAの行き先を、設計スキーマのリンクへ変換する。変換できなければ null（CTAを省く） */
export function resolveCta(cta: PlanCta | undefined, pageIds: Map<string, string>): Cta | null {
  if (!cta) return null;
  const to = cta.to.trim();
  let action: Cta['action'] | null = null;
  if (to.startsWith('page:')) {
    const id = pageIds.get(to.slice(5));
    if (id) action = { type: 'page', pageId: id };
  } else if (to.startsWith('tel:')) {
    const n = to.slice(4).trim();
    if (/^[0-9+\-() ]{6,20}$/.test(n)) action = { type: 'tel', number: n };
  } else if (to.startsWith('mailto:')) {
    const a = to.slice(7).trim();
    if (z.email().safeParse(a).success) action = { type: 'email', address: a };
  } else if (/^https?:\/\//.test(to) && z.url().safeParse(to).success) {
    action = { type: 'url', href: to };
  }
  return action ? { label: cta.label, action } : null;
}

function compileSection(
  s: PlanSection,
  pageIds: Map<string, string>,
  dropped: string[],
  lang: SiteLang = 'ja',
): Section {
  const id = newId('section');
  const fk = s.factKeys?.length ? { factKeys: s.factKeys } : {};
  const cta = (c: PlanCta | undefined, where: string) => {
    const r = resolveCta(c, pageIds);
    if (c && !r)
      dropped.push(`${where}「${c.label}」の行き先（${c.to}）を解決できないため省きました`);
    return r ?? undefined;
  };
  switch (s.type) {
    case 'hero': {
      const primaryCta = cta(s.props.primaryCta, 'ボタン');
      const secondaryCta = cta(s.props.secondaryCta, 'ボタン');
      return {
        id,
        type: 'hero',
        ...fk,
        props: {
          ...(s.props.eyebrow ? { eyebrow: s.props.eyebrow } : {}),
          heading: s.props.heading,
          ...(s.props.subheading ? { subheading: s.props.subheading } : {}),
          ...(primaryCta ? { primaryCta } : {}),
          ...(secondaryCta ? { secondaryCta } : {}),
        },
      };
    }
    case 'text':
      return { id, type: 'text', ...fk, props: { ...s.props } };
    case 'features':
      return {
        id,
        type: 'features',
        ...fk,
        props: {
          ...(s.props.heading ? { heading: s.props.heading } : {}),
          items: s.props.items.map((it) => ({ id: newId('item'), ...it })),
        },
      };
    case 'specs':
      return {
        id,
        type: 'specs',
        ...fk,
        props: {
          ...(s.props.heading ? { heading: s.props.heading } : {}),
          rows: s.props.rows.map((r) => ({ id: newId('item'), ...r })),
          ...(s.props.note ? { note: s.props.note } : {}),
        },
      };
    case 'cases':
      return {
        id,
        type: 'cases',
        ...fk,
        props: {
          ...(s.props.heading ? { heading: s.props.heading } : {}),
          items: s.props.items.map((it) => ({ id: newId('item'), ...it })),
        },
      };
    case 'cta': {
      const primary = cta(s.props.primary, 'ボタン');
      const secondary = cta(s.props.secondary, 'ボタン');
      if (!primary) {
        // 行き先のない呼びかけは本文として残す
        return {
          id,
          type: 'text',
          ...fk,
          props: { heading: s.props.heading, body: s.props.body ?? '' },
        };
      }
      return {
        id,
        type: 'cta',
        ...fk,
        props: {
          heading: s.props.heading,
          ...(s.props.body ? { body: s.props.body } : {}),
          primary,
          ...(secondary ? { secondary } : {}),
        },
      };
    }
    case 'contact_form': {
      const d = FORM_TEXT[lang].purpose[s.props.purpose];
      return {
        id,
        type: 'contact_form',
        ...fk,
        props: {
          heading: s.props.heading,
          ...(s.props.body ? { body: s.props.body } : {}),
          purpose: s.props.purpose,
          fields: formFields(s.props.purpose, lang),
          submitLabel: s.props.submitLabel || d.submitLabel,
          successMessage: s.props.successMessage || d.successMessage,
        },
      };
    }
    case 'faq':
      return {
        id,
        type: 'faq',
        ...fk,
        props: {
          ...(s.props.heading ? { heading: s.props.heading } : {}),
          items: s.props.items.map((it) => ({ id: newId('item'), ...it })),
        },
      };
  }
}

function compileScene(
  p: NonNullable<PlanPage['scene']>,
  pageIds: Map<string, string>,
  dropped: string[],
  lang: SiteLang = 'ja',
): Scene {
  const scene = createScene(p.preset, p.subject, lang);
  if (p.lighting) scene.lighting.preset = p.lighting;
  if (p.preset === 'scroll_explainer' && p.steps?.length) {
    const base = scene.steps ?? [];
    scene.steps = p.steps.map((caption, i) => {
      const cam = base[i % base.length]!.camera;
      // 段階が既定（3件）より多いときは視点を少しずつ回す
      const extra = Math.floor(i / base.length) * 45;
      return {
        id: newId('item'),
        caption,
        camera: { ...cam, azimuth: (cam.azimuth + extra) % 360 },
      };
    });
  }
  if (p.preset === 'spatial_exhibit') {
    const positions: [number, number, number][] = [
      [0.6, 1.1, 0.4],
      [-0.8, 0.6, 0.2],
      [0.2, 0.3, 0.9],
      [-0.4, 1.3, -0.5],
    ];
    // Always written: the points of a new scene lead nowhere
    scene.hotspots = (p.hotspots ?? []).map((h, i) => {
      const target = h.to ? resolveCta({ label: h.label, to: h.to }, pageIds) : null;
      if (h.to && !target)
        dropped.push(`注目点「${h.label}」の行き先（${h.to}）を解決できないため省きました`);
      return {
        id: newId('item'),
        label: h.label,
        position: positions[i % positions.length]!,
        ...(target ? { target: target.action } : {}),
      };
    });
  }
  return scene;
}

export interface CompiledPlan {
  ops: EditOp[];
  /** 行き先を解決できず省いた要素など（利用者に示す） */
  notes: string[];
}

/**
 * 設計案を、現在の下書きを置き換える編集操作に変換する。
 * トップページは ID を保って中身を入れ替え（公開URL・リンクの基点を保つ）、ほかのページは作り直す。
 */
export function compilePlan(
  plan: Extract<SitePlan, { status: 'ok' }>,
  current: SiteDocument,
): CompiledPlan {
  const notes: string[] = [];
  const lang = defaultLang(current);
  const keys = new Set<string>();
  for (const p of plan.pages) {
    if (keys.has(p.key)) throw new PlanError('ページの key が重複しています', [p.key]);
    keys.add(p.key);
  }
  const home0 = plan.pages.find((p) => p.slug === '') ?? plan.pages[0]!;
  const others = plan.pages.filter((p) => p !== home0);
  const slugs = new Set<string>();
  for (const p of others) {
    let slug = p.slug || p.key.replace(/_/g, '-');
    while (slugs.has(slug) || slug === '') slug = `${slug || 'page'}-2`;
    slugs.add(slug);
    p.slug = slug;
  }

  const currentHome = current.pages.find((p) => p.slug === '') ?? current.pages[0]!;
  const pageIds = new Map<string, string>();
  pageIds.set(home0.key, currentHome.id);
  for (const p of others) pageIds.set(p.key, newId('page'));

  const ops: EditOp[] = [];
  ops.push({ op: 'set_navigation', items: [] });
  for (const p of current.pages)
    if (p.id !== currentHome.id) ops.push({ op: 'remove_page', pageId: p.id });
  for (const s of currentHome.sections)
    ops.push({ op: 'remove_section', pageId: currentHome.id, sectionId: s.id });
  ops.push({
    op: 'update_page',
    pageId: currentHome.id,
    changes: {
      title: home0.title,
      kind: 'home',
      ...(home0.description ? { description: home0.description } : {}),
    },
    unset: home0.description ? [] : ['description'],
  });

  const newPages: Page[] = others.map((p) => ({
    id: pageIds.get(p.key)!,
    slug: p.slug,
    title: p.title,
    kind: p.kind === 'home' ? 'custom' : p.kind,
    ...(p.description ? { description: p.description } : {}),
    sections: [],
  }));
  for (const page of newPages) ops.push({ op: 'add_page', page });

  plan.pages.forEach((p) => {
    const pageId = pageIds.get(p.key)!;
    for (const s of p.sections)
      ops.push({
        op: 'add_section',
        pageId,
        section: compileSection(s, pageIds, notes, lang),
      });
    const hadScene = p === home0 && !!currentHome.scene;
    if (p.scene)
      ops.push({ op: 'set_scene', pageId, scene: compileScene(p.scene, pageIds, notes, lang) });
    else if (hadScene) ops.push({ op: 'set_scene', pageId, scene: null });
  });

  ops.push({ op: 'update_meta', changes: { name: plan.siteName } });
  if (plan.theme) {
    const colors: Record<string, string> = {};
    if (plan.theme.primary) colors.primary = plan.theme.primary;
    if (plan.theme.secondary) colors.secondary = plan.theme.secondary;
    const changes: Record<string, unknown> = {};
    if (Object.keys(colors).length) changes.colors = colors;
    if (plan.theme.headingFont) changes.typography = { headingFont: plan.theme.headingFont };
    if (Object.keys(changes).length) ops.push({ op: 'update_theme', changes });
  }

  const navKeys = (plan.navigation?.length ? plan.navigation : plan.pages.map((p) => p.key)).filter(
    (k) => pageIds.has(k),
  );
  const labels = new Map(plan.pages.map((p) => [p.key, p.title]));
  ops.push({
    op: 'set_navigation',
    items: [...new Set(navKeys)].slice(0, 8).map((k) => ({
      id: newId('nav'),
      label: k === home0.key ? FORM_TEXT[lang].home : labels.get(k)!,
      pageId: pageIds.get(k)!,
    })),
  });
  return { ops, notes };
}
