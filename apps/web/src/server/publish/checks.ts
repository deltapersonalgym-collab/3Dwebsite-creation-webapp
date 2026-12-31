import {
  checkTranslation,
  collectAssetRefs,
  readKey,
  siteLangs,
  SiteDocument as SiteDocumentSchema,
  translationStates,
  type Cta,
  type SiteDocument,
  type TranslationIssue,
} from '@mirai/site-schema';
import { isPlainSvg } from '@/lib/files/media';
import type {
  Asset,
  AssetVersion,
  BusinessFact,
  PublicationManifest,
  PublishCheck,
} from '../db/schema';
import { extensionChecks, type ExtensionCheckState } from '../extensions/blocks';
import { pageOfForm } from '../forms/definition';
import { indexable, pageDescription, pagePath, pageTitle } from './seo';

/** 公開前検査に使う事業情報（本文の値と照合する） */
export type CheckFact = Pick<BusinessFact, 'key' | 'label' | 'value' | 'status' | 'category'>;

export interface AssetLookupEntry {
  asset: Pick<Asset, 'id' | 'name' | 'kind' | 'rights' | 'currentVersion' | 'deletedAt'>;
  versions: Map<number, AssetVersion>;
}

/** Where collectAssetRefs() names a 3D file: the model of the scene, and a model placed as an object */
const MODEL_LOCATIONS = new Set(['3Dモデル', '3Dの物']);

/** 参照された素材の版（版の固定がなければ現在の版） */
export function resolveVersion(
  entry: AssetLookupEntry | undefined,
  version: number | undefined,
): AssetVersion | undefined {
  if (!entry || entry.asset.deletedAt) return undefined;
  return entry.versions.get(version ?? entry.asset.currentVersion);
}

/**
 * 公開前検査。error があれば公開版を作らない（配信中の公開版はそのまま）。
 * warning は公開できるが、画面で確認してもらう。
 */
/** フォームの受信設定のうち、公開前検査に使うもの */
export interface FormCheckSettings {
  /** Addresses that messages are sent to */
  notifyEmails: number;
  /** Addresses whose owners have not agreed yet */
  waitingEmails: number;
  webhook: boolean;
  /** 資料請求フォームに設定した資料（セクションID） */
  documentSections: string[];
}
export const NO_FORM_SETTINGS: FormCheckSettings = {
  notifyEmails: 0,
  waitingEmails: 0,
  webhook: false,
  documentSections: [],
};

export function runPublishChecks(
  doc: SiteDocument,
  lookup: (assetId: string) => AssetLookupEntry | undefined,
  facts: CheckFact[] = [],
  forms: FormCheckSettings = NO_FORM_SETTINGS,
  extensions: ExtensionCheckState = new Map(),
): PublishCheck[] {
  const checks: PublishCheck[] = [];
  const parsed = SiteDocumentSchema.safeParse(doc);
  if (!parsed.success) {
    for (const issue of parsed.error.issues.slice(0, 10)) {
      checks.push({
        level: 'error',
        code: 'document_invalid',
        message: `設計データに誤りがあります（${issue.path.join('.')}）: ${issue.message}`,
      });
    }
    return checks;
  }

  const rightsWarned = new Set<string>();
  for (const use of collectAssetRefs(doc)) {
    const where = use.pageTitle ? `「${use.pageTitle}」の${use.location}` : use.location;
    const entry = lookup(use.assetId);
    const at = {
      pageId: use.pageId,
      sectionId: use.sectionId,
      data: {
        place: use.location,
        ...(use.pageTitle && { page: use.pageTitle }),
        ...(entry && { asset: entry.asset.name }),
        ...(use.version && { version: use.version }),
      },
    };
    if (!entry || entry.asset.deletedAt) {
      checks.push({
        level: 'error',
        code: 'asset_missing',
        message: `${where}の素材が見つかりません（削除された可能性があります）。素材を選び直してください`,
        ...at,
      });
      continue;
    }
    const version = resolveVersion(entry, use.version);
    if (!version) {
      checks.push({
        level: 'error',
        code: 'asset_version_missing',
        message: `${where}の素材「${entry.asset.name}」の版${use.version}がありません`,
        ...at,
      });
      continue;
    }
    const expected = MODEL_LOCATIONS.has(use.location) ? 'model' : 'image';
    if (entry.asset.kind !== expected) {
      checks.push({
        level: 'error',
        code: 'asset_kind',
        message: `${where}に${expected === 'model' ? '3Dモデル' : '画像'}以外の素材「${entry.asset.name}」が指定されています`,
        ...at,
      });
    }
    if (entry.asset.rights === 'unknown' && !rightsWarned.has(entry.asset.id)) {
      rightsWarned.add(entry.asset.id);
      checks.push({
        level: 'warning',
        code: 'asset_rights_unknown',
        message: `素材「${entry.asset.name}」の権利が未確認です。公開してよいか確認してください`,
        ...at,
      });
    }
  }

  checks.push(...linkChecks(doc), ...seoChecks(doc), ...factChecks(doc, facts));

  checks.push(...formChecks(doc, forms));
  checks.push(...extensionChecks(doc, extensions));
  checks.push(...translationChecks(doc));
  return checks;
}

/** A larger drawing is no icon. The limit also keeps it cheap to look into one. */
const MAX_ICON_SVG = 1024 * 1024;
const ICON_PROBLEMS = {
  icon_svg_large: { why: '1MBを超えるSVGのため', instead: 'もっと小さいSVG' },
  icon_svg_parts: {
    why: '文字や画像、ほかのファイルを使っているSVGのため',
    instead: '図形だけのSVG',
  },
};

/** Why an SVG cannot become the icon of a site. The first letter of its name is taken instead. */
export function iconProblem(svg: Buffer): keyof typeof ICON_PROBLEMS | null {
  if (svg.length > MAX_ICON_SVG) return 'icon_svg_large';
  return isPlainSvg(svg.toString('utf8')) ? null : 'icon_svg_parts';
}

/**
 * Looks into the picture that is chosen as the icon. It reads a file, so it stands apart from the checks above, which
 * run inside of transactions. A file that cannot be read is no reason to hold up the other checks.
 */
export async function iconChecks(
  doc: SiteDocument,
  lookup: (assetId: string) => AssetLookupEntry | undefined,
  read: (key: string) => Promise<{ body: Uint8Array } | null>,
): Promise<PublishCheck[]> {
  const { icon } = doc.theme;
  const entry = icon && lookup(icon.assetId);
  const version = icon && resolveVersion(entry, icon.version);
  if (version?.contentType !== 'image/svg+xml') return [];
  let code: keyof typeof ICON_PROBLEMS | null = 'icon_svg_large';
  if (version.size <= MAX_ICON_SVG) {
    const file = await read(version.storageKey).catch(() => null);
    code = file && iconProblem(Buffer.from(file.body));
  }
  if (!code) return [];
  const { why, instead } = ICON_PROBLEMS[code];
  const message = `サイトのアイコンに選んだ「${entry!.asset.name}」は、${why}使えません。このまま公開すると、サイト名の頭文字がアイコンになります。PNGか、${instead}を選んでください`;
  return [{ level: 'warning', code, message, data: { asset: entry!.asset.name } }];
}

/** Domains that belong to nobody (RFC 2606, JPRS). People write them where the real one is missing. */
const SAMPLE_HOST =
  /(?:^|\.)(?:example(?:\.[a-z]{2,3})?\.[a-z]{2,}|example|test|invalid|localhost)$/i;
/** 03-0000-0000, 090-1234-5678 */
const SAMPLE_NUMBER = /(?:0{6}|12345678)$/;

/** The address of a link that is still a sample. */
function sample(to: Cta['action']): string | null {
  if (to.type === 'url') return SAMPLE_HOST.test(new URL(to.href).hostname) ? to.href : null;
  if (to.type === 'email') return SAMPLE_HOST.test(to.address.split('@')[1]!) ? to.address : null;
  if (to.type === 'tel') return SAMPLE_NUMBER.test(to.number.replace(/\D/g, '')) ? to.number : null;
  return null;
}

/**
 * Links to an address that was never filled in, and links from a page to itself. Whoever presses them
 * reaches nobody, or gets nowhere.
 */
export function linkChecks(doc: SiteDocument): PublishCheck[] {
  const checks: PublishCheck[] = [];
  for (const page of doc.pages) {
    const look = (label: string, to: Cta['action'] | undefined, sectionId?: string) => {
      if (to?.type === 'page' && to.pageId === page.id)
        checks.push({
          level: 'warning',
          code: 'link_self',
          message: `「${page.title}」の「${label}」のリンク先が、同じページになっています。押しても同じページがもう一度開くだけです。別のリンク先を選んでください`,
          pageId: page.id,
          sectionId,
          data: { page: page.title, label },
        });
      const value = to && sample(to);
      if (!value) return;
      checks.push({
        level: 'warning',
        code: 'link_placeholder',
        message: `「${page.title}」の「${label}」のリンク先が、見本（${value}）のままです。実際のURL・メールアドレス・電話番号に変えてください`,
        pageId: page.id,
        sectionId,
        data: { page: page.title, label, value },
      });
    };
    page.scene?.hotspots?.forEach((h) => look(h.label, h.target));
    for (const s of page.sections) {
      const p = s.props as Record<string, unknown> & { fallback?: { link?: Cta } };
      for (const cta of [p.primaryCta, p.secondaryCta, p.primary, p.secondary, p.fallback?.link])
        if (cta) look((cta as Cta).label, (cta as Cta).action, s.id);
      if (s.type === 'cases')
        for (const { title, pageId } of s.props.items)
          if (pageId) look(title, { type: 'page', pageId }, s.id);
    }
  }
  return checks;
}

/** ページ間のリンク（ナビゲーション・ボタン・事例・3Dの注釈）で参照されているページ */
function linkedPages(doc: SiteDocument): Set<string> {
  const linked = new Set<string>(doc.navigation.items.map((n) => n.pageId));
  const visit = (a: { type: string; pageId?: string } | undefined) => {
    if (a?.type === 'page' && a.pageId) linked.add(a.pageId);
  };
  for (const page of doc.pages) {
    page.scene?.hotspots?.forEach((h) => visit(h.target));
    for (const s of page.sections) {
      const p = s.props as Record<string, unknown>;
      for (const key of ['primaryCta', 'secondaryCta', 'primary', 'secondary'])
        visit((p[key] as { action?: { type: string; pageId?: string } } | undefined)?.action);
      if (s.type === 'cases') s.props.items.forEach((i) => i.pageId && linked.add(i.pageId));
    }
  }
  return linked;
}

const TITLE_MAX = 60;

/**
 * 検索向けの検査。title・説明文の重複、誤ったクロール制限、どこからもリンクされないページ、
 * 訪問者の判断材料（製品の仕様・サービスの内容）の不足を知らせる。
 */
export function seoChecks(doc: SiteDocument): PublishCheck[] {
  const out: PublishCheck[] = [];
  const pages = doc.pages.filter(indexable);
  const home = doc.pages.find((p) => p.slug === '');
  if (home && !indexable(home)) {
    out.push({
      level: 'warning',
      code: 'seo_home_noindex',
      message: 'トップページが「検索結果に出さない」設定です。サイト全体が検索に出にくくなります',
      pageId: home.id,
    });
  }
  const navIds = new Set(doc.navigation.items.map((n) => n.pageId));
  for (const page of doc.pages) {
    if (page !== home && !indexable(page) && navIds.has(page.id)) {
      out.push({
        level: 'warning',
        code: 'seo_nav_noindex',
        message: `「${page.title}」はメニューにありますが「検索結果に出さない」設定です。意図した設定か確認してください`,
        pageId: page.id,
        data: { page: page.title },
      });
    }
  }

  const byTitle = new Map<string, string[]>();
  const byDescription = new Map<string, string[]>();
  for (const page of pages) {
    const title = pageTitle(doc, page);
    byTitle.set(title, [...(byTitle.get(title) ?? []), page.id]);
    const d = pageDescription(doc, page).text;
    if (d) byDescription.set(d, [...(byDescription.get(d) ?? []), page.id]);
    if (title.length > TITLE_MAX) {
      out.push({
        level: 'warning',
        code: 'seo_title_long',
        message: `「${page.title}」のタイトルが長すぎます（${title.length}文字）。検索結果で途中までしか表示されません`,
        pageId: page.id,
        data: { page: page.title, count: title.length },
      });
    }
  }
  for (const [title, ids] of byTitle) {
    if (ids.length > 1)
      out.push({
        level: 'warning',
        code: 'seo_title_duplicate',
        message: `${ids.length}ページのタイトルが同じです（${title}）。ページごとに内容が分かるタイトルにしてください`,
        pageId: ids[1],
        data: { count: ids.length, title },
      });
  }
  for (const [, ids] of byDescription) {
    if (ids.length > 1)
      out.push({
        level: 'warning',
        code: 'seo_description_duplicate',
        message: `${ids.length}ページの説明文が同じです。ページごとの説明文を設定してください`,
        pageId: ids[1],
        data: { count: ids.length },
      });
  }

  const linked = linkedPages(doc);
  for (const page of pages) {
    if (page === home) continue;
    if (!linked.has(page.id)) {
      out.push({
        level: 'warning',
        code: 'seo_orphan_page',
        message: `「${page.title}」（${pagePath(page.slug)}）はどのページからもリンクされていません。メニューかボタンからつないでください`,
        pageId: page.id,
        data: { page: page.title, path: pagePath(page.slug) },
      });
    }
    const types = new Set(page.sections.map((s) => s.type));
    if (page.kind === 'product' && !types.has('specs')) {
      out.push({
        level: 'warning',
        code: 'seo_product_specs_missing',
        message: `製品ページ「${page.title}」に仕様の表がありません。仕様・用途など比較に使う情報を本文に載せてください`,
        pageId: page.id,
        data: { page: page.title },
      });
    }
    if (page.kind === 'service' && !types.has('features') && !types.has('cases')) {
      out.push({
        level: 'warning',
        code: 'seo_service_scope_missing',
        message: `サービスページ「${page.title}」に提供内容・事例がありません。対象や提供範囲を本文に載せてください`,
        pageId: page.id,
        data: { page: page.title },
      });
    }
  }
  return out;
}

const STATUS_LABEL = { unverified: '未確認', rejected: '却下', verified: '確認済み' } as const;

/**
 * 本文と事業情報の照合。本文が参照する事業情報（セクションの factKeys・仕様の行の factKey）が
 * 確認済みか、仕様の値が確認済みの値と一致しているかを調べる。
 */
export function factChecks(doc: SiteDocument, facts: CheckFact[]): PublishCheck[] {
  const out: PublishCheck[] = [];
  const byKey = new Map(facts.map((f) => [f.key, f]));
  const reported = new Set<string>();
  const refCheck = (
    key: string,
    page: SiteDocument['pages'][number],
    sectionId: string,
    where: string,
  ) => {
    const pageId = page.id;
    const id = `${key}@${sectionId}`;
    if (reported.has(id)) return;
    reported.add(id);
    const fact = byKey.get(key);
    if (!fact) {
      out.push({
        level: 'warning',
        code: 'fact_missing',
        message: `${where}が参照する事業情報（${key}）が登録されていません`,
        pageId,
        sectionId,
        data: { page: page.title, key },
      });
    } else if (fact.status !== 'verified') {
      out.push({
        level: fact.status === 'rejected' ? 'error' : 'warning',
        code: fact.status === 'rejected' ? 'fact_rejected' : 'fact_unverified',
        message: `${where}に${STATUS_LABEL[fact.status]}の事業情報「${fact.label}」が使われています。${
          fact.status === 'rejected' ? '本文から外してください' : '確認してから公開してください'
        }`,
        pageId,
        sectionId,
        data: { page: page.title, fact: fact.label },
      });
    }
  };
  for (const page of doc.pages) {
    for (const s of page.sections) {
      const where = `「${page.title}」`;
      s.factKeys?.forEach((k) => refCheck(k, page, s.id, where));
      if (s.type !== 'specs') continue;
      for (const row of s.props.rows) {
        if (!row.factKey) continue;
        refCheck(row.factKey, page, s.id, `${where}の「${row.label}」`);
        const fact = byKey.get(row.factKey);
        if (fact?.status === 'verified' && fact.value.trim() !== row.value.trim()) {
          out.push({
            level: 'warning',
            code: 'fact_mismatch',
            message: `${where}の「${row.label}」（${row.value}）が確認済みの事業情報（${fact.value}）と一致しません。同期案を確認してください`,
            pageId: page.id,
            sectionId: s.id,
            data: { page: page.title, row: row.label, value: row.value, fact: fact.value },
          });
        }
      }
    }
  }
  return out;
}

export function hasErrors(checks: PublishCheck[]): boolean {
  return checks.some((c) => c.level === 'error');
}

const documentMissing = (page: { id: string; title: string }, sectionId: string): PublishCheck => ({
  level: 'warning',
  code: 'form_document_missing',
  message: `「${page.title}」の資料請求フォームで送る資料がありません。申込は受け付けますが、資料は自動で送りません`,
  pageId: page.id,
  sectionId,
  data: { page: page.title },
});

/**
 * The checks of a publication that is online again. Its pages are those of that time, but the documents of its forms may
 * have been deleted or chosen since.
 */
export function checksOnReturn(
  checks: PublishCheck[],
  manifest: PublicationManifest,
  documentSections: string[],
): PublishCheck[] {
  const missing = Object.entries(manifest.forms ?? {}).filter(
    ([id, form]) => form.purpose === 'document_request' && !documentSections.includes(id),
  );
  return [
    ...checks.filter((c) => c.code !== 'form_document_missing'),
    ...missing.map(([id, form]) => documentMissing(pageOfForm(manifest, form), id)),
  ];
}

/**
 * フォームの受信の確認。受信内容は管理画面に必ず残るので、受け取れないことはない。
 * 担当者が気づける通知先と、資料請求で送る資料・宛先の有無を確かめる。
 */
export function formChecks(doc: SiteDocument, forms: FormCheckSettings): PublishCheck[] {
  const checks: PublishCheck[] = [];
  for (const page of doc.pages) {
    for (const s of page.sections) {
      if (s.type !== 'contact_form') continue;
      const at = { pageId: page.id, sectionId: s.id, data: { page: page.title } };
      if (forms.notifyEmails === 0 && !forms.webhook) {
        checks.push(
          forms.waitingEmails > 0
            ? {
                level: 'warning',
                code: 'form_notification_waiting',
                message: `「${page.title}」のフォームの通知先が、まだ受け取りを承諾していません。承諾されるまで、受信内容は「フォーム」の画面でだけ確認できます`,
                ...at,
              }
            : {
                level: 'warning',
                code: 'form_no_notification',
                message: `「${page.title}」のフォームの受信を知らせる先（通知メール・CRM連携）がありません。受信内容は「フォーム」の画面でだけ確認できます`,
                ...at,
              },
        );
      }
      if (s.props.purpose !== 'document_request') continue;
      if (!forms.documentSections.includes(s.id)) {
        checks.push(documentMissing(page, s.id));
      } else if (!s.props.fields.some((f) => f.type === 'email' && f.required)) {
        checks.push({
          level: 'warning',
          code: 'form_email_missing',
          message: `「${page.title}」の資料請求フォームに必須のメールアドレスの項目がありません。資料を送る宛先がわかりません`,
          ...at,
        });
      }
    }
  }
  return checks;
}

const LANG_JA: Record<string, string> = { ja: '日本語', en: '英語', ko: '韓国語' };

/** The beginning of a text, so that somebody finds it again */
const excerpt = (text: unknown) => {
  const line = [text].flat().join(' ').replace(/\s+/g, ' ').trim();
  const start = [...line].slice(0, 30).join('');
  return start === line ? line : `${start}…`;
};

const TRANSLATION_ISSUE: Record<TranslationIssue['kind'], (detail: string) => string> = {
  figure_missing: (n) => `原文の「${n}」がありません`,
  figure_added: (n) => `原文にない「${n}」があります`,
  glossary_keep: (term) => `原文のまま残す用語「${term}」がありません`,
  glossary_fixed: (pair) => `決めた訳語（${pair}）が使われていません`,
};

/**
 * 公開する追加の言語の訳の検査。訳のない項目・未確認（AI の下書き）の訳・承認の後に原文が変わった訳（更新の候補）が
 * あれば公開しない（原文の言語が混ざる・古い原文の訳が確認済みとして出るのを防ぐ）。数・型番・用語の扱いの食い違いは警告。
 */
export function translationChecks(doc: SiteDocument): PublishCheck[] {
  const checks: PublishCheck[] = [];
  for (const lang of siteLangs(doc, true).slice(1)) {
    const states = translationStates(doc, lang);
    const name = LANG_JA[lang] ?? lang;
    const missing = states.filter((s) => s.state === 'missing');
    const draft = states.filter((s) => s.state === 'draft');
    const stale = states.filter((s) => s.state === 'stale');
    if (missing.length)
      checks.push({
        level: 'error',
        code: 'translation_missing',
        message: `${name}版に訳のない項目が${missing.length}件あります。訳を作るか、${name}版を公開の対象から外してください`,
        target: `translation:${lang}`,
        data: { lang, count: missing.length },
      });
    if (draft.length)
      checks.push({
        level: 'error',
        code: 'translation_unapproved',
        message: `${name}版に確認していない訳が${draft.length}件あります。担当者が確認してから公開してください`,
        target: `translation:${lang}`,
        data: { lang, count: draft.length },
      });
    // 承認は原文の目印（h）に結びつく。承認の後に原文が変わった訳は、承認済みとして扱わない（確認し直すまで公開しない）
    if (stale.length)
      checks.push({
        level: 'error',
        code: 'translation_stale',
        message: `${name}版の${stale.length}件は、訳した後に原文が変わりました。訳を見直して確認済みにするか、${name}版を公開の対象から外してください`,
        target: `translation:${lang}`,
        data: { lang, count: stale.length },
      });
    for (const st of states) {
      if (!st.entry || st.state === 'missing') continue;
      const v = st.entry.v;
      // An empty text is one that this language leaves out. There is nothing in it to compare
      if (v === '' || (typeof v !== 'string' && !Array.isArray(v))) continue;
      const text = excerpt(readKey(doc, st.key));
      for (const { kind, detail } of checkTranslation(doc, lang, st.key, v).slice(0, 3))
        checks.push({
          level: 'warning',
          code: `translation_${kind}`,
          message: `「${text}」の${name}訳に、${TRANSLATION_ISSUE[kind](detail)}`,
          target: `translation:${lang}#${st.key}`,
          data: { lang, text, detail },
        });
    }
  }
  return checks;
}
