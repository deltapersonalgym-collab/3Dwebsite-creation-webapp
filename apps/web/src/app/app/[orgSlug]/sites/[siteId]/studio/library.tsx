'use client';

import type { AssetRef } from '@mirai/site-schema';
import { useCallback, useRef, useState, useSyncExternalStore, type DragEvent } from 'react';
import { Icon } from '@/components/Icon';
import { useFormat, useT } from '@/i18n/client';
import { apiFetch, ApiError } from '@/lib/api-client';
import { useStudio } from './context';
import { Popover } from './popover';

export type AssetKind = 'image' | 'model' | 'video' | 'document' | 'font';

export interface LibraryAsset {
  asset: { id: string; name: string; kind: AssetKind; currentVersion: number; rights: string };
  version: {
    version: number;
    size: number;
    contentType: string;
    width: number | null;
    height: number | null;
    details: { model?: { triangles: number; animations: string[] } } | null;
  };
}

interface LibraryState {
  assets: LibraryAsset[];
  status: 'loading' | 'ready' | 'failed';
  /** Files on their way to the server. */
  uploading: number;
}

/** The files of an organization. Every place that shows them reads this one list. */
class Library {
  private state: LibraryState = { assets: [], status: 'loading', uploading: 0 };
  private listeners = new Set<() => void>();
  private asked = false;
  constructor(private readonly api: string) {}

  readonly get = () => this.state;
  readonly subscribe = (l: () => void) => {
    this.listeners.add(l);
    if (!this.asked) void this.load();
    return () => void this.listeners.delete(l);
  };
  private set(patch: Partial<LibraryState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  async load(): Promise<void> {
    this.asked = true;
    try {
      const { assets } = await apiFetch<{ assets: LibraryAsset[] }>(this.api);
      this.set({ assets, status: 'ready' });
    } catch {
      this.asked = false;
      this.set({ status: 'failed' });
    }
  }

  async upload(file: File): Promise<LibraryAsset> {
    const form = new FormData();
    form.set('file', file);
    this.set({ uploading: this.state.uploading + 1 });
    try {
      const added = await apiFetch<LibraryAsset>(this.api, { form });
      this.set({ assets: [added, ...this.state.assets] });
      return added;
    } finally {
      this.set({ uploading: this.state.uploading - 1 });
    }
  }
}

const libraries = new Map<string, Library>();
function libraryOf(orgId: string): Library {
  let l = libraries.get(orgId);
  if (!l) libraries.set(orgId, (l = new Library(`/api/v1/orgs/${orgId}/assets`)));
  return l;
}

export function useLibrary(kind?: AssetKind) {
  const { orgId, say } = useStudio();
  const t = useT();
  const library = libraryOf(orgId);
  const state = useSyncExternalStore(library.subscribe, library.get, library.get);
  /** Adds files one after the other and says what went wrong. Returns what was added. */
  const upload = useCallback(
    async (files: Iterable<File>): Promise<LibraryAsset[]> => {
      const added: LibraryAsset[] = [];
      for (const file of files) {
        try {
          added.push(await library.upload(file));
        } catch (e) {
          const reason = e instanceof ApiError ? e.message : t('common.unexpectedError');
          say({
            tone: 'error',
            text: t('panels.assets.uploadFailed', { name: file.name, reason }),
          });
        }
      }
      return added;
    },
    [library, say, t],
  );
  return {
    ...state,
    assets: kind ? state.assets.filter((a) => a.asset.kind === kind) : state.assets,
    upload,
    reload: () => void library.load(),
  };
}

export const fileUrl = (orgId: string, ref: AssetRef, thumb = false) => {
  const q = [ref.version && `v=${ref.version}`, thumb && 'thumb=1'].filter(Boolean).join('&');
  return `/api/v1/orgs/${orgId}/assets/${ref.assetId}/file${q ? `?${q}` : ''}`;
};

/** Which files the browser offers for a kind. The server decides by the content. */
export const ACCEPT: Partial<Record<AssetKind, string>> = {
  image: 'image/png,image/jpeg,image/webp,image/avif,image/gif,image/svg+xml',
  model: '.glb,model/gltf-binary',
};

export function AssetThumb({ item }: { item: LibraryAsset }) {
  const { orgId } = useStudio();
  const { asset } = item;
  if (asset.kind !== 'image')
    return (
      <span className="vx-thumb" data-kind={asset.kind}>
        <Icon name={asset.kind === 'model' ? 'cube' : 'pages'} size={22} />
      </span>
    );
  return (
    <span className="vx-thumb" data-kind="image">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={fileUrl(orgId, { assetId: asset.id, version: asset.currentVersion }, true)}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
      />
    </span>
  );
}

/** Drop files anywhere on an element. */
export function useDrop(onFiles: (files: File[]) => void, disabled = false) {
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  const has = (e: DragEvent) => !disabled && e.dataTransfer.types.includes('Files');
  return {
    over,
    drop: {
      onDragEnter: (e: DragEvent) => {
        if (!has(e)) return;
        e.preventDefault();
        depth.current++;
        setOver(true);
      },
      onDragOver: (e: DragEvent) => {
        if (has(e)) e.preventDefault();
      },
      onDragLeave: (e: DragEvent) => {
        if (has(e) && --depth.current <= 0) {
          depth.current = 0;
          setOver(false);
        }
      },
      onDrop: (e: DragEvent) => {
        if (!has(e)) return;
        e.preventDefault();
        depth.current = 0;
        setOver(false);
        onFiles([...e.dataTransfer.files]);
      },
    },
  };
}

export function UploadButton({
  accept,
  onFiles,
  busy,
  className = 'vx-btn',
}: {
  accept?: string;
  onFiles: (files: File[]) => void;
  busy: boolean;
  className?: string;
}) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        className={className}
        disabled={busy}
        onClick={() => input.current?.click()}
      >
        <Icon name="publish" size={16} />
        {busy ? t('panels.assets.uploading') : t('panels.assets.upload')}
      </button>
      <input
        ref={input}
        type="file"
        hidden
        multiple
        accept={accept}
        aria-label={t('panels.assets.upload')}
        onChange={(e) => {
          onFiles([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
    </>
  );
}

/** The files as a grid, with a search field once there are enough to need one. */
export function AssetGrid({
  kind,
  current,
  onPick,
  onAdded,
  note,
}: {
  kind?: AssetKind;
  current?: string;
  onPick: (item: LibraryAsset) => void;
  /** What a click does. Shown once there is something to click */
  note?: string;
  /** After an upload. By default the first new file is picked. */
  onAdded?: (items: LibraryAsset[]) => void;
}) {
  const t = useT();
  const { canEdit } = useStudio();
  const { assets, status, uploading, upload, reload } = useLibrary(kind);
  const [find, setFind] = useState('');
  const add = async (files: File[]) => {
    const added = (await upload(files)).filter((a) => !kind || a.asset.kind === kind);
    if (onAdded) onAdded(added);
    else if (added[0]) onPick(added[0]);
  };
  const { over, drop } = useDrop((f) => void add(f), !canEdit);
  const q = find.normalize('NFKC').trim().toLowerCase();
  const shown = q
    ? assets.filter((a) => a.asset.name.normalize('NFKC').toLowerCase().includes(q))
    : assets;
  const empty = status === 'ready' && assets.length === 0;
  return (
    <div className="vx-library" data-over={over || undefined} {...drop}>
      <div className="vx-library__bar">
        {assets.length > 8 && (
          <label className="vx-search">
            <Icon name="search" size={14} />
            <input
              type="search"
              value={find}
              placeholder={t('panels.assets.search')}
              aria-label={t('panels.assets.search')}
              onChange={(e) => setFind(e.target.value)}
            />
          </label>
        )}
        {canEdit && !empty && (
          <UploadButton
            accept={kind && ACCEPT[kind]}
            busy={uploading > 0}
            onFiles={(f) => void add(f)}
          />
        )}
      </div>
      {status === 'failed' && (
        <div className="vx-empty" role="alert">
          <p>{t('panels.assets.loadFailed')}</p>
          <button type="button" className="vx-btn" onClick={reload}>
            {t('common.retry')}
          </button>
        </div>
      )}
      {status === 'loading' && (
        <ul className="vx-grid" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <li key={i}>
              <span className="vx-thumb vx-thumb--wait" />
            </li>
          ))}
        </ul>
      )}
      {empty && (
        <div className="vx-empty">
          <p>{t(kind === 'model' ? 'panels.assets.emptyModel' : 'panels.assets.emptyImage')}</p>
          {canEdit && (
            <UploadButton
              accept={kind && ACCEPT[kind]}
              busy={uploading > 0}
              onFiles={(f) => void add(f)}
            />
          )}
        </div>
      )}
      {q && shown.length === 0 && (
        <p className="vx-note">{t('panels.assets.nothingFound', { query: find.trim() })}</p>
      )}
      {shown.length > 0 && (
        <ul className="vx-grid" aria-label={t('panels.assets.list')}>
          {shown.map((a) => (
            <li key={a.asset.id}>
              <button
                type="button"
                className="vx-asset"
                aria-pressed={a.asset.id === current}
                title={a.asset.name}
                onClick={() => onPick(a)}
              >
                <AssetThumb item={a} />
                <span className="vx-asset__name" data-user-content="">
                  {a.asset.name}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {note && assets.length > 0 && <p className="vx-note">{note}</p>}
    </div>
  );
}

/** A file as a value: what is chosen, a click to change it, a cross to take it away. */
export function AssetField({
  label,
  kind,
  value,
  onChange,
  disabled,
  required,
}: {
  label: string;
  kind: 'image' | 'model';
  value: AssetRef | undefined;
  onChange: (v: AssetRef | undefined) => void;
  disabled?: boolean;
  /** Cannot be taken away, only exchanged. */
  required?: boolean;
}) {
  const t = useT();
  const format = useFormat();
  const { assets, status } = useLibrary(kind);
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const item = value && assets.find((a) => a.asset.id === value.assetId);
  const model = item?.version.details?.model;
  const name = !value
    ? t(kind === 'model' ? 'inspector.asset.chooseModel' : 'inspector.asset.chooseImage')
    : (item?.asset.name ??
      (status === 'loading' ? t('common.loading') : t('inspector.asset.missing')));
  return (
    <div className="vx-field" data-stacked="true">
      <span className="vx-field__name">
        <span>{label}</span>
      </span>
      <div className="vx-assetfield" data-empty={!value || undefined}>
        <button
          ref={button}
          type="button"
          className="vx-assetfield__pick"
          disabled={disabled}
          aria-expanded={open}
          aria-label={`${label}: ${name}`}
          onClick={() => setOpen((v) => !v)}
        >
          {item ? (
            <AssetThumb item={item} />
          ) : (
            <span className="vx-thumb">
              <Icon name={kind === 'model' ? 'cube' : 'image'} size={18} />
            </span>
          )}
          <span className="vx-assetfield__text">
            <span className="vx-asset__name">{name}</span>
            {item && (
              <small>
                {model
                  ? t('inspector.asset.modelInfo', {
                      size: format.number(item.version.size / 1024 / 1024, {
                        maximumFractionDigits: 1,
                      }),
                      triangles: format.number(model.triangles),
                    })
                  : item.version.width
                    ? `${item.version.width} × ${item.version.height}`
                    : ''}
              </small>
            )}
          </span>
        </button>
        {value && !required && (
          <button
            type="button"
            className="vx-iconbtn vx-iconbtn--s"
            aria-label={t('inspector.asset.remove', { label })}
            title={t('inspector.asset.remove', { label })}
            disabled={disabled}
            onClick={() => onChange(undefined)}
          >
            <Icon name="close" size={12} />
          </button>
        )}
      </div>
      {item && value && item.asset.currentVersion > 1 && (
        <label className="vx-check">
          <input
            type="checkbox"
            checked={value.version !== undefined}
            disabled={disabled}
            onChange={(e) =>
              onChange(
                e.target.checked
                  ? { assetId: value.assetId, version: item.asset.currentVersion }
                  : { assetId: value.assetId },
              )
            }
          />
          {t('inspector.asset.keepVersion', {
            version: value.version ?? item.asset.currentVersion,
          })}
        </label>
      )}
      {open && (
        <Popover anchor={button} onClose={close} side="left" label={label} className="vx-pop--wide">
          <AssetGrid
            kind={kind}
            current={value?.assetId}
            onPick={(a) => {
              setOpen(false);
              onChange({ assetId: a.asset.id });
            }}
          />
        </Popover>
      )}
    </div>
  );
}
