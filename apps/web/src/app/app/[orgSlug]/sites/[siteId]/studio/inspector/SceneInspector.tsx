'use client';

import {
  defaultLang,
  newId,
  SCENE_ASSET_BUDGET,
  type Cta,
  type EditOp,
  type Scene,
  type ScenePreset,
} from '@mirai/site-schema';
import { useState } from 'react';
import { Icon } from '@/components/Icon';
import { useLocale, useT } from '@/i18n/client';
import { formatBytes } from '@/i18n/format';
import { useLabels } from '@/i18n/labels';
import type { UiLocale } from '@/i18n/locales';
import type { MessageKey, Translate } from '@/i18n/t';
import { useDoc, useStudio } from '../context';
import {
  ColorField,
  Fold,
  Group,
  NumberField,
  paletteOf,
  SelectField,
  SliderField,
  Swatches,
  SwitchField,
  TextField,
  VectorField,
  type Option,
} from '../controls';
import { AssetField, useLibrary } from '../library';
import {
  cameraAt,
  cameraChanges,
  MAX_STEPS,
  ownOnPhone,
  sceneAs,
  sharesElevation,
  stepIndex,
  stepsOf,
  withoutStep,
  withStep,
  type CameraView,
} from '../scene-ops';
import { LinkFields } from './fields';

const LIGHTS = ['studio', 'daylight', 'warm', 'cool', 'dramatic', 'noir'] as const;
const PRESETS = ['product_turntable', 'scroll_explainer', 'spatial_exhibit'] as const;

/** Writes to the scene of the page: at once on the canvas, saved after a pause or at the end. */
export function useSceneEdit() {
  const { commit, type, pageId } = useStudio();
  return (
    key: string,
    changes: Record<string, unknown>,
    o: { done?: boolean; unset?: string[] } = {},
  ) => {
    const ops: EditOp[] = [
      { op: 'update_scene', pageId, changes, ...(o.unset ? { unset: o.unset } : {}) },
    ];
    return (o.done ?? true) ? commit(ops) : type(`scene.${key}`, ops);
  };
}

/** Whether changes are for the language on the canvas alone. Then only what can differ is shown. */
const useOneLanguage = () => {
  const { translating, sceneScope } = useStudio();
  return translating && sceneScope === 'lang';
};

export function SceneInspector({ scene }: { scene: Scene }) {
  const t = useT();
  const { canEdit } = useStudio();
  const edit = useSceneEdit();
  const one = useOneLanguage();
  const story = scene.preset === 'scroll_explainer';
  return (
    <>
      {!one && <Placement scene={scene} />}
      {story && <Steps scene={scene} />}
      <Camera scene={scene} />
      <Light scene={scene} />
      <StageFields scene={scene} />
      <Motion scene={scene} />
      {scene.preset === 'spatial_exhibit' && <Hotspots scene={scene} />}
      <Fold title={t('inspector.scene.still')}>
        <p className="vx-note">{t('inspector.scene.stillHint')}</p>
        {!one && (
          <AssetField
            label={t('inspector.scene.poster')}
            kind="image"
            value={scene.fallbackImage}
            disabled={!canEdit}
            onChange={(ref) =>
              edit('fallbackImage', ref ? { fallbackImage: ref } : {}, {
                unset: ref ? undefined : ['fallbackImage'],
              })
            }
          />
        )}
        <TextField
          label={t('inspector.scene.alt')}
          hint={t('inspector.scene.altHint')}
          multiline
          maxLength={200}
          value={scene.alt}
          disabled={!canEdit}
          onChange={(alt, done) => edit('alt', { alt }, { done })}
        />
      </Fold>
    </>
  );
}

/* ---- where it stands on the page ---- */

function Placement({ scene }: { scene: Scene }) {
  const t = useT();
  const { canEdit, commitSource, pageId, device, store } = useStudio();
  const { page } = useDoc();
  const edit = useSceneEdit();
  const story = scene.preset === 'scroll_explainer';
  const phone = device === 'mobile';
  const { desktop, mobile, height } = scene.display;
  type Desktop = Scene['display']['desktop'];
  const places: Desktop[] = story ? ['banner', 'story'] : ['split', 'banner', 'backdrop'];
  // Values the kind of scene does not know are drawn like the nearest one
  const place = places.includes(desktop) ? desktop : story ? 'story' : 'backdrop';

  const changeKind = (preset: ScenePreset) => {
    const next = sceneAs(store.latest(), pageId, preset);
    if (next) commitSource([{ op: 'set_scene', pageId, scene: next }]);
  };
  const changePlace = (value: Desktop) => {
    // A story behind the page needs to know which section belongs to which step
    if (value === 'story' && !stepsOf(scene).some((x) => x.sectionId)) {
      const steps = stepsOf(scene).map((x, i) => {
        const section = page.sections[i];
        return section ? { ...x, sectionId: section.id } : x;
      });
      return void edit('display', { display: { desktop: value }, steps });
    }
    edit('display', { display: { desktop: value } });
  };
  const label = (v: Desktop) =>
    t(
      `inspector.scene.place.${v === 'banner' && story ? 'below' : v}` as 'inspector.scene.place.split',
    );
  return (
    <Group title={t('inspector.group.layout')}>
      <SelectField
        label={t('inspector.scene.kind')}
        hint={t(`inspector.scene.kindHint.${scene.preset}`)}
        value={scene.preset}
        disabled={!canEdit}
        options={PRESETS.map((v) => ({ value: v, label: t(`inspector.scene.kinds.${v}`) }))}
        onChange={changeKind}
      />
      {phone ? (
        <SelectField
          label={t('inspector.scene.placePhone')}
          value={mobile}
          disabled={!canEdit}
          options={(['banner', 'backdrop', 'poster'] as const).map((v) => ({
            value: v,
            label: t(`inspector.scene.phone.${v}`),
          }))}
          onChange={(v) => edit('display', { display: { mobile: v } })}
        />
      ) : (
        <SelectField
          label={t('inspector.scene.placement')}
          value={place}
          disabled={!canEdit}
          options={places.map((v) => ({ value: v, label: label(v) }))}
          onChange={changePlace}
        />
      )}
      {place !== 'split' && place !== 'story' && (
        <SliderField
          label={t('inspector.scene.height')}
          min={30}
          max={100}
          step={5}
          unit="%"
          value={height}
          placeholder={100}
          disabled={!canEdit}
          onReset={
            height === undefined
              ? undefined
              : () => void edit('height', {}, { unset: ['display.height'] })
          }
          onChange={(v, done) => edit('height', { display: { height: v } }, { done })}
        />
      )}
    </Group>
  );
}

/* ---- the camera, for the device and the step on the canvas ---- */

function Camera({ scene }: { scene: Scene }) {
  const t = useT();
  const { canEdit, device, step } = useStudio();
  const one = useOneLanguage();
  const edit = useSceneEdit();
  const index = stepIndex(scene, step);
  const view = cameraAt(scene, device, index);
  const set = (change: Partial<CameraView>, done: boolean) =>
    edit(`camera.${index}`, cameraChanges(scene, device, index, change), { done });
  const reset = (key: 'azimuth' | 'distance' | 'shift') => {
    const path = device === 'mobile' ? ownOnPhone(scene, key) : null;
    return path ? () => void edit('camera', {}, { unset: [path] }) : undefined;
  };
  const steps = stepsOf(scene);
  // In a story a phone shares the camera of every step, except for where the picture lands
  const story = steps.length > 0;
  const own = !one || (!story && device !== 'mobile');
  return (
    <Group
      title={story ? t('inspector.scene.cameraOf', { n: index + 1 }) : t('inspector.group.camera')}
    >
      {!one && (
        <NumberField
          label={t('inspector.scene.azimuth')}
          min={-360}
          max={360}
          unit="°"
          value={round1(view.azimuth)}
          disabled={!canEdit}
          onReset={story ? undefined : reset('azimuth')}
          onChange={(azimuth, done) => set({ azimuth }, done)}
        />
      )}
      {own && (
        <>
          <NumberField
            label={t('inspector.scene.elevation')}
            min={-85}
            max={85}
            unit="°"
            value={round1(view.elevation)}
            disabled={!canEdit || sharesElevation(scene, device)}
            hint={sharesElevation(scene, device) ? t('inspector.scene.elevationShared') : undefined}
            onChange={(elevation, done) => set({ elevation }, done)}
          />
          <NumberField
            label={t('inspector.scene.distance')}
            min={0.3}
            max={50}
            step={0.1}
            value={view.distance}
            disabled={!canEdit}
            onReset={story ? undefined : reset('distance')}
            onChange={(distance, done) => set({ distance }, done)}
          />
        </>
      )}
      {!one && (
        <VectorField
          label={t('inspector.scene.shift')}
          disabled={!canEdit}
          onReset={reset('shift')}
          axes={[
            {
              label: 'X',
              value: view.shift[0],
              min: -60,
              max: 60,
              unit: '%',
              onChange: (x, done) => set({ shift: [x, view.shift[1]] }, done),
            },
            {
              label: 'Y',
              value: view.shift[1],
              min: -60,
              max: 60,
              unit: '%',
              onChange: (y, done) => set({ shift: [view.shift[0], y] }, done),
            },
          ]}
        />
      )}
      <SliderField
        label={t('inspector.scene.fov')}
        min={15}
        max={90}
        unit="°"
        value={scene.camera.fov}
        disabled={!canEdit}
        onChange={(fov, done) => edit('fov', { camera: { fov } }, { done })}
      />
    </Group>
  );
}
const round1 = (n: number) => Math.round(n * 10) / 10;

/* ---- light, ground and background ---- */

function Light({ scene }: { scene: Scene }) {
  const t = useT();
  const { canEdit } = useStudio();
  const edit = useSceneEdit();
  const one = useOneLanguage();
  const { preset, intensity, angle, follow } = scene.lighting;
  return (
    <Group title={t('inspector.group.light')}>
      <Swatches
        label={t('inspector.group.light')}
        value={preset}
        disabled={!canEdit}
        options={LIGHTS.map((v) => ({
          value: v,
          label: t(`editor.scene.lightingPreset.${v}`),
          src: `/studio/lights/${v}.webp`,
        }))}
        onChange={(v) => edit('light', { lighting: { preset: v } })}
      />
      <SliderField
        label={t('inspector.scene.intensity')}
        min={0}
        max={3}
        step={0.05}
        value={intensity}
        disabled={!canEdit}
        onChange={(v, done) => edit('intensity', { lighting: { intensity: v } }, { done })}
      />
      {!one && (
        <>
          <SliderField
            label={t('inspector.scene.lightAngle')}
            min={-180}
            max={180}
            step={5}
            unit="°"
            value={angle}
            placeholder={0}
            disabled={!canEdit}
            onReset={
              angle === undefined
                ? undefined
                : () => void edit('lightAngle', {}, { unset: ['lighting.angle'] })
            }
            onChange={(v, done) => edit('lightAngle', { lighting: { angle: v } }, { done })}
          />
          <SwitchField
            label={t('inspector.scene.lightFollow')}
            value={!!follow}
            disabled={!canEdit}
            onChange={(on) =>
              on
                ? edit('lightFollow', { lighting: { follow: true } })
                : edit('lightFollow', {}, { unset: ['lighting.follow'] })
            }
          />
        </>
      )}
    </Group>
  );
}

function StageFields({ scene }: { scene: Scene }) {
  const t = useT();
  const { canEdit } = useStudio();
  const { source } = useDoc();
  const edit = useSceneEdit();
  const one = useOneLanguage();
  const { color, transparent } = scene.background;
  // The same values the engine takes for what is left open (scene/stage.ts)
  const { floor = 'none', shadow = 'contact', backdrop = 'flat', glow, level } = scene.stage ?? {};
  const palette = paletteOf(source.theme);
  const choice = <T extends string>(group: string, values: readonly T[]): Option<T>[] =>
    values.map((v) => ({
      value: v,
      label: t(`inspector.scene.${group}.${v}` as 'inspector.scene.floors.none'),
    }));
  const background = !transparent && (
    <ColorField
      label={t('inspector.style.color')}
      value={color}
      palette={palette}
      disabled={!canEdit}
      onChange={(v, done) => edit('background', { background: { color: v } }, { done })}
    />
  );
  if (one) return background && <Group title={t('inspector.group.stage')}>{background}</Group>;
  return (
    <Group title={t('inspector.group.stage')}>
      <SwitchField
        label={t('inspector.scene.pageBackground')}
        value={!!transparent}
        disabled={!canEdit}
        onChange={(on) =>
          on
            ? edit('transparent', { background: { transparent: true } })
            : edit('transparent', {}, { unset: ['background.transparent'] })
        }
      />
      {background}
      <SelectField
        label={t('inspector.scene.backdrop')}
        value={backdrop}
        disabled={!canEdit}
        options={choice('backdrops', ['flat', 'spot', 'horizon'])}
        onChange={(v) => edit('stage', { stage: { backdrop: v } })}
      />
      {backdrop !== 'flat' && (
        <ColorField
          label={t('inspector.scene.glow')}
          value={glow}
          palette={palette}
          disabled={!canEdit}
          onChange={(v, done) => edit('glow', { stage: { glow: v } }, { done })}
          onClear={() => edit('glow', {}, { unset: ['stage.glow'] })}
        />
      )}
      <SelectField
        label={t('inspector.scene.floor')}
        value={floor}
        disabled={!canEdit}
        options={choice('floors', ['none', 'matte', 'mirror', 'grid'])}
        onChange={(v) => edit('stage', { stage: { floor: v } })}
      />
      <SelectField
        label={t('inspector.scene.shadow')}
        value={shadow}
        disabled={!canEdit}
        options={choice('shadows', ['none', 'contact', 'cast'])}
        onChange={(v) => edit('stage', { stage: { shadow: v } })}
      />
      {(floor !== 'none' || shadow !== 'none') && (
        <NumberField
          label={t('inspector.scene.level')}
          min={-20}
          max={20}
          step={0.05}
          value={level}
          placeholder={t('inspector.auto')}
          disabled={!canEdit}
          onReset={
            level === undefined
              ? undefined
              : () => void edit('level', {}, { unset: ['stage.level'] })
          }
          onChange={(v, done) => edit('level', { stage: { level: v } }, { done })}
        />
      )}
    </Group>
  );
}

/* ---- movement ---- */

function Motion({ scene }: { scene: Scene }) {
  const t = useT();
  const { canEdit } = useStudio();
  const edit = useSceneEdit();
  const one = useOneLanguage();
  const { autoRotate, rotateSpeed, scrollLinked } = scene.motion;
  const story = scene.preset === 'scroll_explainer';
  if (one && story && scene.display.desktop === 'story') return null;
  return (
    <Group title={t('inspector.group.motion')}>
      {story ? (
        scene.display.desktop !== 'story' && (
          <SwitchField
            label={t('inspector.scene.scrollLinked')}
            value={scrollLinked}
            disabled={!canEdit}
            onChange={(v) => edit('motion', { motion: { scrollLinked: v } })}
          />
        )
      ) : (
        <>
          <SwitchField
            label={t(
              scene.preset === 'spatial_exhibit'
                ? 'inspector.scene.orbit'
                : 'inspector.scene.autoRotate',
            )}
            value={autoRotate}
            disabled={!canEdit}
            onChange={(v) => edit('motion', { motion: { autoRotate: v } })}
          />
          {autoRotate && (
            <SliderField
              label={t('inspector.scene.rotateSpeed')}
              min={0}
              max={30}
              step={0.5}
              value={rotateSpeed}
              disabled={!canEdit}
              onChange={(v, done) => edit('rotateSpeed', { motion: { rotateSpeed: v } }, { done })}
            />
          )}
        </>
      )}
      {!one && (
        <>
          <SwitchField
            label={t('inspector.scene.phoneStill')}
            value={!!scene.mobile?.disableMotion}
            disabled={!canEdit}
            onChange={(v) =>
              v
                ? edit('phoneStill', { mobile: { disableMotion: true } })
                : edit('phoneStill', {}, { unset: ['mobile.disableMotion'] })
            }
          />
          <SelectField
            label={t('inspector.scene.phoneQuality')}
            value={scene.mobile?.quality ?? 'medium'}
            disabled={!canEdit}
            options={(['low', 'medium', 'high'] as const).map((v) => ({
              value: v,
              label: t(`inspector.scene.quality.${v}`),
            }))}
            onChange={(quality) => edit('quality', { mobile: { quality } })}
          />
          <p className="vx-note">{t('inspector.scene.reducedMotion')}</p>
        </>
      )}
    </Group>
  );
}

/* ---- steps of a story ---- */

function Steps({ scene }: { scene: Scene }) {
  const t = useT();
  const labels = useLabels();
  const { canEdit, step, canvas, setStep } = useStudio();
  const one = useOneLanguage();
  const { doc, page } = useDoc();
  const edit = useSceneEdit();
  const steps = stepsOf(scene);
  const index = stepIndex(scene, step);
  const current = steps[index];
  const show = (i: number) => {
    setStep(i);
    requestAnimationFrame(() => canvas.current?.reveal({ step: i }));
  };
  const words = { ja: '新しい段階', en: 'New step', ko: '새 단계' }[defaultLang(doc)];
  const move = (dir: -1 | 1) => {
    const next = [...steps];
    next.splice(index + dir, 0, ...next.splice(index, 1));
    if (edit('steps', { steps: next })) show(index + dir);
  };
  return (
    <Group title={t('inspector.group.steps')}>
      <ol className="vx-steps">
        {steps.map((x, i) => (
          <li key={x.id}>
            <button
              type="button"
              aria-current={i === index ? 'step' : undefined}
              onClick={() => show(i)}
            >
              <span className="vx-steps__n">{i + 1}</span>
              <span data-user-content="">
                {x.caption || t('inspector.list.untitled', { n: i + 1 })}
              </span>
            </button>
          </li>
        ))}
      </ol>
      {canEdit && !one && steps.length < MAX_STEPS && (
        <button
          type="button"
          className="vx-addrow"
          onClick={() => {
            const ok = edit(
              'steps',
              withStep(scene, steps.length ? index : -1, { id: newId('item'), caption: words }),
            );
            if (ok) show(steps.length ? index + 1 : 0);
          }}
        >
          <Icon name="plus" size={14} />
          {t('inspector.scene.addStep')}
        </button>
      )}
      {current && (
        <div
          className="vx-item"
          role="group"
          aria-label={t('inspector.scene.stepOf', { n: index + 1 })}
        >
          <div className="vx-item__head">
            <span className="vx-item__name">{t('inspector.scene.stepOf', { n: index + 1 })}</span>
            {canEdit && !one && (
              <>
                <button
                  type="button"
                  className="vx-iconbtn vx-iconbtn--s"
                  aria-label={t('panels.layers.up')}
                  title={t('panels.layers.up')}
                  disabled={index === 0}
                  onClick={() => move(-1)}
                >
                  <Icon name="arrowUp" size={12} />
                </button>
                <button
                  type="button"
                  className="vx-iconbtn vx-iconbtn--s"
                  aria-label={t('panels.layers.down')}
                  title={t('panels.layers.down')}
                  disabled={index === steps.length - 1}
                  onClick={() => move(1)}
                >
                  <Icon name="arrowDown" size={12} />
                </button>
                <button
                  type="button"
                  className="vx-iconbtn vx-iconbtn--s"
                  aria-label={t('common.delete')}
                  title={t('common.delete')}
                  disabled={steps.length === 1}
                  onClick={() => {
                    if (edit('steps', withoutStep(scene, index))) show(Math.max(0, index - 1));
                  }}
                >
                  <Icon name="close" size={12} />
                </button>
              </>
            )}
          </div>
          <TextField
            key={current.id}
            label={t('inspector.scene.caption')}
            multiline
            maxLength={200}
            value={current.caption}
            disabled={!canEdit}
            onChange={(caption, done) =>
              edit(
                `step.${current.id}`,
                { steps: steps.map((x) => (x.id === current.id ? { ...x, caption } : x)) },
                { done },
              )
            }
          />
          {!one && (
            <SelectField
              label={t('inspector.scene.stepSection')}
              hint={
                scene.display.desktop === 'story' ? t('inspector.scene.stepSectionHint') : undefined
              }
              value={current.sectionId ?? ''}
              disabled={!canEdit}
              options={[
                { value: '', label: t('common.none') },
                ...page.sections.map((x) => ({ value: x.id, label: labels.section(x) })),
              ]}
              onChange={(id) =>
                edit('steps', {
                  steps: steps.map(({ sectionId, ...x }) =>
                    x.id === current.id
                      ? { ...x, ...(id ? { sectionId: id } : {}) }
                      : { ...x, ...(sectionId ? { sectionId } : {}) },
                  ),
                })
              }
            />
          )}
        </div>
      )}
    </Group>
  );
}

/* ---- points of interest in a room ---- */

type Hotspot = NonNullable<Scene['hotspots']>[number];

function Hotspots({ scene }: { scene: Scene }) {
  const t = useT();
  const { canEdit } = useStudio();
  const { doc } = useDoc();
  const edit = useSceneEdit();
  const one = useOneLanguage();
  const [open, setOpen] = useState<string | null>(null);
  const spots = scene.hotspots ?? [];
  const words = { ja: '見どころ', en: 'Point of interest', ko: '관람 포인트' }[defaultLang(doc)];
  const save = (next: Hotspot[], key = 'hotspots', done = true) =>
    edit(key, { hotspots: next }, { done });
  const change = (id: string, patch: Partial<Hotspot>, done = true) =>
    save(
      spots.map((x) => (x.id === id ? { ...x, ...patch } : x)),
      `hotspot.${id}`,
      done,
    );
  return (
    <Group title={t('inspector.group.hotspots')}>
      <div className="vx-listfield">
        <ul>
          {spots.map((h) => (
            <li key={h.id} data-open={open === h.id || undefined}>
              <div className="vx-item__head">
                <button
                  type="button"
                  className="vx-item__toggle"
                  aria-expanded={open === h.id}
                  onClick={() => setOpen(open === h.id ? null : h.id)}
                >
                  <Icon name={open === h.id ? 'chevronDown' : 'chevronRight'} size={12} />
                  <span className="vx-item__name" data-user-content="">
                    {h.label}
                  </span>
                </button>
                {canEdit && !one && (
                  <button
                    type="button"
                    className="vx-iconbtn vx-iconbtn--s"
                    aria-label={t('inspector.asset.remove', { label: h.label })}
                    title={t('common.delete')}
                    onClick={() => save(spots.filter((x) => x.id !== h.id))}
                  >
                    <Icon name="close" size={12} />
                  </button>
                )}
              </div>
              {open === h.id && (
                <div className="vx-item__body">
                  <TextField
                    label={t('inspector.scene.spotLabel')}
                    required
                    maxLength={200}
                    value={h.label}
                    disabled={!canEdit}
                    onChange={(label, done) => change(h.id, { label }, done)}
                  />
                  {!one && (
                    <>
                      <VectorField
                        label={t('inspector.object.position')}
                        disabled={!canEdit}
                        axes={(['x', 'y', 'z'] as const).map((axis, k) => ({
                          axis,
                          label: axis.toUpperCase(),
                          min: -100,
                          max: 100,
                          step: 0.05,
                          value: h.position[k]!,
                          onChange: (v, done) =>
                            change(
                              h.id,
                              {
                                position: h.position.map((p, i) =>
                                  i === k ? v : p,
                                ) as Hotspot['position'],
                              },
                              done,
                            ),
                        }))}
                      />
                      <SwitchField
                        label={t('inspector.scene.spotLink')}
                        value={!!h.target}
                        disabled={!canEdit}
                        onChange={(on) =>
                          save(
                            spots.map(({ target, ...x }) => ({
                              ...x,
                              ...(x.id !== h.id
                                ? target && { target }
                                : on && {
                                    target: {
                                      type: 'page',
                                      pageId: doc.pages[0]!.id,
                                    } as Cta['action'],
                                  }),
                            })),
                          )
                        }
                      />
                      {h.target && (
                        <LinkFields
                          action={h.target}
                          disabled={!canEdit}
                          onChange={(target) => change(h.id, { target })}
                        />
                      )}
                    </>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
        {canEdit && !one && spots.length < 30 && (
          <button
            type="button"
            className="vx-addrow"
            onClick={() => {
              const id = newId('item');
              if (save([...spots, { id, label: words, position: [0, 0.5, 0.5] }])) setOpen(id);
            }}
          >
            <Icon name="plus" size={14} />
            {t('inspector.scene.addSpot')}
          </button>
        )}
      </div>
    </Group>
  );
}

/* ---- the main model ---- */

/** Warnings about a model that is heavier than the kind of scene can take. */
export function budgetWarnings(
  t: Translate,
  locale: UiLocale,
  scene: Pick<Scene, 'preset' | 'mobile'>,
  model: { size: number; triangles?: number },
): string[] {
  const b = SCENE_ASSET_BUDGET[scene.preset];
  const out: string[] = [];
  if (model.size > b.maxBytes)
    out.push(
      t('editor.scene.budget.size', {
        size: formatBytes(model.size, locale),
        max: formatBytes(b.maxBytes, locale),
      }),
    );
  if (model.triangles !== undefined) {
    const phone = scene.mobile?.quality === 'low' ? b.mobileMaxTriangles / 2 : b.mobileMaxTriangles;
    const over = (key: MessageKey, max: number) =>
      out.push(
        t(key as 'editor.scene.budget.mobileTriangles', { triangles: model.triangles!, max }),
      );
    if (model.triangles > b.maxTriangles)
      over('editor.scene.budget.desktopTriangles', b.maxTriangles);
    else if (model.triangles > phone) over('editor.scene.budget.mobileTriangles', phone);
  }
  return out;
}

/** The file a scene is built around, its animation and what it costs to load. */
export function ModelFields({ scene }: { scene: Scene }) {
  const t = useT();
  const locale = useLocale();
  const { canEdit } = useStudio();
  const edit = useSceneEdit();
  const { assets } = useLibrary('model');
  const item = assets.find((a) => a.asset.id === scene.model?.asset.assetId);
  const info = item?.version.details?.model;
  const warnings = item
    ? budgetWarnings(t, locale, scene, { size: item.version.size, triangles: info?.triangles })
    : [];
  const clips = info?.animations ?? [];
  const animation = scene.model?.animation;
  return (
    <>
      <AssetField
        label={t('inspector.object.file')}
        kind="model"
        required
        value={scene.model?.asset}
        disabled={!canEdit}
        onChange={(asset) => asset && edit('model', { model: { asset } })}
      />
      {warnings.map((w) => (
        <p key={w} className="vx-note" data-tone="warn" role="status">
          {w}
        </p>
      ))}
      {scene.model && clips.length > 0 && (
        <AnimationFields
          clips={clips}
          value={animation}
          onChange={(next) => edit('animation', { model: { animation: next } })}
          onClear={() => edit('animation', {}, { unset: ['model.animation'] })}
        />
      )}
    </>
  );
}

type Animation = NonNullable<NonNullable<Scene['model']>['animation']>;
export function AnimationFields({
  clips,
  value,
  onChange,
  onClear,
}: {
  clips: string[];
  value: Animation | undefined;
  onChange: (v: Animation) => void;
  onClear: () => void;
}) {
  const t = useT();
  const { canEdit } = useStudio();
  return (
    <SelectField
      label={t('inspector.object.animation')}
      value={value?.autoplay ? (value.clip ?? clips[0]!) : ''}
      disabled={!canEdit}
      options={[
        { value: '', label: t('common.none') },
        ...clips.map((c) => ({ value: c, label: c })),
      ]}
      onChange={(clip) => (clip ? onChange({ autoplay: true, clip }) : onClear())}
    />
  );
}
