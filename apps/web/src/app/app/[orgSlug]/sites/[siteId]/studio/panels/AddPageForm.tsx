'use client';

import type { Page } from '@mirai/site-schema';
import { useState } from 'react';
import { useT } from '@/i18n/client';
import { useActions } from '../actions';
import { useDoc } from '../context';
import { SelectField, TextField } from '../controls';
import { freeSlug } from '../doc-ops';

export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/;
const KINDS = ['product', 'service', 'case', 'about', 'contact', 'custom'] as const;
/** Titles people give to pages, and the address they expect for them. */
const KNOWN: [RegExp, string, Page['kind']][] = [
  [/製品|商品|product|제품|상품/i, 'products', 'product'],
  [/サービス|service|서비스/i, 'service', 'service'],
  [/事例|実績|case|works?|사례|실적/i, 'cases', 'case'],
  [/会社|私たち|概要|about|company|회사|소개/i, 'about', 'about'],
  [/問い合わせ|問合せ|contact|문의/i, 'contact', 'contact'],
  [/採用|career|recruit|채용/i, 'careers', 'custom'],
  [/料金|価格|pricing|요금|가격/i, 'pricing', 'custom'],
  [/ニュース|お知らせ|news|소식|공지/i, 'news', 'custom'],
];

/** A title is enough: the address and the kind follow from it until they are changed by hand. */
export function AddPageForm({ onDone }: { onDone: () => void }) {
  const t = useT();
  const act = useActions();
  const { source } = useDoc();
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState<string | null>(null);
  const [kind, setKind] = useState<Page['kind'] | null>(null);
  const known = KNOWN.find(([re]) => re.test(title));
  const latin = title
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const guess = freeSlug(source, known?.[1] ?? (latin || 'page'));
  const address = slug ?? guess;
  const taken = source.pages.some((p) => p.slug === address);
  const wrong = !SLUG.test(address)
    ? t('inspector.page.slugWrong')
    : taken
      ? t('inspector.page.slugTaken')
      : null;
  const ready = !!title.trim() && !wrong;
  return (
    <form
      method="post"
      className="vx-form"
      aria-label={t('panels.layers.addPage')}
      onSubmit={(e) => {
        e.preventDefault();
        if (
          ready &&
          act.addPage({ title: title.trim(), slug: address, kind: kind ?? known?.[2] ?? 'custom' })
        )
          onDone();
      }}
    >
      <TextField
        label={t('inspector.page.title')}
        value={title}
        maxLength={200}
        onChange={(v) => setTitle(v)}
      />
      <TextField
        label={t('inspector.page.slug')}
        value={address}
        maxLength={80}
        onChange={(v) => setSlug(v.trim())}
        check={() => null}
        hint={wrong ?? undefined}
      />
      <SelectField
        label={t('inspector.page.kind')}
        value={kind ?? known?.[2] ?? 'custom'}
        options={KINDS.map((k) => ({ value: k, label: t(`inspector.page.kinds.${k}`) }))}
        onChange={setKind}
      />
      <button className="vx-btn vx-btn--main" disabled={!ready}>
        {t('common.add')}
      </button>
    </form>
  );
}
