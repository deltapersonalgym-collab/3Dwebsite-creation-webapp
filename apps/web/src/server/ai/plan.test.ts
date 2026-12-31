import { applyOps, createStarterDocument } from '@mirai/site-schema';
import { expect, it } from 'vitest';
import { compilePlan, type PlanPage, type SitePlan } from './plan';

const hotspotsFrom = (hotspots?: NonNullable<PlanPage['scene']>['hotspots']) => {
  const doc = createStarterDocument({ name: 'Hana' });
  const plan: Extract<SitePlan, { status: 'ok' }> = {
    status: 'ok',
    siteName: 'Hana',
    pages: [
      {
        key: 'home',
        title: 'Hana',
        slug: '',
        kind: 'home',
        scene: { preset: 'spatial_exhibit', subject: 'Hana', ...(hotspots && { hotspots }) },
        sections: [{ type: 'text', factKeys: [], props: { body: 'Hana' } }],
      },
    ],
  };
  return applyOps(doc, compilePlan(plan, doc).ops).document.pages[0]!.scene!.hotspots;
};

it('puts only the points of the plan into a room', () => {
  expect(hotspotsFrom([{ label: 'Hana', to: 'page:home' }])).toMatchObject([
    { label: 'Hana', target: { type: 'page' } },
  ]);
  // The ones that a new scene has lead nowhere
  expect(hotspotsFrom()).toEqual([]);
  expect(hotspotsFrom([])).toEqual([]);
});
