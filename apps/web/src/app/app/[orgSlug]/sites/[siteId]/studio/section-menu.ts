'use client';

import type { Section } from '@mirai/site-schema';
import { useT } from '@/i18n/client';
import { useActions } from './actions';
import { useDoc } from './context';
import type { MenuItem } from '@/components/Popover';

/** What can be done to a section as a whole. The same list in the layers, on the canvas and beside it. */
export function useSectionMenu(section: Section | undefined): MenuItem[] {
  const t = useT();
  const act = useActions();
  const { page } = useDoc();
  if (!section) return [];
  const { id } = section;
  const index = page.sections.findIndex((x) => x.id === id);
  return [
    { label: t('panels.layers.duplicate'), run: () => act.duplicateSection(id) },
    {
      label: t('panels.layers.up'),
      disabled: index === 0,
      run: () => act.moveSection(id, -1),
    },
    {
      label: t('panels.layers.down'),
      disabled: index === page.sections.length - 1,
      run: () => act.moveSection(id, 1),
    },
    'line',
    {
      label: t(act.isPhoneTop(section) ? 'panels.layers.phoneTopUndo' : 'panels.layers.phoneTopDo'),
      run: () => act.togglePhoneTop(id),
    },
    {
      label: t(
        section.layout?.mobile?.hidden ? 'panels.layers.phoneShow' : 'panels.layers.phoneHide',
      ),
      run: () => act.togglePhoneHidden(id),
    },
    'line',
    { label: t('common.delete'), danger: true, run: () => act.removeSection(id) },
  ];
}
