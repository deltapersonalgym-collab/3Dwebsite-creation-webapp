/** 公開版のフォームの定義と、送信内容の検証 */
import type { SiteDocument } from '@mirai/site-schema';
import type { PublishedForm, SubmittedField } from '../db/schema';

export const PURPOSE_LABELS: Record<PublishedForm['purpose'], string> = {
  inquiry: 'お問い合わせ',
  document_request: '資料請求',
  reservation: '予約・来場',
};

/** 公開ビルドで設計データからフォームの定義を取り出す */
export function publishedForms(doc: SiteDocument): Record<string, PublishedForm> {
  const out: Record<string, PublishedForm> = {};
  for (const page of doc.pages) {
    for (const s of page.sections) {
      if (s.type !== 'contact_form') continue;
      out[s.id] = {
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

const MAX = { textarea: 5000, other: 300 } as const;
export const EMAIL = /^[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]+$/;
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
): { ok: true; value: ValidatedSubmission } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const fields: SubmittedField[] = [];
  let requesterEmail: string | null = null;
  for (const f of form.fields) {
    const raw = values(f.name);
    let value = (raw ?? '').replace(/\r\n?/g, '\n');
    value = f.type === 'textarea' ? value.trim() : value.replace(/\s+/g, ' ').trim();
    if (f.type === 'checkbox') value = raw !== null && raw !== '' ? 'はい' : '';
    if (!value) {
      if (f.required) errors.push(`「${f.label}」を入力してください`);
      fields.push({ name: f.name, label: f.label, value: '' });
      continue;
    }
    const max = f.type === 'textarea' ? MAX.textarea : MAX.other;
    if (value.length > max) errors.push(`「${f.label}」は${max}文字以内で入力してください`);
    if (f.type === 'email') {
      if (!EMAIL.test(value)) errors.push(`「${f.label}」のメールアドレスの形式が正しくありません`);
      else requesterEmail ??= value.toLowerCase();
    }
    if (f.type === 'tel' && !TEL.test(value))
      errors.push(`「${f.label}」の電話番号の形式が正しくありません`);
    if (f.type === 'select' && f.options && !f.options.includes(value))
      errors.push(`「${f.label}」は選択肢から選んでください`);
    fields.push({ name: f.name, label: f.label, value: value.slice(0, max) });
  }
  return errors.length > 0
    ? { ok: false, errors }
    : { ok: true, value: { fields, requesterEmail } };
}
