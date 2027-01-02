import type { Scene } from '@mirai/site-schema';
import type { SceneEngine } from './engine';
import { drawsInSoftware, forcedQuality } from './graphics';
import { stillScene, type StillColors, type StillFrame, type StillKind } from './stills';

export interface StillJob {
  scene: Scene;
  kind: StillKind;
  frame: StillFrame;
  colors: StillColors;
  modelUrl: string | null;
  assets?: Record<string, string>;
}

/** Longest wait for the files of a scene. */
const PATIENCE_MS = 30_000;

let able: boolean | undefined;

/** Whether this browser draws the 3D as visitors will see it, and fast enough not to be noticed. */
export function canDrawStills(): boolean {
  if (able !== undefined) return able;
  const gl = document.createElement('canvas').getContext('webgl2');
  able = !!gl && (!!forcedQuality() || !drawsInSoftware(gl));
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return able;
}

/** Draws a scene once, out of sight. Null when something of it is missing, or drawing fails. */
export async function drawStill(job: StillJob, signal?: AbortSignal): Promise<Blob | null> {
  const { createEngine } = await import('./engine');
  if (signal?.aborted) return null;
  const host = document.createElement('div');
  // The picture is drawn at its own size, whatever this one is
  Object.assign(host.style, {
    position: 'fixed',
    left: '-9999px',
    top: '0',
    width: '64px',
    height: '64px',
    pointerEvents: 'none',
  });
  host.setAttribute('aria-hidden', 'true');
  document.body.append(host);
  let engine: SceneEngine | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const over = new AbortController();
  try {
    const complete = await new Promise<boolean>((done) => {
      let whole = true;
      const give = () => done(false);
      timer = setTimeout(give, PATIENCE_MS);
      signal?.addEventListener('abort', give, { signal: over.signal });
      // The browser stops drawing in a tab that nobody sees
      document.addEventListener('visibilitychange', give, { signal: over.signal });
      engine = createEngine(
        host,
        {
          scene: stillScene(job.scene),
          narrow: job.kind === 'phone',
          motion: false,
          still: true,
          colors: job.colors,
          modelUrl: job.modelUrl,
          assets: job.assets,
        },
        {
          onReady: () => done(whole),
          onLost: give,
          onMissing: () => {
            whole = false;
          },
        },
      );
    });
    if (!complete || signal?.aborted) return null;
    return await engine!.capture(job.frame.width, job.frame.height, job.frame);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    over.abort();
    (engine as SceneEngine | null)?.dispose();
    host.remove();
  }
}
