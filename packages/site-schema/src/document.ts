import { z } from './zod';
import { LANG_OF_TAG, SITE_LANGS, SITE_LOCALE_TAGS } from './languages';
import { AssetRef, Color, ElementId, ShortText, Vec3 } from './primitives';
import { HEADING_FONTS, SYSTEM_FONTS, TEXT_FONTS } from './typefaces';
import {
  MAX_SCENE_OBJECTS,
  ModelAnimation,
  ObjectTransform,
  SceneMaterial,
  SceneObject,
  SceneStage,
  StepPose,
  ViewShift,
} from './scene-objects';

export { AssetRef, Color, ElementId, Vec3 };

/** 現在のスキーマ版。変更時は migrate.ts に旧版からの移行を追加する。 */
/**
 * 設計データの版。v2: 3Dモデルにアニメーション設定、シーンに端末別の配置（display）を追加。
 * v3: 多言語（既定の言語 meta.locale を ja/en/ko から選べる、追加の言語 meta.languages、
 *     言語別の訳 translations、用語の扱い glossary）、メインビジュアルの重ね要素（props.overlays）。
 *
 * 2026-12-22: scene objects, stage, view shift, step poses, section style and heading metrics were
 * added inside v3. Every one of them is optional and nothing that existed changed its meaning, so
 * there is nothing to migrate and no version to raise (DECISIONS T-81).
 */
export const CURRENT_SCHEMA_VERSION = 3 as const;

export const Slug = z
  .string()
  .max(80)
  .regex(
    /^$|^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/,
    'URLは半角英小文字・数字・ハイフンで指定します',
  );

const LongText = z.string().max(5000);

export const CtaAction = z.discriminatedUnion('type', [
  z.object({ type: z.literal('page'), pageId: ElementId }),
  z.object({ type: z.literal('url'), href: z.url({ protocol: /^https?$/ }) }),
  z.object({ type: z.literal('section'), sectionId: ElementId }),
  z.object({ type: z.literal('tel'), number: z.string().regex(/^[0-9+\-() ]{6,20}$/) }),
  z.object({ type: z.literal('email'), address: z.email() }),
]);
export const Cta = z.object({ label: ShortText.min(1), action: CtaAction });
export type Cta = z.infer<typeof Cta>;

/** 端末別の表示設定。order はモバイルでの並び順（小さいほど先頭）。 */
export const DeviceLayout = z.object({
  order: z.number().int().min(-100).max(100).optional(),
  hidden: z.boolean().optional(),
});
export const SectionLayout = z.object({
  mobile: DeviceLayout.optional(),
  desktop: DeviceLayout.optional(),
});

/** Arrangement of a section's content. Each type offers the ones listed in SECTION_VARIANTS. */
export const SectionVariant = z.enum([
  'stack',
  'split',
  'grid',
  'list',
  'columns',
  'rows',
  'strip',
  'masonry',
]);
export type SectionVariant = z.infer<typeof SectionVariant>;

const Space = z.number().int().min(0).max(400);
const Columns = z.number().int().min(1).max(6);
const Percent = z.number().min(0).max(100);

/**
 * Box model and surface of one section. Sizes are CSS pixels on desktop. Omitted values follow the
 * theme, so a section without `style` looks the way it did before this existed.
 */
export const SectionStyle = z.object({
  padTop: Space.optional(),
  padBottom: Space.optional(),
  /** Width of the content box. */
  width: z.number().int().min(320).max(1920).optional(),
  /** Where the content box sits in the section. */
  align: z.enum(['start', 'center', 'end']).optional(),
  /** Where the content sits when the section is taller than it. */
  valign: z.enum(['start', 'center', 'end']).optional(),
  textAlign: z.enum(['start', 'center']).optional(),
  /** Minimum height as a share of the screen height. */
  minHeight: Percent.optional(),
  gap: z.number().int().min(0).max(160).optional(),
  columns: Columns.optional(),
  variant: SectionVariant.optional(),
  /** Multiplies the heading size. */
  headingScale: z.number().min(0.5).max(4).optional(),
  background: z
    .discriminatedUnion('kind', [
      z.object({ kind: z.literal('none') }),
      z.object({ kind: z.literal('color'), color: Color }),
      z.object({
        kind: z.literal('image'),
        asset: AssetRef,
        /** Darkens the picture behind the text. */
        dim: Percent.optional(),
      }),
    ])
    .optional(),
  /** Text color on a background of its own. Omitted: the theme color. */
  color: Color.optional(),
  mobile: z
    .object({
      padTop: Space.optional(),
      padBottom: Space.optional(),
      columns: Columns.optional(),
      headingScale: z.number().min(0.5).max(4).optional(),
      textAlign: z.enum(['start', 'center']).optional(),
      valign: z.enum(['start', 'center', 'end']).optional(),
      minHeight: Percent.optional(),
    })
    .optional(),
});
export type SectionStyle = z.infer<typeof SectionStyle>;

const sectionBase = {
  id: ElementId,
  layout: SectionLayout.optional(),
  style: SectionStyle.optional(),
  /** このセクションの内容の根拠となる事業情報のキー（SEO・自動更新の影響範囲に使う） */
  factKeys: z.array(z.string().max(120)).max(50).optional(),
};

/** 領域の中の位置と幅（左上を 0、右下を 100 とする割合） */
export const OverlayBox = z.object({
  x: z.number().min(0).max(100),
  y: z.number().min(0).max(100),
  w: z.number().min(5).max(100),
});
export type OverlayBox = z.infer<typeof OverlayBox>;
export const HeroOverlay = z.object({
  id: ElementId,
  text: ShortText.min(1),
  /** 見た目の強さ：badge＝主色の札、note＝控えめな注記 */
  tone: z.enum(['badge', 'note']),
  box: OverlayBox,
  mobileBox: OverlayBox.optional(),
});
export type HeroOverlay = z.infer<typeof HeroOverlay>;

export const HeroSection = z.object({
  ...sectionBase,
  type: z.literal('hero'),
  props: z.object({
    eyebrow: ShortText.optional(),
    heading: ShortText.min(1),
    subheading: z.string().max(500).optional(),
    primaryCta: Cta.optional(),
    secondaryCta: Cta.optional(),
    media: AssetRef.optional(),
    /** メインビジュアルの中に重ねて置く短い文字（領域に対する位置と幅の割合。スマホは mobileBox があればそれを使う） */
    overlays: z.array(HeroOverlay).max(6).optional(),
  }),
});

export const TextSection = z.object({
  ...sectionBase,
  type: z.literal('text'),
  props: z.object({ heading: ShortText.optional(), body: LongText }),
});

export const FeaturesSection = z.object({
  ...sectionBase,
  type: z.literal('features'),
  props: z.object({
    heading: ShortText.optional(),
    items: z
      .array(z.object({ id: ElementId, title: ShortText.min(1), body: z.string().max(1000) }))
      .max(24),
  }),
});

export const SpecsSection = z.object({
  ...sectionBase,
  type: z.literal('specs'),
  props: z.object({
    heading: ShortText.optional(),
    rows: z
      .array(
        z.object({
          id: ElementId,
          label: ShortText.min(1),
          value: z.string().max(500),
          factKey: z.string().max(120).optional(),
        }),
      )
      .max(60),
    note: z.string().max(500).optional(),
  }),
});

export const GallerySection = z.object({
  ...sectionBase,
  type: z.literal('gallery'),
  props: z.object({
    heading: ShortText.optional(),
    images: z
      .array(
        z.object({
          id: ElementId,
          asset: AssetRef,
          alt: ShortText,
          caption: ShortText.optional(),
        }),
      )
      .max(40),
  }),
});

export const CasesSection = z.object({
  ...sectionBase,
  type: z.literal('cases'),
  props: z.object({
    heading: ShortText.optional(),
    items: z
      .array(
        z.object({
          id: ElementId,
          title: ShortText.min(1),
          summary: z.string().max(1000),
          pageId: ElementId.optional(),
          image: AssetRef.optional(),
        }),
      )
      .max(40),
  }),
});

export const CtaSection = z.object({
  ...sectionBase,
  type: z.literal('cta'),
  props: z.object({
    heading: ShortText.min(1),
    body: z.string().max(1000).optional(),
    primary: Cta,
    secondary: Cta.optional(),
  }),
});

export const FormField = z.object({
  id: ElementId,
  name: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
  label: ShortText.min(1),
  type: z.enum(['text', 'email', 'tel', 'textarea', 'select', 'checkbox']),
  required: z.boolean(),
  options: z.array(ShortText).max(30).optional(),
});

export const ContactFormSection = z.object({
  ...sectionBase,
  type: z.literal('contact_form'),
  props: z.object({
    heading: ShortText.min(1),
    body: z.string().max(1000).optional(),
    purpose: z.enum(['inquiry', 'document_request', 'reservation']),
    fields: z.array(FormField).min(1).max(20),
    submitLabel: ShortText.min(1),
    successMessage: z.string().max(500),
  }),
});

export const FaqSection = z.object({
  ...sectionBase,
  type: z.literal('faq'),
  props: z.object({
    heading: ShortText.optional(),
    items: z
      .array(z.object({ id: ElementId, question: ShortText.min(1), answer: z.string().max(2000) }))
      .max(40),
  }),
});

/**
 * 拡張のブロック（M07）。公開ページでは導入済み・有効な拡張の枠（iframe）を出し、拡張が使えないとき
 * （未導入・無効・停止・枠を読み込めない・JavaScript なし）は fallback を表示する。
 */
export const ExtensionBlockSettings = z.record(
  z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/),
  z.union([z.string().max(1000), z.number(), z.boolean()]),
);
export const ExtensionBlockSection = z.object({
  ...sectionBase,
  type: z.literal('extension_block'),
  props: z.object({
    /** 拡張の id（manifest の id。例 acme.business-calendar） */
    extensionId: z
      .string()
      .max(64)
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*(\.[a-z0-9]+(-[a-z0-9]+)*)+$/, '拡張の id が正しくありません'),
    /** manifest の blocks[].id */
    blockId: z
      .string()
      .max(40)
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'ブロックの id が正しくありません'),
    /** ブロックの名前（管理画面の表示用。置いたときの manifest の名前） */
    name: ShortText.min(1),
    /** ブロックごとの設定（manifest の blocks[].settings に従う。秘密の値は置かない） */
    settings: ExtensionBlockSettings.optional(),
    /** 拡張が使えないときに表示する内容 */
    fallback: z.object({
      heading: ShortText.optional(),
      text: z.string().max(1000),
      link: Cta.optional(),
    }),
  }),
});

export const Section = z.discriminatedUnion('type', [
  HeroSection,
  TextSection,
  FeaturesSection,
  SpecsSection,
  GallerySection,
  CasesSection,
  CtaSection,
  ContactFormSection,
  FaqSection,
  ExtensionBlockSection,
]);
export type Section = z.infer<typeof Section>;
export type SectionType = Section['type'];
export const SECTION_TYPES = Section.options.map((o) => o.shape.type.value) as SectionType[];
/** 管理画面の「セクションを追加」で作れる種類（拡張のブロックは導入済みの拡張から別に置く） */
export type BasicSectionType = Exclude<SectionType, 'extension_block'>;
export const BASIC_SECTION_TYPES = SECTION_TYPES.filter(
  (t): t is BasicSectionType => t !== 'extension_block',
);

/** Arrangements each section type offers, default first. */
export const SECTION_VARIANTS: Partial<Record<SectionType, readonly SectionVariant[]>> = {
  hero: ['split', 'stack'],
  text: ['stack', 'columns', 'split'],
  features: ['grid', 'list', 'columns', 'rows'],
  gallery: ['grid', 'masonry', 'strip'],
  cases: ['grid', 'list', 'strip'],
  cta: ['stack', 'split'],
  faq: ['list', 'split'],
  contact_form: ['stack', 'split'],
};

export const ScenePreset = z.enum(['product_turntable', 'scroll_explainer', 'spatial_exhibit']);
export type ScenePreset = z.infer<typeof ScenePreset>;

/** 3Dモデル（GLB）。アニメーション付きの場合は再生するクリップを選べる。 */
export const SceneModel = z.object({
  asset: AssetRef,
  animation: ModelAnimation.optional(),
  /** Omitted: centered, unrotated, at its normalized size. */
  transform: ObjectTransform.optional(),
  /** Omitted: the materials inside the GLB. */
  material: SceneMaterial.optional(),
});
export type SceneModel = z.infer<typeof SceneModel>;

/**
 * 端末別の配置。desktop: banner＝セクションの上に全幅、split＝最初のセクション（メインビジュアル）の横。
 * mobile: banner＝セクションの上に3D、poster＝3Dを読み込まず静止画だけ（軽量表示）。
 *
 * backdrop: the scene fills the area behind the first section and the text sits on top of it.
 * story: the scene stays in place behind the sections while they scroll, and each step moves the
 * camera and the objects (desktop). On phones, `backdrop` keeps the 3D behind the text in both cases.
 */
export const SceneDisplay = z.object({
  desktop: z.enum(['banner', 'split', 'backdrop', 'story']),
  mobile: z.enum(['banner', 'poster', 'backdrop']),
  /** Height of the 3D area as a share of the screen height (banner and backdrop). */
  height: z.number().min(30).max(100).optional(),
});
export type SceneDisplay = z.infer<typeof SceneDisplay>;

/** 3D演出。生成コードは持たず、許可されたシーン部品（preset）とパラメーターだけを持つ。 */
export const Scene = z.object({
  id: ElementId,
  preset: ScenePreset,
  model: SceneModel.optional(),
  display: SceneDisplay,
  /** WebGL 非対応・動きを減らす設定・読込失敗時に表示する静止画 */
  fallbackImage: AssetRef.optional(),
  alt: ShortText,
  camera: z.object({
    fov: z.number().min(15).max(90),
    distance: z.number().min(0.3).max(50),
    height: z.number().min(-20).max(20),
    /** Point the camera looks at. Omitted: the center of the subject. */
    target: Vec3.optional(),
    /** Direction the camera looks from, in degrees around the subject. Omitted: 25. */
    azimuth: z.number().min(-360).max(360).optional(),
    shift: ViewShift.optional(),
  }),
  lighting: z.object({
    preset: z.enum(['studio', 'warm', 'cool', 'dramatic', 'daylight', 'noir']),
    intensity: z.number().min(0).max(3),
    /** Turns the lights and their reflections around the subject, in degrees. */
    angle: z.number().min(-360).max(360).optional(),
    /** The lights lean towards the pointer; on touch screens they move while the page scrolls. */
    follow: z.boolean().optional(),
  }),
  stage: SceneStage.optional(),
  objects: z.array(SceneObject).max(MAX_SCENE_OBJECTS).optional(),
  motion: z.object({
    autoRotate: z.boolean(),
    /** 1分あたりの回転数 */
    rotateSpeed: z.number().min(0).max(30),
    scrollLinked: z.boolean(),
  }),
  background: z.object({ color: Color, transparent: z.boolean().optional() }),
  steps: z
    .array(
      z.object({
        id: ElementId,
        sectionId: ElementId.optional(),
        caption: ShortText,
        camera: z.object({
          azimuth: z.number().min(-360).max(360),
          elevation: z.number().min(-89).max(89),
          distance: z.number().min(0.3).max(50),
          target: Vec3.optional(),
          shift: ViewShift.optional(),
        }),
        poses: z
          .array(StepPose)
          .max(MAX_SCENE_OBJECTS + 1)
          .optional(),
      }),
    )
    .max(20)
    .optional(),
  hotspots: z
    .array(
      z.object({
        id: ElementId,
        label: ShortText.min(1),
        position: Vec3,
        target: CtaAction.optional(),
      }),
    )
    .max(30)
    .optional(),
  mobile: z
    .object({
      distance: z.number().min(0.3).max(50).optional(),
      disableMotion: z.boolean().optional(),
      quality: z.enum(['low', 'medium', 'high']).optional(),
      azimuth: z.number().min(-360).max(360).optional(),
      shift: ViewShift.optional(),
    })
    .optional(),
});
export type Scene = z.infer<typeof Scene>;

export const PageKind = z.enum([
  'home',
  'product',
  'service',
  'case',
  'about',
  'contact',
  'custom',
]);

export const Page = z.object({
  id: ElementId,
  slug: Slug,
  title: ShortText.min(1),
  description: z.string().max(300).optional(),
  kind: PageKind,
  sections: z.array(Section).max(60),
  scene: Scene.optional(),
  seo: z
    .object({
      title: ShortText.optional(),
      description: z.string().max(300).optional(),
      noindex: z.boolean().optional(),
    })
    .optional(),
});
export type Page = z.infer<typeof Page>;

export const BodyFont = z.enum([...SYSTEM_FONTS, ...TEXT_FONTS]);
export type BodyFont = z.infer<typeof BodyFont>;
export const FontFamily = z.enum([...SYSTEM_FONTS, ...TEXT_FONTS, ...HEADING_FONTS]);
export type FontFamily = z.infer<typeof FontFamily>;

export const Theme = z.object({
  colors: z.object({
    primary: Color,
    secondary: Color,
    background: Color,
    surface: Color,
    text: Color,
    mutedText: Color,
  }),
  typography: z.object({
    headingFont: FontFamily,
    bodyFont: BodyFont,
    baseSize: z.number().int().min(14).max(20),
    headingWeight: z.number().int().min(300).max(900).optional(),
    /** Multiplies every heading size on the site. */
    headingScale: z.number().min(0.7).max(2).optional(),
    /** Letter spacing of headings in em. */
    headingTracking: z.number().min(-0.08).max(0.2).optional(),
  }),
  logo: AssetRef.optional(),
  /** What browsers show next to the name of the site. Without one it is the first letter of the name. */
  icon: AssetRef.optional(),
  radius: z.number().int().min(0).max(32),
  spacing: z.enum(['compact', 'regular', 'airy']),
});
export type Theme = z.infer<typeof Theme>;

export const NavItem = z.object({ id: ElementId, label: ShortText.min(1), pageId: ElementId });

export const SiteMeta = z.object({
  name: ShortText.min(1),
  /** 既定の言語（原文の言語。URL の接頭辞なしで公開する） */
  locale: z.enum(SITE_LOCALE_TAGS),
  timezone: z.string().min(1).max(64),
  currency: z.string().regex(/^[A-Z]{3}$/),
  /** 追加の言語（翻訳版）。publish が true の言語だけを公開する（/<lang>/… の URL） */
  languages: z
    .array(z.object({ lang: z.enum(SITE_LANGS), publish: z.boolean() }))
    .max(SITE_LANGS.length - 1)
    .optional(),
});

/**
 * 言語別の訳の1項目。v：訳（文字・選択肢の配列、3Dの設定の上書きは数値・真偽値）、
 * s：draft（AI が作った・未確認）／approved（担当者が確認した）、h：訳したときの原文の目印（原文が変わったら「更新の候補」）。
 */
export const TranslationEntry = z.object({
  v: z.union([z.string().max(5000), z.array(z.string().max(200)).max(30), z.number(), z.boolean()]),
  s: z.enum(['draft', 'approved']),
  h: z.string().max(16),
});
export type TranslationEntry = z.infer<typeof TranslationEntry>;
/** 訳のキー：`<要素>:<ID>.<項目>`（例 section:sec_1.props.heading、scene:pg_1.motion.rotateSpeed）または meta.name */
export const TRANSLATION_KEY =
  /^(meta\.name|(page|section|scene|nav):[A-Za-z0-9_-]{1,64}\.[A-Za-z0-9_.[\]-]{1,120})$/;
export const Translations = z.partialRecord(
  z.enum(SITE_LANGS),
  z.record(z.string().regex(TRANSLATION_KEY), TranslationEntry),
);

/** 用語の扱い：keep＝原文のまま（社名・製品名・型番・登録商標）、fixed＝決めた訳を使う */
export const GlossaryTerm = z.object({
  id: ElementId,
  term: ShortText.min(1),
  mode: z.enum(['keep', 'fixed']),
  translations: z.partialRecord(z.enum(SITE_LANGS), ShortText).optional(),
});
export type GlossaryTerm = z.infer<typeof GlossaryTerm>;

const SiteDocumentBase = z.object({
  schemaVersion: z.literal(CURRENT_SCHEMA_VERSION),
  meta: SiteMeta,
  theme: Theme,
  navigation: z.object({ items: z.array(NavItem).max(12) }),
  pages: z.array(Page).min(1).max(100),
  translations: Translations.optional(),
  glossary: z.array(GlossaryTerm).max(100).optional(),
});

/** What is wrong with a document, where people can do something about it. The studio has the words. */
export type Fault =
  | { fault: 'tooLong'; max: number; length: number }
  | { fault: 'tooMany'; max: number }
  | { fault: 'urlTaken' | 'urlOfLanguage' | 'nameTaken'; value: string }
  | { fault: 'empty' | 'linkGone' | 'tooMuch' };
const linkGone: Fault = { fault: 'linkGone' };

/** The first of the issues with `input` that people can do something about. */
export function faultIn(issues: z.core.$ZodIssue[], input: unknown): Fault | undefined {
  for (const i of issues) {
    if (i.code === 'custom' && i.params?.fault) return i.params as Fault;
    if (i.code === 'too_small' && i.origin === 'string') return { fault: 'empty' };
    if (i.code === 'invalid_union') {
      const each = i.errors.flat().map((e) => ({ ...e, path: [...i.path, ...e.path] }));
      const fault = faultIn(each, input);
      if (fault) return fault;
    }
    if (i.code !== 'too_big') continue;
    const at = i.path.reduce<unknown>(
      (v, key) => (v as Record<PropertyKey, unknown> | undefined)?.[key],
      input,
    );
    const max = Number(i.maximum);
    if (typeof at === 'string') return { fault: 'tooLong', max, length: at.length };
    // Without a path it is the list of changes itself, which is nothing in the document
    if (Array.isArray(at)) return i.path.length ? { fault: 'tooMany', max } : { fault: 'tooMuch' };
  }
  return undefined;
}

/** 参照整合性（ID重複、URL重複、存在しないページへのリンク等）を検査する。 */
export const SiteDocument = SiteDocumentBase.superRefine((doc, ctx) => {
  const ids = new Set<string>();
  const dup = (id: string, path: (string | number)[]) => {
    if (ids.has(id))
      ctx.addIssue({ code: 'custom', message: `要素IDが重複しています: ${id}`, path });
    ids.add(id);
  };
  const pageIds = new Set(doc.pages.map((p) => p.id));
  const sectionIds = new Set(doc.pages.flatMap((p) => p.sections.map((s) => s.id)));
  const slugs = new Set<string>();
  const checkAction = (a: z.infer<typeof CtaAction> | undefined, path: (string | number)[]) => {
    if (!a) return;
    if (a.type === 'page' && !pageIds.has(a.pageId))
      ctx.addIssue({
        code: 'custom',
        message: `存在しないページへのリンクです: ${a.pageId}`,
        path,
        params: linkGone,
      });
    if (a.type === 'section' && !sectionIds.has(a.sectionId))
      ctx.addIssue({
        code: 'custom',
        message: `存在しないセクションへのリンクです: ${a.sectionId}`,
        path,
        params: linkGone,
      });
  };

  if (!doc.pages.some((p) => p.slug === '')) {
    ctx.addIssue({
      code: 'custom',
      message: 'トップページ（URL が空のページ）が必要です',
      path: ['pages'],
    });
  }
  doc.pages.forEach((page, pi) => {
    dup(page.id, ['pages', pi, 'id']);
    if (slugs.has(page.slug))
      ctx.addIssue({
        code: 'custom',
        message: `URLが重複しています: /${page.slug}`,
        path: ['pages', pi, 'slug'],
        params: { fault: 'urlTaken', value: page.slug } satisfies Fault,
      });
    slugs.add(page.slug);
    if (page.scene) dup(page.scene.id, ['pages', pi, 'scene', 'id']);
    page.scene?.steps?.forEach((s, i) => dup(s.id, ['pages', pi, 'scene', 'steps', i, 'id']));
    page.scene?.objects?.forEach((o, i) => dup(o.id, ['pages', pi, 'scene', 'objects', i, 'id']));
    page.scene?.hotspots?.forEach((h, i) => {
      dup(h.id, ['pages', pi, 'scene', 'hotspots', i, 'id']);
      checkAction(h.target, ['pages', pi, 'scene', 'hotspots', i, 'target']);
    });
    page.sections.forEach((section, si) => {
      const base = ['pages', pi, 'sections', si];
      dup(section.id, [...base, 'id']);
      const p = section.props as Record<string, unknown>;
      for (const key of ['primaryCta', 'secondaryCta', 'primary', 'secondary'] as const) {
        const cta = p[key] as Cta | undefined;
        checkAction(cta?.action, [...base, 'props', key, 'action']);
      }
      if (section.type === 'extension_block')
        checkAction(section.props.fallback.link?.action, [
          ...base,
          'props',
          'fallback',
          'link',
          'action',
        ]);
      for (const listKey of ['items', 'rows', 'images', 'fields', 'overlays'] as const) {
        const list = p[listKey] as { id: string; pageId?: string }[] | undefined;
        list?.forEach((it, ii) => {
          dup(it.id, [...base, 'props', listKey, ii, 'id']);
          if (it.pageId && !pageIds.has(it.pageId))
            ctx.addIssue({
              code: 'custom',
              message: `存在しないページへのリンクです: ${it.pageId}`,
              path: [...base, 'props', listKey, ii, 'pageId'],
              params: linkGone,
            });
        });
      }
      if (section.type === 'contact_form') {
        const names = new Set<string>();
        section.props.fields.forEach((f, fi) => {
          if (names.has(f.name))
            ctx.addIssue({
              code: 'custom',
              message: `項目名が重複しています: ${f.name}`,
              path: [...base, 'props', 'fields', fi, 'name'],
              params: { fault: 'nameTaken', value: f.name } satisfies Fault,
            });
          names.add(f.name);
        });
      }
    });
  });
  // 追加の言語：既定の言語と重ねない・同じ言語を2回置かない・その言語の URL の接頭辞とページの URL がぶつからない
  const defaultLang = LANG_OF_TAG[doc.meta.locale];
  const langs = new Set<string>();
  doc.meta.languages?.forEach((l, i) => {
    if (l.lang === defaultLang || langs.has(l.lang))
      ctx.addIssue({
        code: 'custom',
        message: `言語が重複しています: ${l.lang}`,
        path: ['meta', 'languages', i, 'lang'],
      });
    langs.add(l.lang);
    doc.pages.forEach((p, pi) => {
      if (p.slug === l.lang || p.slug.startsWith(`${l.lang}/`))
        ctx.addIssue({
          code: 'custom',
          message: `ページの URL（/${p.slug}）が言語の URL（/${l.lang}/）とぶつかります`,
          path: ['pages', pi, 'slug'],
          params: { fault: 'urlOfLanguage', value: p.slug } satisfies Fault,
        });
    });
  });
  doc.glossary?.forEach((g, i) => dup(g.id, ['glossary', i, 'id']));
  doc.navigation.items.forEach((n, i) => {
    dup(n.id, ['navigation', 'items', i, 'id']);
    if (!pageIds.has(n.pageId))
      ctx.addIssue({
        code: 'custom',
        message: `存在しないページへのナビゲーションです: ${n.pageId}`,
        path: ['navigation', 'items', i, 'pageId'],
        params: linkGone,
      });
  });
});
export type SiteDocument = z.infer<typeof SiteDocumentBase>;

export function validateDocument(
  doc: unknown,
):
  | { ok: true; document: SiteDocument }
  | { ok: false; issues: { path: string; message: string }[] } {
  const r = SiteDocument.safeParse(doc);
  if (r.success) return { ok: true, document: r.data };
  return {
    ok: false,
    issues: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
  };
}
