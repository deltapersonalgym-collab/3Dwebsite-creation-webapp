'use client';

import {
  catalogOf,
  MATERIAL_KEYS,
  OBJECT_CATALOG,
  type ObjectCategory,
  type ObjectTransform,
  type Scene,
  type SceneMaterial,
  type SceneObject,
} from '@mirai/site-schema';
import { useCallback, useRef, useState } from 'react';
import { useT } from '@/i18n/client';
import { finishColor, finishRoughness } from '@/site-renderer/scene/finishes';
import { useActions } from '../actions';
import { useDoc, useStudio } from '../context';
import {
  ColorField,
  Group,
  NumberField,
  paletteOf,
  SelectField,
  SliderField,
  Swatches,
  TextField,
  VectorField,
} from '../controls';
import { AssetField, useLibrary } from '../library';
import { stillUrl } from '../panels/AddPanel';
import { Popover } from '@/components/Popover';
import {
  ownPose,
  type Standing,
  stepIndex,
  stepsOf,
  transformAt,
  transformChanges,
  withoutPose,
} from '../scene-ops';
import { AnimationFields, ModelFields, useSceneEdit } from './SceneInspector';

const CATEGORIES: ObjectCategory[] = ['shape', 'mockup', 'prop'];

/** Writes to one object. The rest of the list goes along unchanged. */
function useObjectEdit(scene: Scene, object: SceneObject) {
  const edit = useSceneEdit();
  return (key: string, patch: (o: SceneObject) => SceneObject, done = true) =>
    edit(
      `${object.id}.${key}`,
      { objects: scene.objects!.map((o) => (o.id === object.id ? patch(o) : o)) },
      { done },
    );
}

/** One object of the scene, or the model the scene is built around. */
export function ObjectInspector({
  scene,
  object,
}: {
  scene: Scene;
  object: SceneObject | 'model';
}) {
  if (object === 'model') return <MainModel scene={scene} />;
  return (
    <>
      <Source scene={scene} object={object} />
      <Place
        scene={scene}
        id={object.id}
        opens={
          object.source.kind === 'catalog' && OBJECT_CATALOG[object.source.key].opens !== undefined
        }
      />
      <Material
        value={object.material}
        fallback={
          object.source.kind === 'catalog' ? OBJECT_CATALOG[object.source.key].material : null
        }
        save={{ scene, object }}
      />
      <Movement scene={scene} object={object} />
    </>
  );
}

function MainModel({ scene }: { scene: Scene }) {
  const t = useT();
  return (
    <>
      <Group title={t('inspector.group.content')}>
        <ModelFields scene={scene} />
      </Group>
      {scene.model && (
        <>
          <Place scene={scene} id={scene.id} />
          <Material value={scene.model.material} fallback={null} save={{ scene }} />
        </>
      )}
    </>
  );
}

/* ---- what it is ---- */

function Source({ scene, object }: { scene: Scene; object: SceneObject }) {
  const t = useT();
  const { canEdit } = useStudio();
  const act = useActions();
  const edit = useObjectEdit(scene, object);
  const { assets } = useLibrary('model');
  const { source } = object;
  const entry = source.kind === 'catalog' ? OBJECT_CATALOG[source.key] : null;
  const file =
    source.kind === 'model' ? assets.find((a) => a.asset.id === source.asset.assetId) : undefined;
  const clips = file?.version.details?.model?.animations ?? [];
  return (
    <Group title={t('inspector.group.content')}>
      <TextField
        label={t('inspector.object.name')}
        stacked={false}
        maxLength={60}
        value={object.name ?? ''}
        placeholder={act.objectName({ ...object, name: undefined })}
        disabled={!canEdit}
        onChange={(v, done) =>
          edit('name', ({ name: _old, ...o }) => (v.trim() ? { ...o, name: v } : o), done)
        }
      />
      {source.kind === 'catalog' ? (
        <ShapeField
          value={source.key}
          onChange={(key) => edit('source', (o) => ({ ...o, source: { kind: 'catalog', key } }))}
        />
      ) : (
        <>
          <AssetField
            label={t('inspector.object.file')}
            kind="model"
            required
            value={source.asset}
            disabled={!canEdit}
            onChange={(asset) =>
              asset && edit('source', (o) => ({ ...o, source: { kind: 'model', asset } }))
            }
          />
          {clips.length > 0 && (
            <AnimationFields
              clips={clips}
              value={source.animation}
              onChange={(animation) =>
                edit('source', (o) => ({ ...o, source: { ...source, animation } }))
              }
              onClear={() =>
                edit('source', (o) => ({
                  ...o,
                  source: { kind: 'model', asset: source.asset },
                }))
              }
            />
          )}
        </>
      )}
      {entry?.imageAspect !== undefined && (
        <AssetField
          label={t('inspector.object.picture')}
          kind="image"
          value={object.image}
          disabled={!canEdit}
          onChange={(image) =>
            edit('image', ({ image: _old, ...o }) => (image ? { ...o, image } : o))
          }
        />
      )}
    </Group>
  );
}

type ShapeKey = Extract<SceneObject['source'], { kind: 'catalog' }>['key'];

/** The shape as a picture. A click shows the others. */
function ShapeField({ value, onChange }: { value: ShapeKey; onChange: (key: ShapeKey) => void }) {
  const t = useT();
  const { canEdit } = useStudio();
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const name = t(`panels.object.${value}`);
  const label = t('inspector.object.shape');
  return (
    <div className="vx-field" data-stacked="true">
      <span className="vx-field__name">
        <span>{label}</span>
      </span>
      <div className="vx-assetfield">
        <button
          ref={button}
          type="button"
          className="vx-assetfield__pick"
          disabled={!canEdit}
          aria-expanded={open}
          aria-label={`${label}: ${name}`}
          onClick={() => setOpen((v) => !v)}
        >
          <span className="vx-thumb">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={stillUrl('objects', value)} alt="" />
          </span>
          <span className="vx-assetfield__text">{name}</span>
        </button>
      </div>
      {open && (
        <Popover anchor={button} onClose={close} side="left" label={label} className="vx-pop--wide">
          {CATEGORIES.map((c) => (
            <section key={c} className="vx-add__group" aria-label={t(`panels.category.${c}`)}>
              <h3>{t(`panels.category.${c}`)}</h3>
              <ul className="vx-tiles vx-tiles--small">
                {catalogOf(c).map((e) => (
                  <li key={e.key}>
                    <button
                      type="button"
                      className="vx-tile vx-tile--object"
                      aria-pressed={e.key === value}
                      title={t(`panels.object.${e.key}`)}
                      onClick={() => {
                        setOpen(false);
                        if (e.key !== value) onChange(e.key);
                      }}
                    >
                      <span className="vx-tile__picture">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={stillUrl('objects', e.key)} alt="" loading="lazy" />
                      </span>
                      <span className="vx-tile__name">{t(`panels.object.${e.key}`)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </Popover>
      )}
    </div>
  );
}

/* ---- where it stands ---- */

const AXES = ['x', 'y', 'z'] as const;
const round = (n: number, digits: number) => Number(n.toFixed(digits));

function Place({
  scene,
  id,
  opens,
}: {
  scene: Scene;
  id: string;
  /** Whether the object has parts that open. */
  opens?: boolean;
}) {
  const t = useT();
  const { canEdit, step } = useStudio();
  const edit = useSceneEdit();
  const index = stepIndex(scene, step);
  const now = transformAt(scene, id, index);
  if (!now) return null;
  const own = ownPose(scene, id, index);
  const set = (change: Partial<Standing>, done: boolean) => {
    const changes = transformChanges(scene, id, index, change);
    if (changes) edit(`${id}.${Object.keys(change)[0]}.${index}`, changes, { done });
  };
  const reset = (key: keyof Standing) =>
    index > 0 && own.includes(key)
      ? () => void edit('pose', withoutPose(scene, id, index, key))
      : undefined;
  const axes = (
    key: keyof ObjectTransform,
    o: { min: number; max: number; step: number; unit?: string },
  ) =>
    AXES.map((axis, k) => ({
      axis,
      label: axis.toUpperCase(),
      ...o,
      value: round(now[key][k]!, key === 'rotation' ? 1 : 3),
      onChange: (v: number, done: boolean) =>
        set({ [key]: now[key].map((p, i) => (i === k ? v : p)) }, done),
    }));
  // One number for the whole size. The proportions of a stretched object stay as they are
  const size = Math.max(...now.scale);
  return (
    <Group
      title={
        stepsOf(scene).length > 1
          ? t('inspector.object.placeOf', { n: index + 1 })
          : t('inspector.object.place')
      }
    >
      <VectorField
        label={t('inspector.object.position')}
        disabled={!canEdit}
        onReset={reset('position')}
        axes={axes('position', { min: -100, max: 100, step: 0.05 })}
      />
      <VectorField
        label={t('inspector.object.rotation')}
        disabled={!canEdit}
        onReset={reset('rotation')}
        axes={axes('rotation', { min: -360, max: 360, step: 1, unit: '°' })}
      />
      <NumberField
        label={t('inspector.object.size')}
        min={0.01}
        max={50}
        step={0.05}
        value={round(size, 3)}
        disabled={!canEdit}
        onReset={reset('scale')}
        onChange={(v, done) =>
          set({ scale: now.scale.map((x) => (x / size) * v) as ObjectTransform['scale'] }, done)
        }
      />
      <VectorField
        label={t('inspector.object.stretch')}
        disabled={!canEdit}
        axes={axes('scale', { min: 0.01, max: 50, step: 0.05 })}
      />
      {opens && (
        <SliderField
          label={t('inspector.object.open')}
          min={0}
          max={100}
          step={1}
          unit="%"
          value={round(now.open * 100, 0)}
          disabled={!canEdit}
          onReset={reset('open')}
          onChange={(v, done) => set({ open: v / 100 }, done)}
        />
      )}
    </Group>
  );
}

/* ---- what it is made of ---- */

function Material({
  value,
  fallback,
  save,
}: {
  value: SceneMaterial | undefined;
  /** What an object of the catalog is made of by itself. Null: a file brings its own surfaces. */
  fallback: SceneMaterial | null;
  save: { scene: Scene; object?: SceneObject };
}) {
  const t = useT();
  const { canEdit } = useStudio();
  const { source } = useDoc();
  const edit = useSceneEdit();
  const { scene, object } = save;
  const now = value ?? fallback;
  const set = (next: SceneMaterial | undefined, key: string, done = true) => {
    if (object)
      return edit(
        `${object.id}.${key}`,
        {
          objects: scene.objects!.map((o) => {
            if (o.id !== object.id) return o;
            const { material: _old, ...rest } = o;
            return next ? { ...rest, material: next } : rest;
          }),
        },
        { done },
      );
    // Objects are merged field by field, so a color that is gone has to be taken away by name
    const gone = (['color', 'roughness'] as const).filter(
      (k) => next && value?.[k] !== undefined && next[k] === undefined,
    );
    return edit(`model.${key}`, next ? { model: { material: next } } : {}, {
      done,
      unset: next ? gone.map((k) => `model.material.${k}`) : ['model.material'],
    });
  };
  const kinds: (SceneMaterial['kind'] | 'file')[] = fallback
    ? [...MATERIAL_KEYS]
    : ['file', ...MATERIAL_KEYS];
  const current = now?.kind ?? 'file';
  const choose = (k: SceneMaterial['kind'] | 'file') => {
    if (k === current) return;
    if (k === 'file') return void set(undefined, 'material');
    // A finish with a color of its own, such as gold, comes in it. The others keep the chosen one
    const tinted = ['steel', 'chrome', 'gold', 'copper', 'glass', 'frosted', 'obsidian'];
    const keep = value?.color && !tinted.includes(k) && !tinted.includes(value.kind);
    set({ kind: k, ...(keep ? { color: value!.color } : {}) }, 'material');
  };
  return (
    <Group title={t('inspector.group.material')}>
      <Swatches
        label={t('inspector.group.material')}
        value={current}
        disabled={!canEdit}
        options={kinds.map((k) => ({
          value: k,
          label: t(k === 'file' ? 'inspector.object.ownMaterial' : `inspector.material.${k}`),
          src: k === 'file' ? undefined : `/studio/materials/${k}.webp`,
        }))}
        onChange={choose}
      />
      {now && (
        <>
          <ColorField
            label={t('inspector.style.color')}
            value={value?.color ?? fallback?.color ?? finishColor(now.kind)}
            palette={paletteOf(source.theme)}
            disabled={!canEdit}
            onChange={(color, done) => set({ ...now, color }, 'color', done)}
            onClear={
              value?.color
                ? () => {
                    const { color: _old, ...rest } = value;
                    set(rest, 'color');
                  }
                : undefined
            }
          />
          {now.kind !== 'glow' && (
            <SliderField
              label={t('inspector.object.roughness')}
              min={0}
              max={1}
              step={0.01}
              value={value?.roughness}
              placeholder={fallback?.roughness ?? finishRoughness(now.kind)}
              disabled={!canEdit}
              onReset={
                value?.roughness === undefined
                  ? undefined
                  : () => {
                      const { roughness: _old, ...rest } = value;
                      set(rest, 'roughness');
                    }
              }
              onChange={(roughness, done) => set({ ...now, roughness }, 'roughness', done)}
            />
          )}
        </>
      )}
    </Group>
  );
}

/* ---- how it moves ---- */

function Movement({ scene, object }: { scene: Scene; object: SceneObject }) {
  const t = useT();
  const { canEdit } = useStudio();
  const edit = useObjectEdit(scene, object);
  const { motion } = object;
  type Kind = NonNullable<SceneObject['motion']>['kind'];
  const slide = (key: 'speed' | 'amount', min: number, max: number) => (
    <SliderField
      label={t(`inspector.object.${key}`)}
      min={min}
      max={max}
      step={0.1}
      value={motion![key]}
      disabled={!canEdit}
      onChange={(v, done) =>
        edit(`motion.${key}`, (o) => ({ ...o, motion: { ...o.motion!, [key]: v } }), done)
      }
    />
  );
  return (
    <Group title={t('inspector.group.motion')}>
      <SelectField
        label={t('inspector.object.motion')}
        value={motion?.kind ?? ''}
        disabled={!canEdit}
        options={[
          { value: '', label: t('common.none') },
          ...(['float', 'spin', 'sway', 'follow'] as const).map((k) => ({
            value: k,
            label: t(`inspector.object.motions.${k}`),
          })),
        ]}
        onChange={(k) =>
          edit('motion', ({ motion: old, ...o }) =>
            k
              ? {
                  ...o,
                  motion: {
                    kind: k as Kind,
                    speed: old?.speed ?? 1,
                    amount: k === 'spin' ? 1 : (old?.amount ?? 1),
                  },
                }
              : o,
          )
        }
      />
      {motion && motion.kind !== 'follow' && slide('speed', 0.1, 5)}
      {motion && motion.kind !== 'spin' && slide('amount', 0, 3)}
    </Group>
  );
}
