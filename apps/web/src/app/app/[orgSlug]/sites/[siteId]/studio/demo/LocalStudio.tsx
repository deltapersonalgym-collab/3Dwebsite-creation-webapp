'use client';

import { deepEqual } from '@mirai/site-schema';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { useT } from '@/i18n/client';
import { useLabels } from '@/i18n/labels';
import type { UiLocale } from '@/i18n/locales';
import type { Translate } from '@/i18n/t';
import type { Stills } from '@/site-renderer/scene/stills';
import '@/site-renderer/site.css';
import type { StudioBackend } from '../backend';
import { StudioProvider, useStudio, type Notice, type StudioValue } from '../context';
import type { Embedding } from '../embed';
import { Shell } from '../Shell';
import type { EditorStore } from '../store';
import { AccountOffer } from './AccountOffer';
import { DemoBackend } from './demo-backend';
import { Handle, type DemoHandle } from './Handle';
import { Keeper } from './keeper';
import { keptWorks } from './kept-works';
import { LocalEditor, type RevisionWords } from './local-editor';
import { LocalFiles } from './local-files';
import { useGone } from './use-gone';
import type { Work } from './work';

export interface LocalStudioProps {
  /** The product has AI. Asking it needs an account. */
  ai: boolean;
  /** Taken once. From then on the studio changes it. */
  work: Work;
  /** All of it is kept in this browser already. */
  stored: boolean;
  home: StudioBackend['home'];
  /** The visitor has a session: an account to go on in, and none to create. */
  signedIn?: boolean;
  /** Changes the language of the interface. Null: the page around does. */
  setLocale: ((locale: UiLocale, changed: boolean) => void) | null;
  starts?: Omit<NonNullable<StudioBackend['starts']>, 'again' | 'current'>;
  /** The visitor wants to begin again. The work is not kept any more. */
  onAgain?: (work: Work) => void;
  /** Said as soon as the studio is there. */
  greeting?: (studio: StudioValue) => Omit<Notice, 'id'>;
  /** Pictures of the 3D in the site as it began, by scene. They are shown until the 3D runs. */
  stills?: Record<string, Stills>;
  embed?: Embedding;
  onReady?: (handle: DemoHandle) => void;
}

/** The limit of an upload, where nobody says otherwise (UPLOAD_MAX_BYTES in server/config.ts). */
const MAX_FILE = 50 * 1024 * 1024;
const NONE: never[] = [];

/**
 * The studio without an account and without a server. It is the studio of the product: only what
 * lies behind it (demo-backend.ts) is different.
 */
export function LocalStudio(props: LocalStudioProps) {
  const { work, embed, stills } = props;
  const t = useT();
  const labels = useLabels();
  /** What happens is the visitor's doing. A page of its own does nothing by itself. */
  const own = useRef(!embed);
  // The language can change while the studio stays
  const live = useRef({ props, t, labels });
  useEffect(() => {
    live.current = { props, t, labels };
  });
  const [{ backend, keeper, initial }] = useState(() => {
    const keeper = new Keeper(work, {
      store: keptWorks,
      stored: props.stored,
      own: () => own.current,
      found: (more) => files.take(more),
    });
    const editor = new LocalEditor(work.log, words(live), keeper);
    const files = new LocalFiles(work.files, {
      max: MAX_FILE,
      problem: (e) => live.current.t(`errors.${e.code}`, e.params),
      keep: keeper.addFile,
    });
    const again = async (store: EditorStore) => {
      await store.flush();
      // If it stays, the new one is still the newest
      await keeper.forget().catch(() => {});
      live.current.props.onAgain?.(work);
    };
    const { setLocale } = props;
    const backend = new DemoBackend(editor, files, keeper, {
      home: props.home,
      setLocale: setLocale && ((l) => setLocale(l, keeper.changed)),
      starts: props.starts && { ...props.starts, current: work.template, again },
    });
    return { backend, keeper, initial: editor.start };
  });
  useGone(() => backend.files.close());

  const [began] = useState(() => work.log[0]!.document);
  const picture = useCallback(
    (scene: { id: string }) => {
      const first = began.pages.find((p) => p.scene?.id === scene.id)?.scene;
      // A picture of what the scene no longer is would jump when the 3D takes over
      return first && deepEqual(first, scene) ? (stills?.[scene.id] ?? null) : null;
    },
    [began, stills],
  );
  const studio = (
    <StudioProvider
      backend={backend}
      canEdit
      ai={props.ai}
      canManageBrand
      initial={initial}
      startLang={work.lang}
      startPanel="layers"
      illustrativeAssetIds={NONE}
      extensions={NONE}
      stills={stills && picture}
      embed={embed}
    >
      <Shell />
      <AccountOffer keeper={keeper} signedIn={props.signedIn} />
      <Around keeper={keeper} own={own} greeting={props.greeting} />
      <Handle keeper={keeper} onReady={props.onReady} />
    </StudioProvider>
  );
  // One element in both cases. The dialog lies beside the studio, and a page that styles the content
  // of its frame would style that, too
  if (embed) return <div className="vx-embed">{studio}</div>;
  return <main className="vx-window">{studio}</main>;
}

const words = (
  live: RefObject<{ t: Translate; labels: ReturnType<typeof useLabels> }>,
): RevisionWords => ({
  changes: (list) => list.map(live.current.labels.change).join(live.current.t('demo.revision.and')),
  undo: (number) => live.current.t('demo.revision.undo', { number }),
  restore: (number) => live.current.t('demo.revision.restore', { number }),
  error: (code) =>
    live.current.t(code === 'not_undoable' ? 'demo.revision.notUndoable' : `errors.${code}`),
});

/** What the studio of the product has no need for. */
function Around({
  keeper,
  own,
  greeting,
}: {
  keeper: Keeper;
  own: RefObject<boolean>;
  greeting: LocalStudioProps['greeting'];
}) {
  const t = useT();
  const s = useStudio();
  const { root, say, store, canvas } = s;

  useEffect(() => {
    const el = root.current;
    if (!el || own.current) return;
    const events = ['pointerdown', 'keydown', 'drop'];
    const stop = () => events.forEach((type) => el.removeEventListener(type, mark, true));
    const mark = (e: Event) => {
      if (!e.isTrusted) return;
      own.current = true;
      stop();
    };
    events.forEach((type) => el.addEventListener(type, mark, true));
    return stop;
  }, [root, own]);

  const first = useRef(greeting && (() => say(greeting(s))));
  useEffect(() => first.current?.(), []);

  // A phone may close the page in the background without another word
  useEffect(() => {
    const hide = () => {
      if (document.visibilityState !== 'hidden') return;
      canvas.current?.saveText();
      store.finish();
    };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, [store, canvas]);

  useEffect(() => {
    let told = false;
    return keeper.subscribe(() => {
      if (keeper.get() !== 'failed' || told) return;
      told = true;
      say({ tone: 'error', text: t('demo.save.lost') });
    });
  }, [keeper, say, t]);
  return null;
}
