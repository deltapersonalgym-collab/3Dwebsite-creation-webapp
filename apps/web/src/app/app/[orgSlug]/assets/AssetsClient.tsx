'use client';

import { useRouter } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from 'react';
import { Dialog, useConfirm } from '@/components/Dialog';
import { Icon } from '@/components/Icon';
import { Notice } from '@/components/Notice';
import { useUpgradePrompt } from '@/components/UpgradePrompt';
import { useEarlyText } from '@/components/useEarlyText';
import { useFormat, useLocale, useT } from '@/i18n/client';
import { apiFetch, ApiError } from '@/lib/api-client';
import { ACCEPT, KINDS, type Asset, type Kind } from './asset';
import { Describe } from './Describe';
import { DeleteText, Details } from './Details';
import { Tile, UploadTile } from './Tile';
import { pending, useUploads, type Upload } from './uploads';
import { useFileDrop } from './useFileDrop';

/** With fewer files than this, looking is faster than searching */
const SEARCH_FROM = 9;

interface Filter {
  find: string;
  kind: Kind | null;
  unconfirmed: boolean;
}
const EVERYTHING: Filter = { find: '', kind: null, unconfirmed: false };

const plain = (s: string) => s.normalize('NFKC').trim().toLowerCase();
const matches = (a: Asset, f: Filter) =>
  (!f.kind || a.kind === f.kind) &&
  (!f.unconfirmed || a.rights === 'unknown') &&
  plain(a.name).includes(plain(f.find));

type Changes = ReadonlyMap<string, Asset | null>;

/**
 * The library in its order: the files of this visit first, each where it was dropped, then what was there before. Of
 * every asset the latest state counts, whether it came with the page or with an answer since.
 */
function arrange(rows: Asset[], uploads: Upload[], changes: Changes): (Asset | Upload)[] {
  const latest = new Map(rows.map((a) => [a.id, a]));
  for (const a of [...uploads.flatMap((u) => u.asset ?? []), ...changes.values()])
    if (a && (latest.get(a.id)?.updatedAt ?? '') < a.updatedAt) latest.set(a.id, a);
  const added = uploads.filter((u) => !u.replaces);
  const first = new Set(added.map((u) => u.asset?.id));
  return [
    ...added.flatMap((u) => (u.asset ? (latest.get(u.asset.id) ?? []) : u)),
    ...rows.flatMap((a) => (first.has(a.id) ? [] : (latest.get(a.id) ?? []))),
  ].filter((x) => 'file' in x || changes.get(x.id) !== null);
}

/** Too narrow for the details to stand beside the files */
const NARROW = '(max-width: 900px)';
const onNarrow = (l: () => void) => {
  const mq = window.matchMedia(NARROW);
  mq.addEventListener('change', l);
  return () => mq.removeEventListener('change', l);
};

export function AssetsClient({
  orgId,
  orgSlug,
  canEdit,
  maxBytes,
  rows,
  cut,
  initial,
}: {
  orgId: string;
  orgSlug: string;
  canEdit: boolean;
  /** The largest file the server takes */
  maxBytes: number;
  rows: Asset[];
  /** There are older assets than these */
  cut: boolean;
  /** The asset that the address names */
  initial: string | null;
}) {
  const t = useT();
  const locale = useLocale();
  const format = useFormat();
  const router = useRouter();
  const api = `/api/v1/orgs/${orgId}/assets`;
  const { uploads, list } = useUploads(api);
  const upgrade = useUpgradePrompt(orgId);
  const confirm = useConfirm();
  const narrow = useSyncExternalStore(
    onNarrow,
    () => window.matchMedia(NARROW).matches,
    () => false,
  );

  const [changes, setChanges] = useState<Changes>(new Map());
  const [filter, setFilter] = useState(EVERYTHING);
  const [selected, setSelected] = useState(initial);
  const [added, setAdded] = useState<Asset[] | null>(null);
  const [describing, setDescribing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const grid = useRef<HTMLUListElement>(null);

  const items = useMemo(() => arrange(rows, list, changes), [rows, list, changes]);
  const assets = items.filter((x): x is Asset => !('file' in x));
  const open = assets.find((a) => a.id === selected);
  // What no longer fits the filter because it was just edited stays until the person goes on
  const shown = items.filter((x) => 'file' in x || matches(x, filter) || x.id === selected);
  const busy = list.filter((u) => !u.replaces && pending(u)).length;

  /** The page came from the server: what comes next, such as the way back, shall show the new state */
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const refresh = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => router.refresh(), 800);
  }, [router]);

  const change = useCallback(
    (id: string, next: Asset | null) => {
      setChanges((all) => new Map(all).set(id, next));
      refresh();
    },
    [refresh],
  );

  // ---- The selected file -------------------------------------------------
  const tile = (id: string | null) =>
    id ? grid.current?.querySelector<HTMLElement>(`[data-asset="${id}"]`) : null;
  /** The columns change when the details open or close. The file that was pressed must not get out of sight */
  const held = useRef<{ id: string; top: number } | null>(null);
  const select = useCallback((id: string | null, from = id) => {
    const el = from && grid.current?.querySelector(`[data-asset="${from}"]`);
    held.current = el ? { id: from, top: el.getBoundingClientRect().top } : null;
    setSelected(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('asset', id);
    else url.searchParams.delete('asset');
    window.history.replaceState(null, '', url);
  }, []);
  const beside = !!open && !narrow;
  useLayoutEffect(() => {
    const at = held.current;
    held.current = null;
    const now =
      at && grid.current?.querySelector(`[data-asset="${at.id}"]`)?.getBoundingClientRect();
    if (now && (now.top < 0 || now.bottom > window.innerHeight))
      window.scrollBy(0, now.top - at.top);
  }, [beside]);
  const panel = useRef<HTMLElement>(null);
  const press = useCallback(
    (id: string) => {
      select(id);
      // The details are further on in the page: whoever uses a keyboard goes there right away
      requestAnimationFrame(() => panel.current?.focus({ preventScroll: true }));
    },
    [select],
  );
  const closeDetails = () => {
    select(null, selected);
    tile(selected)?.focus({ preventScroll: true });
  };
  const narrowTo = (next: Partial<Filter>) => {
    const f = { ...filter, ...next };
    setFilter(f);
    if (open && !matches(open, f)) select(null);
  };
  const early = useEarlyText((find) => narrowTo({ find }));

  /** Arrows go through the files. With the details open, these follow */
  function onKeyDown(e: KeyboardEvent) {
    const el = e.target as HTMLElement;
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    if (el.closest('input, select, textarea, video, dialog')) return;
    if (e.key === 'Escape' && open) return closeDetails();
    const places = [...(grid.current?.children ?? [])];
    const columns = grid.current
      ? getComputedStyle(grid.current).gridTemplateColumns.split(' ').length
      : 1;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[e.key];
    const here = places.indexOf((el.closest('.media-grid > li') ?? tile(selected)?.parentElement)!);
    if (!step || here < 0) return;
    e.preventDefault();
    const next = places[here + step]?.querySelector<HTMLElement>('[data-asset]');
    if (!next) return;
    next.focus({ preventScroll: true });
    next.scrollIntoView({ block: 'nearest' });
    if (open) select(next.dataset.asset!);
  }

  // ---- Adding and taking away --------------------------------------------
  const { show } = upgrade;
  useEffect(() => uploads.watch(show), [uploads, show]);
  const refuse = (file: File) =>
    file.size > maxBytes
      ? new ApiError(
          413,
          'too_large',
          t('content.assets.upload.tooLarge', { size: format.bytes(maxBytes) }),
          null,
        )
      : null;
  const add = async (files: File[]) => {
    if (files.length === 0) return;
    setFilter(EVERYTHING);
    setAdded(null);
    const through = await uploads.add(files, { refuse });
    const done = through.flatMap((u) => u.asset ?? []);
    if (done.length > 0) setAdded(done);
    refresh();
  };
  const over = useFileDrop((files) => void add(files), canEdit);
  const replace = async (asset: Asset, file: File) => {
    await uploads.add([file], { refuse, replaces: asset.id });
    refresh();
  };
  const remove = async (asset: Asset, archived: Map<string, string>) => {
    const next = tile(asset.id)?.closest('li')?.nextElementSibling?.querySelector('button');
    const gone = await confirm.ask({
      title: t('content.assets.detail.deleteTitle', { name: asset.name }),
      text: (
        <>
          {archived.size > 0 && (
            <p>
              {t('content.assets.detail.deleteArchived', {
                sites: new Intl.ListFormat(locale).format(
                  [...archived.values()].map((name) => t('content.assets.detail.site', { name })),
                ),
              })}
            </p>
          )}
          <DeleteText kind={asset.kind} />
        </>
      ),
      action: t('common.delete'),
      danger: true,
      // Another site can use it by now. The request names those that the person has read about
      run: () =>
        apiFetch(`${api}/${asset.id}?archived=${[...archived.keys()].join()}`, {
          method: 'DELETE',
        }),
    });
    if (!gone) return;
    select(null);
    uploads.forget(asset.id);
    change(asset.id, null);
    next?.focus({ preventScroll: true });
  };

  const addButton = (
    <button
      type="button"
      className="adm-btn adm-btn--primary"
      onClick={() => input.current?.click()}
    >
      {t('content.assets.add')}
    </button>
  );
  const count = (kind: Kind) => assets.filter((a) => a.kind === kind).length;
  const kinds = KINDS.filter((k) => count(k) > 0 || k === filter.kind);
  const unconfirmed = assets.filter((a) => a.rights === 'unknown').length;
  const details = open && (
    <Details
      key={open.id}
      ref={panel}
      asset={open}
      api={api}
      orgSlug={orgSlug}
      canEdit={canEdit}
      upload={list.find((u) => u.replaces === open.id && u.state !== 'done')}
      onChange={(next) => change(open.id, next)}
      onReplace={(file) => void replace(open, file)}
      onDelete={(archived) => void remove(open, archived)}
      onClose={closeDetails}
    />
  );

  return (
    <main className="adm-main media" data-open={beside || undefined} onKeyDown={onKeyDown}>
      <div className="media-files">
        <div className="adm-pagehead">
          <h1 className="adm-h1">{t('content.assets.title')}</h1>
          <div className="media-head">
            <span role="status">
              {busy > 0 && t('content.assets.upload.progress', { count: busy })}
            </span>
            {canEdit && items.length > 0 && addButton}
          </div>
        </div>
        <input
          ref={input}
          type="file"
          multiple
          hidden
          accept={Object.values(ACCEPT).join(',')}
          aria-label={t('content.assets.add')}
          onChange={(e) => {
            void add([...(e.target.files ?? [])]);
            e.target.value = '';
          }}
        />
        {items.length === 0 ? (
          <div className="adm-empty">
            <p>{t('content.assets.empty')}</p>
            {canEdit && (
              <>
                <p>
                  {t('content.assets.formats', { size: format.bytes(maxBytes) })}{' '}
                  <span className="media-drag">{t('content.assets.drag')}</span>
                </p>
                {addButton}
              </>
            )}
          </div>
        ) : (
          <>
            <div className="media-bar">
              {(assets.length >= SEARCH_FROM || filter.find) && (
                <label className="media-search">
                  <Icon name="search" size={14} />
                  <input
                    ref={early}
                    type="search"
                    className="adm-input"
                    value={filter.find}
                    placeholder={t('content.assets.search')}
                    aria-label={t('content.assets.search')}
                    onChange={(e) => narrowTo({ find: e.target.value })}
                  />
                </label>
              )}
              {kinds.length > 1 && (
                <div className="adm-tabs" role="group" aria-label={t('content.assets.kinds')}>
                  {[null, ...kinds].map((k) => (
                    <button
                      key={k ?? 'all'}
                      type="button"
                      aria-pressed={filter.kind === k}
                      onClick={() => narrowTo({ kind: k })}
                    >
                      {t(k ? `content.assets.kind.${k}` : 'content.assets.all')}
                      <span className="adm-tabs__count">{k ? count(k) : assets.length}</span>
                    </button>
                  ))}
                </div>
              )}
              {(unconfirmed > 0 || filter.unconfirmed) && (
                <div className="adm-tabs">
                  <button
                    type="button"
                    aria-pressed={filter.unconfirmed}
                    onClick={() => narrowTo({ unconfirmed: !filter.unconfirmed })}
                  >
                    <span className="media-open">
                      <Icon name="alert" size={14} />
                    </span>
                    {t('content.assets.rights.unknown')}
                    <span className="adm-tabs__count">{unconfirmed}</span>
                  </button>
                </div>
              )}
            </div>
            {shown.length === 0 ? (
              <div className="media-none">
                <p>
                  {filter.find.trim()
                    ? t('content.assets.nothingFound', { query: filter.find.trim() })
                    : t('content.assets.nothingHere')}
                </p>
                <button type="button" className="adm-link" onClick={() => setFilter(EVERYTHING)}>
                  {t('content.assets.showAll')}
                </button>
              </div>
            ) : (
              <ul ref={grid} className="media-grid" aria-label={t('content.assets.list')}>
                {shown.map((x) =>
                  'file' in x ? (
                    <li key={`u${x.id}`}>
                      <UploadTile
                        upload={x}
                        onRetry={() => uploads.retry(x.id)}
                        onRemove={() => uploads.remove(x.id)}
                      />
                    </li>
                  ) : (
                    <li key={x.id}>
                      <Tile asset={x} api={api} selected={x.id === selected} onSelect={press} />
                    </li>
                  ),
                )}
              </ul>
            )}
            {cut && (
              <p className="media-none">{t('content.assets.newest', { count: rows.length })}</p>
            )}
          </>
        )}
      </div>
      {beside && details}
      {open && narrow && (
        <Dialog
          title={t('content.assets.detail.label')}
          titleClassName="vx-visually-hidden"
          className="media-sheet"
          onClose={closeDetails}
        >
          {details}
        </Dialog>
      )}
      {added && !busy && (
        <Notice kind="ok" onClose={() => setAdded(null)}>
          {t('content.assets.upload.done', { count: added.length })}{' '}
          <button type="button" className="adm-link" onClick={() => setDescribing(true)}>
            {t('content.assets.describe.open')}
          </button>
        </Notice>
      )}
      {added && describing && (
        <Describe
          api={api}
          assets={added}
          onChange={change}
          onClose={(done) => {
            setDescribing(false);
            if (done) setAdded(null);
          }}
        />
      )}
      {over && (
        <div className="media-drop" aria-hidden="true">
          {t('content.assets.drop')}
        </div>
      )}
      {confirm.element}
      {upgrade.element}
    </main>
  );
}
