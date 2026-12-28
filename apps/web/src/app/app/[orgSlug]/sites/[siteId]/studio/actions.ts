'use client';

import {
  createPage,
  createScene,
  createSection,
  defaultLang,
  localizeDocument,
  MAX_SCENE_OBJECTS,
  newId,
  OBJECT_CATALOG,
  type BasicSectionType,
  type EditOp,
  type ObjectKey,
  type Page,
  type Scene,
  type SceneObject,
  type Section,
  type SectionVariant,
} from '@mirai/site-schema';
import { useMemo } from 'react';
import { useT } from '@/i18n/client';
import { useLabels } from '@/i18n/labels';
import type { Translate } from '@/i18n/t';
import type { SceneDraft } from '@/templates/scenes';
import { pictureOf, placeInView, roomOf, roomsAt } from './scene/place';
import { stepIndex, stepsWithCopy, stepsWithoutObject } from './scene-ops';
import { useStudio, type StudioValue } from './context';
import {
  ctaKeys,
  duplicateEntryOps,
  duplicatePageOps,
  duplicateSectionOps,
  firstTarget,
  isOptionalText,
  moveEntryOps,
  removeElementOps,
  swapCtaOps,
  unlinkOps,
} from './doc-ops';
import { objectOf } from './model';

export type Actions = ReturnType<typeof actionsFor>;

const round2 = (n: number) => Math.round(n * 100) / 100;

/** What the actions need of the studio. */
type Host = Pick<
  StudioValue,
  | 'store'
  | 'pageId'
  | 'openPage'
  | 'selection'
  | 'select'
  | 'insertAt'
  | 'setInsertAt'
  | 'commit'
  | 'commitSource'
  | 'lang'
  | 'translating'
  | 'say'
  | 'canvas'
  | 'engine'
  | 'device'
  | 'step'
>;

/**
 * Everything one can do to pages, sections and objects, wherever it is started from: the layers, the
 * canvas, the inspector or the keyboard. Structure is the same in every language, so all of these
 * read and write the source document.
 */
export function useActions(): Actions {
  const t = useT();
  const labels = useLabels();
  const s = useStudio();
  return useMemo(() => actionsFor(s, t, labels), [s, t, labels]);
}

export function actionsFor(
  s: Host,
  t: Translate,
  labels: Pick<ReturnType<typeof useLabels>, 'section'>,
) {
  const { store, pageId, commitSource, select, say } = s;
  /**
   * The document to work a change out from. Most of these write a whole list, so what is being typed
   * or moved with the arrow keys has to be in it, or the list would take it back.
   */
  const now = () => store.latest();
  const pageNow = (doc = now()): Page => doc.pages.find((p) => p.id === pageId) ?? doc.pages[0]!;
  const sectionNow = (id: string) => pageNow().sections.find((x) => x.id === id);

  /** Says what was taken away and offers it back until the next change. */
  const removed = (name: string, everywhere = s.translating, changes: string[] = []) =>
    say({
      tone: 'info',
      text: t(everywhere ? 'canvas.removedEverywhere' : 'canvas.removed', { name }),
      changes,
      action: { label: t('canvas.putBack'), run: () => void store.undo() },
      until: now(),
    });
  /** What became of the links to something that was deleted, one line each. */
  const unlinked = (links: ReturnType<typeof unlinkOps>): string[] => {
    const { moved } = links;
    const lines = (['buttons', 'hotspots', 'cases'] as const)
      .filter((what) => links[what])
      .map((what) => t(`canvas.unlinked.${what}`, { count: links[what] }));
    const forms = moved.filter((to) => to.type === 'section').length;
    if (forms) lines.push(t('canvas.unlinked.toForm', { count: forms }));
    for (const { id, title } of now().pages) {
      const count = moved.filter((to) => to.type === 'page' && to.pageId === id).length;
      if (count) lines.push(t('canvas.unlinked.toPage', { count, page: title }));
    }
    return lines;
  };

  /* ---- sections ---- */
  const moveSectionTo = (sectionId: string, toIndex: number) => {
    const list = pageNow().sections;
    const from = list.findIndex((x) => x.id === sectionId);
    const to = Math.max(0, Math.min(list.length - 1, toIndex));
    if (from < 0 || from === to) return false;
    return commitSource([{ op: 'move_section', pageId, sectionId, toIndex: to }]);
  };
  const moveSection = (sectionId: string, dir: -1 | 1) =>
    moveSectionTo(sectionId, pageNow().sections.findIndex((x) => x.id === sectionId) + dir);
  const removeSection = (sectionId: string) => {
    const section = sectionNow(sectionId);
    if (!section) return;
    const links = unlinkOps(now(), sectionId);
    if (!commitSource([...links.ops, { op: 'remove_section', pageId, sectionId }])) return;
    select(null);
    removed(labels.section(section), s.translating, unlinked(links));
  };
  const duplicateSection = (sectionId: string) => {
    const copy = duplicateSectionOps(now(), pageId, sectionId);
    if (copy && commitSource(copy.ops)) {
      select({ kind: 'section', sectionId: copy.id });
      requestAnimationFrame(() => s.canvas.current?.reveal({ sectionId: copy.id }));
    }
  };
  /** Puts a section on the page and shows it. Without an index it goes after the selected one. */
  const addSection = (section: Section, index?: number) => {
    const list = pageNow().sections;
    const sel = s.selection;
    const after =
      sel && 'sectionId' in sel ? list.findIndex((x) => x.id === sel.sectionId) + 1 : list.length;
    const at = Math.max(0, Math.min(list.length, index ?? s.insertAt ?? after));
    if (!commitSource([{ op: 'add_section', pageId, section, index: at }])) return false;
    s.setInsertAt(null);
    select({ kind: 'section', sectionId: section.id });
    requestAnimationFrame(() => s.canvas.current?.reveal({ sectionId: section.id }));
    return true;
  };
  const newSection = (type: BasicSectionType, variant?: SectionVariant): Section => {
    const section = createSection(type, defaultLang(now()));
    // It comes with a sample address, which would go online with the page
    if (section.type === 'cta') section.props.primary.action = firstTarget(now(), pageNow());
    return variant ? { ...section, style: { variant } } : section;
  };
  const setPhone = (sectionId: string, patch: { order?: number; hidden?: boolean }) => {
    const section = sectionNow(sectionId);
    if (!section) return false;
    const layout = { ...section.layout?.mobile, ...patch };
    for (const k of ['order', 'hidden'] as const) if (!layout[k]) delete layout[k];
    return commitSource([
      {
        op: 'set_section_layout',
        pageId,
        sectionId,
        device: 'mobile',
        layout: Object.keys(layout).length ? layout : null,
      },
    ]);
  };
  const isPhoneTop = (section: Section) => (section.layout?.mobile?.order ?? 0) < 0;
  const togglePhoneTop = (sectionId: string) => {
    const list = pageNow().sections;
    const section = list.find((x) => x.id === sectionId);
    if (!section) return false;
    // In front of whatever is in front now
    const first = Math.min(0, ...list.map((x) => x.layout?.mobile?.order ?? 0));
    return setPhone(sectionId, { order: isPhoneTop(section) ? undefined : first - 1 });
  };
  const togglePhoneHidden = (sectionId: string) =>
    setPhone(sectionId, { hidden: !sectionNow(sectionId)?.layout?.mobile?.hidden });
  /** The words travel with a button, so the selection goes along with them. */
  const swapCta = (sectionId: string, selected?: string) => {
    const section = sectionNow(sectionId);
    const ops = swapCtaOps(now(), pageId, sectionId);
    if (!section || !ops || !commitSource(ops)) return false;
    const other = ctaKeys(section)?.find((k) => `props.${k}` !== selected);
    if (selected && other) select({ kind: 'element', sectionId, path: `props.${other}` });
    return true;
  };

  /* ---- elements of a section ---- */
  /** Moves the list entry an element belongs to. */
  const moveEntry = (sectionId: string, path: string, dir: -1 | 1) => {
    const section = sectionNow(sectionId);
    const ops = section && moveEntryOps(section, pageId, path, dir);
    return !!ops && commitSource(ops);
  };
  const duplicateEntry = (sectionId: string, path: string) => {
    const section = sectionNow(sectionId);
    const copy = section && duplicateEntryOps(now(), section, pageId, path);
    if (copy && commitSource(copy.ops)) select({ kind: 'element', sectionId, path: copy.path });
  };
  const removeElement = (sectionId: string, path: string, name: string) => {
    const section = sectionNow(sectionId);
    if (!section) return;
    // A translation leaves its own words out. Everything else is the same in every language
    const words = s.translating && isOptionalText(section, path);
    const shown = words
      ? pageNow(localizeDocument(now(), s.lang)).sections.find((x) => x.id === sectionId)!
      : section;
    const ops = removeElementOps(shown, pageId, path);
    if (!ops || !(words ? s.commit(ops) : commitSource(ops))) return;
    select({ kind: 'section', sectionId });
    removed(name, s.translating && !words);
  };

  /** Puts pictures at the end of a gallery. The file name is the first description. */
  const addImages = (sectionId: string, items: { asset: { id: string; name: string } }[]) => {
    const section = sectionNow(sectionId);
    if (section?.type !== 'gallery' || !items.length) return false;
    const images = [
      ...section.props.images,
      ...items.map((a) => ({
        id: newId('item'),
        asset: { assetId: a.asset.id },
        alt: a.asset.name.replace(/\.[a-z0-9]{2,5}$/i, '').slice(0, 200),
      })),
    ].slice(0, 40);
    return commitSource([
      { op: 'update_section', pageId, sectionId, changes: { props: { images } } },
    ]);
  };

  /* ---- pages ---- */
  const addPage = (input: { title: string; slug: string; kind: Page['kind'] }) => {
    const doc = now();
    const page = createPage({ ...input, lang: defaultLang(doc) });
    const ops: EditOp[] = [{ op: 'add_page', page }];
    // A menu holds twelve entries. A page more is still reachable by links
    if (doc.navigation.items.length < 12)
      ops.push({
        op: 'set_navigation',
        items: [...doc.navigation.items, { id: newId('nav'), label: input.title, pageId: page.id }],
      });
    const ok = commitSource(ops);
    if (ok) s.openPage(page.id);
    return ok;
  };
  const duplicatePage = (id: string) => {
    const copy = duplicatePageOps(now(), id, (name) => t('canvas.copyOf', { name }));
    if (copy && commitSource(copy.ops)) s.openPage(copy.id);
  };
  const removePage = (id: string) => {
    const doc = now();
    const page = doc.pages.find((p) => p.id === id);
    // The start page is the one without an address of its own. Every site has it
    if (!page || page.slug === '') return;
    const links = unlinkOps(doc, id);
    const items = doc.navigation.items.filter((n) => n.pageId !== id);
    if (items.length < doc.navigation.items.length) links.ops.push({ op: 'set_navigation', items });
    if (!commitSource([...links.ops, { op: 'remove_page', pageId: id }])) return;
    if (id === pageId) s.openPage(now().pages[0]!.id);
    removed(page.title, s.translating, unlinked(links));
  };
  const movePageTo = (id: string, toIndex: number) => {
    const from = now().pages.findIndex((p) => p.id === id);
    const to = Math.max(0, Math.min(now().pages.length - 1, toIndex));
    return from !== to && commitSource([{ op: 'move_page', pageId: id, toIndex: to }]);
  };

  /* ---- 3D ---- */
  const setObjects = (scene: Scene, objects: SceneObject[], more: EditOp[] = []) =>
    commitSource([
      ...more,
      objects.length || scene.model
        ? { op: 'update_scene', pageId, changes: { objects } }
        : { op: 'update_scene', pageId, changes: {}, unset: ['objects'] },
    ]);
  const stepOps = (steps: Scene['steps'] | null): EditOp[] =>
    steps ? [{ op: 'update_scene', pageId, changes: { steps } }] : [];
  const objectName = (o: SceneObject | 'model' | null): string =>
    o === 'model' || !o
      ? t('canvas.object.model')
      : (o.name ??
        (o.source.kind === 'catalog'
          ? t(`panels.object.${o.source.key}`)
          : t('canvas.object.model')));
  /** Adds an object beside what is there. A page without 3D gets a scene for it. */
  const addObject = (source: SceneObject['source'], name?: string) => {
    const page = pageNow();
    const had = page.scene;
    const others = had?.objects ?? [];
    if (others.length >= MAX_SCENE_OBJECTS) {
      say({ tone: 'error', text: t('canvas.object.tooMany', { max: MAX_SCENE_OBJECTS }) });
      return;
    }
    const entry = source.kind === 'catalog' ? OBJECT_CATALOG[source.key as ObjectKey] : null;
    const size = entry?.scale ?? 1;
    const alone = !others.length && !had?.model;
    const object: SceneObject = {
      id: newId('object'),
      source,
      ...(name ? { name: name.slice(0, 60) } : {}),
      position: alone
        ? [0, entry?.grounded ? -1 : 0, 0]
        : [round2(1.3 + (others.length % 3) * 0.5), entry?.grounded ? -1 : 0, 0.4],
      rotation: [0, 0, 0],
      scale: [size, size, size],
    };
    const engine = s.engine.current;
    if (had && !alone && engine) {
      const step = stepIndex(had, s.step);
      const { at, half } = roomOf(object);
      const picture = pictureOf(engine, had, s.device, step);
      const place = placeInView(picture, roomsAt(had, step), half, at);
      const scale = round2(size * place.size);
      object.position = [round2(place.at[0]), object.position[1], round2(place.at[2])];
      object.scale = [scale, scale, scale];
    }
    const ok = had
      ? setObjects(had, [...others, object])
      : commitSource([
          {
            op: 'set_scene',
            pageId,
            scene: {
              ...createScene('product_turntable', page.title, defaultLang(now())),
              objects: [object],
            },
          },
        ]);
    if (!ok) return;
    select({ kind: 'object', objectId: object.id });
    requestAnimationFrame(() => s.canvas.current?.reveal('scene'));
  };
  const changeObject = (id: string, patch: (o: SceneObject) => SceneObject) => {
    const scene = pageNow().scene;
    return (
      !!scene?.objects &&
      setObjects(
        scene,
        scene.objects.map((o) => (o.id === id ? patch(o) : o)),
      )
    );
  };
  const toggleObject = (id: string) =>
    changeObject(id, ({ hidden, ...o }) => (hidden ? o : { ...o, hidden: true }));
  const duplicateObject = (id: string) => {
    const scene = pageNow().scene;
    const o = scene?.objects?.find((x) => x.id === id);
    if (!scene?.objects || !o) return;
    if (scene.objects.length >= MAX_SCENE_OBJECTS) {
      say({ tone: 'error', text: t('canvas.object.tooMany', { max: MAX_SCENE_OBJECTS }) });
      return;
    }
    const beside = (p: SceneObject['position']): SceneObject['position'] => [
      round2(p[0] + 0.4),
      p[1],
      round2(p[2] + 0.4),
    ];
    const copy: SceneObject = {
      ...structuredClone(o),
      id: newId('object'),
      position: beside(o.position),
    };
    const more = stepOps(stepsWithCopy(scene, id, copy.id, beside));
    const at = scene.objects.indexOf(o) + 1;
    if (setObjects(scene, [...scene.objects.slice(0, at), copy, ...scene.objects.slice(at)], more))
      select({ kind: 'object', objectId: copy.id });
  };
  const removeObject = (id: string) => {
    const scene = pageNow().scene;
    const o = objectOf(scene, id);
    if (!scene || !o) return;
    const more = stepOps(stepsWithoutObject(scene, id));
    const ok =
      o === 'model'
        ? commitSource([...more, { op: 'update_scene', pageId, changes: {}, unset: ['model'] }])
        : setObjects(
            scene,
            scene.objects!.filter((x) => x.id !== id),
            more,
          );
    if (!ok) return;
    select({ kind: 'scene' });
    removed(objectName(o));
  };
  const setScene = (scene: Scene | null) => commitSource([{ op: 'set_scene', pageId, scene }]);
  /** Puts a finished 3D set on the page. What stood there goes, its description stays. */
  const applySet = (draft: SceneDraft) => {
    const page = pageNow();
    const fresh = createScene(draft.preset, page.title, defaultLang(now()));
    if (!setScene({ ...draft, id: fresh.id, alt: page.scene?.alt ?? fresh.alt })) return;
    select({ kind: 'scene' });
    requestAnimationFrame(() => s.canvas.current?.reveal('scene'));
  };
  const removeScene = () => {
    if (!pageNow().scene || !setScene(null)) return;
    select(null);
    removed(t('canvas.scene'));
  };

  return {
    pageNow,
    moveSection,
    moveSectionTo,
    removeSection,
    duplicateSection,
    addSection,
    newSection,
    isPhoneTop,
    togglePhoneTop,
    togglePhoneHidden,
    swapCta,
    moveEntry,
    duplicateEntry,
    removeElement,
    addImages,
    addPage,
    duplicatePage,
    removePage,
    movePageTo,
    setObjects,
    objectName,
    addObject,
    changeObject,
    toggleObject,
    duplicateObject,
    removeObject,
    setScene,
    applySet,
    removeScene,
  };
}
