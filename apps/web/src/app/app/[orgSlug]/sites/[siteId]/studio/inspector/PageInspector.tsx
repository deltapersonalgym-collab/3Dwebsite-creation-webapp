'use client';

import type { EditOp, Page, SiteDocument } from '@mirai/site-schema';
import { useState } from 'react';
import { Icon } from '@/components/Icon';
import { useT } from '@/i18n/client';
import { pageDescription, pageTitle } from '@/site-renderer/page-text';
import { useDoc, useStudio } from '../context';
import { Fold, Group, SelectField, SwitchField, TextField } from '../controls';
import { menuEntryOps } from '../doc-ops';
import { SLUG } from '../panels/AddPageForm';
import { MenuButton } from '@/components/Popover';

const KINDS = ['product', 'service', 'case', 'about', 'contact', 'custom'] as const;
const MENU_MAX = 12;
type NavItem = SiteDocument['navigation']['items'][number];

/** The page on the canvas and what belongs to every page: the name of the site and its menu. */
export function PageInspector({ page }: { page: Page }) {
  const t = useT();
  const { canEdit, commit, type } = useStudio();
  const { doc } = useDoc();
  const home = page.slug === '';
  const edit = (
    key: string,
    changes: Record<string, unknown>,
    o: { done?: boolean; unset?: string[] } = {},
  ) => {
    const ops: EditOp[] = [
      { op: 'update_page', pageId: page.id, changes, ...(o.unset ? { unset: o.unset } : {}) },
    ];
    return (o.done ?? true) ? commit(ops) : type(`page.${key}`, ops);
  };
  /** A text that can be left out. Emptied, it is taken away. */
  const optional = (key: 'title' | 'description') => {
    const value = page.seo?.[key];
    const path = `seo.${key}`;
    return {
      value: value ?? '',
      disabled: !canEdit,
      onChange: (v: string, done: boolean) =>
        v
          ? edit(path, { seo: { [key]: v } }, { done })
          : edit(path, {}, { done, unset: value === undefined ? undefined : [path] }),
    };
  };
  return (
    <>
      <Group title={t('inspector.group.page')}>
        <TextField
          label={t('inspector.page.title')}
          required
          maxLength={200}
          value={page.title}
          disabled={!canEdit}
          onChange={(title, done) => edit('title', { title }, { done })}
        />
        {home ? (
          <p className="vx-note">{t('inspector.page.homeSlug')}</p>
        ) : (
          <>
            <TextField
              key={page.id}
              label={t('inspector.page.slug')}
              hint={t('inspector.page.slugHint')}
              required
              maxLength={80}
              value={page.slug}
              disabled={!canEdit}
              check={(v) =>
                !SLUG.test(v)
                  ? t('inspector.page.slugWrong')
                  : doc.pages.some((p) => p.id !== page.id && p.slug === v)
                    ? t('inspector.page.slugTaken')
                    : null
              }
              onChange={(slug, done) => done && slug !== page.slug && edit('slug', { slug })}
            />
            <SelectField
              label={t('inspector.page.kind')}
              value={page.kind}
              disabled={!canEdit}
              options={KINDS.map((k) => ({ value: k, label: t(`inspector.page.kinds.${k}`) }))}
              onChange={(kind) => edit('kind', { kind })}
            />
          </>
        )}
      </Group>
      <Fold title={t('inspector.group.search')}>
        <SearchPreview page={page} />
        <TextField
          label={t('inspector.page.seoTitle')}
          maxLength={120}
          placeholder={pageTitle(doc, { ...page, seo: undefined })}
          {...optional('title')}
        />
        <TextField
          label={t('inspector.page.seoDescription')}
          multiline
          maxLength={300}
          placeholder={pageDescription(doc, { ...page, seo: undefined }).text ?? undefined}
          {...optional('description')}
        />
        <SwitchField
          label={t('inspector.page.noindex')}
          hint={t('inspector.page.noindexHint')}
          value={!!page.seo?.noindex}
          disabled={!canEdit}
          onChange={(on) =>
            on
              ? edit('noindex', { seo: { noindex: true } })
              : edit('noindex', {}, { unset: ['seo.noindex'] })
          }
        />
      </Fold>
      <Menu page={page} />
    </>
  );
}

/** How the page can look among search results. */
function SearchPreview({ page }: { page: Page }) {
  const t = useT();
  const { doc } = useDoc();
  if (page.seo?.noindex) return null;
  return (
    <figure className="vx-serp" aria-label={t('inspector.page.preview')}>
      <span className="vx-serp__where" data-user-content="">
        {doc.meta.name}
        {page.slug && ` › ${page.slug.replaceAll('/', ' › ')}`}
      </span>
      <span className="vx-serp__title" data-user-content="">
        {pageTitle(doc, page)}
      </span>
      <span className="vx-serp__text" data-user-content="">
        {pageDescription(doc, page).text}
      </span>
    </figure>
  );
}

/** The menu at the top of every page. */
function Menu({ page }: { page: Page }) {
  const t = useT();
  const { canEdit, commit, commitSource, type, openPage, store, translating, say } = useStudio();
  const { doc } = useDoc();
  const [open, setOpen] = useState<string | null>(null);
  const items = doc.navigation.items;
  const save = (next: NavItem[], done = true) => {
    const ops: EditOp[] = [{ op: 'set_navigation', items: next }];
    return done ? commit(ops) : type('navigation', ops);
  };
  const move = (i: number, to: number) => {
    const next = [...items];
    next.splice(to, 0, ...next.splice(i, 1));
    save(next);
  };
  const listed = items.some((n) => n.pageId === page.id);
  return (
    <Group title={t('inspector.group.menu')}>
      <TextField
        label={t('inspector.page.siteName')}
        required
        maxLength={200}
        value={doc.meta.name}
        disabled={!canEdit}
        onChange={(name, done) => {
          const ops: EditOp[] = [{ op: 'update_meta', changes: { name } }];
          if (done) commit(ops);
          else type('meta.name', ops);
        }}
      />
      <SwitchField
        label={t('inspector.page.inMenu')}
        value={listed}
        disabled={!canEdit || (!listed && items.length >= MENU_MAX)}
        hint={!listed && items.length >= MENU_MAX ? t('inspector.page.menuFull') : undefined}
        onChange={(on) => {
          if (!on) return void save(items.filter((n) => n.pageId !== page.id));
          // Worked out from the source, so that each language gets the title it has for the page
          const ops = menuEntryOps(store.latest(), page.id);
          if (ops && commitSource(ops) && translating)
            say({ tone: 'info', text: t('canvas.save.shared') });
        }}
      />
      <div className="vx-listfield" role="group" aria-label={t('inspector.page.menuItems')}>
        <ul>
          {items.map((n, i) => {
            const expanded = open === n.id;
            const target = doc.pages.find((p) => p.id === n.pageId);
            return (
              <li key={n.id} data-open={expanded || undefined}>
                <div className="vx-item__head">
                  <button
                    type="button"
                    className="vx-item__toggle"
                    aria-expanded={expanded}
                    onClick={() => setOpen(expanded ? null : n.id)}
                  >
                    <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size={12} />
                    <span className="vx-item__name" data-user-content="">
                      {n.label}
                    </span>
                  </button>
                  {canEdit && (
                    <MenuButton
                      label={t('panels.layers.menu', { name: n.label })}
                      title={t('common.more')}
                      className="vx-iconbtn vx-iconbtn--s"
                      items={[
                        ...(target && target.id !== page.id
                          ? [
                              {
                                label: t('inspector.page.openPage'),
                                run: () => openPage(target.id),
                              },
                              'line' as const,
                            ]
                          : []),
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
                          label: t('inspector.page.outOfMenu'),
                          run: () => void save(items.filter((x) => x.id !== n.id)),
                        },
                      ]}
                    >
                      <Icon name="more" size={14} />
                    </MenuButton>
                  )}
                </div>
                {expanded && (
                  <div className="vx-item__body">
                    <TextField
                      label={t('inspector.page.menuLabel')}
                      required
                      maxLength={200}
                      value={n.label}
                      disabled={!canEdit}
                      onChange={(label, done) =>
                        save(
                          items.map((x) => (x.id === n.id ? { ...x, label } : x)),
                          done,
                        )
                      }
                    />
                    <SelectField
                      label={t('inspector.link.page')}
                      value={n.pageId}
                      disabled={!canEdit}
                      options={doc.pages.map((p) => ({ value: p.id, label: p.title }))}
                      onChange={(pageId) =>
                        save(items.map((x) => (x.id === n.id ? { ...x, pageId } : x)))
                      }
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </Group>
  );
}
