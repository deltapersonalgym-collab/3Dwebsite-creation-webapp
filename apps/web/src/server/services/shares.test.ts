import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { createOwner, lastEmailTo, PNG_1x1, tokenFrom } from '../../../test/factories';
import { testDb } from '../../../test/db';
import { enableTwoFactor } from '../../../test/two-factor';
import { emailOutbox, previewShares } from '../db/schema';
import { withSystem } from '../db/tenant';
import { uploadAsset } from './assets';
import { acceptInvitation, inviteMember } from './members';
import {
  createShare,
  findShare,
  listShares,
  loadSharedDocument,
  readSharedAsset,
  readSharedStill,
  requestShareCode,
  revokeShare,
  sharedStills,
  shareViewer,
  verifyShareCode,
} from './shares';
import { applyEdit, createSite, getDraft } from './sites';
import { setTwoFactorPolicy } from './two-factor-policy';

const { db, close } = testDb();

let owner: Awaited<ReturnType<typeof createOwner>>;
let outsider: Awaited<ReturnType<typeof createOwner>>;

beforeAll(async () => {
  owner = await createOwner(db, { orgName: '限定共有（試験）' });
  outsider = await createOwner(db, { orgName: '無関係の組織' });
});
afterAll(close);

const tokenOf = (url: string) => url.split('/share/')[1]!;

async function lastCode(email: string): Promise<string | null> {
  const rows = await db
    .select()
    .from(emailOutbox)
    .where(and(eq(emailOutbox.toAddress, email), eq(emailOutbox.kind, 'share_code')))
    .orderBy(sql`${emailOutbox.createdAt} desc`)
    .limit(1);
  return rows[0] ? /^(\d{6})$/m.exec(rows[0].bodyText)![1]! : null;
}

async function grant(token: string, email: string) {
  await requestShareCode(db, token, { email });
  const code = await lastCode(email.toLowerCase());
  return verifyShareCode(db, token, { email, code });
}

describe('限定共有', () => {
  it('許可したメールアドレスだけが確認コードで閲覧でき、取り消すと見られなくなる', async () => {
    const s = await createSite(owner.ctx, { name: '顧客確認用' });
    const share = await createShare(owner.ctx, s.site.id, {
      label: '顧客A様 確認用',
      emails: ['Client@Example.com', 'client@example.com', 'boss@example.com'],
    });
    expect(share.emails).toEqual(['client@example.com', 'boss@example.com']);
    expect(share).toMatchObject({ active: true, revisionNumber: 1 });
    const token = tokenOf(share.url);
    const row = (await findShare(db, token))!;

    // リンクだけでは見られない
    expect(await shareViewer(db, row, undefined, null)).toBeNull();
    // 許可されていないアドレスには送らない（応答は同じ）
    expect(await requestShareCode(db, token, { email: 'stranger@example.com' })).toEqual({
      sent: true,
    });
    expect(await lastCode('stranger@example.com')).toBeNull();

    // 間違いが続くとコードは無効になる
    await requestShareCode(db, token, { email: 'client@example.com' });
    const code = (await lastCode('client@example.com'))!;
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      const e = await verifyShareCode(db, token, {
        email: 'client@example.com',
        code: wrong,
      }).catch((x) => x);
      expect(e).toMatchObject({ status: 400 });
    }
    expect(
      await verifyShareCode(db, token, { email: 'client@example.com', code }).catch(
        (x) => x.status,
      ),
    ).toBe(400);

    // 新しいコードで閲覧の許可を得る
    const { cookie } = await grant(token, 'CLIENT@example.com');
    expect(await shareViewer(db, row, cookie.value, null)).toEqual({
      kind: 'email',
      email: 'client@example.com',
    });
    // 使ったコードは使い回せない
    const reused = await verifyShareCode(db, token, {
      email: 'client@example.com',
      code: (await lastCode('client@example.com'))!,
    }).catch((x) => x.status);
    expect(reused).toBe(400);
    // 改ざん・別の共有の許可は通らない
    expect(await shareViewer(db, row, cookie.value.replace(/.$/, 'x'), null)).toBeNull();
    const other = await createShare(owner.ctx, s.site.id, {
      label: '別',
      emails: ['x@example.com'],
    });
    const otherRow = (await findShare(db, tokenOf(other.url)))!;
    expect(await shareViewer(db, otherRow, cookie.value, null)).toBeNull();

    // 組織のメンバーはコードなしで見られる。他の組織の利用者は見られない
    expect(await shareViewer(db, row, undefined, owner.user.id)).toEqual({
      kind: 'member',
      userId: owner.user.id,
    });
    expect(await shareViewer(db, row, undefined, outsider.user.id)).toBeNull();

    await revokeShare(owner.ctx, s.site.id, share.id);
    expect(await findShare(db, token)).toBeNull();
    expect((await listShares(owner.ctx, s.site.id)).find((x) => x.id === share.id)).toMatchObject({
      active: false,
    });
    expect(await revokeShare(outsider.ctx, s.site.id, other.id).catch((e) => e.status)).toBe(404);
  });

  it('共有の名前に改行やURLは使えない（知らない人に届くメールに入るため）', async () => {
    const s = await createSite(owner.ctx, { name: '名前の決まり' });
    const make = (label: string) =>
      createShare(owner.ctx, s.site.id, { label, emails: ['reader@example.com'] });
    for (const label of ['確認用\n至急お支払いください', 'https://evil.example を開いてください'])
      await expect(make(label), label).rejects.toThrow(ZodError);
    expect(await listShares(owner.ctx, s.site.id)).toEqual([]);
    expect(await make('  A社さま（第2案）  ')).toMatchObject({ label: 'A社さま（第2案）' });
  });

  it('2段階認証を必須にした組織では、未設定のメンバーにも確認コードを求める', async () => {
    const o = await createOwner(db, { orgName: '2段階認証が必須の組織' });
    const s = await createSite(o.ctx, { name: '社内の確認用' });
    const share = await createShare(o.ctx, s.site.id, { label: '社内', emails: ['m@example.com'] });
    const row = (await findShare(db, tokenOf(share.url)))!;
    const member = await createOwner(db);
    await inviteMember(o.ctx, { email: member.user.email, role: 'viewer' });
    const mail = await lastEmailTo(db, member.user.email);
    await acceptInvitation(db, member.user.id, tokenFrom(mail!.bodyText));
    const asMember = { kind: 'member', userId: member.user.id };
    expect(await shareViewer(db, row, undefined, member.user.id)).toEqual(asMember);

    await enableTwoFactor(db, o.user);
    await setTwoFactorPolicy(o.ctx, { required: true, graceDays: 0 });
    expect(await shareViewer(db, row, undefined, member.user.id)).toBeNull();
    // 確認コードで得た許可は、そのまま使える
    const { cookie } = await grant(tokenOf(share.url), 'm@example.com');
    expect(await shareViewer(db, row, cookie.value, member.user.id)).toMatchObject({
      kind: 'email',
    });
    await enableTwoFactor(db, member.user);
    expect(await shareViewer(db, row, undefined, member.user.id)).toEqual(asMember);
  });

  it('版を固定した共有は後の編集を見せず、固定しない共有は最新の下書きを見せる。期限切れは無効', async () => {
    const s = await createSite(owner.ctx, { name: '固定の確認' });
    const pinned = await createShare(owner.ctx, s.site.id, {
      label: '固定',
      emails: ['a@example.com'],
    });
    const live = await createShare(owner.ctx, s.site.id, {
      label: '最新',
      emails: ['a@example.com'],
      pinRevision: false,
    });
    const draft = await getDraft(owner.ctx, s.site.id);
    await applyEdit(owner.ctx, s.site.id, {
      baseRevisionId: draft.revision.id,
      ops: [{ op: 'update_meta', changes: { name: '共有後の編集' } }],
    });
    const p = await loadSharedDocument(db, (await findShare(db, tokenOf(pinned.url)))!);
    const l = await loadSharedDocument(db, (await findShare(db, tokenOf(live.url)))!);
    expect(p.document.meta.name).toBe('固定の確認');
    expect(l.document.meta.name).toBe('共有後の編集');

    await withSystem(db, (tx) =>
      tx
        .update(previewShares)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(previewShares.id, pinned.id)),
    );
    expect(await findShare(db, tokenOf(pinned.url))).toBeNull();
  });

  it('素材は共有された版が参照するものだけを返す', async () => {
    const s = await createSite(owner.ctx, { name: '素材の確認' });
    const used = await uploadAsset(
      owner.ctx,
      { bytes: PNG_1x1, filename: 'used.png' },
      { rights: 'owned' },
    );
    const unused = await uploadAsset(owner.ctx, { bytes: PNG_1x1, filename: 'secret.png' }, {});
    const draft = await getDraft(owner.ctx, s.site.id);
    const home = draft.document.pages[0]!;
    await applyEdit(owner.ctx, s.site.id, {
      baseRevisionId: draft.revision.id,
      ops: [
        {
          op: 'update_section',
          pageId: home.id,
          sectionId: home.sections[0]!.id,
          changes: { props: { media: { assetId: used.asset.id } } },
        },
      ],
    });
    const share = await createShare(owner.ctx, s.site.id, {
      label: '素材',
      emails: ['a@example.com'],
    });
    const row = (await findShare(db, tokenOf(share.url)))!;
    const file = await readSharedAsset(db, row, used.asset.id, undefined);
    expect(file.version.contentType).toBe('image/png');
    expect(await readSharedAsset(db, row, unused.asset.id, undefined).catch((e) => e.status)).toBe(
      404,
    );
    expect(await readSharedAsset(db, row, used.asset.id, 99).catch((e) => e.status)).toBe(404);
  });

  it('shows the pictures of the 3D in the shared revision, and no others', async () => {
    const make = () => createSite(owner.ctx, { name: 'Shared 3D', template: 'launch' });
    const [s, other] = [await make(), await make()];
    const open = async (siteId: string) => {
      const share = await createShare(owner.ctx, siteId, {
        label: '3D',
        emails: ['a@example.com'],
      });
      const row = (await findShare(db, tokenOf(share.url)))!;
      const { document } = await loadSharedDocument(db, row);
      return { row, stills: await sharedStills(db, row, document), document };
    };
    const [shared, foreign] = [await open(s.site.id), await open(other.site.id)];
    const scene = shared.document.pages[0]!.scene!;
    const { wide, phone } = shared.stills.get(scene.id)!;
    const id = (still: { url: string } | undefined) => still!.url.split('/').at(-1)!;
    expect(wide!.url).toBe(`/api/v1/share/${shared.row.token}/stills/${id(wide)}`);
    for (const still of [wide, phone]) {
      const file = await readSharedStill(db, shared.row, id(still));
      expect(file.contentType).toBe('image/webp');
      expect((await file.read()).subarray(8, 12).toString()).toBe('WEBP');
    }
    const refused = (key: string) => readSharedStill(db, shared.row, key).catch((e) => e.status);
    const theirs = foreign.stills.get(foreign.document.pages[0]!.scene!.id)!;
    expect(await refused(id(theirs.wide))).toBe(404);
    expect(await refused('not-an-id')).toBe(404);

    // The link shows one revision. A picture of a later one is not part of it
    const draft = await getDraft(owner.ctx, s.site.id);
    await applyEdit(owner.ctx, s.site.id, {
      baseRevisionId: draft.revision.id,
      ops: [
        {
          op: 'set_scene',
          pageId: draft.document.pages[0]!.id,
          scene: { ...scene, lighting: { ...scene.lighting, intensity: 0.4 } },
        },
      ],
    });
    expect((await (await readSharedStill(db, shared.row, id(wide))).read()).length).toBeGreaterThan(
      0,
    );
    const latest = await createShare(owner.ctx, s.site.id, {
      label: '3D',
      emails: ['a@example.com'],
      pinRevision: false,
    });
    const later = (await findShare(db, tokenOf(latest.url)))!;
    expect(await readSharedStill(db, later, id(wide)).catch((e) => e.status)).toBe(404);
  });

  it('編集権限のない役割は共有を作れない', async () => {
    const s = await createSite(owner.ctx, { name: '権限' });
    const viewer = { ...owner.ctx, role: 'viewer' as const };
    expect(
      await createShare(viewer, s.site.id, { label: 'x', emails: ['a@example.com'] }).catch(
        (e) => e.status,
      ),
    ).toBe(403);
  });
});
