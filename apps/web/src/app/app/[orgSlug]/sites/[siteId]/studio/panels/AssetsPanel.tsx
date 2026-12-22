'use client';

import Link from 'next/link';
import { useT } from '@/i18n/client';
import { useLabels } from '@/i18n/labels';
import { useActions } from '../actions';
import { useDoc, useStudio } from '../context';
import { AssetGrid, type LibraryAsset } from '../library';
import { findSection } from '../model';

/**
 * The files of the organization. A click puts a file where it makes sense: into the selected section,
 * or into the 3D scene.
 */
export function AssetsPanel() {
  const t = useT();
  const labels = useLabels();
  const s = useStudio();
  const { source, page } = useDoc();
  const act = useActions();
  const sel = s.selection;
  const section =
    sel && 'sectionId' in sel ? findSection(source, sel.sectionId)?.section : undefined;
  const object =
    sel?.kind === 'object' ? page.scene?.objects?.find((o) => o.id === sel.objectId) : undefined;
  /** Where a picture would go now. */
  const place = object
    ? act.objectName(object)
    : section?.type === 'hero' || section?.type === 'gallery'
      ? labels.section(section)
      : null;

  const use = (item: LibraryAsset) => {
    const ref = { assetId: item.asset.id };
    if (item.asset.kind === 'model')
      return act.addObject(
        { kind: 'model', asset: ref },
        item.asset.name.replace(/\.(glb|gltf)$/i, ''),
      );
    if (item.asset.kind !== 'image' || !s.canEdit) return;
    if (object) return void act.changeObject(object.id, (o) => ({ ...o, image: ref }));
    if (section?.type === 'hero')
      return void s.commit([
        {
          op: 'update_section',
          pageId: page.id,
          sectionId: section.id,
          changes: { props: { media: ref } },
        },
      ]);
    if (section?.type === 'gallery') return void act.addImages(section.id, [item]);
    s.say({ tone: 'info', text: t('panels.assets.selectFirst') });
  };
  return (
    <div className="vx-assets">
      <AssetGrid
        onPick={use}
        onAdded={() => {}}
        note={
          !s.canEdit
            ? undefined
            : place
              ? t('panels.assets.useHere', { name: place })
              : t('panels.assets.use')
        }
      />
      <Link className="vx-link" href={`/app/${s.orgSlug}/assets`}>
        {t('panels.assets.manage')}
      </Link>
    </div>
  );
}
