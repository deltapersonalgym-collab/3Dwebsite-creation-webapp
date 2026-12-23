'use client';

import { oneLine, type Page } from '@mirai/site-schema';
import type { ReactNode } from 'react';
import { Icon } from '@/components/Icon';
import { useT } from '@/i18n/client';
import { useLabels } from '@/i18n/labels';
import { useActions } from '../actions';
import { useDoc, useStudio } from '../context';
import { Segmented } from '../controls';
import { entryOf, removeElementOps } from '../doc-ops';
import {
  BUTTON_PATH,
  IMAGE_PATH,
  objectOf,
  readPath,
  textFieldsOf,
  type Selection,
} from '../model';
import { MenuButton, type MenuItem } from '@/components/Popover';
import { useSectionMenu } from '../section-menu';
import { ownSettings } from '../translate';
import { ObjectInspector } from './ObjectInspector';
import { PageInspector } from './PageInspector';
import { PartAi } from './part-ai';
import { SceneInspector } from './SceneInspector';
import { SectionInspector } from './SectionInspector';

/** The settings of whatever is selected. Nothing selected shows the page. */
export function Inspector() {
  const t = useT();
  const s = useStudio();
  const { page } = useDoc();
  const name = useSelectionName();
  const menu = useSelectionMenu();
  const { selection } = s;
  if (!s.inspector) return null;
  const section =
    selection && 'sectionId' in selection
      ? page.sections.find((x) => x.id === selection.sectionId)
      : undefined;
  const scene = page.scene;
  let body: ReactNode;
  if (section)
    body = (
      <SectionInspector
        // The groups keep what is open while one moves between the elements of a section
        key={section.id}
        section={section}
        path={selection?.kind === 'element' ? selection.path : null}
      />
    );
  else if (scene && selection?.kind === 'object')
    body = (
      <ObjectInspector
        key={selection.objectId}
        scene={scene}
        object={objectOf(scene, selection.objectId)!}
      />
    );
  else if (scene && selection?.kind === 'scene') body = <SceneInspector scene={scene} />;
  else body = <PageInspector key={page.id} page={page} />;
  return (
    <aside className="vx-panel vx-panel--right" aria-label={t('panels.title.inspector')}>
      <header className="vx-panel__head vx-crumbs">
        <h2>
          {name.parent && (
            <>
              <button type="button" data-user-content="" onClick={() => s.select(name.parent!.to)}>
                {name.parent.label}
              </button>
              <Icon name="chevronRight" size={10} />
            </>
          )}
          <span data-user-content="">{name.label}</span>
        </h2>
        {s.canEdit && menu.length > 0 && (
          <MenuButton
            label={t('panels.layers.menu', { name: name.label })}
            title={t('common.more')}
            className="vx-iconbtn vx-iconbtn--s"
            items={menu}
          >
            <Icon name="more" size={14} />
          </MenuButton>
        )}
        {s.narrow && (
          <button
            type="button"
            className="vx-iconbtn vx-iconbtn--s"
            aria-label={t('common.close')}
            title={t('common.close')}
            onClick={() => s.setInspector(false)}
          >
            <Icon name="close" size={14} />
          </button>
        )}
      </header>
      <div className="vx-panel__body">
        {s.translating && selection?.kind === 'scene' && <SceneLanguages />}
        {body}
      </div>
      {s.canEdit && s.ai && <PartAi name={name.label} target={name.target} />}
    </aside>
  );
}

/**
 * The languages a change to the 3D is for, while a translation is on the canvas. Objects have no such
 * choice: they are the same in every language.
 */
function SceneLanguages() {
  const t = useT();
  const { sceneScope, setSceneScope, canEdit, commitSource, lang, pageId } = useStudio();
  const { source } = useDoc();
  const own = ownSettings(source, lang, pageId);
  return (
    <div className="vx-shared vx-shared--top" data-testid="scene-scope">
      <Segmented
        bare
        className="vx-seg--wide"
        label={t('inspector.scene.scope')}
        value={sceneScope}
        disabled={!canEdit}
        options={[
          { value: 'all', label: t('inspector.scene.scopeAll') },
          { value: 'lang', label: t('inspector.scene.scopeLang') },
        ]}
        onChange={setSceneScope}
      />
      {sceneScope === 'lang' && <p className="vx-shared__note">{t('inspector.scene.scopeNote')}</p>}
      {own.length > 0 && (
        <p className="vx-shared__own">
          {t('inspector.scene.ownSettings')}
          <button
            type="button"
            className="vx-textbtn"
            disabled={!canEdit}
            onClick={() =>
              commitSource([
                {
                  op: 'set_translations',
                  lang,
                  entries: Object.fromEntries(own.map((key) => [key, null])),
                },
              ])
            }
          >
            {t('inspector.scene.ownReset')}
          </button>
        </p>
      )}
    </div>
  );
}

interface Name {
  label: string;
  parent?: { label: string; to: Selection };
  /** The full name, for the AI and for people who come back to it later. */
  target: string;
}

/** What the selection is called. */
export function useSelectionName(): Name {
  const t = useT();
  const labels = useLabels();
  const act = useActions();
  const { selection } = useStudio();
  const { page } = useDoc();
  const pageName = pageLabel(page);
  if (!selection || selection.kind === 'page') return { label: pageName, target: pageName };
  if (selection.kind === 'scene') return { label: t('canvas.scene'), target: t('canvas.scene') };
  if (selection.kind === 'object') {
    const label = act.objectName(objectOf(page.scene, selection.objectId));
    return {
      label,
      parent: { label: t('canvas.scene'), to: { kind: 'scene' } },
      target: `${t('canvas.scene')} › ${label}`,
    };
  }
  const section = page.sections.find((x) => x.id === selection.sectionId)!;
  const sectionName = labels.section(section);
  if (selection.kind === 'section') return { label: sectionName, target: sectionName };
  const { path } = selection;
  const label = BUTTON_PATH.test(path)
    ? t(/secondary/i.test(path) ? 'inspector.button.secondary' : 'inspector.button.primary')
    : IMAGE_PATH.test(path)
      ? t('inspector.content.picture')
      : t(textFieldsOf(section).find((f) => f.path === path)?.label ?? 'studio.field.body');
  // Several elements share a name, such as the titles of a list. Their words tell them apart
  const words = path.includes('[') ? readPath(section, path) : undefined;
  return {
    label,
    parent: { label: sectionName, to: { kind: 'section', sectionId: section.id } },
    target: `${sectionName} › ${label}${typeof words === 'string' && words ? `（${oneLine(words).slice(0, 24)}）` : ''}`,
  };
}
const pageLabel = (page: Page) => page.title;

/** What can be done with the selection as a whole. The same list beside the canvas and on it. */
/** Empty where nothing can be done with the part as a whole, as with the heading of a page. */
export function useSelectionMenu(): MenuItem[] {
  const t = useT();
  const act = useActions();
  const { selection } = useStudio();
  const { page } = useDoc();
  const name = useSelectionName();
  const sectionMenu = useSectionMenu(
    selection && 'sectionId' in selection
      ? page.sections.find((x) => x.id === selection.sectionId)
      : undefined,
  );
  if (!selection || selection.kind === 'page') {
    const home = page.slug === '';
    return [
      { label: t('panels.layers.duplicate'), run: () => act.duplicatePage(page.id) },
      {
        label: t('common.delete'),
        danger: true,
        disabled: home,
        run: () => act.removePage(page.id),
      },
    ];
  }
  if (selection.kind === 'scene')
    return [{ label: t('common.delete'), danger: true, run: () => act.removeScene() }];
  if (selection.kind === 'object') {
    const o = objectOf(page.scene, selection.objectId);
    const remove: MenuItem = {
      label: t('common.delete'),
      danger: true,
      run: () => act.removeObject(selection.objectId),
    };
    if (o === 'model' || !o) return [remove];
    return [
      { label: t('panels.layers.duplicate'), run: () => act.duplicateObject(o.id) },
      {
        label: t(o.hidden ? 'panels.layers.show' : 'panels.layers.hide', {
          name: act.objectName(o),
        }),
        run: () => act.toggleObject(o.id),
      },
      'line',
      remove,
    ];
  }
  if (selection.kind === 'element') {
    const { sectionId, path } = selection;
    const section = page.sections.find((x) => x.id === sectionId);
    const entry = section && entryOf(section, path);
    const remove: MenuItem = {
      label: t('common.delete'),
      danger: true,
      disabled: !section || !removeElementOps(section, page.id, path),
      run: () => act.removeElement(sectionId, path, name.label),
    };
    if (!entry) return remove.disabled ? [] : [remove];
    return [
      { label: t('panels.layers.duplicate'), run: () => act.duplicateEntry(sectionId, path) },
      {
        label: t('panels.layers.up'),
        disabled: entry.index === 0,
        run: () => act.moveEntry(sectionId, path, -1),
      },
      {
        label: t('panels.layers.down'),
        disabled: entry.index === entry.entries.length - 1,
        run: () => act.moveEntry(sectionId, path, 1),
      },
      'line',
      remove,
    ];
  }
  return sectionMenu;
}
