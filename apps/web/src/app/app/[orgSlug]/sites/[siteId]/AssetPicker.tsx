'use client';

import type { AssetRef } from '@mirai/site-schema';
import Link from 'next/link';
import { useEffect, useState } from 'react';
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
          <option value="">（なし）</option>
          {value && !selected && (
            <option value={value.assetId}>読み込み中または削除済みの素材</option>
          )}
          {assets.map((a) => (
            <option key={a.asset.id} value={a.asset.id}>
              {a.asset.name}（v{a.asset.currentVersion}）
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
            ? `v${value.version} に固定（差し替えても変わらない）`
            : '版を固定する（未固定なら差し替えると最新版を表示）'}
        </label>
      )}
      {model && (
        <span className="adm-muted" style={{ fontSize: 13 }}>
          {(selected.version.size / 1024 / 1024).toFixed(1)}MB・三角形{' '}
          {model.triangles.toLocaleString('ja-JP')}
          {model.animations.length > 0 && `・アニメーション：${model.animations.join('、')}`}
        </span>
      )}
      {assets.length === 0 && (
        <span className="adm-muted" style={{ fontSize: 13 }}>
          {kind === 'model' ? 'GLBファイル' : '画像'}がまだありません。
          <Link href={`/app/${orgSlug}/assets`}>素材を登録</Link>
        </span>
      )}
    </div>
  );
}
