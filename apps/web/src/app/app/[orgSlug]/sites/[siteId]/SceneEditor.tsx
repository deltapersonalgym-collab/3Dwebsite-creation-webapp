'use client';

import {
  createScene,
  newId,
  SCENE_PRESET_LABELS,
  sceneBudgetWarnings,
  type Page,
  type Scene,
  type ScenePreset,
} from '@mirai/site-schema';
import { useState, type ReactNode } from 'react';
import { AssetPicker, useAssets } from './AssetPicker';
import { partialDiff } from './partial';
import type { Commit } from './studio-types';

const PRESET_HELP: Record<ScenePreset, string> = {
  product_turntable: '商品を台の上で回転させ、ドラッグや矢印キーで向きを変えられます',
  scroll_explainer: 'スクロールに合わせてカメラが移動し、段階ごとに説明します',
  spatial_exhibit: '展示室の台座に置き、注目点からページへ案内します',
};
const LIGHTING_LABELS: Record<Scene['lighting']['preset'], string> = {
  studio: 'スタジオ（自然な白）',
  warm: '暖かい',
  cool: '涼しい',
  dramatic: '陰影を強く',
  daylight: '昼光',
};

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
}: {
  orgId: string;
  orgSlug: string;
  page: Page;
  pages: Page[];
  commit: Commit;
  disabled: boolean;
}) {
  const original = page.scene;
  const [draft, setDraft] = useState<Scene | undefined>(() =>
    original ? structuredClone(original) : undefined,
  );
  const models = useAssets(orgId, 'model');
  const [open, setOpen] = useState(false);

  if (!original || !draft) {
    return (
      <div className="adm-card adm-stack" style={{ padding: 12 }} aria-label="3D演出">
        <strong>3D演出を追加</strong>
        <div className="adm-row" style={{ flexWrap: 'wrap' }}>
          {(Object.keys(SCENE_PRESET_LABELS) as ScenePreset[]).map((p) => (
            <button
              key={p}
              type="button"
              className="adm-btn"
              disabled={disabled}
              title={PRESET_HELP[p]}
              onClick={() =>
                commit(
                  [{ op: 'set_scene', pageId: page.id, scene: createScene(p, page.title) }],
                  `「${page.title}」に${SCENE_PRESET_LABELS[p]}の3D演出を追加`,
                )
              }
            >
              {SCENE_PRESET_LABELS[p]}
            </button>
          ))}
        </div>
        <span className="adm-muted" style={{ fontSize: 13 }}>
          素材がなくても仮の形（「イメージ」表示付き）で始められます。後からGLBに差し替えられます。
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
      ? sceneBudgetWarnings(draft, {
          size: modelOption.version.size,
          triangles: modelOption.version.details?.model?.triangles,
        })
      : [];

  return (
    <form
      className="adm-card adm-stack"
      style={{ padding: 12 }}
      aria-label="3D演出の設定"
      onSubmit={async (e) => {
        e.preventDefault();
        await commit([{ op: 'update_scene', pageId: page.id, changes, unset }]);
      }}
    >
      <div className="adm-row" style={{ justifyContent: 'space-between' }}>
        <strong>3D演出：{SCENE_PRESET_LABELS[original.preset]}</strong>
        <button
          type="button"
          className="adm-btn adm-btn--small"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          {open ? '閉じる' : '設定を開く'}
        </button>
      </div>
      {open && (
        <>
          <Group title="素材">
            <AssetPicker
              orgId={orgId}
              orgSlug={orgSlug}
              kind="model"
              label="3Dモデル（GLB）"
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
                  <span>アニメーション</span>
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
                    <option value="">最初のクリップ</option>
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
                  自動再生
                </label>
              </div>
            )}
            <AssetPicker
              orgId={orgId}
              orgSlug={orgSlug}
              kind="image"
              label="代替画像（3Dを表示できない・軽量表示のとき）"
              value={draft.fallbackImage}
              onChange={(ref) =>
                set((s) => {
                  if (ref) s.fallbackImage = ref;
                  else delete s.fallbackImage;
                })
              }
            />
            <label className="adm-field">
              <span>代替テキスト（読み上げ・画像が出ないとき）</span>
              <input
                value={draft.alt}
                maxLength={200}
                onChange={(e) => set((s) => void (s.alt = e.target.value))}
              />
            </label>
          </Group>

          <Group title="動き">
            {draft.preset !== 'scroll_explainer' && (
              <div className="adm-row">
                <label className="adm-row">
                  <input
                    type="checkbox"
                    checked={draft.motion.autoRotate}
                    onChange={(e) => set((s) => void (s.motion.autoRotate = e.target.checked))}
                  />
                  {draft.preset === 'spatial_exhibit' ? 'カメラが周回' : '自動回転'}
                </label>
                <Num
                  label="回転速度（回/分）"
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
                スクロールに合わせて段階を進める
              </label>
            )}
            <span className="adm-muted" style={{ fontSize: 13 }}>
              閲覧者が「動きを減らす」設定にしている場合は、自動で静止表示になります。
            </span>
          </Group>

          <Group title="見え方">
            <div className="adm-row" style={{ flexWrap: 'wrap' }}>
              <label className="adm-field">
                <span>照明</span>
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
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <Num
                label="明るさ"
                value={draft.lighting.intensity}
                min={0}
                max={3}
                onChange={(v) => set((s) => void (s.lighting.intensity = v))}
              />
              <label className="adm-field">
                <span>背景色</span>
                <input
                  type="color"
                  value={draft.background.color}
                  onChange={(e) => set((s) => void (s.background.color = e.target.value))}
                />
              </label>
            </div>
            <div className="adm-row" style={{ flexWrap: 'wrap' }}>
              <Num
                label="カメラ距離"
                value={draft.camera.distance}
                min={0.3}
                max={50}
                onChange={(v) => set((s) => void (s.camera.distance = v))}
              />
              <Num
                label="カメラの高さ"
                value={draft.camera.height}
                min={-20}
                max={20}
                onChange={(v) => set((s) => void (s.camera.height = v))}
              />
              <Num
                label="画角（度）"
                value={draft.camera.fov}
                min={15}
                max={90}
                step={1}
                onChange={(v) => set((s) => void (s.camera.fov = v))}
              />
            </div>
          </Group>

          <Group title="端末別">
            <div className="adm-row" style={{ flexWrap: 'wrap' }}>
              {draft.preset !== 'scroll_explainer' && (
                <label className="adm-field">
                  <span>PCでの配置</span>
                  <select
                    value={draft.display.desktop}
                    onChange={(e) =>
                      set(
                        (s) =>
                          void (s.display.desktop = e.target.value as Scene['display']['desktop']),
                      )
                    }
                  >
                    <option value="split">最初のセクションの横</option>
                    <option value="banner">セクションの上に全幅</option>
                  </select>
                </label>
              )}
              <label className="adm-field">
                <span>スマホでの表示</span>
                <select
                  value={draft.display.mobile}
                  onChange={(e) =>
                    set(
                      (s) => void (s.display.mobile = e.target.value as Scene['display']['mobile']),
                    )
                  }
                >
                  <option value="banner">3Dを表示</option>
                  <option value="poster">静止画だけ（軽量）</option>
                </select>
              </label>
              <label className="adm-field">
                <span>スマホの画質</span>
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
                  <option value="low">軽量</option>
                  <option value="medium">標準</option>
                  <option value="high">高画質</option>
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
                スマホでは動きを止める
              </label>
            </div>
          </Group>

          {draft.preset === 'scroll_explainer' && (
            <Group title="解説の段階">
              {(draft.steps ?? []).map((st, i) => (
                <div
                  key={st.id}
                  className="adm-row"
                  style={{ flexWrap: 'wrap', alignItems: 'end' }}
                >
                  <label className="adm-field">
                    <span>説明（{i + 1}）</span>
                    <input
                      value={st.caption}
                      maxLength={200}
                      onChange={(e) => set((s) => void (s.steps![i]!.caption = e.target.value))}
                    />
                  </label>
                  <Num
                    label="水平角"
                    value={st.camera.azimuth}
                    min={-360}
                    max={360}
                    step={5}
                    onChange={(v) => set((s) => void (s.steps![i]!.camera.azimuth = v))}
                  />
                  <Num
                    label="仰角"
                    value={st.camera.elevation}
                    min={-89}
                    max={89}
                    step={5}
                    onChange={(v) => set((s) => void (s.steps![i]!.camera.elevation = v))}
                  />
                  <Num
                    label="距離"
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
                    削除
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
                段階を追加
              </button>
            </Group>
          )}

          {draft.preset === 'spatial_exhibit' && (
            <Group title="注目点">
              {(draft.hotspots ?? []).map((h, i) => (
                <div key={h.id} className="adm-row" style={{ flexWrap: 'wrap', alignItems: 'end' }}>
                  <label className="adm-field">
                    <span>名称（{i + 1}）</span>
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
                    <span>リンク先</span>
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
                      <option value="">なし</option>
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
                    削除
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
                注目点を追加
              </button>
            </Group>
          )}
        </>
      )}
      <div className="adm-row">
        <button type="submit" className="adm-btn adm-btn--primary" disabled={!dirty || disabled}>
          3D演出を保存
        </button>
        <button
          type="button"
          className="adm-btn"
          disabled={!dirty}
          onClick={() => setDraft(structuredClone(original))}
        >
          変更を破棄
        </button>
        {dirty && <span className="adm-badge adm-badge--warn">未保存の変更</span>}
        <span className="adm-top__spacer" />
        <select
          value=""
          disabled={disabled}
          aria-label="演出の種類を変更"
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
              `3D演出を${SCENE_PRESET_LABELS[p]}に変更`,
            );
          }}
        >
          <option value="">種類を変更…</option>
          {(Object.keys(SCENE_PRESET_LABELS) as ScenePreset[])
            .filter((p) => p !== original.preset)
            .map((p) => (
              <option key={p} value={p}>
                {SCENE_PRESET_LABELS[p]}
              </option>
            ))}
        </select>
        <button
          type="button"
          className="adm-btn adm-btn--small adm-btn--danger"
          disabled={disabled}
          onClick={() =>
            confirm('このページの3D演出を削除しますか？（履歴から戻せます）') &&
            commit([{ op: 'set_scene', pageId: page.id, scene: null }], '3D演出を削除')
          }
        >
          削除
        </button>
      </div>
    </form>
  );
}
