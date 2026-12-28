/** The commands with which the operator stops a site or an account. What a stop does is tested with services/suspension */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { testDb } from '../../test/db';
import { createOwner, uniqueEmail } from '../../test/factories';
import { runAdminCommand } from './admin';
import { memberships, sites, users } from './db/schema';
import { withSystem } from './db/tenant';
import { signUp } from './services/accounts';
import { createSite } from './services/sites';

const { db, close } = testDb();
afterAll(close);

const run = (...argv: string[]) => runAdminCommand(db, argv);
const code = () => randomUUID().slice(0, 8);
const siteRow = async (id: string) =>
  (await withSystem(db, (tx) => tx.select().from(sites).where(eq(sites.id, id))))[0]!;
const account = async (id: string) => (await db.select().from(users).where(eq(users.id, id)))[0]!;

async function customer(name = 'Kiln') {
  const { ctx, org, user } = await createOwner(db, { orgName: `Pottery ${code()}` });
  const { site } = await createSite(ctx, { name });
  const publish = (id: string) =>
    withSystem(db, (tx) =>
      tx.update(sites).set({ publishedPublicationId: randomUUID() }).where(eq(sites.id, id)),
    );
  await publish(site.id);
  const address = `http://${site.subdomain}.sites.localhost:3000/`;
  return { ctx, org, user, site, address, publish };
}

describe('site stop / site resume', () => {
  it('stops the site behind an address, says which one, and lifts the stop again', async () => {
    const { org, site, address } = await customer();
    const out = await run('site', 'stop', `${address}login?a=1`, 'なりすましの', 'ログイン画面');
    expect(out.code).toBe(0);
    for (const part of ['「Kiln」', address, org.name, org.slug, 'site resume'])
      expect(out.message).toContain(part);
    expect(await siteRow(site.id)).toMatchObject({
      suspendedAt: expect.any(Date),
      suspendedReason: 'なりすましの ログイン画面',
    });

    const again = await run('site', 'stop', address, 'なりすましの ログイン画面');
    expect(again).toMatchObject({
      code: 0,
      message: expect.stringContaining('何も変えていません'),
    });

    const back = await run('site', 'resume', address);
    expect(back).toMatchObject({ code: 0, message: expect.stringContaining('停止を解除しました') });
    expect((await siteRow(site.id)).suspendedAt).toBeNull();
    expect(await run('site', 'resume', address)).toMatchObject({
      code: 0,
      message: expect.stringContaining('何も変えていません'),
    });
  });

  it('changes nothing without a reason or without a site, and says what is missing', async () => {
    const { site, address } = await customer();
    expect(await run('site', 'stop', address)).toEqual({
      code: 1,
      message: '停止する理由を書いてください（お客様に伝わります）',
    });
    expect(await run('site', 'stop', address, 'x'.repeat(1001))).toMatchObject({
      code: 1,
      message: expect.stringContaining('1000文字'),
    });
    expect((await siteRow(site.id)).suspendedAt).toBeNull();
    for (const action of ['stop', 'resume'])
      expect(await run('site', action, 'https://nobody.example/', 'Reason')).toMatchObject({
        code: 1,
        message: expect.stringContaining('「https://nobody.example/」のサイトが見つかりません'),
      });
    for (const wrong of [['site'], ['site', 'stop'], ['site', 'delete', address, 'Reason']])
      expect(await run(...wrong)).toMatchObject({
        code: 2,
        message: expect.stringContaining('site stop <アドレス> <理由>'),
      });
  });
});

describe('account disable / account enable', () => {
  it('stops the account, and names the sites that are still online', async () => {
    const { ctx, org, user, address, publish } = await customer('Kiln');
    const { site: stopped } = await createSite(ctx, { name: 'Stopped' });
    await publish(stopped.id);
    await run('site', 'stop', stopped.id, 'Reason');
    await createSite(ctx, { name: 'Draft' });
    // In the organization of somebody else they are one of many
    const other = await customer('Shop');
    await withSystem(db, (tx) =>
      tx
        .insert(memberships)
        .values({ orgId: other.org.id, userId: user.id, role: 'editor' as const }),
    );

    const out = await run('account', 'disable', user.email.toUpperCase(), '規約に', '反するため');
    expect(out.code).toBe(0);
    expect(out.message).toContain(user.email);
    expect(out.message).toContain(`  ${address} 「Kiln」（${org.name}）`);
    expect(out.message).toContain('site stop');
    for (const not of ['Stopped', 'Draft', 'Shop']) expect(out.message).not.toContain(not);
    expect(await account(user.id)).toMatchObject({
      disabledAt: expect.any(Date),
      disabledReason: '規約に 反するため',
    });
    expect(await run('account', 'disable', user.email, '規約に 反するため')).toMatchObject({
      code: 0,
      message: expect.stringContaining('何も変えていません'),
    });

    expect(await run('account', 'enable', user.email)).toMatchObject({
      code: 0,
      message: expect.stringContaining('停止を解除しました'),
    });
    expect((await account(user.id)).disabledAt).toBeNull();
    expect(await run('account', 'enable', user.email)).toMatchObject({
      code: 0,
      message: expect.stringContaining('何も変えていません'),
    });
  });

  it('says nothing about sites when none of them is online', async () => {
    const { user } = await signUp(db, {
      email: uniqueEmail(),
      password: 'correct-horse-battery-staple',
      displayName: 'Person',
      orgName: 'Empty',
    });
    const out = await run('account', 'disable', user.email, 'Reason');
    expect(out).toMatchObject({ code: 0 });
    expect(out.message).not.toContain('site stop');
  });

  it('says how to go on with an operator, a missing reason and an unknown address', async () => {
    const { user } = await createOwner(db);
    await run('operator', 'grant', user.email);
    expect(await run('account', 'disable', user.email, 'Reason')).toMatchObject({
      code: 1,
      message: expect.stringContaining(`operator revoke ${user.email}`),
    });
    const { user: other } = await createOwner(db);
    expect(await run('account', 'disable', other.email)).toMatchObject({
      code: 1,
      message: expect.stringContaining('停止する理由'),
    });
    for (const u of [user, other]) expect((await account(u.id)).disabledAt).toBeNull();
    for (const action of ['disable', 'enable'])
      expect(await run('account', action, 'nobody@example.test', 'Reason')).toMatchObject({
        code: 1,
        message: expect.stringContaining('nobody@example.test'),
      });
    for (const wrong of [['account'], ['account', 'disable'], ['account', 'delete', other.email]])
      expect(await run(...wrong)).toMatchObject({
        code: 2,
        message: expect.stringContaining('account disable <メールアドレス> <理由>'),
      });
  });
});
