'use client';

import { memo } from 'react';
import { Icon } from '@/components/Icon';
import { useFormat, useT } from '@/i18n/client';
import { ApiError } from '@/lib/api-client';
import { fileUrl, formatOf, kindOf, SYMBOL, type Asset } from './asset';
import { Picture } from './Picture';
import { useReason, type Upload } from './uploads';

/** Trying again helps when the connection or the server failed, or after the plan got more room */
const worthRetrying = (e: unknown) =>
  !(e instanceof ApiError) || e.status === 0 || e.status === 402 || e.status >= 429;

/** Logos and other wide or tall pictures are shown whole, photos fill the frame */
const whole = (a: Asset) => {
  if (a.contentType === 'image/svg+xml') return true;
  const ratio = (a.width ?? 1) / (a.height ?? 1);
  return ratio > 2.4 || ratio < 0.42;
};

export const Tile = memo(function Tile({
  asset,
  api,
  selected,
  onSelect,
}: {
  asset: Asset;
  api: string;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const t = useT();
  const format = useFormat();
  return (
    <button
      type="button"
      className="media-tile"
      aria-pressed={selected}
      data-asset={asset.id}
      onClick={() => onSelect(asset.id)}
    >
      <span className="media-view" data-whole={whole(asset) || undefined}>
        {asset.kind === 'image' ? (
          <Picture
            type={asset.contentType}
            src={fileUrl(api, asset.id, asset.version, true)}
            loading="lazy"
            decoding="async"
            draggable={false}
          />
        ) : (
          <Icon name={SYMBOL[asset.kind]} size={28} strokeWidth={1.1} />
        )}
      </span>
      <span className="media-tile__name" title={asset.name}>
        {asset.name}
      </span>
      <span className="media-tile__facts">
        <span>{formatOf(asset.contentType)}</span>
        <span>
          {asset.width && asset.height
            ? `${asset.width} × ${asset.height}`
            : format.bytes(asset.size)}
        </span>
        {asset.rights === 'unknown' && (
          <span className="media-open" title={t('content.assets.rights.unknown')}>
            <Icon name="alert" size={14} />
            <span className="vx-visually-hidden">{t('content.assets.rights.unknown')}</span>
          </span>
        )}
      </span>
    </button>
  );
});

/** A file that is on its way, or that did not make it */
export function UploadTile({
  upload,
  onRetry,
  onRemove,
}: {
  upload: Upload;
  onRetry: () => void;
  onRemove: () => void;
}) {
  const t = useT();
  const reasonOf = useReason();
  const { file, state, sent, error } = upload;
  const failed = state === 'failed';
  return (
    <div className="media-tile" data-failed={failed || undefined}>
      <span className="media-view">
        <Icon name={failed ? 'alert' : SYMBOL[kindOf(file)]} size={28} strokeWidth={1.1} />
        {!failed && state !== 'waiting' && (
          <progress
            max={1}
            // Everything has arrived: how long the server needs is not known
            value={state === 'saving' ? undefined : sent}
            aria-label={file.name}
          />
        )}
        {state !== 'saving' && (
          <button
            type="button"
            className="adm-btn adm-btn--icon adm-btn--ghost"
            aria-label={t(failed ? 'content.assets.upload.dismiss' : 'content.assets.upload.stop', {
              name: file.name,
            })}
            onClick={onRemove}
          >
            <Icon name="close" size={14} />
          </button>
        )}
      </span>
      <span className="media-tile__name" title={file.name}>
        {file.name}
      </span>
      {failed ? (
        <>
          <span role="alert" className="media-tile__reason">
            {reasonOf(error)}
          </span>
          {worthRetrying(error) && (
            <button type="button" className="adm-link" onClick={onRetry}>
              {t('common.retry')}
            </button>
          )}
        </>
      ) : (
        <span className="media-tile__facts">
          {state === 'waiting' && t('content.assets.upload.waiting')}
          {state === 'sending' && `${Math.floor(sent * 100)}%`}
          {state === 'saving' && t('content.assets.upload.saving')}
        </span>
      )}
    </div>
  );
}
