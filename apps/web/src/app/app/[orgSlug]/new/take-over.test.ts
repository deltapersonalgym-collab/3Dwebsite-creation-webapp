import { applyOps, SiteDocument, type EditOp } from '@mirai/site-schema';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api-client';
import { mapStrings } from '@/lib/map-strings';
import { homeDocument } from '@/marketing/home-document';
import { buildTemplate, TEMPLATE_KEYS } from '@/templates';
import { textsFor } from '@/server/texts';
import { UI_LOCALES } from '@/i18n/locales';
import type { LocalFile } from '../sites/[siteId]/studio/demo/local-files';
import { newWork, type Work } from '../sites/[siteId]/studio/demo/work';
import {
  FileRejected,
  fitLanguages,
  isNamed,
  latest,
  named,
  noteProgress,
  readProgress,
  takeOver,
  wasSent,
} from './take-over';

const file = (id: string): LocalFile => ({
  id,
  name: `${id.slice(0, 1)}.png`,
  kind: 'image',
  contentType: 'image/png',
  blob: new Blob([id], { type: 'image/png' }),
  width: 1,
  height: 1,
  details: null,
  addedAt: 1,
});
const A = 'aaaaaaaa-0000-4000-8000-000000000000';
const B = 'bbbbbbbb-0000-4000-8000-000000000000';
const C = 'cccccccc-0000-4000-8000-000000000000';

/** A work from the template with a phone, changed by these operations. */
function made(ops: (doc: SiteDocument) => EditOp[] = () => [], files: LocalFile[] = []): Work {
  const work = newWork({
    template: 'app',
    lang: 'ja',
    document: buildTemplate('app', { name: 'サイト名', lang: 'ja' }),
    summary: 'はじめ',
  });
  const [began] = work.log;
  const { document } = applyOps(began!.document, ops(began!.document));
  work.log.push({ ...began!, id: 'second', number: 2, document });
  work.files.push(...files);
  return work;
}
const heading = (text: string) => (doc: SiteDocument) => {
  const page = doc.pages[0]!;
  const hero = page.sections.find((s) => s.type === 'hero')!;
  return [
    {
      op: 'update_section',
      pageId: page.id,
      sectionId: hero.id,
      changes: { props: { heading: text } },
    } satisfies EditOp,
  ];
};
/** Puts pictures on the objects of the first page. */
const pictures =
  (...ids: string[]) =>
  (doc: SiteDocument): EditOp[] => {
    const page = doc.pages[0]!;
    const objects = page.scene!.objects!.map((o, i) =>
      ids[i] ? { ...o, image: { assetId: ids[i] } } : o,
    );
    return [{ op: 'update_scene', pageId: page.id, changes: { objects } }];
  };

describe('the name of a kept site', () => {
  it('goes into the texts of the template until somebody has named the site', () => {
    const work = made(heading('サイト名を決めるところ'));
    expect(isNamed(work)).toBe(false);
    const site = named(work, 'ヒカリ照明');
    const plain = buildTemplate('app', { name: 'ヒカリ照明', lang: 'ja' });
    expect(site.meta.name).toBe('ヒカリ照明');
    // What the visitor has written stays, whatever it contains
    expect(JSON.stringify(site)).toContain('サイト名を決めるところ');
    const words = (doc: SiteDocument) => {
      const all: string[] = [];
      mapStrings(doc, (text) => (text.includes('ヒカリ照明') && all.push(text), text));
      return all;
    };
    expect(words(site)).toEqual(words(plain));
  });

  it('stays what the visitor has made it', () => {
    const work = made(() => [{ op: 'update_meta', changes: { name: 'あかり' } }]);
    expect(isNamed(work)).toBe(true);
    const site = named(work, 'あかり研究所');
    const { meta, ...rest } = latest(work);
    expect(site).toEqual({ meta: { ...meta, name: 'あかり研究所' }, ...rest });
  });

  it('is all that changes in the site of the landing page, where the solid is called voxigon as well', () => {
    for (const lang of UI_LOCALES) {
      const document = homeDocument(lang);
      const site = named(newWork({ template: null, lang, document, summary: '' }), 'ヒカリ照明');
      expect(site).toEqual({ ...document, meta: { ...document.meta, name: 'ヒカリ照明' } });
      expect(SiteDocument.safeParse(site).success).toBe(true);
    }
  });

  it('is not a word that a template uses otherwise', () => {
    for (const lang of UI_LOCALES)
      for (const key of TEMPLATE_KEYS)
        expect(JSON.stringify(buildTemplate(key, { name: '#', lang }))).not.toContain(
          textsFor(lang).demo.siteName,
        );
  });
});

describe('the languages of a kept site', () => {
  it('are as many as the plan allows, and the others keep their texts', () => {
    const work = made(() => [
      {
        op: 'update_meta',
        changes: {
          languages: [
            { lang: 'en', publish: true },
            { lang: 'ko', publish: false },
          ],
        },
      },
      {
        op: 'set_translations',
        lang: 'ko',
        entries: { 'meta.name': { v: '히카리', s: 'draft', h: 'x' } },
      },
    ]);
    const site = latest(work);
    expect(fitLanguages(site, 3)).toEqual({ site, left: [] });
    const two = fitLanguages(site, 2);
    expect(two.left).toEqual(['ko']);
    expect(two.site.meta.languages).toEqual([{ lang: 'en', publish: true }]);
    const one = fitLanguages(site, 1);
    expect(one.left).toEqual(['en', 'ko']);
    expect(one.site.meta).not.toHaveProperty('languages');
    expect(one.site.translations).toEqual(site.translations);
  });
});

describe('taking a site into an organization', () => {
  afterEach(() => vi.unstubAllGlobals());
  /** The storage of a tab. It outlives the page */
  function tab() {
    const kept = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
      removeItem: (k: string) => void kept.delete(k),
    });
    return kept;
  }
  /** A server that names the files it gets `up-1`, `up-2` … and can refuse one. */
  function server(refuse?: (path: string, file?: File) => ApiError | undefined) {
    const calls: { path: string; file?: File; body?: Record<string, unknown> }[] = [];
    let count = 0;
    vi.stubGlobal('document', { documentElement: { lang: 'ja' } });
    vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
      const sent = init.body instanceof FormData ? (init.body.get('file') as File) : undefined;
      const no = refuse?.(path, sent);
      if (no)
        return Response.json(
          { error: { code: no.code, message: no.message, details: null } },
          { status: no.status },
        );
      calls.push({
        path,
        ...(sent ? { file: sent } : { body: JSON.parse(String(init.body)) }),
      });
      return Response.json(
        sent ? { asset: { id: `up-${++count}` } } : { site: { id: 'the-site' }, revisionId: 'r' },
      );
    });
    return calls;
  }
  const start = (work: Work, uploaded = new Map<string, string>()) => {
    const seen: string[] = [];
    const run = takeOver({
      orgId: 'org',
      work,
      site: named(work, 'ヒカリ照明'),
      uploaded,
      onFile: (n, all) => seen.push(`${n}/${all}`),
    });
    return { run, seen, uploaded };
  };

  it('uploads the files it uses, once each, and creates the site with them', async () => {
    const calls = server();
    const work = made(pictures(A, B, A), [file(A), file(B), file(C)]);
    const { run, seen } = start(work);
    expect(await run).toBe('the-site');
    expect(seen).toEqual(['1/2', '2/2']);
    expect(calls.map((c) => [c.path, c.file?.name])).toEqual([
      ['/api/v1/orgs/org/assets', 'a.png'],
      ['/api/v1/orgs/org/assets', 'b.png'],
      ['/api/v1/orgs/org/sites', undefined],
    ]);
    expect(await calls[0]!.file!.text()).toBe(A);
    const { name, template, document } = calls[2]!.body as {
      name: string;
      template: string;
      document: SiteDocument;
    };
    expect({ name, template }).toEqual({ name: 'ヒカリ照明', template: 'app' });
    const images = document.pages[0]!.scene!.objects!.map((o) => o.image?.assetId);
    expect(images.slice(0, 3)).toEqual(['up-1', 'up-2', 'up-1']);
    expect(document.meta.name).toBe('ヒカリ照明');
    expect(JSON.stringify(document)).not.toContain(A);
  });

  it('says which file was refused, and goes on from there the next time', async () => {
    const refusal = new ApiError(402, 'plan_limit', '容量を超えます', null);
    let full = true;
    const calls = server((_path, f) => (full && f?.name === 'b.png' ? refusal : undefined));
    const work = made(pictures(A, B), [file(A), file(B)]);
    const { run, uploaded } = start(work);
    const error = await run.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(FileRejected);
    expect(error).toMatchObject({ file: 'b.png', reason: { code: 'plan_limit' } });
    expect(calls.map((c) => c.path)).toEqual(['/api/v1/orgs/org/assets']);

    full = false;
    const again = start(work, uploaded);
    await again.run;
    expect(again.seen).toEqual(['1/1']);
    expect(calls.filter((c) => c.file).map((c) => c.file!.name)).toEqual(['a.png', 'b.png']);
  });

  it('sends the same request again after a lost answer, also from a page that was loaded again', async () => {
    tab();
    const calls = server();
    const answer = globalThis.fetch;
    let lost = 1;
    vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
      const response = await answer(path, init);
      if (path.endsWith('/sites') && lost-- > 0) throw new TypeError('connection reset');
      return response;
    });
    const work = made(pictures(A, B), [file(A), file(B)]);
    expect(wasSent('org', work)).toBe(false);
    await expect(start(work).run).rejects.toMatchObject({ code: 'network' });
    expect(wasSent('org', work)).toBe(true);
    expect(wasSent('other', work)).toBe(false);

    const { name, uploaded } = readProgress('org', work.id)!;
    expect(name).toBe('ヒカリ照明');
    expect(await start(work, uploaded).run).toBe('the-site');
    const sites = calls.filter((c) => c.body);
    expect(calls).toHaveLength(4);
    expect(sites).toHaveLength(2);
    expect(sites[1]!.body).toEqual(sites[0]!.body);
    expect(sites[0]!.body!.requestId).toMatch(/^[A-Za-z0-9_-]{8,100}$/);
  });

  it('asks for another site once somebody has gone on with the work', async () => {
    tab();
    const calls = server();
    const work = made(heading('明かりの会'));
    await start(work).run;
    work.log.push({ ...work.log.at(-1)!, id: 'third', number: 3 });
    await start(work).run;
    const [first, second] = calls.map((c) => c.body!.requestId);
    expect(second).not.toBe(first);
  });

  it('has noted what has arrived before it sends the next thing', async () => {
    tab();
    const work = made(pictures(A, B), [file(A), file(B)]);
    const noted: string[][] = [];
    server(() => void noted.push([...readProgress('org', work.id)!.uploaded.values()]));
    await start(work).run;
    expect(noted).toEqual([[], ['up-1'], ['up-1', 'up-2']]);
  });

  it('uploads the files again if one of them has been deleted there', async () => {
    tab();
    let gone = true;
    const missing = new ApiError(400, 'asset_missing', '素材がありません', null);
    server((path) => (gone && path.endsWith('/sites') ? missing : undefined));
    const work = made(pictures(A), [file(A)]);
    const { run, uploaded } = start(work);
    await expect(run).rejects.toMatchObject({ code: 'asset_missing' });
    expect(readProgress('org', work.id)).toEqual({ name: 'ヒカリ照明', uploaded: new Map() });
    gone = false;
    const again = start(work, uploaded);
    await again.run;
    expect(again.seen).toEqual(['1/1']);
  });

  it('remembers how far it came while the tab is open, for each organization', () => {
    const kept = tab();
    const progress = { name: 'ヒカリ', uploaded: new Map([[A, 'up-1']]) };
    expect(readProgress('org', 'work')).toBeNull();
    noteProgress('org', 'work', progress);
    expect(readProgress('org', 'work')).toEqual(progress);
    expect(readProgress('other', 'work')).toBeNull();
    noteProgress('org', 'work', null);
    expect(kept.size).toBe(0);
  });
});
