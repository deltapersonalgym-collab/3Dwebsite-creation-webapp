import { expect, type Page } from '@playwright/test';
import axe, { type AxeResults } from 'axe-core';

/** Nothing on the page keeps somebody out: axe finds no problem that it calls serious or critical. */
export async function expectAccessible(page: Page, { without = [] }: { without?: string[] } = {}) {
  // What is still fading in has less contrast than it will have
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.timeline === document.timeline && a.playState === 'running')
        .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
        .map((a) => a.finished.catch(() => {})),
    ),
  );
  await page.evaluate(axe.source);
  const found = await page.evaluate(async (without) => {
    const { axe } = window as unknown as { axe: { run(...args: unknown[]): Promise<AxeResults> } };
    const { violations } = await axe.run(
      { include: [['html']], exclude: without.map((s) => [s]) },
      { resultTypes: ['violations'] },
    );
    return violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map((v) => ({
        rule: v.id,
        at: v.nodes.slice(0, 4).map((n) => `${n.target.join(' ')}: ${n.failureSummary ?? ''}`),
      }));
  }, without);
  expect(found).toEqual([]);
}
