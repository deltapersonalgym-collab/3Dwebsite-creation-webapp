'use client';

import type { Scene } from '@mirai/site-schema';
import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { assetKey } from '@/site-renderer/scene/assets';
import { graphics } from '@/site-renderer/scene/graphics';
import { SceneWatchContext } from '@/site-renderer/scene/watch';
import { PICTURE } from '../picture';

const TYPES = ['image/png', 'image/jpeg', 'image/webp'];
/** Longest side in pixels. More cannot be seen on the objects, and photos of phones have far more. */
const LARGEST = 2048;

type Steps = NonNullable<Scene['steps']>;
/** Upright screens show more above and below an object: the next one waits further away. */
const UPRIGHT = '(max-width: 640px), (orientation: portrait)';
const FURTHER = 1.25;
const further = (steps: Steps): Steps =>
  steps.map((step) => ({
    ...step,
    poses: step.poses?.map((pose) => {
      const [x, y, z] = pose.position!;
      return { ...pose, position: [x, y * FURTHER, z] };
    }),
  }));

/** Reads a picture, scaled down where it is larger than needed. Fails for everything else. */
async function read(file: File): Promise<string> {
  const picture = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, LARGEST / Math.max(picture.width, picture.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(picture.width * scale));
  canvas.height = Math.max(1, Math.round(picture.height * scale));
  canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/webp', 0.92));
  if (!blob) throw new Error('empty');
  return URL.createObjectURL(blob);
}

export function PictureChoice({
  words,
  steps,
  children,
}: {
  steps: Steps;
  words: { choose: string; again: string; failed: string; no3d: string };
  /** The scene with its texts, drawn by the renderer of the published sites. */
  children: ReactNode;
}) {
  const root = useRef<HTMLElement>(null);
  const [near, setNear] = useState(false);
  const [upright, setUpright] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [over, setOver] = useState(false);

  // The 3D of the parts above and below rests meanwhile
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setNear(!!entry?.isIntersecting), {
      rootMargin: '40% 0px',
    });
    observer.observe(root.current!);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const query = window.matchMedia(UPRIGHT);
    const tell = () => setUpright(query.matches);
    tell();
    query.addEventListener('change', tell);
    return () => query.removeEventListener('change', tell);
  }, []);
  useEffect(() => {
    if (!url) return;
    return () => URL.revokeObjectURL(url);
  }, [url]);

  const watch = useMemo(
    () => ({
      hold: !near,
      offer: true,
      ...(upright && { scene: { steps: further(steps) } }),
      ...(url && { assets: { [assetKey(PICTURE)]: url } }),
    }),
    [near, upright, steps, url],
  );
  const choose = async (file: File | undefined) => {
    if (!file) return;
    // The picture on the page cannot change without it
    if (graphics() === 'none') return setProblem(words.no3d);
    setProblem(null);
    try {
      setUrl(await read(file));
    } catch {
      setProblem(words.failed);
    }
  };
  const carries = (e: DragEvent) => e.dataTransfer.types.includes('Files');

  return (
    <section
      ref={root}
      id="pictures"
      className="home-pictures"
      data-over={over ? '' : undefined}
      onDragOver={(e) => {
        if (!carries(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        if (!carries(e)) return;
        e.preventDefault();
        setOver(false);
        void choose(e.dataTransfer.files[0]);
      }}
    >
      <SceneWatchContext value={watch}>{children}</SceneWatchContext>
      <div className="home-pictures__tools">
        <div className="home-pictures__choice">
          <label className="mk-button mk-button--main">
            {url ? words.again : words.choose}
            <input
              type="file"
              className="vx-visually-hidden"
              accept={TYPES.join(',')}
              onChange={(e) => {
                void choose(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>
          {problem && <p role="alert">{problem}</p>}
        </div>
      </div>
    </section>
  );
}
