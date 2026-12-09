'use client';

import type { Scene } from '@mirai/site-schema';
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { SITE_STRINGS, type SceneStrings } from '../strings';
import type { EngineInfo, EngineSettings, HotspotPosition, SceneEngine } from './engine';

export interface SceneBlockProps {
  scene: Scene;
  modelUrl: string | null;
  posterUrl: string | null;
  /** 代替画像の幅違いの版（公開版だけ）と表示幅の目安 */
  posterSrcSet?: string | null;
  posterSizes?: string;
  /** 素材なし（仮の形）または汎用素材のとき「イメージ」を表示する */
  illustrative: boolean;
  hotspotHrefs: Record<string, string>;
  colors: EngineSettings['colors'];
  /** 管理画面のプレビュー（読み込み失敗を編集者に知らせる） */
  preview: boolean;
  /** サイトの言語の文言（省略時は日本語） */
  strings?: SceneStrings;
}

type State = 'idle' | 'loading' | 'ready' | 'fallback';

/**
 * ページ幅640px以下をスマホの構図とする。CSS の `@container site` と同じく `.site-root` の幅で判定するので、
 * 管理画面の縮小プレビュー（幅390px／1280pxで描画して縮小）と実機で同じ構図になる。
 * 3D枠自身の幅では判定しない（PCの横並び配置で枠が狭くても、PCの構図のままにする）。
 */
const NARROW_MAX = 640;

function hasWebGL(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') ?? c.getContext('webgl'));
  } catch {
    return false;
  }
}

/**
 * 3D演出の枠。HTML（代替画像・説明・操作ボタン・注目点のリンク）を先に出し、
 * 画面に入ってから three.js を読み込む。WebGL がない・スマホで静止画指定・読込失敗のときは代替画像のまま。
 */
export function SceneBlock(props: SceneBlockProps) {
  const { scene } = props;
  const S = props.strings ?? SITE_STRINGS.ja.scene;
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const stepsRef = useRef<HTMLOListElement>(null);
  const engineRef = useRef<SceneEngine | null>(null);
  const [narrow, setNarrow] = useState(false);
  const [reduced, setReduced] = useState(false);
  const [paused, setPaused] = useState(false);
  /** 注目点にポインターまたはフォーカスがある間は周回を止める（動く的を追わずに選べるように） */
  const [hold, setHold] = useState(false);
  const [near, setNear] = useState(false);
  const [state, setState] = useState<State>('idle');
  const [reason, setReason] = useState<string | null>(null);
  const [info, setInfo] = useState<EngineInfo | null>(null);
  const [modelError, setModelError] = useState(false);
  const [step, setStep] = useState(0);
  const [hotspots, setHotspots] = useState<HotspotPosition[]>([]);
  const drag = useRef<{ x: number; y: number; id: number } | null>(null);

  const posterOnly = narrow && scene.display.mobile === 'poster';
  const motion = !reduced && !paused && !hold && !(narrow && scene.mobile?.disableMotion);
  const hasMotion =
    (scene.motion.autoRotate &&
      scene.motion.rotateSpeed > 0 &&
      scene.preset !== 'scroll_explainer') ||
    !!scene.model?.animation?.autoplay;
  const steps = scene.preset === 'scroll_explainer' ? (scene.steps ?? []) : [];
  const spots = scene.preset === 'spatial_exhibit' ? (scene.hotspots ?? []) : [];

  const settings: EngineSettings = { scene, narrow, motion, colors: props.colors };
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  // 端末の構図（コンテナ幅）と、動きを減らす設定
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const page = root.closest<HTMLElement>('.site-root') ?? root;
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) {
        if (e.target === page) setNarrow(e.contentRect.width <= NARROW_MAX);
      }
      engineRef.current?.resize();
    });
    ro.observe(page);
    if (page !== root) ro.observe(root);
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(mq.matches);
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener('change', onChange);
    return () => {
      ro.disconnect();
      mq.removeEventListener('change', onChange);
    };
  }, []);

  // 画面に近づいたら読み込み、見えない間は描画を止める
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e) return;
        if (e.isIntersecting) setNear(true);
        engineRef.current?.setVisible(e.isIntersecting);
      },
      { rootMargin: '200px' },
    );
    io.observe(root);
    return () => io.disconnect();
  }, []);

  // エンジンの生成と破棄
  useEffect(() => {
    if (!near) return;
    if (posterOnly) {
      setState('fallback');
      setReason('poster');
      return;
    }
    if (!hasWebGL()) {
      setState('fallback');
      setReason('no-webgl');
      return;
    }
    let cancelled = false;
    setState('loading');
    setReason(null);
    import('./engine')
      .then(({ createEngine }) => {
        if (cancelled || !stageRef.current) return;
        const engine = createEngine(stageRef.current, settingsRef.current, {
          onInfo: setInfo,
          onHotspots: setHotspots,
          onModelError: () => setModelError(true),
        });
        engineRef.current = engine;
        setState('ready');
      })
      .catch(() => {
        if (cancelled) return;
        setState('fallback');
        setReason('error');
      });
    return () => {
      cancelled = true;
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, [near, posterOnly]);

  // 設定の反映（編集中のプレビューでも作り直さない）
  const settingsKey = JSON.stringify([scene, narrow, motion, props.colors]);
  useEffect(() => {
    engineRef.current?.update(settingsRef.current);
  }, [settingsKey, state]);

  // モデルの読み込み・差し替え
  useEffect(() => {
    const engine = engineRef.current;
    if (state !== 'ready' || !engine) return;
    setModelError(false);
    void engine.setModel(props.modelUrl);
  }, [props.modelUrl, state]);

  useEffect(() => {
    engineRef.current?.setStep(step);
  }, [step, state]);

  // スクロールに合わせて解説の段階を進める
  useEffect(() => {
    const list = stepsRef.current;
    if (!list || !scene.motion.scrollLinked || steps.length === 0) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) setStep(Number((e.target as HTMLElement).dataset.step));
        }
      },
      { rootMargin: '-45% 0px -45% 0px' },
    );
    list.querySelectorAll('[data-step]').forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [scene.motion.scrollLinked, steps.length]);

  const fallbackByError = modelError && !!props.posterUrl;
  const shownState: State = fallbackByError ? 'fallback' : state;
  const interactive = shownState === 'ready';
  const overlay = interactive && !narrow && spots.length > 0;

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const engine = engineRef.current;
    if (!engine) return;
    const key = e.key;
    if (steps.length && (key === 'ArrowRight' || key === 'ArrowLeft')) {
      setStep((s) => Math.max(0, Math.min(steps.length - 1, s + (key === 'ArrowRight' ? 1 : -1))));
    } else if (key === 'ArrowLeft') engine.nudge(-15, 0);
    else if (key === 'ArrowRight') engine.nudge(15, 0);
    else if (key === 'ArrowUp') engine.nudge(0, 10);
    else if (key === 'ArrowDown') engine.nudge(0, -10);
    else return;
    e.preventDefault();
  }

  function onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (!interactive) return;
    drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function onPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    engineRef.current?.nudge((e.clientX - d.x) * 0.4, (e.clientY - d.y) * 0.25);
    drag.current = { ...d, x: e.clientX, y: e.clientY };
  }
  const endDrag = () => {
    drag.current = null;
  };

  const hintId = `${scene.id}-hint`;
  const spotPos = new Map(hotspots.map((h) => [h.id, h]));

  const hotspotList =
    spots.length > 0 ? (
      <ul
        className="site-scene__hotspots"
        data-overlay={overlay ? 'on' : 'off'}
        aria-label={S.hotspots}
        onFocus={() => setHold(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHold(false);
        }}
      >
        {spots.map((h) => {
          const pos = spotPos.get(h.id);
          const style =
            overlay && pos
              ? {
                  left: pos.x,
                  top: pos.y,
                  visibility: pos.visible ? ('visible' as const) : ('hidden' as const),
                }
              : undefined;
          const href = props.hotspotHrefs[h.id];
          return (
            <li
              key={h.id}
              style={style}
              onPointerEnter={() => setHold(true)}
              onPointerLeave={() => setHold(false)}
            >
              {href ? (
                <a href={href} className="site-scene__hotspot">
                  {h.label}
                </a>
              ) : (
                <span className="site-scene__hotspot">{h.label}</span>
              )}
            </li>
          );
        })}
      </ul>
    ) : null;

  return (
    <div
      ref={rootRef}
      className={`site-scene site-scene--${scene.preset}`}
      data-scene-preset={scene.preset}
      data-scene-state={shownState}
      data-scene-reason={fallbackByError ? 'load-error' : (reason ?? undefined)}
      data-narrow={narrow ? 'true' : 'false'}
      data-motion={motion && hasMotion ? 'on' : 'off'}
      data-rotate-rpm={info?.rpm ?? 0}
      data-animation={info?.animation ?? ''}
      data-triangles={info?.triangles ?? 0}
      data-using-model={info?.usingModel ? 'true' : 'false'}
      data-step={steps.length ? step : undefined}
    >
      <div className="site-scene__viewport">
        <div
          ref={stageRef}
          className="site-scene__stage"
          role="img"
          aria-label={scene.alt}
          aria-describedby={interactive ? hintId : undefined}
          tabIndex={interactive ? 0 : undefined}
          onKeyDown={onKeyDown}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          <figure className="site-scene__poster">
            {props.posterUrl ? (
              // 最初の画面に入るため先に読む（LCP の候補）
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={props.posterUrl}
                srcSet={props.posterSrcSet ?? undefined}
                sizes={props.posterSrcSet ? props.posterSizes : undefined}
                alt=""
                fetchPriority="high"
              />
            ) : (
              <div className="site-scene__placeholder" />
            )}
          </figure>
          {props.illustrative && <span className="site-scene__badge">{S.badge}</span>}
        </div>
        {overlay && hotspotList}
      </div>
      {!overlay && hotspotList}
      {interactive && (
        <p id={hintId} className="site-visually-hidden">
          {steps.length ? S.hintSteps : S.hintRotate}
        </p>
      )}
      {/*
        操作の列（一時停止・手順）。動きのある 3D では、実行ファイルが準備できる前（サーバーの HTML）から列の高さを確保し、
        準備ができて一時停止のボタンが出たときに下の内容がずれない（CLS）ようにする。動きを減らす設定・スマホで画像だけを
        出す設定では、CSS で列ごと隠す（実行ファイルも同じ条件でボタンを出さない）。
      */}
      {(steps.length > 0 || hasMotion) && (
        <div
          className="site-scene__controls"
          data-motion-only={steps.length === 0 ? '' : undefined}
          data-mobile-display={scene.display.mobile}
        >
          {hasMotion &&
            (interactive && !reduced ? (
              <button
                type="button"
                className="site-scene__button"
                aria-pressed={paused}
                onClick={() => setPaused((p) => !p)}
              >
                {paused ? S.resume : S.pause}
              </button>
            ) : (
              steps.length === 0 && (
                <span
                  className="site-scene__button site-scene__button--reserve"
                  aria-hidden="true"
                />
              )
            ))}
          {steps.length > 0 && (
            <>
              <button
                type="button"
                className="site-scene__button"
                disabled={step === 0}
                onClick={() => setStep((s) => Math.max(0, s - 1))}
              >
                {S.prev}
              </button>
              <span className="site-scene__step" aria-live="polite">
                {step + 1} / {steps.length}：{steps[step]?.caption}
              </span>
              <button
                type="button"
                className="site-scene__button"
                disabled={step >= steps.length - 1}
                onClick={() => setStep((s) => Math.min(steps.length - 1, s + 1))}
              >
                {S.next}
              </button>
            </>
          )}
        </div>
      )}
      {props.preview && modelError && (
        <p className="site-note" role="status">
          {props.posterUrl ? S.modelErrorPoster : S.modelErrorShape}
        </p>
      )}
      {steps.length > 0 && (
        <ol ref={stepsRef} className="site-scene__steps">
          {steps.map((s, i) => (
            <li key={s.id} data-step={i} aria-current={i === step ? 'step' : undefined}>
              {s.caption}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
