/** Pictures of the 3D (T-115): which are missing, who may add them, and where visitors see them. */
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  createSection,
  localizeDocument,
  sourceHash,
  translatableFields,
  type EditOp,
} from '@mirai/site-schema';
import { and, eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createOwner, PNG_1x1 } from '../../../test/factories';
import { testDb } from '../../../test/db';
import { inAnotherTransaction } from '../../../test/parallel';
import { STILL_KINDS } from '@/site-renderer/scene/stills';
import { TEMPLATE_KEYS } from '@/templates';
import { templateStill } from '@/templates/stills';
import { organizations, sceneStills, sitePublications } from '../db/schema';
import { allowAuditPurge, withSystem } from '../db/tenant';
import { JobWorker } from '../jobs/worker';
import { resetServeCacheForTests, serveSite } from '../publish/serve';
import { getStorage } from '../storage';
import { replaceAsset, uploadAsset } from './assets';
import type { OrgContext } from './context';
import { orgObjectKeys } from './lifecycle';
import { requestPublish } from './publications';
import { createPublishHandler } from './publish-build';
import { createShare, findShare, readSharedStill, sharedStills } from './shares';
import { applyEdit, createSite, getDraft, listSiteCards } from './sites';
import {
  draftStills,
  findStills,
  missingStills,
  readStill,
  saveStill,
  stillsOf,
  type StillOrder,
} from './stills';

const { db, close } = testDb();
afterAll(close);

let ctx: OrgContext;
let siteId: string;

beforeEach(async () => {
  ({ ctx } = await createOwner(db));
  siteId = (await createSite(ctx, { name: 'Lamp', template: 'launch', lang: 'en' })).site.id;
});

const as = (role: OrgContext['role']): OrgContext => ({ ...ctx, role });

async function edit(ops: EditOp[], on = siteId) {
  const { revision } = await getDraft(ctx, on);
  return applyEdit(ctx, on, { baseRevisionId: revision.id, ops });
}
const home = async () => (await getDraft(ctx, siteId)).document.pages[0]!;
/** A change that the pictures show */
async function turn(azimuth: number) {
  const page = await home();
  const scene = { ...page.scene!, camera: { ...page.scene!.camera, azimuth } };
  return edit([{ op: 'set_scene', pageId: page.id, scene }]);
}

/** What a browser would draw */
const picture = ({ frame }: Pick<StillOrder, 'frame'>, color = '#c33') =>
  sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><circle cx="4" cy="4" r="3" fill="${color}"/></svg>`,
    ),
  )
    .resize(frame.width, frame.height, { fit: 'fill' })
    .webp({ effort: 0 })
    .toBuffer();
const save = async (by: OrgContext, order: StillOrder, color?: string) =>
  saveStill(by, siteId, order, await picture(order, color));

const rows = () =>
  withSystem(db, (tx) => tx.select().from(sceneStills).where(eq(sceneStills.siteId, siteId)));
const stored = async (key: string) => (await getStorage().head(key)) !== null;

describe('pictures of a new site', () => {
  it('are those of its template, so nothing is left to draw', async () => {
    expect(await missingStills(ctx, siteId)).toEqual([]);
    const [card] = await listSiteCards(ctx);
    expect(card).toMatchObject({ stillsCurrent: true });
    const { url } = card!.stills.get((await home()).scene!.id)!.wide!;
    const file = await readStill(ctx, siteId, url.split('/').pop()!);
    const shipped = await readFile(path.join('public', templateStill('launch', 'wide').url));
    expect((await file.read()).equals(shipped)).toBe(true);
    expect(file.contentType).toBe('image/webp');
  });

  it('are in the preview of the draft as well', async () => {
    const draft = await getDraft(ctx, siteId);
    const shown = await draftStills(ctx, siteId, draft.document);
    const { wide, phone } = shown.get((await home()).scene!.id)!;
    for (const still of [wide!, phone!]) {
      const file = await readStill(ctx, siteId, still.url.split('/').pop()!);
      const { width, height } = await sharp(await file.read()).metadata();
      expect({ width, height }).toEqual({ width: still.width, height: still.height });
    }
  });

  it('fit every template', async () => {
    for (const template of TEMPLATE_KEYS) {
      const { ctx: owner } = await createOwner(db);
      const { site } = await createSite(owner, { name: 'Acme', template, lang: 'ko' });
      expect(await missingStills(owner, site.id), template).toEqual([]);
    }
  });

  it('are not needed without a 3D', async () => {
    const { ctx: owner } = await createOwner(db);
    const { site } = await createSite(owner, { name: 'Plain' });
    expect(await missingStills(owner, site.id)).toEqual([]);
    expect(await listSiteCards(owner)).toMatchObject([{ stillsCurrent: true }]);
  });
});

describe('drawing what is missing', () => {
  it('asks again only after a change that the pictures show', async () => {
    const page = await home();
    const hero = page.sections[0]!;
    await edit([
      {
        op: 'update_section',
        pageId: page.id,
        sectionId: hero.id,
        changes: { props: { heading: 'Other words' } },
      },
    ]);
    expect(await missingStills(ctx, siteId)).toEqual([]);
    await turn(70);
    const missing = await missingStills(ctx, siteId);
    expect(missing.map((o) => o.kind)).toEqual([...STILL_KINDS]);
    // An earlier picture stands in on the dashboard until then
    const [card] = await listSiteCards(ctx);
    expect(card!.stillsCurrent).toBe(false);
    expect(card!.stills.get(page.scene!.id)?.wide).toBeDefined();
    for (const order of missing) expect(await save(ctx, order)).toEqual({ saved: true });
    expect(await missingStills(ctx, siteId)).toEqual([]);
    expect(await listSiteCards(ctx)).toMatchObject([{ stillsCurrent: true }]);
  });

  it('finds the earlier picture again when a change is taken back', async () => {
    const before = (await home()).scene!.camera.azimuth!;
    await turn(70);
    expect(await missingStills(ctx, siteId)).toHaveLength(2);
    await turn(before);
    expect(await missingStills(ctx, siteId)).toEqual([]);
  });

  it('answers for a revision too', async () => {
    const { revision } = await getDraft(ctx, siteId);
    await turn(70);
    expect(await missingStills(ctx, siteId, revision.id)).toEqual([]);
    await expect(missingStills(ctx, siteId, randomUUID())).rejects.toMatchObject({ status: 404 });
    await expect(missingStills(ctx, siteId, 'x')).rejects.toMatchObject({ status: 404 });
  });

  it('keeps only pixels of what the browser sends', async () => {
    await turn(70);
    const [order] = await missingStills(ctx, siteId);
    const sent = await sharp(await picture(order!))
      .withExif({ IFD0: { Copyright: 'secret-marker' } })
      .webp()
      .toBuffer();
    expect(sent.includes('secret-marker')).toBe(true);
    await saveStill(ctx, siteId, order, sent);
    const row = (await rows()).find((r) => r.hash === order!.hash)!;
    const file = (await getStorage().get(row.storageKey))!.body;
    expect(file.includes('secret-marker')).toBe(false);
    expect(createHash('sha256').update(file).digest('hex')).toBe(row.sha256);
    expect(await sharp(file).metadata()).toMatchObject({ format: 'webp', width: row.width });
  });

  it('refuses pictures that nobody asked for', async () => {
    await turn(70);
    const [order] = await missingStills(ctx, siteId);
    const good = await picture(order!);
    const refused = (over: object, body = good) =>
      saveStill(ctx, siteId, { ...order!, ...over }, body).then(
        () => 'saved',
        (e: { status?: number; code?: string; name?: string }) => e.status ?? e.name,
      );
    // Another state of the scene
    expect(await refused({ hash: 'a'.repeat(64) })).toBe(409);
    expect(await refused({ hash: '../secret' })).toBe('ZodError');
    // Another size, nothing on it, no picture, half a picture
    const frame = { ...order!.frame, width: 640 };
    expect(await refused({}, await picture({ frame }))).toBe(400);
    const { width, height } = order!.frame;
    const blank = sharp({ create: { width, height, channels: 3, background: '#fff' } });
    expect(await refused({}, await blank.webp().toBuffer())).toBe(400);
    expect(await refused({}, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe(400);
    for (const whole of [good, await sharp(good).png({ compressionLevel: 1 }).toBuffer()])
      expect(await refused({}, whole.subarray(0, whole.length / 2))).toBe(400);
    expect(await missingStills(ctx, siteId)).toHaveLength(2);
  });

  it('is told from a drawing by its first bytes, because looking into one can take hours', async () => {
    await turn(65);
    const [order] = await missingStills(ctx, siteId);
    // Without a size of its own, it is as large as what it shows: a hundred thousand times the same shapes
    let shapes = `<g id="a0">${'<path d="M0 0h9v9z" opacity=".5"/>'.repeat(20)}</g>`;
    for (let i = 1; i <= 5; i++)
      shapes += `<g id="a${i}">${`<use href="#a${i - 1}"/>`.repeat(9)}</g>`;
    const drawing = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg">${shapes}</svg>`);
    const start = performance.now();
    await expect(saveStill(ctx, siteId, order, drawing)).rejects.toMatchObject({ status: 400 });
    expect(performance.now() - start).toBeLessThan(2_000);
  });

  it('leaves no file behind when the organization goes in the meantime', async () => {
    await turn(70);
    const [order] = await missingStills(ctx, siteId);
    const deletion = await inAnotherTransaction(db, async (tx) => {
      await allowAuditPurge(tx);
      await tx.delete(organizations).where(eq(organizations.id, ctx.orgId));
    });
    const put = vi.spyOn(getStorage(), 'put');
    const saving = save(ctx, order!).catch((err: unknown) => err);
    await deletion.blocksSomebody();
    await deletion.commit();
    expect(await saving).toMatchObject({ status: 404, code: 'not_found' });
    const [file] = put.mock.calls[0]!;
    put.mockRestore();
    expect(file).toContain(ctx.orgId);
    expect(await stored(file)).toBe(false);
  });

  it('keeps a few pictures per scene and deletes the files of the others', async () => {
    const files: string[] = [];
    for (const azimuth of [50, 60, 70, 80]) {
      await turn(azimuth);
      const [order] = await missingStills(ctx, siteId);
      // The last two look the same and share a file
      await save(ctx, order!, `#${azimuth > 60 ? 'aaaaaa' : azimuth + 'ff00'}`);
      files.push((await rows()).find((r) => r.hash === order!.hash)!.storageKey);
    }
    const left = (await rows()).filter((r) => r.kind === 'wide').map((r) => r.storageKey);
    expect(left.sort()).toEqual(files.slice(1).sort());
    expect(await Promise.all(files.map(stored))).toEqual([false, true, true, true]);
    await withSystem(db, async (tx) => {
      expect(await orgObjectKeys(tx, ctx.orgId)).toEqual(expect.arrayContaining(left));
    });
  });
});

describe('who may add a picture', () => {
  it('is everyone who edits or publishes', async () => {
    await turn(70);
    const [order] = await missingStills(ctx, siteId);
    for (const role of ['viewer', 'approver'] as const) {
      expect(await missingStills(as(role), siteId)).toEqual([]);
      await expect(save(as(role), order!)).rejects.toMatchObject({ status: 403 });
    }
    const closed = { ...ctx, readOnly: true };
    expect(await missingStills(closed, siteId)).toEqual([]);
    await expect(save(closed, order!)).rejects.toMatchObject({ status: 403 });
    for (const role of ['editor', 'publisher'] as const)
      expect(await missingStills(as(role), siteId), role).toHaveLength(2);
  });

  it('does not let visitors see what somebody without that right has drawn', async () => {
    await turn(70);
    const [order] = await missingStills(as('editor'), siteId);
    await save(as('editor'), order!, '#00f');
    const forVisitors = () =>
      withSystem(db, (tx) => findStills(tx, siteId, [order!], { trusted: true }));
    expect((await missingStills(as('editor'), siteId)).map((o) => o.kind)).toEqual(['phone']);
    expect((await forVisitors()).size).toBe(0);
    // Somebody who may publish draws it again, and it stays
    expect(await missingStills(as('publisher'), siteId)).toHaveLength(2);
    const [theirs] = (await rows()).filter((r) => r.hash === order!.hash);
    expect(await save(as('publisher'), order!, '#0f0')).toEqual({ saved: true });
    expect(await stored(theirs!.storageKey)).toBe(false);
    expect((await forVisitors()).size).toBe(1);
    expect(await save(as('editor'), order!, '#f00')).toEqual({ saved: false });
    const [kept, ...more] = (await rows()).filter((r) => r.hash === order!.hash);
    expect(more).toEqual([]);
    expect(kept!.trusted).toBe(true);
    expect(await stored(kept!.storageKey)).toBe(true);
  });

  it('is nobody from another organization', async () => {
    const { ctx: other } = await createOwner(db);
    await turn(70);
    const [order] = await missingStills(ctx, siteId);
    const id = (await rows())[0]!.id;
    const body = await picture(order!);
    for (const attempt of [
      () => missingStills(other, siteId),
      () => saveStill(other, siteId, order, body),
      () => readStill(other, siteId, id),
      () => readStill(ctx, randomUUID(), id),
      () => readStill(ctx, siteId, 'x'),
    ])
      await expect(attempt()).rejects.toMatchObject({ status: 404 });
  });
});

describe('scenes with files', () => {
  it('get a new picture when a file is replaced, and none while one is gone', async () => {
    const image = async (color: string) => ({
      bytes: await sharp({ create: { width: 8, height: 8, channels: 3, background: color } })
        .png()
        .toBuffer(),
      filename: 'label.png',
    });
    const { asset } = await uploadAsset(ctx, await image('#f00'), { rights: 'owned' });
    const page = await home();
    const card = {
      id: 'obj_card000001',
      source: { kind: 'catalog', key: 'card' },
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      image: { assetId: asset.id },
    };
    const objects = [card] as NonNullable<NonNullable<typeof page.scene>['objects']>;
    await edit([{ op: 'set_scene', pageId: page.id, scene: { ...page.scene!, objects } }]);
    const before = await missingStills(ctx, siteId);
    expect(before).toHaveLength(2);
    await replaceAsset(ctx, asset.id, await image('#00f'));
    const after = await missingStills(ctx, siteId);
    expect(after.map((o) => o.hash)).not.toEqual(before.map((o) => o.hash));
    const { document } = await getDraft(ctx, siteId);
    expect(stillsOf(document, new Map())).toEqual([]);
  });

  it('need none when the page has a chosen image', async () => {
    const { asset } = await uploadAsset(
      ctx,
      { bytes: PNG_1x1, filename: 'a.png' },
      { rights: 'owned' },
    );
    await turn(70);
    const page = await home();
    const scene = { ...page.scene!, fallbackImage: { assetId: asset.id } };
    await edit([{ op: 'set_scene', pageId: page.id, scene }]);
    expect(await missingStills(ctx, siteId)).toEqual([]);
  });
});

/** Japanese as a second language, whose 3D stands before a color of its own */
async function inJapanese(color: string, publish = true) {
  const { document } = await getDraft(ctx, siteId);
  const page = document.pages[0]!;
  const own = [
    ...translatableFields(document),
    { key: `scene:${page.id}.background.color`, value: page.scene!.background.color, own: color },
  ];
  const entries = Object.fromEntries(
    own.map((f) => [
      f.key,
      { v: 'own' in f ? f.own : f.value, s: 'approved' as const, h: sourceHash(f.value) },
    ]),
  );
  await edit([
    { op: 'update_meta', changes: { languages: [{ lang: 'ja', publish }] } },
    { op: 'set_translations', lang: 'ja', entries },
  ]);
}
const documentIn = async (lang: 'en' | 'ja') =>
  localizeDocument((await getDraft(ctx, siteId)).document, lang);

describe('a language with settings of its own for the 3D', () => {
  it('gets its own pictures, and the others keep theirs', async () => {
    const before = await rows();
    await inJapanese('#f4f1ea');
    const missing = await missingStills(ctx, siteId);
    expect(missing.map((o) => [o.kind, o.scene.background.color])).toEqual([
      ['wide', '#f4f1ea'],
      ['phone', '#f4f1ea'],
    ]);
    const id = (await home()).scene!.id;
    const shown = async (lang: 'en' | 'ja') => {
      const { wide, phone } =
        (await draftStills(ctx, siteId, await documentIn(lang))).get(id) ?? {};
      return [wide, phone].map((s) => s?.url.split('/').pop());
    };
    const theirs = await shown('en');
    expect([...theirs].sort()).toEqual(before.map((r) => r.id).sort());
    // Nothing is better than the picture of another look
    expect(await shown('ja')).toEqual([undefined, undefined]);
    for (const order of missing) await save(ctx, order);
    expect(await missingStills(ctx, siteId)).toEqual([]);
    expect(await shown('en')).toEqual(theirs);
    const own = await shown('ja');
    expect(own.filter((x) => x && !theirs.includes(x))).toHaveLength(2);
  });

  it('gets them behind a shared link too', async () => {
    await inJapanese('#f4f1ea');
    const { url } = await createShare(ctx, siteId, { label: 'Both', emails: ['a@example.com'] });
    const share = (await findShare(db, url.split('/').pop()!))!;
    const shown = async (lang: 'en' | 'ja') =>
      [...(await sharedStills(db, share, await documentIn(lang))).values()].flatMap((s) =>
        [s.wide, s.phone].map((still) => still!.url.split('/').pop()!),
      );
    const theirs = await shown('en');
    expect(theirs).toHaveLength(2);
    expect(await shown('ja')).toEqual([]);
    for (const order of await missingStills(ctx, siteId)) await save(ctx, order);
    const own = await shown('ja');
    expect(own.filter((id) => !theirs.includes(id))).toHaveLength(2);
    // The link hands out the pictures of every language that it shows
    for (const id of [...theirs, ...own])
      expect((await readSharedStill(db, share, id)).contentType).toBe('image/webp');
  });

  it('shares the pictures of the others where it looks the same', async () => {
    const { color } = (await home()).scene!.background;
    await inJapanese(color);
    expect(await missingStills(ctx, siteId)).toEqual([]);
  });

  it('is drawn before it goes public, after those that are public', async () => {
    await inJapanese('#f4f1ea', false);
    await turn(70);
    const colors = (await missingStills(ctx, siteId)).map((o) => o.scene.background.color);
    const { color } = (await home()).scene!.background;
    expect(colors).toEqual([color, color, '#f4f1ea', '#f4f1ea']);
  });

  it('never stands in for the first language on the dashboard', async () => {
    const scene = (await home()).scene!.id;
    const card = async () => (await listSiteCards(ctx))[0]!;
    const url = (await card()).stills.get(scene)!.wide!.url;
    await inJapanese('#f4f1ea');
    for (const order of await missingStills(ctx, siteId)) await save(ctx, order);
    expect(await card()).toMatchObject({ stillsCurrent: true });
    await turn(70);
    // The newest picture is a Japanese one, and shows another look
    const { stillsCurrent, stills } = await card();
    expect([stillsCurrent, stills.get(scene)!.wide!.url]).toEqual([false, url]);
  });

  it('keeps a picture that it shares when the other language moves on', async () => {
    const page = await home();
    const paint = async (color: string) => {
      const scene = { ...(await home()).scene!, background: { color } };
      await edit([{ op: 'set_scene', pageId: page.id, scene }]);
      const [wide] = await missingStills(ctx, siteId);
      await save(ctx, wide!);
    };
    const shown = async () =>
      (await draftStills(ctx, siteId, await documentIn('ja'))).get(page.scene!.id)!.wide;
    await paint('#f4f1ea');
    // The same look, so the picture of the English scene does for both
    await inJapanese('#f4f1ea');
    const shared = await shown();
    expect(shared).toBeDefined();
    for (const color of ['#111111', '#222222', '#333333', '#444444']) await paint(color);
    expect(await shown()).toEqual(shared);
  });
});

describe('published pages', () => {
  const BASE = 'sites.localhost';
  async function publish() {
    const { revision, site } = await getDraft(ctx, siteId);
    const { publication } = await requestPublish(ctx, siteId, {
      requestId: `req_${randomUUID()}`,
      revisionId: revision.id,
    });
    const worker = new JobWorker({
      db,
      handlers: [createPublishHandler({})],
      leaseMs: 10_000,
      orgIds: [ctx.orgId],
    });
    await db.execute(sql`update jobs set run_at = now() where org_id = ${ctx.orgId}::uuid`);
    await worker.runOnce();
    const [pub] = await withSystem(db, (tx) =>
      tx
        .select()
        .from(sitePublications)
        .where(and(eq(sitePublications.id, publication.id))),
    );
    expect(pub).toMatchObject({ status: 'succeeded' });
    resetServeCacheForTests();
    const host = `${site.subdomain}.${BASE}`;
    const get = (at: string) =>
      serveSite(new Request(`http://${host}${at}`), host, at, {
        db,
        storage: getStorage(),
        cacheMs: 0,
        sitesBaseDomain: BASE,
        httpsOnly: false,
        now: Date.now,
      });
    return { html: await (await get('/')).text(), get };
  }
  const cardOf = (html: string) =>
    /<meta property="og:image" content="[^"]*?(\/_m\/a\/[0-9a-f]{64}\.jpg)"/.exec(html)?.[1];
  const shown = (html: string) => [
    ...new Set(html.match(/\/_m\/a\/[0-9a-f]{64}\.(?:webp|jpg)/g) ?? []),
  ];

  it('show the pictures until the 3D runs, and one when they are shared', async () => {
    const { html, get } = await publish();
    const own = await rows();
    const files = shown(html);
    for (const row of own) expect(files).toContain(`/_m/a/${row.sha256}.webp`);
    const res = await get(cardOf(html)!);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(await sharp(Buffer.from(await res.arrayBuffer())).metadata()).toMatchObject({
      width: 1200,
      height: 630,
    });
    for (const file of files) expect((await get(file)).status, file).toBe(200);
  });

  it('show each language the pictures of its own 3D, also when they are shared', async () => {
    await inJapanese('#f4f1ea');
    const pages = async () => {
      const { html, get } = await publish();
      return [html, await (await get('/ja')).text()];
    };
    const [en, ja] = await pages();
    const own = (await rows()).map((r) => `/_m/a/${r.sha256}.webp`);
    expect(shown(en!)).toEqual(expect.arrayContaining([...own, cardOf(en!)]));
    // None was drawn yet, and those of the English page show another background
    expect(ja).toContain('--site-bg:#f4f1ea');
    expect([shown(ja!), cardOf(ja!)]).toEqual([[], undefined]);

    for (const order of await missingStills(ctx, siteId)) await save(ctx, order);
    const [again, drawn] = await pages();
    expect(shown(again!)).toEqual(shown(en!));
    const theirs = shown(drawn!);
    expect(theirs).toHaveLength(3);
    expect(cardOf(drawn!)).toBeDefined();
    expect(theirs.filter((file) => shown(en!).includes(file))).toEqual([]);
  });

  it('do without pictures that visitors may not see, and without damaged ones', async () => {
    const [wide, phone] = [...(await rows())].sort((a, b) => (a.kind < b.kind ? 1 : -1));
    await withSystem(db, (tx) =>
      tx.update(sceneStills).set({ trusted: false }).where(eq(sceneStills.id, phone!.id)),
    );
    expect(shown((await publish()).html)).toContain(`/_m/a/${wide!.sha256}.webp`);
    await getStorage().put(wide!.storageKey, Buffer.from('broken'), 'image/webp');
    await edit([{ op: 'update_meta', changes: { name: 'Lamp 2' } }]);
    const { html } = await publish();
    expect(shown(html)).toEqual([]);
    expect(html).toContain('<h1');
  });

  it('have the sections of the site in front of the picture', async () => {
    const page = await home();
    await edit([{ op: 'add_section', pageId: page.id, section: createSection('text', 'en') }]);
    expect((await publish()).html).toMatch(/data-still[\s\S]*<h1/);
  });
});
