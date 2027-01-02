/** 公開版のフォームの定義と、送信内容の検証 */
import { defaultLang, langPath, type SiteDocument, type SiteLang } from '@mirai/site-schema';
import { FORM_STRINGS } from './strings';
import type { PublicationManifest, PublishedForm, SubmittedField } from '../db/schema';
import { own } from '../own';

export const PURPOSE_LABELS: Record<PublishedForm['purpose'], string> = {
  inquiry: 'お問い合わせ',
  document_request: '資料請求',
  reservation: '予約・来場',
};

/**
 * 公開ビルドで設計データからフォームの定義を取り出す。
 * localized：公開する追加の言語の、訳を当てた文書（項目名・選択肢・送信後の文を言語ごとに持つ）
 */
export function publishedForms(
  doc: SiteDocument,
  localized: { lang: SiteLang; doc: SiteDocument }[] = [],
): Record<string, PublishedForm> {
  const out: Record<string, PublishedForm> = {};
  for (const page of doc.pages) {
    for (const s of page.sections) {
      if (s.type !== 'contact_form') continue;
      const langs: NonNullable<PublishedForm['langs']> = {};
      for (const l of localized) {
        const lp = l.doc.pages.find((p) => p.id === page.id);
        const ls = lp?.sections.find((x) => x.id === s.id);
        if (!lp || !ls || ls.type !== 'contact_form') continue;
        langs[l.lang] = {
          pageSlug: langPath(doc, l.lang, page.slug),
          heading: ls.props.heading,
          successMessage: ls.props.successMessage,
          fields: Object.fromEntries(
            ls.props.fields.map((f) => [
              f.name,
              { label: f.label, ...(f.options ? { options: f.options } : {}) },
            ]),
          ),
        };
      }
      out[s.id] = {
        ...(localized.length ? { langs } : {}),
        lang: defaultLang(doc),
        pageSlug: page.slug,
        heading: s.props.heading,
        purpose: s.props.purpose,
        successMessage: s.props.successMessage,
        fields: s.props.fields.map((f) => ({
          name: f.name,
          label: f.label,
          type: f.type,
          required: f.required,
          ...(f.options ? { options: f.options } : {}),
        })),
      };
    }
  }
  return out;
}

/** The published page with a form. Its title is the one that visitors see in their browser */
export function pageOfForm(manifest: PublicationManifest, { pageSlug }: PublishedForm) {
  const page = own(manifest.pages, pageSlug);
  return { id: page?.pageId ?? '', title: page?.title ?? `/${pageSlug}` };
}

const MAX = { textarea: 5000, other: 300 } as const;
/** The parts of the domain do not contain the dot, so there is only one way to read an address (linear time) */
export const EMAIL = /^[^\s@<>()]+@[^\s@<>().]+(?:\.[^\s@<>().]+)+$/;
const TEL = /^[0-9+\-() ０-９－（）]{6,24}$/;

export interface ValidatedSubmission {
  fields: SubmittedField[];
  requesterEmail: string | null;
}

/**
 * 送信内容を公開版の定義で検証する。定義にない項目は捨てる。
 * @returns 誤りがあれば項目ごとのメッセージ
 */
export function validateSubmission(
  form: PublishedForm,
  values: (name: string) => string | null,
  /** 訪問者が見ていたページの言語（項目名・選択肢・誤りの文をその言語にする） */
  lang?: SiteLang,
): { ok: true; value: ValidatedSubmission } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const fields: SubmittedField[] = [];
  let requesterEmail: string | null = null;
  const local = lang ? form.langs?.[lang] : undefined;
  const S = FORM_STRINGS[local ? lang! : (form.lang ?? 'ja')];
  for (const base of form.fields) {
    const f = { ...base, ...(local?.fields[base.name] ?? {}) };
    const raw = values(f.name);
    let value = (raw ?? '').replace(/\r\n?/g, '\n');
    value = f.type === 'textarea' ? value.trim() : value.replace(/\s+/g, ' ').trim();
    if (f.type === 'checkbox') value = raw !== null && raw !== '' ? S.checked : '';
    if (!value) {
      if (f.required) errors.push(S.required(f.label));
      fields.push({ name: f.name, label: f.label, value: '' });
      continue;
    }
    const max = f.type === 'textarea' ? MAX.textarea : MAX.other;
    if (value.length > max) {
      errors.push(S.tooLong(f.label, max));
      continue;
    }
    if (f.type === 'email') {
      if (!EMAIL.test(value)) errors.push(S.email(f.label));
      else requesterEmail ??= value.toLowerCase();
    }
    if (f.type === 'tel' && !TEL.test(value)) errors.push(S.tel(f.label));
    if (f.type === 'select' && f.options && !f.options.includes(value))
      errors.push(S.choose(f.label));
    fields.push({ name: f.name, label: f.label, value });
  }
  return errors.length > 0
    ? { ok: false, errors }
    : { ok: true, value: { fields, requesterEmail } };
}
