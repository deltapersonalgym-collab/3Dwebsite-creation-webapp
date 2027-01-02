'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { useConfirm } from '@/components/Dialog';
import { Icon } from '@/components/Icon';
import { useData, Waiting } from '@/components/useData';
import { assetPlace } from '@/i18n/asset-places';
import { useFormat, useT } from '@/i18n/client';
import { apiFetch, ApiError } from '@/lib/api-client';
import {
  ACCEPT,
  factsOf,
  fileUrl,
  formatOf,
  SYMBOL,
  type Asset,
  type Facts,
  type Kind,
  type Rights,
} from './asset';
import { RIGHTS } from './Describe';
import { Picture } from './Picture';
import { pending, useReason, type Upload } from './uploads';

const ModelView = dynamic(() => import('./ModelView').then((m) => m.ModelView), { ssr: false });

interface Use {
  siteId: string;
  siteName: string;
  archived: boolean;
  pageTitle?: string;
  location: string;
  /** Heading of the form that sends the file */
  form?: string;
  version?: number;
  followsLatest: boolean;
}
interface Detail {
  usage: Use[];
  versions: {
    version: number;
    size: number;
    contentType: string;
    createdAt: string;
    /** A site or a form is fixed to it */
    held: boolean;
  }[];
}

/** One file: what it looks like, what is known about it, where it is used, and what can be done with it */
export function Details({
  ref,
  asset,
  api,
  orgSlug,
  canEdit,
  upload,
  onChange,
  onReplace,
  onDelete,
  onClose,
}: {
  ref: Ref<HTMLElement>;
  asset: Asset;
  api: string;
  orgSlug: string;
  canEdit: boolean;
  /** A new version on its way */
  upload: Upload | undefined;
  onChange: (next: Asset) => void;
  onReplace: (file: File) => void;
  /** @param archived The archived sites that use it, by ID with their names. No other site does */
  onDelete: (archived: Map<string, string>) => void;
  onClose: () => void;
}) {
  const t = useT();
  const reasonOf = useReason();
  const format = useFormat();
  const detail = useData<Detail>(`${api}/${asset.id}`);
  const confirm = useConfirm();
  const input = useRef<HTMLInputElement>(null);
  const { save, saved, error } = useSave(asset, api, onChange);
  const { reload } = detail;
  const version = useRef(asset.version);
  useEffect(() => {
    if (version.current === asset.version) return;
    version.current = asset.version;
    void reload().catch(() => undefined);
  }, [asset.version, reload]);

  const usage = detail.data?.usage ?? [];
  // An archived site cannot let go of a file, so it does not hold one either
  const holding = usage.filter((u) => !u.archived).length;
  const follow = usage.filter((u) => u.followsLatest).length;
  const earlier = detail.data?.versions.filter((v) => v.version !== asset.version) ?? [];
  const unused = earlier.filter((v) => !v.held).map((v) => v.version);
  /** The request names what the person has seen, so nothing goes that has only just become an earlier version */
  const deleteVersions = async (versions: number[], button: HTMLElement) => {
    const panel = button.closest('aside');
    const gone = await confirm.ask({
      title:
        versions.length > 1
          ? t('content.assets.detail.deleteUnusedTitle', { count: versions.length })
          : t('content.assets.detail.deleteVersionTitle', { version: versions[0]! }),
      text: <DeleteText kind={asset.kind} />,
      action: t('common.delete'),
      danger: true,
      run: async () =>
        detail.set(
          await apiFetch<Detail>(`${api}/${asset.id}/versions?v=${versions.join()}`, {
            method: 'DELETE',
          }),
        ),
    });
    // The button has gone with its version
    if (gone) panel?.focus({ preventScroll: true });
  };
  const sending = upload && pending(upload);
  const facts = [
    formatOf(asset.contentType),
    asset.width && asset.height && `${asset.width} × ${asset.height}`,
    format.bytes(asset.size),
    asset.model &&
      t('content.assets.detail.triangles', { count: format.number(asset.model.triangles) }),
    asset.model?.animations &&
      t('content.assets.detail.animations', { count: asset.model.animations }),
    asset.version > 1 && t('content.assets.detail.version', { version: asset.version }),
  ].filter((f) => f);

  return (
    <aside
      ref={ref}
      tabIndex={-1}
      className="media-detail"
      aria-label={t('content.assets.detail.label')}
    >
      <div className="media-detail__head">
        {canEdit ? (
          <AutoField
            label={t('content.assets.name')}
            value={asset.name}
            maxLength={120}
            title
            onSave={(name) => save({ name })}
          />
        ) : (
          <h2 className="adm-h2">{asset.name}</h2>
        )}
        <button
          type="button"
          className="adm-btn adm-btn--icon adm-btn--small adm-btn--ghost"
          aria-label={t('common.close')}
          data-autofocus=""
          onClick={onClose}
        >
          <Icon name="close" size={16} />
        </button>
      </div>
      <Preview asset={asset} api={api} />
      <p className="adm-meta">
        {facts.map((f) => (
          <span key={String(f)}>{f}</span>
        ))}
      </p>
      <div className="adm-actions">
        <a
          className="adm-btn adm-btn--small"
          href={fileUrl(api, asset.id, asset.version)}
          download={asset.name}
        >
          {t('content.assets.detail.download')}
        </a>
        {canEdit && (
          <>
            <button
              type="button"
              className="adm-btn adm-btn--small"
              disabled={sending}
              onClick={() => input.current?.click()}
            >
              {sending
                ? `${t('content.assets.detail.replacing')} ${Math.floor(upload.sent * 100)}%`
                : t('content.assets.detail.replace')}
            </button>
            <input
              ref={input}
              type="file"
              hidden
              accept={ACCEPT[asset.kind]}
              aria-label={t('content.assets.detail.replace')}
              onChange={(e) => {
                const [file] = e.target.files ?? [];
                if (file) onReplace(file);
                e.target.value = '';
              }}
            />
          </>
        )}
      </div>
      {upload?.state === 'failed' && (
        <div role="alert" className="adm-alert adm-alert--error">
          {reasonOf(upload.error)}
        </div>
      )}
      {canEdit && follow > 0 && (
        <p className="adm-sub">{t('content.assets.detail.replaceEffect', { count: follow })}</p>
      )}

      {canEdit ? (
        <div className="media-detail__part">
          <label className="adm-field">
            <span>{t('content.assets.rights.label')}</span>
            <select
              value={asset.rights}
              onChange={(e) => void save({ rights: e.target.value as Rights })}
            >
              {RIGHTS.map((r) => (
                <option key={r} value={r}>
                  {t(`content.assets.rights.${r}`)}
                </option>
              ))}
            </select>
            {(asset.rights === 'generic' || asset.rights === 'unknown') && (
              <small className="adm-sub">{t(`content.assets.rights.${asset.rights}Hint`)}</small>
            )}
          </label>
          <AutoField
            label={t('content.assets.source')}
            value={asset.source ?? ''}
            maxLength={500}
            placeholder={t('content.assets.sourcePlaceholder')}
            onSave={(source) => save({ source: source || null })}
          />
          <AutoField
            label={t('content.assets.credit')}
            value={asset.credit ?? ''}
            maxLength={200}
            onSave={(credit) => save({ credit: credit || null })}
          />
          <AutoField
            label={t('content.assets.usageTerms')}
            value={asset.usageTerms ?? ''}
            maxLength={2000}
            lines
            placeholder={t('content.assets.usageTermsPlaceholder')}
            onSave={(usageTerms) => save({ usageTerms: usageTerms || null })}
          />
          {error ? (
            <div role="alert" className="adm-alert adm-alert--error">
              {error}
            </div>
          ) : (
            <p role="status" className="media-detail__saved">
              {saved && t('content.assets.detail.saved')}
            </p>
          )}
        </div>
      ) : (
        <dl className="adm-rows media-detail__part">
          <Fact label={t('content.assets.rights.label')}>
            {t(`content.assets.rights.${asset.rights}`)}
          </Fact>
          <Fact label={t('content.assets.source')}>{asset.source}</Fact>
          <Fact label={t('content.assets.credit')}>{asset.credit}</Fact>
          <Fact label={t('content.assets.usageTerms')}>{asset.usageTerms}</Fact>
        </dl>
      )}

      <section className="media-detail__part">
        <h3 className="adm-h3">{t('content.assets.detail.usage')}</h3>
        {!detail.data ? (
          <Waiting on={[detail]} rows={1} />
        ) : usage.length === 0 ? (
          <p className="adm-sub">{t('content.assets.detail.notUsed')}</p>
        ) : (
          <Usage usage={usage} orgSlug={orgSlug} />
        )}
      </section>
      {earlier.length > 0 && (
        <section className="media-detail__part">
          <h3 className="adm-h3">{t('content.assets.detail.earlier')}</h3>
          <ul className="media-detail__list">
            {earlier.map((v) => (
              <li key={v.version}>
                <span>{t('content.assets.detail.version', { version: v.version })}</span>
                <span className="adm-meta">
                  <span>{format.dateTime(v.createdAt, { dateOnly: true })}</span>
                  <span>{format.bytes(v.size)}</span>
                  {v.held && <span>{t('content.assets.detail.versionInUse')}</span>}
                </span>
                <span className="adm-actions">
                  <a
                    className="adm-link"
                    href={fileUrl(api, asset.id, v.version)}
                    download={asset.name}
                    aria-label={t('content.assets.detail.downloadVersion', { version: v.version })}
                  >
                    {t('content.assets.detail.download')}
                  </a>
                  {canEdit && !v.held && (
                    <button
                      type="button"
                      className="adm-link"
                      aria-label={t('content.assets.detail.deleteVersion', { version: v.version })}
                      onClick={(e) => void deleteVersions([v.version], e.currentTarget)}
                    >
                      {t('common.delete')}
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
          {canEdit && unused.length > 1 && (
            <button
              type="button"
              className="adm-btn adm-btn--small adm-btn--danger adm-btn--ghost"
              onClick={(e) => void deleteVersions(unused, e.currentTarget)}
            >
              {t('content.assets.detail.deleteUnused')}
            </button>
          )}
        </section>
      )}
      {canEdit && detail.data && (
        <div className="media-detail__part">
          {holding > 0 ? (
            <p className="adm-sub">{t('content.assets.detail.inUse', { count: holding })}</p>
          ) : (
            <button
              type="button"
              className="adm-btn adm-btn--small adm-btn--danger adm-btn--ghost"
              onClick={() => onDelete(new Map(usage.map((u) => [u.siteId, u.siteName])))}
            >
              {t('common.delete')}
            </button>
          )}
        </div>
      )}
      {confirm.element}
    </aside>
  );
}

/** What a deletion means for those who see the file elsewhere */
export function DeleteText({ kind }: { kind: Kind }) {
  const t = useT();
  return (
    <>
      <p>{t('content.assets.detail.deleteText')}</p>
      {kind === 'document' && <p>{t('content.assets.detail.deleteDocument')}</p>}
    </>
  );
}

/** Saves each change at once, one after the other, and says so for a moment */
function useSave(asset: Asset, api: string, onChange: (next: Asset) => void) {
  const t = useT();
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(asset);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    latest.current = asset;
  });
  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(false), 2000);
    return () => clearTimeout(timer);
  }, [saved]);
  const save = (
    body: Partial<Pick<Asset, 'name' | 'rights' | 'source' | 'credit' | 'usageTerms'>>,
  ) => {
    const run = async () => {
      setSaved(false);
      try {
        const { asset: next } = await apiFetch<{ asset: Facts }>(`${api}/${asset.id}`, {
          method: 'PATCH',
          body,
        });
        latest.current = { ...latest.current, ...factsOf(next) };
        onChange(latest.current);
        setError(null);
        setSaved(true);
      } catch (e) {
        setError(e instanceof ApiError ? e.message : t('common.unexpectedError'));
      }
    };
    return (queue.current = queue.current.then(run));
  };
  return { save, saved, error };
}

/** A field that saves when the person leaves it, and also when the details close around it */
function AutoField({
  label,
  value,
  onSave,
  maxLength,
  placeholder,
  title,
  lines,
}: {
  label: string;
  value: string;
  onSave: (value: string) => Promise<unknown>;
  maxLength: number;
  placeholder?: string;
  /** The name of the file: it stands as the title and cannot be empty */
  title?: boolean;
  lines?: boolean;
}) {
  const id = useId();
  const [draft, setDraft] = useState(value);
  const commit = () => {
    const next = draft.trim();
    if (title && !next) return setDraft(value);
    if (next !== value) void onSave(next);
  };
  const leave = useRef(commit);
  useEffect(() => {
    leave.current = commit;
  });
  useEffect(() => () => leave.current(), []);
  const props = {
    id,
    value: draft,
    maxLength,
    placeholder,
    onChange: (e: { target: { value: string } }) => setDraft(e.target.value),
    onBlur: commit,
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter' && !lines) {
        e.preventDefault();
        commit();
      }
      if (e.key === 'Escape' && draft !== value) {
        // Takes back what was typed. The next one closes the details
        e.preventDefault();
        e.stopPropagation();
        setDraft(value);
      }
    },
  };
  if (title)
    return (
      <textarea
        {...props}
        rows={1}
        aria-label={label}
        className="adm-input adm-input--quiet media-detail__name"
      />
    );
  return (
    <div className="adm-field">
      <label htmlFor={id}>{label}</label>
      {lines ? <textarea {...props} /> : <input {...props} />}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  if (!children) return null;
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Preview({ asset, api }: { asset: Asset; api: string }) {
  const url = fileUrl(api, asset.id, asset.version);
  const thumb = `${url}&thumb=1`;
  return (
    <div className="media-view media-view--large" data-kind={asset.kind}>
      {asset.kind === 'image' ? (
        <Picture
          key={url}
          type={asset.contentType}
          src={thumb}
          // The small picture is 480 px at most. Screens with more pixels get the original
          srcSet={
            asset.width && asset.width > 480 && asset.contentType !== 'image/svg+xml'
              ? `${thumb} 480w, ${url} ${asset.width}w`
              : undefined
          }
          sizes="320px"
        />
      ) : asset.kind === 'video' ? (
        <video key={url} src={url} controls preload="metadata" />
      ) : (
        <>
          <Icon name={SYMBOL[asset.kind]} size={36} strokeWidth={1} />
          {asset.kind === 'model' && (
            <ModelView
              key={url}
              name={asset.name}
              id={asset.id}
              version={asset.version}
              url={url}
            />
          )}
        </>
      )}
    </div>
  );
}

function Usage({ usage, orgSlug }: { usage: Use[]; orgSlug: string }) {
  const t = useT();
  const sites = new Map<string, Use[]>();
  for (const u of usage) sites.set(u.siteId, [...(sites.get(u.siteId) ?? []), u]);
  return [...sites].map(([siteId, uses]) => (
    <div key={siteId} className="media-detail__site">
      <Link className="adm-link" href={`/app/${orgSlug}/sites/${siteId}`}>
        {uses[0]!.siteName}
      </Link>
      {uses[0]!.archived && (
        <span className="adm-badge">{t('content.assets.detail.archived')}</span>
      )}
      <ul className="media-detail__list">
        {uses.map((u, i) => (
          <li key={i}>
            <span className="adm-meta">
              {u.pageTitle && <span>{u.pageTitle}</span>}
              <span>{assetPlace(t, u.location)}</span>
              {u.form &&
                (u.archived ? (
                  <span>{u.form}</span>
                ) : (
                  // Its document is chosen there, not in the studio
                  <Link className="adm-link" href={`/app/${orgSlug}/sites/${siteId}/forms`}>
                    {u.form}
                  </Link>
                ))}
            </span>
            <span className="adm-meta">
              {u.version
                ? t('content.assets.detail.pinned', { version: u.version })
                : u.followsLatest && t('content.assets.detail.latest')}
            </span>
          </li>
        ))}
      </ul>
    </div>
  ));
}
