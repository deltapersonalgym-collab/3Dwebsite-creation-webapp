'use client';

import {
  createScene,
  newId,
  SCENE_ASSET_BUDGET,
  SCENE_PRESET_LABELS,
  type Page,
  type Scene,
  type ScenePreset,
} from '@mirai/site-schema';
import { useState, type ReactNode } from 'react';
import { useT } from '@/i18n/client';
import type { MessageKey, Translate } from '@/i18n/t';
import { AssetPicker, useAssets } from './AssetPicker';
import { partialDiff } from './partial';
import type { Commit } from './studio-types';

const PRESET_HELP: Record<ScenePreset, MessageKey> = {
  product_turntable: 'editor.scene.help.product_turntable',
  scroll_explainer: 'editor.scene.help.scroll_explainer',
  spatial_exhibit: 'editor.scene.help.spatial_exhibit',
};
const LIGHTING_LABELS: Record<Scene['lighting']['preset'], MessageKey> = {
  studio: 'editor.scene.lightingPreset.studio',
  warm: 'editor.scene.lightingPreset.warm',
  cool: 'editor.scene.lightingPreset.cool',
  dramatic: 'editor.scene.lightingPreset.dramatic',
  daylight: 'editor.scene.lightingPreset.daylight',
  noir: 'editor.scene.lightingPreset.noir',
};

/**
 * 選んだ 3D モデルが演出の目安を超えていれば、警告文を管理画面の言語で返す。
 * 判定は site-schema の sceneBudgetWarnings と同じ（目安の値は SCENE_ASSET_BUDGET）。
 */
function budgetWarnings(
  t: Translate,
  scene: Pick<Scene, 'preset' | 'mobile'>,
  model: { size: number; triangles?: number },
): string[] {
  const b = SCENE_ASSET_BUDGET[scene.preset];
  const out: string[] = [];
  const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)}MB`;
  if (model.size > b.maxBytes)
    out.push(t('editor.scene.budget.size', { size: mb(model.size), max: mb(b.maxBytes) }));
  if (model.triangles !== undefined) {
    const mobileMax =
      scene.mobile?.quality === 'low' ? b.mobileMaxTriangles / 2 : b.mobileMaxTriangles;
    if (model.triangles > b.maxTriangles)
      out.push(
        t('editor.scene.budget.desktopTriangles', {
          triangles: model.triangles,
          max: b.maxTriangles,
        }),
      );
    else if (model.triangles > mobileMax)
      out.push(
        t('editor.scene.budget.mobileTriangles', { triangles: model.triangles, max: mobileMax }),
      );
  }
  return out;
}

function Num({
  label,
  value,
  onChange,
  min,
  max,
  step = 0.1,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step?: number;
}) {
  return (
    <label className="adm-field">
      <span>{label}</span>
      <input
        type="number"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v)));
        }}
      />
    </label>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset
      className="adm-stack"
      style={{ border: '1px solid var(--color-border)', borderRadius: 8, padding: 10, margin: 0 }}
    >
      <legend className="adm-muted">{title}</legend>
      {children}
    </fieldset>
  );
}

/** ページの3D演出（3系統）の追加・編集・削除 */
export function SceneEditor({
  orgId,
  orgSlug,
  page,
  pages,
  commit,
  disabled,
  defaultOpen = false,
}: {
  orgId: string;
  orgSlug: string;
  page: Page;
  pages: Page[];
  commit: Commit;
  disabled: boolean;
  /** 3D を選んで開いたときは、詳しい設定（回転・照明・カメラ）を最初から開く */
  defaultOpen?: boolean;
}) {
  const t = useT();
  const presetLabel = (p: ScenePreset) => t(`studio.scene.preset.${p}`);
  const original = page.scene;
  const [draft, setDraft] = useState<Scene | undefined>(() =>
    original ? structuredClone(original) : undefined,
  );
  const models = useAssets(orgId, 'model');
  const [open, setOpen] = useState(defaultOpen);

  if (!original || !draft) {
    return (
      <div
        className="adm-card adm-stack"
        style={{ padding: 12 }}
        aria-label={t('editor.scene.label')}
      >
        <strong>{t('editor.scene.add')}</strong>
        <div className="adm-row" style={{ flexWrap: 'wrap' }}>
          {(Object.keys(SCENE_PRESET_LABELS) as ScenePreset[]).map((p) => (
            <button
              key={p}
              type="button"
              className="adm-btn"
              disabled={disabled}
              title={t(PRESET_HELP[p])}
              onClick={() =>
                commit(
                  [{ op: 'set_scene', pageId: page.id, scene: createScene(p, page.title) }],
                  t('editor.scene.summary.add', { page: page.title, preset: presetLabel(p) }),
                )
              }
            >
              {presetLabel(p)}
            </button>
          ))}
        </div>
        <span className="adm-muted" style={{ fontSize: 13 }}>
          {t('editor.scene.addHint')}
        </span>
      </div>
    );
  }

  const set = (fn: (s: Scene) => void) =>
    setDraft((d) => {
      const next = structuredClone(d!);
      fn(next);
      return next;
    });
  const { changes, unset } = partialDiff(
    original as unknown as Record<string, unknown>,
    draft as unknown as Record<string, unknown>,
  );
  const dirty = Object.keys(changes).length > 0 || unset.length > 0;
  const modelOption = models.find((m) => m.asset.id === draft.model?.asset.assetId);
  const clips = modelOption?.version.details?.model?.animations ?? [];
  // 目安は最新版の素材で判定する（版を固定していても、差し替えの前に気づけるように）
  const budget =
    draft.model && modelOption
      ? budgetWarnings(t, draft, {
          size: modelOption.version.size,
          triangles: modelOption.version.details?.model?.triangles,
        })
      : [];

  return (
    <form
      className="adm-card adm-stack"
      style={{ padding: 12 }}
      aria-label={t('editor.scene.settings')}
      onSubmit={async (e) => {
        e.preventDefault();
        await commit([{ op: 'update_scene', pageId: page.id, changes, unset }]);
      }}
    >
      <div className="adm-row" style={{ justifyContent: 'space-between' }}>
        <strong>{t('editor.scene.heading', { preset: presetLabel(original.preset) })}</strong>
        <button
          type="button"
          className="adm-btn adm-btn--small"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          {open ? t('common.close') : t('editor.scene.open')}
        </button>
      </div>
      {open && (
        <>
          <Group title={t('editor.scene.group.asset')}>
            <AssetPicker
              orgId={orgId}
              orgSlug={orgSlug}
              kind="model"
              label={t('editor.scene.model')}
              value={draft.model?.asset}
              onChange={(ref) =>
                set((s) => {
                  if (ref)
                    s.model = {
                      asset: ref,
                      ...(s.model?.animation ? { animation: s.model.animation } : {}),
                    };
                  else delete s.model;
                })
              }
            />
            {budget.map((w) => (
              <div
                key={w}
                role="status"
                className="adm-alert adm-alert--warn"
                style={{ fontSize: 13 }}
              >
                {w}
              </div>
            ))}
            {draft.model && clips.length > 0 && (
              <div className="adm-row">
                <label className="adm-field">
                  <span>{t('editor.scene.animation')}</span>
                  <select
                    value={draft.model.animation?.clip ?? ''}
                    onChange={(e) =>
                      set((s) => {
                        s.model!.animation = {
                          autoplay: s.model!.animation?.autoplay ?? true,
                          ...(e.target.value ? { clip: e.target.value } : {}),
                        };
                      })
                    }
                  >
                    <option value="">{t('editor.scene.firstClip')}</option>
                    {clips.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <label className="adm-row">
                  <input
                    type="checkbox"
                    checked={!!draft.model.animation?.autoplay}
                    onChange={(e) =>
                      set((s) => {
                        s.model!.animation = { ...s.model!.animation, autoplay: e.target.checked };
                      })
                    }
                  />
                  {t('editor.scene.autoplay')}
                </label>
              </div>
            )}
            <AssetPicker
              orgId={orgId}
              orgSlug={orgSlug}
              kind="image"
              label={t('editor.scene.fallbackImage')}
              value={draft.fallbackImage}
              onChange={(ref) =>
                set((s) => {
                  if (ref) s.fallbackImage = ref;
                  else delete s.fallbackImage;
                })
              }
            />
            <label className="adm-field">
              <span>{t('editor.scene.alt')}</span>
              <input
                value={draft.alt}
                maxLength={200}
                onChange={(e) => set((s) => void (s.alt = e.target.value))}
              />
            </label>
          </Group>

          <Group title={t('editor.scene.group.motion')}>
            {draft.preset !== 'scroll_explainer' && (
              <div className="adm-row">
                <label className="adm-row">
                  <input
                    type="checkbox"
                    checked={draft.motion.autoRotate}
                    onChange={(e) => set((s) => void (s.motion.autoRotate = e.target.checked))}
                  />
                  {draft.preset === 'spatial_exhibit'
                    ? t('editor.scene.orbit')
                    : t('editor.scene.autoRotate')}
                </label>
                <Num
                  label={t('editor.scene.rotateSpeed')}
                  value={draft.motion.rotateSpeed}
                  min={0}
                  max={30}
                  step={0.5}
                  onChange={(v) => set((s) => void (s.motion.rotateSpeed = v))}
                />
              </div>
            )}
            {draft.preset === 'scroll_explainer' && (
              <label className="adm-row">
                <input
                  type="checkbox"
                  checked={draft.motion.scrollLinked}
                  onChange={(e) => set((s) => void (s.motion.scrollLinked = e.target.checked))}
                />
                {t('editor.scene.scrollLinked')}
              </label>
            )}
            <span className="adm-muted" style={{ fontSize: 13 }}>
              {t('editor.scene.reducedMotion')}
            </span>
          </Group>

          <Group title={t('editor.scene.group.look')}>
            <div className="adm-row" style={{ flexWrap: 'wrap' }}>
              <label className="adm-field">
                <span>{t('editor.scene.lighting')}</span>
                <select
                  value={draft.lighting.preset}
                  onChange={(e) =>
                    set(
                      (s) =>
                        void (s.lighting.preset = e.target.value as Scene['lighting']['preset']),
                    )
                  }
                >
                  {Object.entries(LIGHTING_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {t(v)}
                    </option>
                  ))}
                </select>
              </label>
              <Num
                label={t('editor.scene.intensity')}
                value={draft.lighting.intensity}
                min={0}
                max={3}
                onChange={(v) => set((s) => void (s.lighting.intensity = v))}
              />
              <label className="adm-field">
                <span>{t('editor.scene.background')}</span>
                <input
                  type="color"
                  value={draft.background.color}
                  onChange={(e) => set((s) => void (s.background.color = e.target.value))}
                />
              </label>
            </div>
            <div className="adm-row" style={{ flexWrap: 'wrap' }}>
              <Num
                label={t('editor.scene.cameraDistance')}
                value={draft.camera.distance}
                min={0.3}
                max={50}
                onChange={(v) => set((s) => void (s.camera.distance = v))}
              />
              <Num
                label={t('editor.scene.cameraHeight')}
                value={draft.camera.height}
                min={-20}
                max={20}
                onChange={(v) => set((s) => void (s.camera.height = v))}
              />
              <Num
                label={t('editor.scene.fov')}
                value={draft.camera.fov}
                min={15}
                max={90}
                step={1}
                onChange={(v) => set((s) => void (s.camera.fov = v))}
              />
            </div>
          </Group>

          <Group title={t('editor.scene.group.device')}>
            <div className="adm-row" style={{ flexWrap: 'wrap' }}>
              {draft.preset !== 'scroll_explainer' && (
                <label className="adm-field">
                  <span>{t('editor.scene.desktopDisplay')}</span>
                  <select
                    value={draft.display.desktop}
                    onChange={(e) =>
                      set(
                        (s) =>
                          void (s.display.desktop = e.target.value as Scene['display']['desktop']),
                      )
                    }
                  >
                    <option value="split">{t('editor.scene.desktopSplit')}</option>
                    <option value="banner">{t('editor.scene.desktopBanner')}</option>
                  </select>
                </label>
              )}
              <label className="adm-field">
                <span>{t('editor.scene.mobileDisplay')}</span>
                <select
                  value={draft.display.mobile}
                  onChange={(e) =>
                    set(
                      (s) => void (s.display.mobile = e.target.value as Scene['display']['mobile']),
                    )
                  }
                >
                  <option value="banner">{t('editor.scene.mobileBanner')}</option>
                  <option value="poster">{t('editor.scene.mobilePoster')}</option>
                </select>
              </label>
              <label className="adm-field">
                <span>{t('editor.scene.mobileQuality')}</span>
                <select
                  value={draft.mobile?.quality ?? 'medium'}
                  onChange={(e) =>
                    set(
                      (s) =>
                        void (s.mobile = {
                          ...s.mobile,
                          quality: e.target.value as 'low' | 'medium' | 'high',
                        }),
                    )
                  }
                >
                  <option value="low">{t('editor.scene.quality.low')}</option>
                  <option value="medium">{t('editor.scene.quality.medium')}</option>
                  <option value="high">{t('editor.scene.quality.high')}</option>
                </select>
              </label>
              <label className="adm-row">
                <input
                  type="checkbox"
                  checked={!!draft.mobile?.disableMotion}
                  onChange={(e) =>
                    set((s) => void (s.mobile = { ...s.mobile, disableMotion: e.target.checked }))
                  }
                />
                {t('editor.scene.mobileDisableMotion')}
              </label>
            </div>
          </Group>

          {draft.preset === 'scroll_explainer' && (
            <Group title={t('editor.scene.group.steps')}>
              {(draft.steps ?? []).map((st, i) => (
                <div
                  key={st.id}
                  className="adm-row"
                  style={{ flexWrap: 'wrap', alignItems: 'end' }}
                >
                  <label className="adm-field">
                    <span>{t('editor.scene.stepCaption', { n: i + 1 })}</span>
                    <input
                      value={st.caption}
                      maxLength={200}
                      onChange={(e) => set((s) => void (s.steps![i]!.caption = e.target.value))}
                    />
                  </label>
                  <Num
                    label={t('editor.scene.azimuth')}
                    value={st.camera.azimuth}
                    min={-360}
                    max={360}
                    step={5}
                    onChange={(v) => set((s) => void (s.steps![i]!.camera.azimuth = v))}
                  />
                  <Num
                    label={t('editor.scene.elevation')}
                    value={st.camera.elevation}
                    min={-89}
                    max={89}
                    step={5}
                    onChange={(v) => set((s) => void (s.steps![i]!.camera.elevation = v))}
                  />
                  <Num
                    label={t('editor.scene.distance')}
                    value={st.camera.distance}
                    min={0.3}
                    max={50}
                    onChange={(v) => set((s) => void (s.steps![i]!.camera.distance = v))}
                  />
                  <button
                    type="button"
                    className="adm-btn adm-btn--small adm-btn--danger"
                    onClick={() => set((s) => void s.steps!.splice(i, 1))}
                  >
                    {t('common.delete')}
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="adm-btn adm-btn--small"
                disabled={(draft.steps?.length ?? 0) >= 20}
                onClick={() =>
                  set(
                    (s) =>
                      void (s.steps = [
                        ...(s.steps ?? []),
                        {
                          id: newId('item'),
                          caption: '新しい段階',
                          camera: { azimuth: 0, elevation: 15, distance: 3 },
                        },
                      ]),
                  )
                }
              >
                {t('editor.scene.addStep')}
              </button>
            </Group>
          )}

          {draft.preset === 'spatial_exhibit' && (
            <Group title={t('editor.scene.group.hotspots')}>
              {(draft.hotspots ?? []).map((h, i) => (
                <div key={h.id} className="adm-row" style={{ flexWrap: 'wrap', alignItems: 'end' }}>
                  <label className="adm-field">
                    <span>{t('editor.scene.hotspotName', { n: i + 1 })}</span>
                    <input
                      value={h.label}
                      maxLength={200}
                      onChange={(e) => set((s) => void (s.hotspots![i]!.label = e.target.value))}
                    />
                  </label>
                  {(['X', 'Y', 'Z'] as const).map((axis, k) => (
                    <Num
                      key={axis}
                      label={axis}
                      value={h.position[k]!}
                      min={-5}
                      max={5}
                      onChange={(v) => set((s) => void (s.hotspots![i]!.position[k] = v))}
                    />
                  ))}
                  <label className="adm-field">
                    <span>{t('editor.scene.linkTarget')}</span>
                    <select
                      value={h.target?.type === 'page' ? h.target.pageId : ''}
                      onChange={(e) =>
                        set((s) => {
                          const hs = s.hotspots![i]!;
                          if (e.target.value) hs.target = { type: 'page', pageId: e.target.value };
                          else delete hs.target;
                        })
                      }
                    >
                      <option value="">{t('common.none')}</option>
                      {pages.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    className="adm-btn adm-btn--small adm-btn--danger"
                    onClick={() => set((s) => void s.hotspots!.splice(i, 1))}
                  >
                    {t('common.delete')}
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="adm-btn adm-btn--small"
                disabled={(draft.hotspots?.length ?? 0) >= 30}
                onClick={() =>
                  set(
                    (s) =>
                      void (s.hotspots = [
                        ...(s.hotspots ?? []),
                        { id: newId('item'), label: '注目点', position: [0, 0.5, 0.5] },
                      ]),
                  )
                }
              >
                {t('editor.scene.addHotspot')}
              </button>
            </Group>
          )}
        </>
      )}
      <div className="adm-row">
        <button type="submit" className="adm-btn adm-btn--primary" disabled={!dirty || disabled}>
          {t('editor.scene.save')}
        </button>
        <button
          type="button"
          className="adm-btn"
          disabled={!dirty}
          onClick={() => setDraft(structuredClone(original))}
        >
          {t('editor.form.discard')}
        </button>
        {dirty && <span className="adm-badge adm-badge--warn">{t('editor.form.unsaved')}</span>}
        <span className="adm-top__spacer" />
        <select
          value=""
          disabled={disabled}
          aria-label={t('editor.scene.changePreset')}
          onChange={(e) => {
            const p = e.target.value as ScenePreset;
            if (!p) return;
            const next = createScene(p, page.title);
            commit(
              [
                {
                  op: 'set_scene',
                  pageId: page.id,
                  scene: {
                    ...next,
                    id: original.id,
                    alt: original.alt,
                    ...(original.model ? { model: original.model } : {}),
                    ...(original.fallbackImage ? { fallbackImage: original.fallbackImage } : {}),
                  },
                },
              ],
              t('editor.scene.summary.change', { preset: presetLabel(p) }),
            );
          }}
        >
          <option value="">{t('editor.scene.changePresetPlaceholder')}</option>
          {(Object.keys(SCENE_PRESET_LABELS) as ScenePreset[])
            .filter((p) => p !== original.preset)
            .map((p) => (
              <option key={p} value={p}>
                {presetLabel(p)}
              </option>
            ))}
        </select>
        <button
          type="button"
          className="adm-btn adm-btn--small adm-btn--danger"
          disabled={disabled}
          onClick={() =>
            confirm(t('editor.scene.confirmRemove')) &&
            commit(
              [{ op: 'set_scene', pageId: page.id, scene: null }],
              t('editor.scene.summary.remove'),
            )
          }
        >
          {t('common.delete')}
        </button>
      </div>
    </form>
  );
}
