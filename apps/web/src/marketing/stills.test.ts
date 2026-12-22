import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { SiteDocument, validateDocument } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { UI_LOCALES } from '@/i18n/locales';
import { STILL_KINDS, stillFrames, stillSource } from '@/site-renderer/scene/stills';
import { HOME_OBJECT, HOME_SECTION, homeDocument } from './home-document';
import { HOME_STILLS, homeStill } from './stills';

describe.each(UI_LOCALES)('the page on the front page (%s)', (locale) => {
  const doc = homeDocument(locale);
  const page = doc.pages[0]!;

  it('is a valid site that the studio can open', () => {
    expect(SiteDocument.parse(doc)).toEqual(doc);
    expect(validateDocument(doc)).toMatchObject({ ok: true });
    expect(page.sections[0]!.id).toBe(HOME_SECTION);
    expect(page.scene!.objects![0]!.id).toBe(HOME_OBJECT);
  });

  it('has a current picture of its first view', () => {
    const at = { scene: page.scene!, sections: page.sections };
    for (const kind of STILL_KINDS) {
      const source = stillSource(at, doc.theme.colors, {}, kind);
      const hash = createHash('sha256').update(source).digest('hex').slice(0, 12);
      const { width, height } = stillFrames(at)[kind];
      expect(HOME_STILLS[kind], 'run `pnpm stills:build home`').toEqual([hash, width, height]);
      expect(existsSync(`public${homeStill(kind).url}`)).toBe(true);
    }
  });
});
