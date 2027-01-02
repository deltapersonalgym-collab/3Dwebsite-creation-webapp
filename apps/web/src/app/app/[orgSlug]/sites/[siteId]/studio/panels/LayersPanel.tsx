'use client';

import { oneLine, type Page, type Scene, type Section } from '@mirai/site-schema';
import {
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { Icon, type IconName } from '@/components/Icon';
import { useT } from '@/i18n/client';
import { useLabels } from '@/i18n/labels';
import { useActions } from '../actions';
import { useDoc, useStudio } from '../context';
import { readPath, textFieldsOf, type Selection } from '../model';
import { MenuButton, Popover, type MenuItem } from '@/components/Popover';
import { useSectionMenu } from '../section-menu';
import { AddPageForm } from './AddPageForm';

export const SECTION_ICONS: Record<Section['type'], IconName> = {
  hero: 'section',
  text: 'text',
  features: 'sites',
  specs: 'audit',
  gallery: 'image',
  cases: 'assets',
  cta: 'button',
  faq: 'support',
  contact_form: 'form',
  extension_block: 'developers',
};

/** Pages on top, below them what the open page is made of. Follows the selection on the canvas. */
export function LayersPanel() {
  const t = useT();
  const s = useStudio();
  const { doc, page } = useDoc();
  const act = useActions();
  const add = useRef<HTMLButtonElement>(null);
  const [adding, setAdding] = useState(false);

  // Arrow keys walk through the rows and open them, as in a file list
  const walk = (e: KeyboardEvent<HTMLElement>) => {
    const by = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[e.key];
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-layer-row]')];
    const row = e.target as HTMLElement;
    const i = rows.indexOf(row);
    if (e.altKey || !by || i < 0) return;
    e.preventDefault();
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') return rows[i + by]?.focus();
    const twisty = row.parentElement!.querySelector('button.vx-twisty');
    const open = twisty?.getAttribute('aria-expanded') === 'true';
    if (twisty && open === by < 0) return (twisty as HTMLElement).click();
    // Out of what is inside, or into what is open
    const children = by < 0 ? row.closest('.vx-rows__children') : null;
    const next = children?.previousElementSibling?.querySelector('[data-layer-row]');
    if (next) (next as HTMLElement).focus();
    else if (open) rows[i + 1]?.focus();
  };

  return (
    <div className="vx-layers" onKeyDown={walk}>
      <div className="vx-layers__head">
        <h3>{t('panels.layers.pages')}</h3>
        {s.canEdit && (
          <button
            ref={add}
            type="button"
            className="vx-iconbtn vx-iconbtn--s"
            aria-label={t('panels.layers.addPage')}
            title={t('panels.layers.addPage')}
            aria-expanded={adding}
            onClick={() => setAdding((v) => !v)}
          >
            <Icon name="plus" size={14} />
          </button>
        )}
      </div>
      {adding && (
        <Popover
          anchor={add}
          side="right"
          label={t('panels.layers.addPage')}
          onClose={() => setAdding(false)}
        >
          <AddPageForm onDone={() => setAdding(false)} />
        </Popover>
      )}
      <Sortable
        as="ul"
        label={t('panels.layers.pageList')}
        ids={doc.pages.map((p) => p.id)}
        disabled={!s.canEdit}
        onMove={act.movePageTo}
      >
        {(id, grip) => {
          const p = doc.pages.find((x) => x.id === id)!;
          return <PageRow page={p} index={doc.pages.indexOf(p)} grip={grip} />;
        }}
      </Sortable>

      <div className="vx-layers__head">
        <h3 data-user-content="">{page.title}</h3>
        {s.canEdit && (
          <button
            type="button"
            className="vx-iconbtn vx-iconbtn--s"
            aria-label={t('panels.layers.addSection')}
            title={t('panels.layers.addSection')}
            onClick={() => s.openPanel('add')}
          >
            <Icon name="plus" size={14} />
          </button>
        )}
      </div>
      {page.scene && <SceneRows scene={page.scene} />}
      <Sortable
        as="ol"
        label={t('panels.layers.sectionList')}
        ids={page.sections.map((x) => x.id)}
        disabled={!s.canEdit}
        onMove={act.moveSectionTo}
      >
        {(id, grip) => <SectionRow section={page.sections.find((x) => x.id === id)!} grip={grip} />}
      </Sortable>
      {page.sections.length === 0 && <p className="vx-note">{t('panels.layers.noSections')}</p>}
    </div>
  );
}

type Grip = { onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void };

/** A list whose rows can be dragged to another place. The rows keep still; a line shows the place. */
function Sortable({
  as: List,
  label,
  ids,
  disabled,
  onMove,
  children,
}: {
  as: 'ul' | 'ol';
  label: string;
  ids: string[];
  disabled: boolean;
  onMove: (id: string, toIndex: number) => unknown;
  children: (id: string, grip: Grip) => ReactNode;
}) {
  const list = useRef<HTMLElement>(null);
  const [drag, setDrag] = useState<{ id: string; gap: number } | null>(null);
  const start = (id: string) => (e: ReactPointerEvent<HTMLElement>) => {
    if (disabled || e.button !== 0) return;
    const from = ids.indexOf(id);
    const y0 = e.clientY;
    const { pointerId } = e;
    let gap = -1;
    const move = (m: PointerEvent) => {
      if (m.pointerId !== pointerId || (gap < 0 && Math.abs(m.clientY - y0) < 5)) return;
      const rows = [...list.current!.children].map((el) => el.getBoundingClientRect());
      const i = rows.findIndex((r) => m.clientY < r.top + r.height / 2);
      gap = i < 0 ? rows.length : i;
      setDrag({ id, gap });
    };
    const end = (m: Event) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('keydown', esc, true);
      setDrag(null);
      if (gap < 0) return;
      // The click that ends a drag must not select the row under the pointer. It comes right away
      const swallow = (c: MouseEvent) => (c.stopPropagation(), c.preventDefault());
      window.addEventListener('click', swallow, true);
      setTimeout(() => window.removeEventListener('click', swallow, true), 0);
      const to = gap > from ? gap - 1 : gap;
      if (m.type === 'pointerup' && to !== from) onMove(id, to);
    };
    const esc = (k: globalThis.KeyboardEvent) => {
      if (k.key !== 'Escape') return;
      k.stopPropagation();
      end(k);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    window.addEventListener('keydown', esc, true);
  };
  return (
    <List ref={list as never} className="vx-rows" aria-label={label}>
      {ids.map((id, i) => {
        const line =
          drag && drag.gap === i
            ? 'before'
            : drag && i === ids.length - 1 && drag.gap === ids.length
              ? 'after'
              : undefined;
        return (
          <RowItem key={id} id={id} dragged={drag?.id === id} line={line}>
            {children(id, { onPointerDown: start(id) })}
          </RowItem>
        );
      })}
    </List>
  );
}

function RowItem({
  id,
  dragged,
  line,
  children,
}: {
  id: string;
  dragged: boolean;
  line?: 'before' | 'after';
  children: ReactNode;
}) {
  const { selection } = useStudio();
  const selected = !!selection && 'sectionId' in selection && selection.sectionId === id;
  return (
    <li data-selected={selected} data-dragged={dragged || undefined} data-line={line}>
      {children}
    </li>
  );
}

function PageRow({ page, index, grip }: { page: Page; index: number; grip: Grip }) {
  const t = useT();
  const s = useStudio();
  const { doc } = useDoc();
  const act = useActions();
  const items: MenuItem[] = [
    { label: t('panels.layers.settings'), run: () => open('settings') },
    { label: t('panels.layers.duplicate'), run: () => act.duplicatePage(page.id) },
    {
      label: t('panels.layers.up'),
      disabled: index === 0,
      run: () => act.movePageTo(page.id, index - 1),
    },
    {
      label: t('panels.layers.down'),
      disabled: index === doc.pages.length - 1,
      run: () => act.movePageTo(page.id, index + 1),
    },
    ...(page.slug === ''
      ? []
      : ([
          'line',
          { label: t('common.delete'), danger: true, run: () => act.removePage(page.id) },
        ] as MenuItem[])),
  ];
  const open = (what?: 'settings') => {
    s.openPage(page.id);
    if (what) s.setInspector(true);
  };
  return (
    <div className="vx-row" data-current={page.id === s.pageId || undefined} {...grip}>
      <button
        type="button"
        className="vx-row__select"
        data-layer-row=""
        aria-current={page.id === s.pageId}
        onClick={() => open()}
        onKeyDown={(e) => {
          if (!e.altKey || !s.canEdit || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
          e.preventDefault();
          e.stopPropagation();
          act.movePageTo(page.id, index + (e.key === 'ArrowUp' ? -1 : 1));
        }}
      >
        <Icon name="pages" size={16} />
        <span className="vx-row__name" data-user-content="">
          {page.title}
        </span>
        <span className="vx-row__hint">/{page.slug}</span>
      </button>
      {s.canEdit && <RowMenu name={page.title} items={items} />}
    </div>
  );
}

function RowMenu({ name, items }: { name: string; items: MenuItem[] }) {
  const t = useT();
  return (
    <MenuButton
      label={t('panels.layers.menu', { name })}
      title={t('common.more')}
      items={items}
      side="right"
      className="vx-iconbtn vx-iconbtn--s vx-row__more"
    >
      <Icon name="more" size={14} />
    </MenuButton>
  );
}

function EyeButton({
  hidden,
  name,
  onClick,
}: {
  hidden: boolean;
  name: string;
  onClick: () => void;
}) {
  const t = useT();
  const label = t(hidden ? 'panels.layers.show' : 'panels.layers.hide', { name });
  return (
    <button
      type="button"
      className="vx-iconbtn vx-iconbtn--s vx-row__eye"
      data-hidden={hidden || undefined}
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <Icon name={hidden ? 'eyeOff' : 'eye'} size={14} />
    </button>
  );
}

const useExpanded = (selected: boolean) => {
  const [open, setOpen] = useState<boolean | null>(null);
  return [open ?? selected, setOpen] as const;
};

function Twisty({
  open,
  onToggle,
  hollow,
}: {
  open: boolean;
  onToggle: (open: boolean) => void;
  hollow?: boolean;
}) {
  const t = useT();
  if (hollow) return <span className="vx-twisty" />;
  return (
    <button
      type="button"
      className="vx-twisty"
      tabIndex={-1}
      aria-expanded={open}
      aria-label={open ? t('panels.layers.collapse') : t('panels.layers.expand')}
      onClick={() => onToggle(!open)}
    >
      <Icon name={open ? 'chevronDown' : 'chevronRight'} size={12} />
    </button>
  );
}

function SceneRows({ scene }: { scene: Scene }) {
  const t = useT();
  const s = useStudio();
  const act = useActions();
  const sel = s.selection;
  const inside = sel?.kind === 'scene' || sel?.kind === 'object';
  const [open, setOpen] = useExpanded(inside);
  const objects = scene.objects ?? [];
  const pick = (next: Selection) => {
    s.select(next);
    s.canvas.current?.reveal('scene');
  };
  return (
    <div className="vx-rows vx-rows--scene" role="group" aria-label={t('canvas.scene')}>
      <div className="vx-row" data-active={sel?.kind === 'scene' || undefined}>
        <Twisty open={open} onToggle={setOpen} hollow={!objects.length && !scene.model} />
        <button
          type="button"
          className="vx-row__select"
          data-layer-row=""
          aria-pressed={sel?.kind === 'scene'}
          onClick={() => pick({ kind: 'scene' })}
        >
          <Icon name="cube" size={16} />
          <span className="vx-row__name">{t('canvas.scene')}</span>
        </button>
        {s.canEdit && (
          <RowMenu
            name={t('canvas.scene')}
            items={[
              {
                label: t('panels.layers.addObject'),
                run: () => s.openPanel('add'),
              },
              'line',
              { label: t('common.delete'), danger: true, run: act.removeScene },
            ]}
          />
        )}
      </div>
      {open && (
        <ul className="vx-rows__children" aria-label={t('panels.layers.objects')}>
          {scene.model && (
            <li>
              <div
                className="vx-row"
                data-active={(sel?.kind === 'object' && sel.objectId === scene.id) || undefined}
              >
                <button
                  type="button"
                  className="vx-row__select"
                  data-layer-row=""
                  aria-pressed={sel?.kind === 'object' && sel.objectId === scene.id}
                  onClick={() => pick({ kind: 'object', objectId: scene.id })}
                >
                  <span className="vx-row__name">{act.objectName('model')}</span>
                </button>
                {s.canEdit && (
                  <RowMenu
                    name={act.objectName('model')}
                    items={[
                      {
                        label: t('common.delete'),
                        danger: true,
                        run: () => act.removeObject(scene.id),
                      },
                    ]}
                  />
                )}
              </div>
            </li>
          )}
          {objects.map((o) => {
            const name = act.objectName(o);
            const active = sel?.kind === 'object' && sel.objectId === o.id;
            return (
              <li key={o.id}>
                <div className="vx-row" data-active={active || undefined} data-dim={o.hidden}>
                  <button
                    type="button"
                    className="vx-row__select"
                    data-layer-row=""
                    aria-pressed={active}
                    onClick={() => pick({ kind: 'object', objectId: o.id })}
                  >
                    <span className="vx-row__name" data-user-content={o.name ? '' : undefined}>
                      {name}
                    </span>
                  </button>
                  {s.canEdit && (
                    <>
                      <EyeButton
                        hidden={!!o.hidden}
                        name={name}
                        onClick={() => act.toggleObject(o.id)}
                      />
                      <RowMenu
                        name={name}
                        items={[
                          {
                            label: t('panels.layers.duplicate'),
                            run: () => act.duplicateObject(o.id),
                          },
                          'line',
                          {
                            label: t('common.delete'),
                            danger: true,
                            run: () => act.removeObject(o.id),
                          },
                        ]}
                      />
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** The path that stands for a text on the canvas: a button is selected as a whole. */
export const selectablePath = (path: string) =>
  path.replace(/^(props\.(?:primaryCta|secondaryCta|primary|secondary))\.label$/, '$1');

function SectionRow({ section, grip }: { section: Section; grip: Grip }) {
  const t = useT();
  const labels = useLabels();
  const s = useStudio();
  const act = useActions();
  const sel = s.selection;
  const inside = !!sel && 'sectionId' in sel && sel.sectionId === section.id;
  const active = inside && sel.kind === 'section';
  const [open, setOpen] = useExpanded(inside);
  const fields = textFieldsOf(section);
  const name = labels.section(section);
  const top = act.isPhoneTop(section);
  const hidden = !!section.layout?.mobile?.hidden;
  const pick = (next: Selection) => {
    s.select(next);
    s.canvas.current?.reveal({ sectionId: section.id });
  };
  const items = useSectionMenu(section);
  return (
    <>
      <div className="vx-row" data-active={active || undefined} {...grip}>
        <Twisty open={open} onToggle={setOpen} hollow={!fields.length} />
        <button
          type="button"
          className="vx-row__select"
          data-layer-row=""
          aria-pressed={active}
          onClick={() => pick({ kind: 'section', sectionId: section.id })}
          onKeyDown={(e) => {
            if (!e.altKey || !s.canEdit || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
            e.preventDefault();
            e.stopPropagation();
            act.moveSection(section.id, e.key === 'ArrowUp' ? -1 : 1);
          }}
        >
          <Icon name={SECTION_ICONS[section.type]} size={16} />
          <span className="vx-row__name" data-user-content="">
            {name}
          </span>
        </button>
        {top && <span className="vx-tag">{t('panels.layers.phoneTop')}</span>}
        {hidden && <span className="vx-tag">{t('panels.layers.phoneHidden')}</span>}
        {s.canEdit && <RowMenu name={name} items={items} />}
      </div>
      {open && fields.length > 0 && (
        <ul className="vx-rows__children" aria-label={t('panels.layers.contents', { name })}>
          {fields.map((f) => {
            const path = selectablePath(f.path);
            const on = inside && sel.kind === 'element' && sel.path === path;
            const written = readPath(section, f.path);
            const words = typeof written === 'string' ? oneLine(written) : '';
            return (
              <li key={f.path}>
                <div
                  className="vx-row"
                  data-active={on || undefined}
                  data-dim={!words || undefined}
                >
                  <button
                    type="button"
                    className="vx-row__select"
                    data-layer-row=""
                    aria-pressed={on}
                    title={t(f.label)}
                    onClick={() => pick({ kind: 'element', sectionId: section.id, path })}
                  >
                    {words && <span className="vx-visually-hidden">{t(f.label)}</span>}
                    <span className="vx-row__name" data-user-content={words ? '' : undefined}>
                      {words.slice(0, 80) || t(f.label)}
                    </span>
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
