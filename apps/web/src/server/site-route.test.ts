/** Name and archive a site over its route, which must not ask for more than each of the two needs */
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PATCH } from '@/app/api/v1/orgs/[orgId]/sites/[siteId]/route';
import { createOwner } from '../../test/factories';
import { testDb } from '../../test/db';
import { closeDb } from './db/client';
import { memberships, type MemberRole } from './db/schema';
import { withSystem } from './db/tenant';
import { authCookie } from './http';
import { createSession } from './services/sessions';
import { createSite, getSite } from './services/sites';

// The routes read the cookies of the current request from Next.js
const jar = vi.hoisted(() => new Map<string, { value: string }>());
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => jar,
}));

const { db, close } = testDb();
const HOST = 'localhost:3000';
let owner: Awaited<ReturnType<typeof createOwner>>;
let siteId: string;

beforeAll(async () => {
  owner = await createOwner(db);
  siteId = (await createSite(owner.ctx, { name: 'Kiln' })).site.id;
});
afterAll(async () => {
  await closeDb();
  await close();
});

/** Somebody with this role in the organization of the site, or in none of its organizations */
async function person(role: MemberRole | null) {
  const { user } = await createOwner(db);
  if (role)
    await withSystem(db, (tx) =>
      tx.insert(memberships).values({ orgId: owner.org.id, userId: user.id, role }),
    );
  const { token, expiresAt } = await createSession(db, user.id);
  /** @returns the status of the answer */
  return async (change: { name?: string; archived?: boolean }) => {
    jar.clear();
    jar.set(authCookie('session', token, expiresAt).name, { value: token });
    const res = await PATCH(
      new NextRequest(`http://${HOST}/api/v1/orgs/${owner.org.id}/sites/${siteId}`, {
        method: 'PATCH',
        headers: { host: HOST, 'content-type': 'application/json' },
        body: JSON.stringify(change),
      }),
      { params: Promise.resolve({ orgId: owner.org.id, siteId }) },
    );
    return res.status;
  };
}
const archived = async () => !!(await getSite(owner.ctx, siteId)).archivedAt;

describe('a site over its route', () => {
  it('is archived and restored by those who publish, and named by those who edit', async () => {
    const publisher = await person('publisher');
    const editor = await person('editor');
    expect(await publisher({ archived: true })).toBe(200);
    expect(await archived()).toBe(true);
    expect(await editor({ archived: false })).toBe(403);
    expect(await archived()).toBe(true);
    expect(await publisher({ archived: false })).toBe(200);
    expect(await archived()).toBe(false);

    expect(await editor({ archived: true })).toBe(403);
    expect(await editor({ name: 'Kiln & Co.' })).toBe(200);
    expect(await publisher({ name: 'Mine' })).toBe(403);
    expect(await publisher({ name: 'Mine', archived: true })).toBe(403);
    expect(await getSite(owner.ctx, siteId)).toMatchObject({
      name: 'Kiln & Co.',
      archivedAt: null,
    });
  });

  it.each([
    ['viewer', 403],
    ['approver', 403],
    [null, 404],
  ] as const)('stays as it is for %s', async (role, status) => {
    const ask = await person(role);
    for (const change of [{ archived: true }, { name: 'Mine' }, {}])
      expect(await ask(change)).toBe(status);
    expect(await archived()).toBe(false);
  });
});
