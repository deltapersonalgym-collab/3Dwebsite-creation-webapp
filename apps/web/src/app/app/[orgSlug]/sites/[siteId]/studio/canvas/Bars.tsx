'use client';

import { localizeDocument, type AssetRef, type Scene, type Section } from '@mirai/site-schema';
import {
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { Icon, type IconName } from '@/components/Icon';
import { useT } from '@/i18n/client';
import type { MessageKey } from '@/i18n/t';
import { useActions } from '../actions';
import { useDoc, useStudio } from '../context';
import { useKnown } from '../known';
import { ctaKeys } from '../doc-ops';
import { useSelectionMenu, useSelectionName } from '../inspector/Inspector';
import { focusPartAi } from '../inspector/part-ai';
import { AssetGrid } from '../library';
import {
  BUTTON_PATH,
  fieldChanges,
  findSection,
  IMAGE_PATH,
  objectOf,
  readPath,
  type Selection,
} from '../model';
import { useMod } from '../panels/KeysPanel';
import { MenuButton, Popover } from '@/components/Popover';
import type { ToolMode } from '../scene/SceneTool';
import { stepIndex, stepsOf } from '../scene-ops';

/**
 * The short row of actions beside the selection. It keeps its size on screen whatever the zoom, and
 * says only what is used all the time. Everything else is in the menu and in the inspector.
 */
function Bar({ children, name }: { children: ReactNode; name: string }) {
  const t = useT();
  return (
    <div
      className="vx-actionbar"
      role="toolbar"
      aria-label={t('canvas.part.actions', { name })}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {children}
    </div>
  );
}

function Act({
  icon,
  label,
  onClick,
  testId,
  disabled,
  pressed,
}: {
  icon: IconName;
  label: string;
  onClick: () => void;
  testId?: string;
  disabled?: boolean;
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      className="vx-iconbtn vx-iconbtn--s"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      data-testid={testId}
      onClick={onClick}
    >
      <Icon name={icon} size={15} />
    </button>
  );
}

function AskAi() {
  const t = useT();
  const { ai, setInspector } = useStudio();
  if (!ai) return null;
  const ask = () => {
    setInspector(true);
    // The inspector may have to open first
    requestAnimationFrame(() => requestAnimationFrame(focusPartAi));
  };
  return <Act icon="spark" label={t('canvas.part.ai')} testId="toolbar-ai" onClick={ask} />;
}

function More() {
  const t = useT();
  const menu = useSelectionMenu();
  const name = useSelectionName();
  if (!menu.length) return null;
  return (
    <MenuButton
      label={t('panels.layers.menu', { name: name.label })}
      title={t('common.more')}
      className="vx-iconbtn vx-iconbtn--s"
      items={menu}
    >
      <Icon name="more" size={15} />
    </MenuButton>
  );
}

export function SectionBar({
  section,
  onGrip,
  onShift,
  first,
  last,
}: {
  section: Section;
  onGrip: (e: ReactPointerEvent) => void;
  onShift: (dir: -1 | 1) => void;
  first: boolean;
  last: boolean;
}) {
  const t = useT();
  const act = useActions();
  const name = useSelectionName();
  const keys = (e: KeyboardEvent) => {
    const dir = { ArrowUp: -1, ArrowDown: 1 }[e.key] as -1 | 1 | undefined;
    if (!dir) return;
    e.preventDefault();
    e.stopPropagation();
    onShift(dir);
  };
  return (
    <Bar name={name.label}>
      <button
        type="button"
        className="vx-actionbar__grip"
        data-testid="section-drag"
        aria-label={t('canvas.part.drag', { name: name.label })}
        title={t('canvas.part.drag', { name: name.label })}
        onPointerDown={onGrip}
        onKeyDown={keys}
      >
        <Icon name="drag" size={14} />
        <span>{name.label}</span>
      </button>
      <AskAi />
      <Act
        icon="arrowUp"
        label={t('panels.layers.up')}
        disabled={first}
        onClick={() => onShift(-1)}
      />
      <Act
        icon="arrowDown"
        label={t('panels.layers.down')}
        disabled={last}
        onClick={() => onShift(1)}
      />
      {/* It is in the menu too */}
      <span className="vx-actionbar__spare">
        <Act
          icon="copy"
          label={t('panels.layers.duplicate')}
          onClick={() => act.duplicateSection(section.id)}
        />
      </span>
      <More />
    </Bar>
  );
}

export function ElementBar({
  section,
  path,
  onEdit,
  onSwap,
}: {
  section: Section;
  path: string;
  onEdit: () => void;
  onSwap: (e: ReactPointerEvent) => void;
}) {
  const t = useT();
  const act = useActions();
  const name = useSelectionName();
  const picture = IMAGE_PATH.test(path);
  const keys = ctaKeys(section);
  const props = section.props as unknown as Record<string, unknown>;
  const pair = BUTTON_PATH.test(path) && !!keys && keys.every((k) => props[k]);
  const swap = () => void act.swapCta(section.id, path);
  return (
    <Bar name={name.label}>
      <span className="vx-actionbar__name">{name.label}</span>
      {picture ? (
        <PictureButton section={section} path={path} />
      ) : (
        <>
          <Act icon="edit" label={t('canvas.part.edit')} onClick={onEdit} />
          <AskAi />
        </>
      )}
      {pair && (
        <button
          type="button"
          className="vx-iconbtn vx-iconbtn--s"
          data-testid="cta-drag"
          aria-label={t('canvas.part.swap')}
          title={t('canvas.part.swap')}
          onPointerDown={onSwap}
          onClick={swap}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            e.preventDefault();
            e.stopPropagation();
            swap();
          }}
        >
          <Icon name="swap" size={15} />
        </button>
      )}
      <More />
    </Bar>
  );
}

/** Writes another picture into the place of an element. */
/** Puts another picture where one stands. Returns whether the place was still there. */
export function usePictureSwap() {
  const { commit, store, lang, pageId } = useStudio();
  return (sectionId: string, path: string, asset: AssetRef): boolean => {
    // Read now: the file may have taken a while to arrive, and a picture in a list writes the whole list
    const section = findSection(localizeDocument(store.latest(), lang), sectionId)?.section;
    if (!section || readPath(section, path) === undefined) return false;
    // A picture is an object where a text would be a string. The way there is the same
    const { changes } = fieldChanges(section, path, asset as unknown as string);
    return commit([{ op: 'update_section', pageId, sectionId, changes }]);
  };
}

function PictureButton({ section, path }: { section: Section; path: string }) {
  const t = useT();
  const swap = usePictureSwap();
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const current = readPath(section, path) as AssetRef | undefined;
  return (
    <>
      <button
        ref={button}
        type="button"
        className="vx-iconbtn vx-iconbtn--s"
        aria-label={t('canvas.part.replace')}
        title={t('canvas.part.replace')}
        aria-expanded={open}
        data-testid="picture-replace"
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="image" size={15} />
      </button>
      {open && (
        <Popover
          anchor={button}
          onClose={() => setOpen(false)}
          label={t('canvas.part.replace')}
          className="vx-pop--wide"
        >
          <AssetGrid
            kind="image"
            current={current?.assetId}
            onPick={(item) => {
              setOpen(false);
              swap(section.id, path, { assetId: item.asset.id });
            }}
          />
        </Popover>
      )}
    </>
  );
}

const MODES: { mode: ToolMode; icon: IconName; label: MessageKey; key: string }[] = [
  { mode: 'move', icon: 'move', label: 'canvas.tool.move', key: 'W' },
  { mode: 'turn', icon: 'rotate', label: 'canvas.tool.turn', key: 'E' },
  { mode: 'size', icon: 'scale', label: 'canvas.tool.size', key: 'R' },
];

export function SceneBar({
  scene,
  selection,
  mode,
  onMode,
  hands,
}: {
  scene: Scene;
  selection: Selection;
  mode: ToolMode;
  onMode: (m: ToolMode) => void;
  /** Whether the 3D itself can be taken hold of. Without WebGL only the settings remain. */
  hands: boolean;
}) {
  const t = useT();
  const mod = useMod();
  const s = useStudio();
  const act = useActions();
  const { page } = useDoc();
  const name = useSelectionName();
  const object = selection?.kind === 'object' ? objectOf(page.scene, selection.objectId) : null;
  const steps = stepsOf(scene);
  const at = stepIndex(scene, s.step);
  const go = (n: number) => s.canvas.current?.reveal({ step: n });
  const known = useKnown(object ? 'objectDrag' : 'cameraDrag');
  return (
    <>
      {/* The page around an embedded studio says it beside the canvas */}
      {hands && s.canEdit && !known && !s.embed && (
        <p className="vx-hint">
          {object ? (
            t(`canvas.tool.objectHint.${mode}`)
          ) : (
            <>
              <span className="vx-hint__mouse">{t('canvas.tool.sceneHint', { mod })}</span>
              <span className="vx-hint__touch">{t('canvas.tool.sceneHintTouch')}</span>
            </>
          )}
        </p>
      )}
      <Bar name={name.label}>
        <span className="vx-actionbar__name" data-user-content="">
          {name.label}
        </span>
        {object && hands && (
          <div
            className="vx-actionbar__modes"
            role="radiogroup"
            aria-label={t('canvas.tool.modes')}
          >
            {MODES.map((m) => (
              <button
                key={m.mode}
                type="button"
                role="radio"
                aria-checked={mode === m.mode}
                className="vx-iconbtn vx-iconbtn--s"
                aria-label={t(m.label)}
                title={`${t(m.label)} (${m.key})`}
                onClick={() => onMode(m.mode)}
              >
                <Icon name={m.icon} size={15} />
              </button>
            ))}
          </div>
        )}
        {steps.length > 1 && (
          <span className="vx-actionbar__steps">
            <Act
              icon="chevronLeft"
              label={t('canvas.part.prevStep')}
              disabled={at === 0}
              onClick={() => go(at - 1)}
            />
            <span>{t('canvas.part.step', { n: at + 1, total: steps.length })}</span>
            <Act
              icon="chevronRight"
              label={t('canvas.part.nextStep')}
              disabled={at === steps.length - 1}
              onClick={() => go(at + 1)}
            />
          </span>
        )}
        <AskAi />
        {object && object !== 'model' && (
          <span className="vx-actionbar__spare">
            <Act
              icon="copy"
              label={t('panels.layers.duplicate')}
              onClick={() => act.duplicateObject(object.id)}
            />
          </span>
        )}
        <More />
      </Bar>
    </>
  );
}
