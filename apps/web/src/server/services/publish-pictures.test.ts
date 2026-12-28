import { randomUUID } from 'node:crypto';
import { createScene, createSection, newId, type SiteDocument } from '@mirai/site-schema';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createOwner } from '../../../test/factories';
import { testDb } from '../../../test/db';
import { animation, hasNotes, noise, withNotes } from '../../../test/pictures';
import { sitePublications, type PublicationManifest } from '../db/schema';
import { withSystem } from '../db/tenant';
import { JobWorker } from '../jobs/worker';
import { resetServeCacheForTests, serveSite } from '../publish/serve';
import { getStorage, type ObjectStorage } from '../storage';
import { filesOfVersion } from '../storage/asset-files';
import { readAssetFile, uploadAsset } from './assets';
import { createPublishHandler } from './publish-build';
import { requestPublish } from './publications';
import { createShare, findShare, readSharedAsset } from './shares';
import { applyEdit, createSite, getDraft } from './sites';

const { db, close } = testDb();
let owner: Awaited<ReturnType<typeof createOwner>>;
beforeAll(async () => {
  owner = await createOwner(db, { orgName: '写真の試験' });
});
afterAll(close);
beforeEach(() => resetServeCacheForTests());

async function publish(siteId: string, storage?: ObjectStorage): Promise<PublicationManifest> {
  const { revision } = await getDraft(owner.ctx, siteId);
  const { publication } = await requestPublish(owner.ctx, siteId, {
    requestId: `req_${randomUUID()}`,
    revisionId: revision.id,
  });
  const handlers = [createPublishHandler(storage ? { storage: () => storage } : {})];
  await new JobWorker({ db, handlers, orgIds: [owner.ctx.orgId], leaseMs: 20_000 }).runOnce();
  const [row] = await withSystem(db, (tx) =>
    tx.select().from(sitePublications).where(eq(sitePublications.id, publication.id)),
  );
  expect(row).toMatchObject({ status: 'succeeded', error: null });
  return row!.manifest!;
}

async function edit(siteId: string, make: (doc: SiteDocument) => unknown[]) {
  const { revision, document } = await getDraft(owner.ctx, siteId);
  await applyEdit(owner.ctx, siteId, { baseRevisionId: revision.id, ops: make(document) });
}

const upload = async (filename: string, bytes: Buffer) =>
  (await uploadAsset(owner.ctx, { bytes, filename }, { rights: 'owned' })).version;

/** A site with a picture at every place that takes one */
async function siteWithPictures() {
  const { site } = await createSite(owner.ctx, { name: '写真館' });
  const files = {
    // Taken upright: the file lies on its side
    portrait: await upload(
      'IMG_0001.JPG',
      await withNotes(noise(900, 600).jpeg({ quality: 92 }), 6).toBuffer(),
    ),
    // Wider than any screen
    panorama: await upload('pano.jpg', await withNotes(noise(3600, 300).jpeg()).toBuffer()),
    logo: await upload('logo.png', await withNotes(noise(120, 40).png()).toBuffer()),
    ground: await upload('ground.webp', await withNotes(noise(700, 300).webp()).toBuffer()),
    drawing: await upload('drawing.avif', await withNotes(noise(64, 64).avif()).toBuffer()),
    dance: await upload('dance.webp', await withNotes(await animation('webp')).toBuffer()),
  };
  const ref = (key: keyof typeof files) => ({ assetId: files[key].assetId });
  await edit(site.id, (doc) => {
    const page = doc.pages[0]!;
    const gallery = createSection('gallery');
    if (gallery.type !== 'gallery') throw new Error('no gallery');
    gallery.style = { background: { kind: 'image', asset: ref('ground') } };
    gallery.props.images = (['panorama', 'drawing', 'dance'] as const).map((key) => ({
      id: newId('item'),
      asset: ref(key),
      alt: key,
    }));
    const scene = createScene('product_turntable', '額の写真');
    scene.objects = [
      {
        id: newId('object'),
        source: { kind: 'catalog', key: 'frame' },
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        image: ref('panorama'),
      },
    ];
    return [
      { op: 'update_theme', changes: { logo: ref('logo') } },
      {
        op: 'update_section',
        pageId: page.id,
        sectionId: page.sections[0]!.id,
        changes: { props: { media: ref('portrait') } },
      },
      { op: 'add_section', pageId: page.id, section: gallery },
      { op: 'set_scene', pageId: page.id, scene },
    ];
  });
  const host = `${site.subdomain}.sites.localhost`;
  const visit = async (path = '/') => {
    const res = await serveSite(new Request(`http://${host}${path}`), host, path, {
      db,
      storage: getStorage(),
      cacheMs: 0,
      sitesBaseDomain: 'sites.localhost',
      httpsOnly: false,
      now: Date.now,
    });
    return { status: res.status, body: Buffer.from(await res.arrayBuffer()) };
  };
  return { id: site.id, files, visit };
}

const pictures = (manifest: PublicationManifest) =>
  Object.entries(manifest.files).filter(([, f]) => f.contentType.startsWith('image/'));

describe('the pictures of a published site', () => {
  it('say nothing about the place, the device or the person, wherever a page names them', async () => {
    const site = await siteWithPictures();
    const manifest = await publish(site.id);
    for (const [path, file] of pictures(manifest)) {
      const { status, body } = await site.visit(`/_m/${path}`);
      expect([path, status, body.length]).toEqual([path, 200, file.size]);
      expect([path, await hasNotes(body)]).toEqual([path, false]);
    }
    // The originals have not even been copied to where the published files are
    for (const { sha256 } of Object.values(site.files)) {
      expect(pictures(manifest).filter(([, f]) => f.etag === sha256)).toEqual([]);
      for (const ext of ['jpg', 'png', 'webp', 'avif'])
        expect(await getStorage().head(`public/${owner.ctx.orgId}/${sha256}.${ext}`)).toBeNull();
    }
  });

  it('are the largest that a page offers, turned the right way and no wider than a screen', async () => {
    const site = await siteWithPictures();
    await publish(site.id);
    const html = (await site.visit()).body.toString();
    const tag = (alt: string) => new RegExp(`<img[^>]*alt="${alt}"[^>]*>`).exec(html)![0];
    const attribute = (of: string, name: string) => new RegExp(`${name}="([^"]*)"`, 'i').exec(of)?.[1]; // prettier-ignore
    const size = async (path: string) => {
      const { width, height, pages } = await sharp((await site.visit(path)).body).metadata();
      return [width, height, pages ?? 1];
    };

    const panorama = tag('panorama');
    const largest = attribute(panorama, 'srcset')!.split(', ').at(-1)!;
    expect(largest).toBe(`${attribute(panorama, 'src')} 3200w`);
    expect(await size(attribute(panorama, 'src')!)).toEqual([3200, 267, 1]);
    expect(await size(attribute(tag('dance'), 'src')!)).toEqual([60, 40, 2]);

    // The first picture of the page is also the one that others show for it
    const card = /property="og:image" content="http:\/\/[^/]+(\/[^"]+)"/.exec(html)![1]!;
    expect(await size(card)).toEqual([600, 900, 1]);
    expect(html).toContain(`src="${card}"`);
    const data = JSON.parse(/<script type="application\/ld\+json">(.+?)<\/script>/.exec(html)![1]!);
    const paths = (JSON.stringify(data).match(/\/_m\/a\/[^"]+/g) ?? []).sort();
    expect(paths).toContain(card);
    for (const path of paths) expect((await site.visit(path)).status).toBe(200);
  });

  it('come on objects of the 3D no larger than a screen shows them there', async () => {
    const site = await siteWithPictures();
    await publish(site.id);
    const html = (await site.visit()).body.toString();
    const props = JSON.parse(/data-voxigon-island-props="">(.+?)<\/script>/.exec(html)![1]!);
    const { panorama } = site.files;
    const url = props.assets[panorama.assetId];
    expect(url).toBe(`/_m/a/${panorama.sha256}-w1600.jpg`);
    expect(await sharp((await site.visit(url)).body).metadata()).toMatchObject({ width: 1600 });
  });

  it('are made once', async () => {
    const site = await siteWithPictures();
    await publish(site.id);
    const originals = new Set(Object.values(site.files).map((v) => v.storageKey));
    const read: string[] = [];
    const written: string[] = [];
    const real = getStorage();
    const watched = new Proxy(real, {
      get: (target, name: keyof ObjectStorage) =>
        name === 'get'
          ? (key: string) => (read.push(key), target.get(key))
          : name === 'put'
            ? (...args: Parameters<ObjectStorage['put']>) => (written.push(args[0]), target.put(...args)) // prettier-ignore
            : target[name],
    });
    await publish(site.id, watched);
    expect(read.filter((key) => originals.has(key))).toEqual([]);
    expect(written.filter((key) => /\.(jpg|webp|avif)$/.test(key))).toEqual([]);
  });
});

describe('the pictures behind a shared link', () => {
  it('say as little, and members still get what was uploaded', async () => {
    const site = await siteWithPictures();
    const { url } = await createShare(owner.ctx, site.id, {
      label: '確認用',
      emails: ['client@example.com'],
    });
    const share = (await findShare(db, url.split('/share/')[1]!))!;
    for (const [name, version] of Object.entries(site.files)) {
      const { file } = await readSharedAsset(db, share, version.assetId, undefined);
      const body = await file.read();
      expect([name, await hasNotes(body)]).toEqual([name, false]);
      expect([name, file.contentType]).toEqual([name, version.contentType]);
      // A browser that has kept the original asks again
      expect(file.etag).not.toContain(`${version.sha256}"`);
      // Made once, and deleted together with the original
      const kept = await Promise.all(
        filesOfVersion(version.storageKey).map(async (key) => (await getStorage().get(key))?.body),
      );
      expect(kept.some((b) => b?.equals(body))).toBe(true);
      expect((await file.read()).equals(body)).toBe(true);

      const own = await readAssetFile(owner.ctx, version.assetId);
      expect([name, await hasNotes(Buffer.from(own.body))]).toEqual([name, true]);
    }
    const { file } = await readSharedAsset(db, share, site.files.portrait.assetId, undefined);
    expect(await sharp(await file.read()).metadata()).toMatchObject({ width: 600, height: 900 });

    // On an object of the 3D
    const { assetId, storageKey } = site.files.panorama;
    const { file: small } = await readSharedAsset(db, share, assetId, undefined, true);
    const body = await small.read();
    expect(await sharp(body).metadata()).toMatchObject({ width: 1600 });
    expect(await hasNotes(body)).toBe(false);
    const { file: large } = await readSharedAsset(db, share, assetId, undefined);
    expect(small.etag).not.toBe(large.etag);
    expect(await sharp(await large.read()).metadata()).toMatchObject({ width: 3200 });
    for (const key of filesOfVersion(storageKey)) await getStorage().delete(key);
    await expect(small.read()).rejects.toMatchObject({ status: 404 });
  });

  it('are pictures: a video in the place of one is not handed out', async () => {
    const { site } = await createSite(owner.ctx, { name: '動画' });
    const video = await upload('clip.mp4', Buffer.from('\0\0\0\x18ftypisom\0\0\0\0isommp42'));
    await edit(site.id, ({ pages: [page] }) => [
      {
        op: 'update_section',
        pageId: page!.id,
        sectionId: page!.sections[0]!.id,
        changes: { props: { media: { assetId: video.assetId } } },
      },
    ]);
    const { url } = await createShare(owner.ctx, site.id, {
      label: '確認用',
      emails: ['client@example.com'],
    });
    const share = (await findShare(db, url.split('/share/')[1]!))!;
    const asked = readSharedAsset(db, share, video.assetId, undefined);
    await expect(asked).rejects.toMatchObject({ status: 404 });
  });
});
