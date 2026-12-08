'use client';

import type { AssetRef } from '@mirai/site-schema';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useT } from '@/i18n/client';
import { apiFetch } from '@/lib/api-client';

export interface AssetOption {
  asset: { id: string; name: string; kind: string; currentVersion: number; rights: string };
  version: {
    version: number;
    size: number;
    details: { model?: { triangles: number; animations: string[] } } | null;
  };
}

const cache = new Map<string, Promise<AssetOption[]>>();

/** 組織の素材一覧（種類別）。同じ画面で何度も取得しない */
export function useAssets(orgId: string, kind: 'image' | 'model' | 'document'): AssetOption[] {
  const [list, setList] = useState<AssetOption[]>([]);
  useEffect(() => {
    const key = `${orgId}:${kind}`;
    if (!cache.has(key))
      cache.set(
        key,
        apiFetch<{ assets: AssetOption[] }>(`/api/v1/orgs/${orgId}/assets?kind=${kind}`).then(
          (r) => r.assets,
          () => {
            cache.delete(key);
            return [];
          },
        ),
      );
    let alive = true;
    void cache.get(key)!.then((a) => alive && setList(a));
    return () => {
      alive = false;
    };
  }, [orgId, kind]);
  return list;
}

/** 素材を選ぶ。既定は「最新版に追従」。版を固定すると差し替えの影響を受けない */
export function AssetPicker({
  orgId,
  orgSlug,
  kind,
  label,
  value,
  onChange,
}: {
  orgId: string;
  orgSlug: string;
  kind: 'image' | 'model';
  label: string;
  value: AssetRef | undefined;
  onChange: (v: AssetRef | undefined) => void;
}) {
  const t = useT();
  const assets = useAssets(orgId, kind);
  const selected = assets.find((a) => a.asset.id === value?.assetId);
  const model = selected?.version.details?.model;
  return (
    <div className="adm-stack" style={{ gap: 4 }}>
      <label className="adm-field">
        <span>{label}</span>
        <select
          value={value?.assetId ?? ''}
          onChange={(e) => onChange(e.target.value ? { assetId: e.target.value } : undefined)}
        >
          <option value="">{t('editor.assets.none')}</option>
          {value && !selected && (
            <option value={value.assetId}>{t('editor.assets.missing')}</option>
          )}
          {assets.map((a) => (
            <option key={a.asset.id} value={a.asset.id}>
              {t('editor.assets.option', {
                name: a.asset.name,
                version: String(a.asset.currentVersion),
              })}
            </option>
          ))}
        </select>
      </label>
      {value && selected && (
        <label className="adm-row" style={{ fontSize: 13 }}>
          <input
            type="checkbox"
            checked={value.version !== undefined}
            onChange={(e) =>
              onChange(
                e.target.checked
                  ? { assetId: value.assetId, version: selected.asset.currentVersion }
                  : { assetId: value.assetId },
              )
            }
          />
          {value.version !== undefined
            ? t('editor.assets.pinned', { version: String(value.version) })
            : t('editor.assets.pin')}
        </label>
      )}
      {model && (
        <span className="adm-muted" style={{ fontSize: 13 }}>
          {t('editor.assets.modelInfo', {
            size: (selected.version.size / 1024 / 1024).toFixed(1),
            triangles: model.triangles,
          })}
          {model.animations.length > 0 &&
            t('editor.assets.animations', {
              names: model.animations.join(t('editor.assets.listSeparator')),
            })}
        </span>
      )}
      {assets.length === 0 && (
        <span className="adm-muted" style={{ fontSize: 13 }}>
          {kind === 'model' ? t('editor.assets.emptyModel') : t('editor.assets.emptyImage')}
          <Link href={`/app/${orgSlug}/assets`}>{t('editor.assets.register')}</Link>
        </span>
      )}
    </div>
  );
}
