'use client';

import {
  newId,
  sectionLabel,
  type AssetRef,
  type Cta,
  type Page,
  type Section,
  type SiteDocument,
} from '@mirai/site-schema';
import { useState } from 'react';
import { AssetPicker } from './AssetPicker';
import type { Commit, StudioExtension } from './studio-types';

type FieldDef = { key: string; label: string; multiline?: boolean; kind?: 'text' | 'checkbox' };

const TEXT_FIELDS: Record<Section['type'], FieldDef[]> = {
  hero: [
    { key: 'eyebrow', label: '上部の小見出し' },
    { key: 'heading', label: '見出し' },
    { key: 'subheading', label: 'サブ見出し', multiline: true },
  ],
  text: [
    { key: 'heading', label: '見出し' },
    { key: 'body', label: '本文', multiline: true },
  ],
  features: [{ key: 'heading', label: '見出し' }],
  specs: [
    { key: 'heading', label: '見出し' },
    { key: 'note', label: '注記' },
  ],
  gallery: [{ key: 'heading', label: '見出し' }],
  cases: [{ key: 'heading', label: '見出し' }],
  cta: [
    { key: 'heading', label: '見出し' },
    { key: 'body', label: '本文', multiline: true },
  ],
  contact_form: [
    { key: 'heading', label: '見出し' },
    { key: 'body', label: '説明', multiline: true },
    { key: 'submitLabel', label: '送信ボタンの文言' },
    { key: 'successMessage', label: '送信後のメッセージ' },
  ],
  faq: [{ key: 'heading', label: '見出し' }],
  // 拡張のブロックは ExtensionBlockEditor で編集する
  extension_block: [],
};

const LISTS: Partial<
  Record<
    Section['type'],
    { key: string; label: string; fields: FieldDef[]; create?: () => Record<string, unknown> }
  >
> = {
  features: {
    key: 'items',
    label: '特長',
    fields: [
      { key: 'title', label: '名称' },
      { key: 'body', label: '説明', multiline: true },
    ],
    create: () => ({ id: newId('item'), title: '新しい特長', body: '' }),
  },
  specs: {
    key: 'rows',
    label: '仕様の行',
    fields: [
      { key: 'label', label: '項目' },
      { key: 'value', label: '値' },
      { key: 'factKey', label: '事業情報キー' },
    ],
    create: () => ({ id: newId('item'), label: '項目', value: '' }),
  },
  cases: {
    key: 'items',
    label: '事例',
    fields: [
      { key: 'title', label: '名称' },
      { key: 'summary', label: '概要', multiline: true },
    ],
    create: () => ({ id: newId('item'), title: '新しい事例', summary: '' }),
  },
  faq: {
    key: 'items',
    label: '質問',
    fields: [
      { key: 'question', label: '質問' },
      { key: 'answer', label: '回答', multiline: true },
    ],
    create: () => ({ id: newId('item'), question: '質問', answer: '' }),
  },
  gallery: {
    key: 'images',
    label: '画像',
    fields: [
      { key: 'alt', label: '代替テキスト' },
      { key: 'caption', label: 'キャプション' },
    ],
  },
  contact_form: {
    key: 'fields',
    label: '入力項目',
    fields: [
      { key: 'label', label: '項目名' },
      { key: 'required', label: '必須', kind: 'checkbox' },
    ],
  },
};

const CTA_KEYS: Partial<
  Record<Section['type'], { key: string; label: string; optional: boolean }[]>
> = {
  hero: [
    { key: 'primaryCta', label: '主ボタン', optional: true },
    { key: 'secondaryCta', label: '副ボタン', optional: true },
  ],
  cta: [
    { key: 'primary', label: '主ボタン', optional: false },
    { key: 'secondary', label: '副ボタン', optional: true },
  ],
};

function CtaEditor({
  label,
  value,
  optional,
  pages,
  onChange,
}: {
  label: string;
  value: Cta | undefined;
  optional: boolean;
  pages: Page[];
  onChange: (v: Cta | undefined) => void;
}) {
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
  const setAction = (type: string, t: string) => {
    const a =
      type === 'page'
        ? { type: 'page' as const, pageId: t || pages[0]!.id }
        : type === 'url'
          ? { type: 'url' as const, href: t || 'https://' }
          : type === 'email'
            ? { type: 'email' as const, address: t || 'info@example.com' }
            : type === 'tel'
              ? { type: 'tel' as const, number: t || '03-0000-0000' }
              : { type: 'section' as const, sectionId: t };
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
          {label}を追加
        </button>
      ) : (
        <>
          <label className="adm-field">
            <span>文言</span>
            <input
              value={value.label}
              onChange={(e) => onChange({ ...value, label: e.target.value })}
            />
          </label>
          <div className="adm-row">
            <label className="adm-field">
              <span>リンク先の種類</span>
              <select value={action!.type} onChange={(e) => setAction(e.target.value, '')}>
                <option value="page">サイト内ページ</option>
                <option value="url">外部URL</option>
                <option value="email">メール</option>
                <option value="tel">電話</option>
              </select>
            </label>
            {action!.type === 'page' ? (
              <label className="adm-field">
                <span>ページ</span>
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
                <span>宛先</span>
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
              {label}を外す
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
  return (
    <form
      className="adm-stack"
      aria-label={`拡張のブロック「${original.name}」の編集`}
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
        拡張「{ext?.name ?? original.extensionId}」のブロック「{original.name}」。
        {!ext
          ? 'この拡張はサイトに導入されていないため、公開ページでは代わりの表示になります。'
          : ext.effective !== 'active'
            ? `この拡張は${ext.effective === 'suspended' ? '運営者により停止されている' : '無効になっている'}ため、公開ページでは代わりの表示になります。`
            : !block
              ? '導入中の版にこのブロックがないため、公開ページでは代わりの表示になります。'
              : '公開ページでは拡張の表示になります。'}
      </p>
      {block && block.settings.length > 0 && (
        <fieldset className="adm-stack" style={{ border: 'none', padding: 0, margin: 0 }}>
          <legend className="adm-h2" style={{ fontSize: 15 }}>
            ブロックの設定
          </legend>
          {block.settings.map((f) => {
            const v = settings[f.key];
            const label = (
              <span>
                {f.label}
                {f.required ? '（必須）' : ''}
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
                    <option value="">選択してください</option>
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
          拡張が使えないときの代わりの表示
        </legend>
        <label className="adm-field">
          <span>見出し</span>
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
          <span>本文</span>
          <textarea
            value={props.fallback.text}
            maxLength={1000}
            onChange={(e) =>
              setProps({ ...props, fallback: { ...props.fallback, text: e.target.value } })
            }
          />
        </label>
        <CtaEditor
          label="リンク"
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
          保存
        </button>
        <button
          type="button"
          className="adm-btn"
          disabled={!dirty}
          onClick={() => setProps(structuredClone(original))}
        >
          変更を破棄
        </button>
        {dirty && <span className="adm-badge adm-badge--warn">未保存の変更</span>}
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
      aria-label={`${sectionLabel(section)}の編集`}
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
          <span>{f.label}</span>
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
          label="画像（3D演出がないページで表示）"
          value={props.media as AssetRef | undefined}
          onChange={(ref) => set('media', ref)}
        />
      )}
      {CTA_KEYS[section.type]?.map((c) => (
        <CtaEditor
          key={c.key}
          label={c.label}
          optional={c.optional}
          pages={doc.pages}
          value={props[c.key] as Cta | undefined}
          onChange={(v) => set(c.key, v)}
        />
      ))}
      {list && (
        <fieldset className="adm-stack" style={{ border: 'none', padding: 0, margin: 0 }}>
          <legend className="adm-h2" style={{ fontSize: 15 }}>
            {list.label}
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
                      checked={!!item[f.key]}
                      onChange={(e) =>
                        set(
                          list.key,
                          items.map((it, j) =>
                            j === i ? { ...it, [f.key]: e.target.checked } : it,
                          ),
                        )
                      }
                    />
                    {f.label}
                  </label>
                ) : (
                  <label key={f.key} className="adm-field">
                    <span>
                      {f.label}（{i + 1}）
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
                  上へ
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
                  削除
                </button>
              </div>
            </div>
          ))}
          {list.create && (
            <button
              type="button"
              className="adm-btn adm-btn--small"
              onClick={() => set(list.key, [...items, list.create!()])}
            >
              {list.label}を追加
            </button>
          )}
        </fieldset>
      )}
      <div className="adm-row">
        <button type="submit" className="adm-btn adm-btn--primary" disabled={!dirty || disabled}>
          保存
        </button>
        <button
          type="button"
          className="adm-btn"
          disabled={!dirty}
          onClick={() => setProps(structuredClone(original))}
        >
          変更を破棄
        </button>
        {dirty && <span className="adm-badge adm-badge--warn">未保存の変更</span>}
      </div>
    </form>
  );
}
