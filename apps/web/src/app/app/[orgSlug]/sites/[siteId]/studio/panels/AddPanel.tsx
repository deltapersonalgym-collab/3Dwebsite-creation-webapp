'use client';

import {
  BASIC_SECTION_TYPES,
  catalogOf,
  createExtensionBlockSection,
  createScene,
  defaultLang,
  SECTION_VARIANTS,
  type ObjectCategory,
  type Section,
} from '@mirai/site-schema';
import { useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { fixedAt } from '@/components/fixed';
import { useT } from '@/i18n/client';
import { useLabels } from '@/i18n/labels';
import * as sets from '@/templates/scenes';
import { useActions } from '../actions';
import { useDoc, useStudio } from '../context';
import { Segmented } from '../controls';
import { AssetGrid } from '../library';
import { Wireframe } from './wireframes';

type Tab = 'section' | 'scene';
/** Opening the panel again shows what was used last. */
let lastTab: Tab = 'section';

export function AddPanel() {
  const t = useT();
  const { insertAt, setInsertAt } = useStudio();
  const [tab, setTab] = useState<Tab>(insertAt === null ? lastTab : 'section');
  const shown = insertAt === null ? tab : 'section';
  return (
    <div className="vx-add">
      <Segmented
        bare
        className="vx-seg--wide"
        label={t('panels.add.what')}
        value={shown}
        options={[
          { value: 'section', label: t('panels.add.sections') },
          { value: 'scene', label: t('panels.add.scene') },
        ]}
        onChange={(v) => {
          setTab((lastTab = v));
          // The place that was pressed on the page takes a section, nothing else
          if (v !== 'section') setInsertAt(null);
        }}
      />
      {shown === 'section' ? <Sections /> : <SceneParts />}
    </div>
  );
}

/** Click puts a section after the selected one; dragging it onto the page puts it there. */
function Tile({
  label,
  make,
  children,
}: {
  label: string;
  make: () => Section;
  children: ReactNode;
}) {
  const s = useStudio();
  const act = useActions();
  const [ghost, setGhost] = useState<{ x: number; y: number } | null>(null);
  const dragged = useRef(false);
  const start = (e: ReactPointerEvent<HTMLButtonElement>) => {
    dragged.current = false;
    if (e.button !== 0 || e.pointerType === 'touch') return;
    const from = { x: e.clientX, y: e.clientY };
    let index: number | null = null;
    const move = (m: PointerEvent) => {
      if (!dragged.current && Math.hypot(m.clientX - from.x, m.clientY - from.y) < 6) return;
      dragged.current = true;
      index = s.canvas.current?.place({ x: m.clientX, y: m.clientY }) ?? null;
      setGhost(fixedAt(s.root.current, { x: m.clientX, y: m.clientY }));
    };
    const end = (m: Event) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('keydown', esc, true);
      s.canvas.current?.place();
      setGhost(null);
      if (m.type === 'pointerup' && dragged.current && index !== null)
        act.addSection(make(), index);
    };
    const esc = (k: KeyboardEvent) => {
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
    <li>
      <button
        type="button"
        className="vx-tile"
        data-dragged={!!ghost || undefined}
        onPointerDown={start}
        onClick={() => {
          if (!dragged.current) act.addSection(make());
        }}
      >
        <span className="vx-tile__picture">{children}</span>
        <span className="vx-tile__name">{label}</span>
      </button>
      {ghost && (
        <span className="vx-ghost" style={{ left: ghost.x, top: ghost.y }} aria-hidden="true">
          {children}
        </span>
      )}
    </li>
  );
}

function Sections() {
  const t = useT();
  const { extensions } = useStudio();
  const act = useActions();
  const blocks = extensions.flatMap((x) => x.blocks.map((b) => ({ x, b })));
  return (
    <>
      {BASIC_SECTION_TYPES.map((type) => {
        const variants = SECTION_VARIANTS[type];
        const name = t(`studio.section.${type}`);
        return (
          <section key={type} className="vx-add__group" aria-label={name}>
            <h3>{name}</h3>
            <ul className="vx-tiles">
              {variants ? (
                variants.map((v) => (
                  <Tile
                    key={v}
                    label={t(`panels.variant.${v}`)}
                    make={() => act.newSection(type, v)}
                  >
                    <Wireframe type={type} variant={v} />
                  </Tile>
                ))
              ) : (
                <Tile label={t('panels.variant.table')} make={() => act.newSection(type)}>
                  <Wireframe type={type} />
                </Tile>
              )}
            </ul>
          </section>
        );
      })}
      {blocks.length > 0 && (
        <section className="vx-add__group" aria-label={t('studio.add.extension')}>
          <h3>{t('panels.add.extensions')}</h3>
          <ul className="vx-list">
            {blocks.map(({ x, b }) => (
              <li key={`${x.extensionId}/${b.id}`}>
                <button
                  type="button"
                  className="vx-listbtn"
                  onClick={() =>
                    act.addSection(
                      createExtensionBlockSection({
                        extensionId: x.extensionId,
                        blockId: b.id,
                        name: b.name,
                        settings: Object.fromEntries(
                          b.settings.flatMap((f) =>
                            f.default === undefined ? [] : [[f.key, f.default]],
                          ),
                        ),
                      }),
                    )
                  }
                >
                  <span data-user-content="">{b.name}</span>
                  <small data-user-content="">{x.name}</small>
                  {x.effective !== 'active' && (
                    <span className="vx-tag">{t(`studio.add.${x.effective}`)}</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

const SETS = [
  'speaker',
  'app',
  'shop',
  'exploded',
  'room',
  'architecture',
  'sculpture',
  'festival',
] as const;
type SetKey = (typeof SETS)[number];
const CATEGORIES: ObjectCategory[] = ['shape', 'mockup', 'prop'];

/** Pictures of the objects and sets. Drawn once by scripts/build-stills.ts with the real engine. */
export const stillUrl = (kind: 'objects' | 'sets', key: string) => `/studio/${kind}/${key}.webp`;

function SceneParts() {
  const t = useT();
  const labels = useLabels();
  const act = useActions();
  const { source, page } = useDoc();
  const scene = page.scene;
  // The sets that explain or guide connect to the sections that are already there
  const connect = (n: number) => {
    const doc = source.pages.find((p) => p.id === page.id)!;
    return doc.sections.slice(1, n + 1).map((x) => ({ sectionId: x.id, label: labels.section(x) }));
  };
  const build = (key: SetKey) => {
    const say = sets.sayIn(defaultLang(source));
    if (key === 'room') return sets.room(say, connect(3));
    if (key !== 'exploded') return sets[key](say);
    const to = connect(4);
    const steps = createScene('scroll_explainer', page.title, defaultLang(source)).steps ?? [];
    return sets.exploded(
      say,
      to.map((x) => x.sectionId),
      [0, 1, 2, 3].map((i) => to[i]?.label ?? steps[i]?.caption ?? ''),
    );
  };
  const groups = (
    <>
      {CATEGORIES.map((c) => (
        <section key={c} className="vx-add__group" aria-label={t(`panels.category.${c}`)}>
          <h3>{t(`panels.category.${c}`)}</h3>
          <ul className="vx-tiles vx-tiles--small">
            {catalogOf(c).map((e) => (
              <li key={e.key}>
                <button
                  type="button"
                  className="vx-tile vx-tile--object"
                  title={t(`panels.object.${e.key}`)}
                  onClick={() => act.addObject({ kind: 'catalog', key: e.key })}
                >
                  <span className="vx-tile__picture">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={stillUrl('objects', e.key)} alt="" loading="lazy" draggable={false} />
                  </span>
                  <span className="vx-tile__name">{t(`panels.object.${e.key}`)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <section className="vx-add__group" aria-label={t('panels.add.models')}>
        <h3>{t('panels.add.models')}</h3>
        <AssetGrid
          kind="model"
          onPick={(a) =>
            act.addObject(
              { kind: 'model', asset: { assetId: a.asset.id } },
              a.asset.name.replace(/\.(glb|gltf)$/i, ''),
            )
          }
        />
      </section>
    </>
  );
  const ready = (
    <section className="vx-add__group" aria-label={t('panels.add.sets')}>
      <h3>{t('panels.add.sets')}</h3>
      {scene && <p className="vx-note">{t('panels.add.setsReplace')}</p>}
      <ul className="vx-tiles">
        {SETS.map((key) => (
          <li key={key}>
            <button type="button" className="vx-tile" onClick={() => act.applySet(build(key))}>
              <span className="vx-tile__picture vx-tile__picture--set">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={stillUrl('sets', key)} alt="" loading="lazy" draggable={false} />
              </span>
              <span className="vx-tile__name">{t(`panels.set.${key}`)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
  // A page without 3D starts from a finished set, one with 3D gets more parts
  return scene ? (
    <>
      {groups}
      {ready}
    </>
  ) : (
    <>
      {ready}
      {groups}
    </>
  );
}
