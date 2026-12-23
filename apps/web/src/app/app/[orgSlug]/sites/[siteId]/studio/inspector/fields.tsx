'use client';

import {
  defaultLang,
  newId,
  type Cta,
  type EditOp,
  type Page,
  type Section,
  type SiteDocument,
  type SiteLang,
} from '@mirai/site-schema';
import { useState, type ReactNode } from 'react';
import { Icon } from '@/components/Icon';
import { useT } from '@/i18n/client';
import { useLabels } from '@/i18n/labels';
import { useDoc, useStudio } from '../context';
import { SelectField, TextField, type OnChange } from '../controls';
import { fieldChanges, readPath } from '../model';
import { MenuButton } from '@/components/Popover';

/** Words for things that are added empty. They are content of the site, so they follow its language. */
const WORDS: Record<
  SiteLang,
  Record<'button' | 'item' | 'question' | 'row' | 'note' | 'field', string>
> = {
  ja: {
    button: 'お問い合わせ',
    item: '新しい項目',
    question: '質問',
    row: '項目',
    note: '補足',
    field: '入力項目',
  },
  en: {
    button: 'Contact us',
    item: 'New item',
    question: 'Question',
    row: 'Item',
    note: 'Note',
    field: 'Field',
  },
  ko: {
    button: '문의하기',
    item: '새 항목',
    question: '질문',
    row: '항목',
    note: '메모',
    field: '입력 항목',
  },
};
export const useWords = () => WORDS[defaultLang(useDoc().source)];

/** Writes fields of one section: at once on the canvas, saved after a pause or when the field is left. */
export function useSectionEdit(section: Section) {
  const { commit, type, pageId } = useStudio();
  const save = (key: string, ops: EditOp[], done: boolean) =>
    done ? commit(ops) : type(`${section.id}.${key}`, ops);
  const op = (changes: Record<string, unknown>, unset?: string[]): EditOp[] => [
    { op: 'update_section', pageId, sectionId: section.id, changes, ...(unset ? { unset } : {}) },
  ];
  return {
    /** Any change of the section. */
    change: (
      key: string,
      changes: Record<string, unknown>,
      o: { done?: boolean; unset?: string[] } = {},
    ) => save(key, op(changes, o.unset), o.done ?? true),
    /** A text by its path. An empty optional text is taken away. */
    text: (path: string) => ({
      value: (readPath(section, path) as string | undefined) ?? '',
      onChange: ((v, done) => {
        const { changes, unset } = fieldChanges(section, path, v || undefined);
        save(path, op(changes, unset), done);
      }) satisfies OnChange<string>,
    }),
  };
}

/* ---- links ---- */

const URL_LIKE = /^https?:\/\/[^\s/$.?#].[^\s]*$/i;
const toUrl = (v: string) => (/^[a-z]+:/i.test(v) ? v : `https://${v}`);
type Kind = Cta['action']['type'];

/** Where a new button leads: the page or section for enquiries if there is one. */
export function firstTarget(doc: SiteDocument, page: Page): Cta['action'] {
  const contact = doc.pages.find((p) => p.kind === 'contact' && p.id !== page.id);
  if (contact) return { type: 'page', pageId: contact.id };
  const form = page.sections.find((s) => s.type === 'contact_form');
  if (form) return { type: 'section', sectionId: form.id };
  return { type: 'page', pageId: (doc.pages.find((p) => p.id !== page.id) ?? page).id };
}

/** Where a link goes. A kind that needs an address is only saved once there is one. */
export function LinkFields({
  action,
  onChange,
  disabled,
}: {
  action: Cta['action'];
  onChange: (action: Cta['action']) => void;
  disabled?: boolean;
}) {
  const t = useT();
  const labels = useLabels();
  const { doc, page } = useDoc();
  const [wanted, setWanted] = useState<Kind | null>(null);
  const [saved, setSaved] = useState(action);
  if (saved !== action) {
    setSaved(action);
    setWanted(null);
  }
  const kind = wanted ?? action.type;
  const kinds: Kind[] = ['page', 'section', 'url', 'email', 'tel'];
  const choose = (k: Kind) => {
    if (k === action.type) return setWanted(null);
    if (k === 'page') return onChange({ type: 'page', pageId: doc.pages[0]!.id });
    if (k === 'section' && page.sections[0])
      return onChange({ type: 'section', sectionId: page.sections[0].id });
    setWanted(k);
  };
  const own = <K extends Kind>(k: K) =>
    action.type === k ? (action as Extract<Cta['action'], { type: K }>) : undefined;
  return (
    <>
      <SelectField
        label={t('inspector.link.kind')}
        value={kind}
        disabled={disabled}
        options={kinds.map((k) => ({ value: k, label: t(`inspector.link.kinds.${k}`) }))}
        onChange={choose}
      />
      {kind === 'page' && (
        <SelectField
          label={t('inspector.link.page')}
          value={own('page')?.pageId ?? ''}
          disabled={disabled}
          options={doc.pages.map((p) => ({ value: p.id, label: p.title }))}
          onChange={(pageId) => onChange({ type: 'page', pageId })}
        />
      )}
      {kind === 'section' && (
        <SelectField
          label={t('inspector.link.section')}
          value={own('section')?.sectionId ?? ''}
          disabled={disabled}
          options={page.sections.map((x) => ({ value: x.id, label: labels.section(x) }))}
          onChange={(sectionId) => onChange({ type: 'section', sectionId })}
        />
      )}
      {kind === 'url' && (
        <TextField
          key="url"
          type="url"
          label={t('inspector.link.url')}
          value={own('url')?.href ?? ''}
          disabled={disabled}
          required
          placeholder="https://"
          check={(v) => (URL_LIKE.test(toUrl(v)) ? null : t('inspector.link.urlWrong'))}
          onChange={(v, done) => done && onChange({ type: 'url', href: toUrl(v) })}
        />
      )}
      {kind === 'email' && (
        <TextField
          key="email"
          type="email"
          label={t('inspector.link.email')}
          value={own('email')?.address ?? ''}
          disabled={disabled}
          required
          placeholder="info@example.com"
          check={(v) =>
            /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? null : t('inspector.link.emailWrong')
          }
          onChange={(v, done) => done && onChange({ type: 'email', address: v })}
        />
      )}
      {kind === 'tel' && (
        <TextField
          key="tel"
          type="tel"
          label={t('inspector.link.tel')}
          value={own('tel')?.number ?? ''}
          disabled={disabled}
          required
          placeholder="03-0000-0000"
          check={(v) => (/^[0-9+\-() ]{6,20}$/.test(v) ? null : t('inspector.link.telWrong'))}
          onChange={(v, done) => done && onChange({ type: 'tel', number: v })}
        />
      )}
    </>
  );
}

/** One button: its words and where it leads. */
export function CtaFields({
  section,
  name,
  optional,
}: {
  section: Section;
  /** `primaryCta`, `secondary`, … */
  name: string;
  optional?: boolean;
}) {
  const t = useT();
  const { canEdit } = useStudio();
  const { source, page } = useDoc();
  const words = useWords();
  const edit = useSectionEdit(section);
  const cta = readPath(section, `props.${name}`) as Cta | undefined;
  const title = t(
    /^secondary/.test(name) ? 'inspector.button.secondary' : 'inspector.button.primary',
  );
  if (!cta)
    return canEdit ? (
      <button
        type="button"
        className="vx-addrow"
        onClick={() =>
          edit.change(name, {
            props: { [name]: { label: words.button, action: firstTarget(source, page) } },
          })
        }
      >
        <Icon name="plus" size={14} />
        {title}
      </button>
    ) : null;
  return (
    <div className="vx-item" role="group" aria-label={title}>
      <div className="vx-item__head">
        <span className="vx-item__name">{title}</span>
        {optional && canEdit && (
          <button
            type="button"
            className="vx-iconbtn vx-iconbtn--s"
            aria-label={t('inspector.asset.remove', { label: title })}
            title={t('common.delete')}
            onClick={() => edit.change(name, {}, { unset: [`props.${name}`] })}
          >
            <Icon name="close" size={12} />
          </button>
        )}
      </div>
      <TextField
        label={t('inspector.button.label')}
        required
        maxLength={200}
        disabled={!canEdit}
        {...edit.text(`props.${name}.label`)}
      />
      <LinkFields
        action={cta.action}
        disabled={!canEdit}
        onChange={(action) => edit.change(`${name}.action`, { props: { [name]: { action } } })}
      />
    </div>
  );
}

/* ---- lists ---- */

/** Entries of a section, one line each. A line opens to its fields. */
export function ListFields<T extends { id: string }>({
  section,
  list,
  title,
  nameOf,
  make,
  max,
  children,
  before,
  added,
}: {
  section: Section;
  /** Name of the list in the props: `items`, `rows`, … */
  list: string;
  title: string;
  nameOf: (item: T) => string;
  /** Leave it out when new entries come from somewhere else. */
  make?: () => T;
  max: number;
  children: (item: T, change: (patch: Partial<T>, done: boolean) => void) => ReactNode;
  /** In front of the name of an entry. */
  before?: (item: T) => ReactNode;
  added?: (item: T) => void;
}) {
  const t = useT();
  const { canEdit, selection } = useStudio();
  const edit = useSectionEdit(section);
  const items = (readPath(section, `props.${list}`) as T[] | undefined) ?? [];
  const [open, setOpen] = useState<string | null>(null);
  // An entry selected on the canvas opens here
  const path = selection?.kind === 'element' ? selection.path : '';
  const picked = path.startsWith(`props.${list}[`)
    ? path.slice(list.length + 7).split(']')[0]!
    : null;
  const [seen, setSeen] = useState<string | null>(null);
  if (picked !== seen) {
    setSeen(picked);
    if (picked) setOpen(picked);
  }
  const save = (next: T[], done = true, key = list) =>
    edit.change(key, { props: { [list]: next } }, { done });
  const move = (i: number, to: number) => {
    const next = [...items];
    next.splice(to, 0, ...next.splice(i, 1));
    save(next);
  };
  return (
    <div className="vx-listfield" role="group" aria-label={title}>
      <ul>
        {items.map((item, i) => {
          const name = nameOf(item) || t('inspector.list.untitled', { n: i + 1 });
          const expanded = open === item.id;
          return (
            <li key={item.id} data-open={expanded || undefined}>
              <div className="vx-item__head">
                <button
                  type="button"
                  className="vx-item__toggle"
                  aria-expanded={expanded}
                  onClick={() => setOpen(expanded ? null : item.id)}
                >
                  <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size={12} />
                  {before?.(item)}
                  <span className="vx-item__name" data-user-content="">
                    {name}
                  </span>
                </button>
                {canEdit && (
                  <MenuButton
                    label={t('panels.layers.menu', { name })}
                    title={t('common.more')}
                    className="vx-iconbtn vx-iconbtn--s"
                    items={[
                      {
                        label: t('panels.layers.up'),
                        disabled: i === 0,
                        run: () => move(i, i - 1),
                      },
                      {
                        label: t('panels.layers.down'),
                        disabled: i === items.length - 1,
                        run: () => move(i, i + 1),
                      },
                      'line',
                      {
                        label: t('common.delete'),
                        danger: true,
                        run: () => void save(items.filter((x) => x.id !== item.id)),
                      },
                    ]}
                  >
                    <Icon name="more" size={14} />
                  </MenuButton>
                )}
              </div>
              {expanded && (
                <div className="vx-item__body">
                  {children(item, (patch, done) =>
                    save(
                      items.map((x) => (x.id === item.id ? clean({ ...x, ...patch }) : x)),
                      done,
                      `${list}.${item.id}.${Object.keys(patch).join('.')}`,
                    ),
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {canEdit && make && items.length < max && (
        <button
          type="button"
          className="vx-addrow"
          onClick={() => {
            const item = make();
            if (!save([...items, item])) return;
            setOpen(item.id);
            added?.(item);
          }}
        >
          <Icon name="plus" size={14} />
          {title}
        </button>
      )}
    </div>
  );
}

/** Takes away the keys that were set to undefined, so that they do not end up in the document. */
function clean<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

export const newItemId = () => newId('item');
