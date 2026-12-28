import { applyOps, sourceHash, type EditOp } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { buildTemplate } from '@/templates';
import { looks } from './stills';

describe('when the pictures of the 3D are drawn again', () => {
  const doc = applyOps(buildTemplate('launch', { name: 'Hana' }), [
    { op: 'update_meta', changes: { languages: [{ lang: 'en', publish: true }] } },
  ]).document;
  const page = doc.pages[0]!;
  const after = (op: EditOp) => looks(applyOps(doc, [op]).document);

  it('is after a change that they show, in any language', () => {
    const { color } = page.scene!.background;
    expect(
      after({ op: 'update_scene', pageId: page.id, changes: { background: { color: '#123456' } } }),
    ).not.toBe(looks(doc));
    expect(
      after({
        op: 'set_translations',
        lang: 'en',
        entries: {
          [`scene:${page.id}.background.color`]: {
            v: '#123456',
            s: 'approved',
            h: sourceHash(color),
          },
        },
      }),
    ).not.toBe(looks(doc));
  });

  it('is not after other words', () => {
    const { id: sectionId } = page.sections[0]!;
    expect(
      after({
        op: 'update_section',
        pageId: page.id,
        sectionId,
        changes: { props: { heading: 'Other words' } },
      }),
    ).toBe(looks(doc));
  });
});
