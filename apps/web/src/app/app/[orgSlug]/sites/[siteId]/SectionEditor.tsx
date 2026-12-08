'use client';

import {
  newId,
  type AssetRef,
  type Cta,
  type Page,
  type Section,
  type SiteDocument,
} from '@mirai/site-schema';
import { useState } from 'react';
import { useT } from '@/i18n/client';
import { useLabels } from '@/i18n/labels';
import type { MessageKey } from '@/i18n/t';
import { AssetPicker } from './AssetPicker';
import type { Commit, StudioExtension } from './studio-types';

type FieldDef = {
  key: string;
  label: MessageKey;
  multiline?: boolean;
  kind?: 'text' | 'checkbox';
  /** checkbox で真偽以外の値を切り替えるとき：[外したときの値, 付けたときの値] */
  values?: [unknown, unknown];
};

const TEXT_FIELDS: Record<Section['type'], FieldDef[]> = {
  hero: [
    { key: 'eyebrow', label: 'editor.section.field.eyebrow' },
    { key: 'heading', label: 'editor.section.field.heading' },
    { key: 'subheading', label: 'editor.section.field.subheading', multiline: true },
  ],
  text: [
    { key: 'heading', label: 'editor.section.field.heading' },
    { key: 'body', label: 'editor.section.field.body', multiline: true },
  ],
  features: [{ key: 'heading', label: 'editor.section.field.heading' }],
  specs: [
    { key: 'heading', label: 'editor.section.field.heading' },
    { key: 'note', label: 'editor.section.field.note' },
  ],
  gallery: [{ key: 'heading', label: 'editor.section.field.heading' }],
  cases: [{ key: 'heading', label: 'editor.section.field.heading' }],
  cta: [
    { key: 'heading', label: 'editor.section.field.heading' },
    { key: 'body', label: 'editor.section.field.body', multiline: true },
  ],
  contact_form: [
    { key: 'heading', label: 'editor.section.field.heading' },
    { key: 'body', label: 'editor.section.field.description', multiline: true },
    { key: 'submitLabel', label: 'editor.section.field.submitLabel' },
    { key: 'successMessage', label: 'editor.section.field.successMessage' },
  ],
  faq: [{ key: 'heading', label: 'editor.section.field.heading' }],
  // 拡張のブロックは ExtensionBlockEditor で編集する
  extension_block: [],
};

const LISTS: Partial<
  Record<
    Section['type'],
    {
      key: string;
      label: MessageKey;
      /** 「〜を追加」ボタンの文言（create があるときに使う） */
      add?: MessageKey;
      fields: FieldDef[];
      create?: () => Record<string, unknown>;
    }
  >
> = {
  // メインビジュアルの重ね要素：文字と強さはここで、位置と幅はキャンバスで（ドラッグ・矢印キー）
  hero: {
    key: 'overlays',
    label: 'editor.section.list.overlays',
    add: 'editor.section.list.overlaysAdd',
    fields: [
      { key: 'text', label: 'editor.section.item.overlayText' },
      {
        key: 'tone',
        label: 'editor.section.item.overlayNote',
        kind: 'checkbox',
        values: ['badge', 'note'],
      },
    ],
    create: () => ({ id: newId('item'), text: 'NEW', tone: 'badge', box: { x: 64, y: 4, w: 32 } }),
  },
  features: {
    key: 'items',
    label: 'editor.section.list.features',
    add: 'editor.section.list.featuresAdd',
    fields: [
      { key: 'title', label: 'editor.section.item.name' },
      { key: 'body', label: 'editor.section.item.description', multiline: true },
    ],
    create: () => ({ id: newId('item'), title: '新しい特長', body: '' }),
  },
  specs: {
    key: 'rows',
    label: 'editor.section.list.specs',
    add: 'editor.section.list.specsAdd',
    fields: [
      { key: 'label', label: 'editor.section.item.label' },
      { key: 'value', label: 'editor.section.item.value' },
      { key: 'factKey', label: 'editor.section.item.factKey' },
    ],
    create: () => ({ id: newId('item'), label: '項目', value: '' }),
  },
  cases: {
    key: 'items',
    label: 'editor.section.list.cases',
    add: 'editor.section.list.casesAdd',
    fields: [
      { key: 'title', label: 'editor.section.item.name' },
      { key: 'summary', label: 'editor.section.item.summary', multiline: true },
    ],
    create: () => ({ id: newId('item'), title: '新しい事例', summary: '' }),
  },
  faq: {
    key: 'items',
    label: 'editor.section.list.faq',
    add: 'editor.section.list.faqAdd',
    fields: [
      { key: 'question', label: 'editor.section.item.question' },
      { key: 'answer', label: 'editor.section.item.answer', multiline: true },
    ],
    create: () => ({ id: newId('item'), question: '質問', answer: '' }),
  },
  gallery: {
    key: 'images',
    label: 'editor.section.list.gallery',
    fields: [
      { key: 'alt', label: 'editor.section.item.alt' },
      { key: 'caption', label: 'editor.section.item.caption' },
    ],
  },
  contact_form: {
    key: 'fields',
    label: 'editor.section.list.contactForm',
    fields: [
      { key: 'label', label: 'editor.section.item.fieldLabel' },
      { key: 'required', label: 'editor.section.item.required', kind: 'checkbox' },
    ],
  },
};

/** ボタンの種類（文言は editor.cta.<kind>.label・add・remove） */
type CtaKind = 'primary' | 'secondary' | 'link';

const CTA_KEYS: Partial<
  Record<Section['type'], { key: string; kind: CtaKind; optional: boolean }[]>
> = {
  hero: [
    { key: 'primaryCta', kind: 'primary', optional: true },
    { key: 'secondaryCta', kind: 'secondary', optional: true },
  ],
  cta: [
    { key: 'primary', kind: 'primary', optional: false },
    { key: 'secondary', kind: 'secondary', optional: true },
  ],
};

function CtaEditor({
  kind,
  value,
  optional,
  pages,
  onChange,
}: {
  kind: CtaKind;
  value: Cta | undefined;
  optional: boolean;
  pages: Page[];
  onChange: (v: Cta | undefined) => void;
}) {
  const t = useT();
  const label = t(`editor.cta.${kind}.label`);
  const action = value?.action;
  const target = !action
    ? ''
    : action.type === 'page'
      ? action.pageId
      : action.type === 'url'
        ? action.href
        : action.type === 'email'
          ? action.address
          : action.type === 'tel'
            ? action.number
            : action.sectionId;
  const setAction = (type: string, to: string) => {
    const a =
      type === 'page'
        ? { type: 'page' as const, pageId: to || pages[0]!.id }
        : type === 'url'
          ? { type: 'url' as const, href: to || 'https://' }
          : type === 'email'
            ? { type: 'email' as const, address: to || 'info@example.com' }
            : type === 'tel'
              ? { type: 'tel' as const, number: to || '03-0000-0000' }
              : { type: 'section' as const, sectionId: to };
    onChange({ label: value?.label ?? 'お問い合わせ', action: a });
  };
  return (
    <fieldset
      className="adm-stack"
      style={{ border: '1px solid var(--color-border)', borderRadius: 8, padding: 8 }}
    >
      <legend className="adm-muted">{label}</legend>
      {!value ? (
        <button
          type="button"
          className="adm-btn adm-btn--small"
          onClick={() => setAction('page', '')}
        >
          {t(`editor.cta.${kind}.add`)}
        </button>
      ) : (
        <>
          <label className="adm-field">
            <span>{t('editor.cta.text')}</span>
            <input
              value={value.label}
              onChange={(e) => onChange({ ...value, label: e.target.value })}
            />
          </label>
          <div className="adm-row">
            <label className="adm-field">
              <span>{t('editor.cta.type')}</span>
              <select value={action!.type} onChange={(e) => setAction(e.target.value, '')}>
                <option value="page">{t('editor.cta.typePage')}</option>
                <option value="url">{t('editor.cta.typeUrl')}</option>
                <option value="email">{t('editor.cta.typeEmail')}</option>
                <option value="tel">{t('editor.cta.typeTel')}</option>
              </select>
            </label>
            {action!.type === 'page' ? (
              <label className="adm-field">
                <span>{t('editor.cta.page')}</span>
                <select value={target} onChange={(e) => setAction('page', e.target.value)}>
                  {pages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <label className="adm-field">
                <span>{t('editor.cta.target')}</span>
                <input value={target} onChange={(e) => setAction(action!.type, e.target.value)} />
              </label>
            )}
          </div>
          {optional && (
            <button
              type="button"
              className="adm-btn adm-btn--small adm-btn--danger"
              onClick={() => onChange(undefined)}
            >
              {t(`editor.cta.${kind}.remove`)}
            </button>
          )}
        </>
      )}
    </fieldset>
  );
}

/** 変更されたプロパティだけを update_section の changes / unset にする（対象を最小にする） */
function propChanges(before: Record<string, unknown>, after: Record<string, unknown>) {
  const changes: Record<string, unknown> = {};
  const unset: string[] = [];
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (JSON.stringify(before[key]) === JSON.stringify(after[key])) continue;
    if (after[key] === undefined) unset.push(`props.${key}`);
    else changes[key] = after[key];
  }
  return { changes: Object.keys(changes).length ? { props: changes } : {}, unset };
}

type BlockValue = string | number | boolean;

/** 拡張のブロック：代わりの表示と、ブロックの設定（拡張の manifest の項目） */
function ExtensionBlockEditor({
  doc,
  page,
  section,
  extensions,
  commit,
  disabled,
}: {
  doc: SiteDocument;
  page: Page;
  section: Extract<Section, { type: 'extension_block' }>;
  extensions: StudioExtension[];
  commit: Commit;
  disabled: boolean;
}) {
  const t = useT();
  const original = section.props;
  const [props, setProps] = useState(() => structuredClone(original));
  const dirty = JSON.stringify(props) !== JSON.stringify(original);
  const ext = extensions.find((x) => x.extensionId === original.extensionId);
  const block = ext?.blocks.find((b) => b.id === original.blockId);
  const settings = props.settings ?? {};
  const setSetting = (key: string, value: BlockValue | undefined) => {
    const next = { ...settings };
    if (value === undefined || value === '') delete next[key];
    else next[key] = value;
    setProps({ ...props, settings: next });
  };
  const status = !ext
    ? t('editor.extension.status.notInstalled')
    : ext.effective !== 'active'
      ? ext.effective === 'suspended'
        ? t('editor.extension.status.suspended')
        : t('editor.extension.status.disabled')
      : !block
        ? t('editor.extension.status.missingBlock')
        : t('editor.extension.status.active');
  return (
    <form
      className="adm-stack"
      aria-label={t('editor.extension.formLabel', { name: original.name })}
      onSubmit={async (e) => {
        e.preventDefault();
        const { changes, unset } = propChanges(
          original as unknown as Record<string, unknown>,
          props as unknown as Record<string, unknown>,
        );
        await commit([
          { op: 'update_section', pageId: page.id, sectionId: section.id, changes, unset },
        ]);
      }}
    >
      <p className="adm-muted" style={{ margin: 0 }}>
        {t('editor.extension.summary', {
          extension: ext?.name ?? original.extensionId,
          block: original.name,
          status,
        })}
      </p>
      {block && block.settings.length > 0 && (
        <fieldset className="adm-stack" style={{ border: 'none', padding: 0, margin: 0 }}>
          <legend className="adm-h2" style={{ fontSize: 15 }}>
            {t('editor.extension.settings')}
          </legend>
          {block.settings.map((f) => {
            const v = settings[f.key];
            const label = (
              <span>
                {f.label}
                {f.required ? t('editor.extension.requiredMark') : ''}
              </span>
            );
            if (f.type === 'boolean')
              return (
                <label key={f.key} className="adm-row">
                  <input
                    type="checkbox"
                    checked={v === true}
                    onChange={(e) => setSetting(f.key, e.target.checked)}
                  />
                  {f.label}
                </label>
              );
            if (f.type === 'select')
              return (
                <label key={f.key} className="adm-field">
                  {label}
                  <select
                    value={v === undefined ? '' : String(v)}
                    onChange={(e) => setSetting(f.key, e.target.value)}
                  >
                    <option value="">{t('editor.extension.selectPlaceholder')}</option>
                    {f.options?.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                  {f.help && <small className="adm-muted">{f.help}</small>}
                </label>
              );
            return (
              <label key={f.key} className="adm-field">
                {label}
                {f.type === 'textarea' ? (
                  <textarea
                    value={v === undefined ? '' : String(v)}
                    maxLength={f.maxLength}
                    onChange={(e) => setSetting(f.key, e.target.value)}
                  />
                ) : (
                  <input
                    type={f.type === 'number' ? 'number' : f.type === 'url' ? 'url' : 'text'}
                    value={v === undefined ? '' : String(v)}
                    maxLength={f.maxLength}
                    min={f.min}
                    max={f.max}
                    onChange={(e) =>
                      setSetting(
                        f.key,
                        f.type === 'number' && e.target.value !== ''
                          ? Number(e.target.value)
                          : e.target.value,
                      )
                    }
                  />
                )}
                {f.help && <small className="adm-muted">{f.help}</small>}
              </label>
            );
          })}
        </fieldset>
      )}
      <fieldset className="adm-stack" style={{ border: 'none', padding: 0, margin: 0 }}>
        <legend className="adm-h2" style={{ fontSize: 15 }}>
          {t('editor.extension.fallback')}
        </legend>
        <label className="adm-field">
          <span>{t('editor.section.field.heading')}</span>
          <input
            value={props.fallback.heading ?? ''}
            maxLength={200}
            onChange={(e) => {
              const { heading: _drop, ...rest } = props.fallback;
              setProps({
                ...props,
                fallback: e.target.value ? { ...rest, heading: e.target.value } : rest,
              });
            }}
          />
        </label>
        <label className="adm-field">
          <span>{t('editor.section.field.body')}</span>
          <textarea
            value={props.fallback.text}
            maxLength={1000}
            onChange={(e) =>
              setProps({ ...props, fallback: { ...props.fallback, text: e.target.value } })
            }
          />
        </label>
        <CtaEditor
          kind="link"
          optional
          pages={doc.pages}
          value={props.fallback.link}
          onChange={(link) => {
            const { link: _old, ...rest } = props.fallback;
            setProps({ ...props, fallback: link ? { ...rest, link } : rest });
          }}
        />
      </fieldset>
      <div className="adm-row">
        <button type="submit" className="adm-btn adm-btn--primary" disabled={!dirty || disabled}>
          {t('common.save')}
        </button>
        <button
          type="button"
          className="adm-btn"
          disabled={!dirty}
          onClick={() => setProps(structuredClone(original))}
        >
          {t('editor.form.discard')}
        </button>
        {dirty && <span className="adm-badge adm-badge--warn">{t('editor.form.unsaved')}</span>}
      </div>
    </form>
  );
}

export function SectionEditor(props: {
  orgId: string;
  orgSlug: string;
  doc: SiteDocument;
  page: Page;
  section: Section;
  commit: Commit;
  disabled: boolean;
  extensions: StudioExtension[];
}) {
  if (props.section.type === 'extension_block')
    return (
      <ExtensionBlockEditor
        doc={props.doc}
        page={props.page}
        section={props.section}
        extensions={props.extensions}
        commit={props.commit}
        disabled={props.disabled}
      />
    );
  return <BasicSectionEditor {...props} />;
}

function BasicSectionEditor({
  orgId,
  orgSlug,
  doc,
  page,
  section,
  commit,
  disabled,
}: {
  orgId: string;
  orgSlug: string;
  doc: SiteDocument;
  page: Page;
  section: Section;
  commit: Commit;
  disabled: boolean;
}) {
  const t = useT();
  const labels = useLabels();
  const [props, setProps] = useState<Record<string, unknown>>(
    () => structuredClone(section.props) as Record<string, unknown>,
  );
  const original = section.props as Record<string, unknown>;
  const dirty = JSON.stringify(props) !== JSON.stringify(original);
  const set = (key: string, value: unknown) => setProps((p) => ({ ...p, [key]: value }));
  const list = LISTS[section.type];
  const items = list ? ((props[list.key] as Record<string, unknown>[]) ?? []) : [];

  return (
    <form
      className="adm-stack"
      aria-label={t('editor.section.formLabel', { name: labels.section(section) })}
      onSubmit={async (e) => {
        e.preventDefault();
        const { changes, unset } = propChanges(original, props);
        await commit([
          { op: 'update_section', pageId: page.id, sectionId: section.id, changes, unset },
        ]);
      }}
    >
      {TEXT_FIELDS[section.type].map((f) => (
        <label key={f.key} className="adm-field">
          <span>{t(f.label)}</span>
          {f.multiline ? (
            <textarea
              value={(props[f.key] as string) ?? ''}
              onChange={(e) => set(f.key, e.target.value)}
            />
          ) : (
            <input
              value={(props[f.key] as string) ?? ''}
              onChange={(e) => set(f.key, e.target.value)}
            />
          )}
        </label>
      ))}
      {section.type === 'hero' && (
        <AssetPicker
          orgId={orgId}
          orgSlug={orgSlug}
          kind="image"
          label={t('editor.section.heroImage')}
          value={props.media as AssetRef | undefined}
          onChange={(ref) => set('media', ref)}
        />
      )}
      {CTA_KEYS[section.type]?.map((c) => (
        <CtaEditor
          key={c.key}
          kind={c.kind}
          optional={c.optional}
          pages={doc.pages}
          value={props[c.key] as Cta | undefined}
          onChange={(v) => set(c.key, v)}
        />
      ))}
      {list && (
        <fieldset className="adm-stack" style={{ border: 'none', padding: 0, margin: 0 }}>
          <legend className="adm-h2" style={{ fontSize: 15 }}>
            {t(list.label)}
          </legend>
          {items.map((item, i) => (
            <div
              key={String(item.id)}
              className="adm-stack"
              style={{ borderLeft: '3px solid var(--color-border)', paddingLeft: 8 }}
            >
              {list.fields.map((f) =>
                f.kind === 'checkbox' ? (
                  <label key={f.key} className="adm-row">
                    <input
                      type="checkbox"
                      checked={f.values ? item[f.key] === f.values[1] : !!item[f.key]}
                      onChange={(e) =>
                        set(
                          list.key,
                          items.map((it, j) =>
                            j === i
                              ? {
                                  ...it,
                                  [f.key]: f.values
                                    ? f.values[e.target.checked ? 1 : 0]
                                    : e.target.checked,
                                }
                              : it,
                          ),
                        )
                      }
                    />
                    {t(f.label)}
                  </label>
                ) : (
                  <label key={f.key} className="adm-field">
                    <span>
                      {t('editor.section.item.numbered', { label: t(f.label), n: i + 1 })}
                    </span>
                    {f.multiline ? (
                      <textarea
                        value={(item[f.key] as string) ?? ''}
                        onChange={(e) =>
                          set(
                            list.key,
                            items.map((it, j) =>
                              j === i ? { ...it, [f.key]: e.target.value } : it,
                            ),
                          )
                        }
                      />
                    ) : (
                      <input
                        value={(item[f.key] as string) ?? ''}
                        onChange={(e) =>
                          set(
                            list.key,
                            items.map((it, j) => {
                              if (j !== i) return it;
                              const next = { ...it, [f.key]: e.target.value };
                              if (
                                e.target.value === '' &&
                                (f.key === 'factKey' || f.key === 'caption')
                              )
                                delete next[f.key];
                              return next;
                            }),
                          )
                        }
                      />
                    )}
                  </label>
                ),
              )}
              <div className="adm-row">
                <button
                  type="button"
                  className="adm-btn adm-btn--small"
                  disabled={i === 0}
                  onClick={() =>
                    set(
                      list.key,
                      items.map((_, j) => items[j === i ? i - 1 : j === i - 1 ? i : j]),
                    )
                  }
                >
                  {t('editor.section.moveUp')}
                </button>
                <button
                  type="button"
                  className="adm-btn adm-btn--small adm-btn--danger"
                  onClick={() =>
                    set(
                      list.key,
                      items.filter((_, j) => j !== i),
                    )
                  }
                >
                  {t('common.delete')}
                </button>
              </div>
            </div>
          ))}
          {list.create && (
            <button
              type="button"
              className="adm-btn adm-btn--small"
              disabled={list.key === 'overlays' && items.length >= 6}
              onClick={() => set(list.key, [...items, list.create!()])}
            >
              {t(list.add!)}
            </button>
          )}
        </fieldset>
      )}
      <div className="adm-row">
        <button type="submit" className="adm-btn adm-btn--primary" disabled={!dirty || disabled}>
          {t('common.save')}
        </button>
        <button
          type="button"
          className="adm-btn"
          disabled={!dirty}
          onClick={() => setProps(structuredClone(original))}
        >
          {t('editor.form.discard')}
        </button>
        {dirty && <span className="adm-badge adm-badge--warn">{t('editor.form.unsaved')}</span>}
      </div>
    </form>
  );
}
