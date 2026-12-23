import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import {
  createOwner,
  lastEmailTo,
  PASSWORD,
  tokenFrom,
  uniqueEmail,
} from '../../../test/factories';
import { testDb } from '../../../test/db';
import { rateLimits } from '../db/schema';
import { signUp } from './accounts';
import { listMyOrgs, resolveOrgContext } from './context';
import {
  acceptInvitation,
  changeMemberRole,
  inviteMember,
  INVITES_PER_DAY,
  listMembers,
  openInvitation,
  removeMember,
  revokeInvitation,
} from './members';

const { db, close } = testDb();
afterAll(close);

async function newUser(email = uniqueEmail()) {
  const { user } = await signUp(db, {
    email,
    password: PASSWORD,
    displayName: '招待者',
    orgName: '個人',
  });
  return user;
}

describe('メンバーと招待', () => {
  it('招待メールのURLから、招待先メールのアカウントだけが参加できる', async () => {
    const { ctx } = await createOwner(db);
    const email = uniqueEmail('editor');
    await inviteMember(ctx, { email, role: 'editor' });
    const token = tokenFrom((await lastEmailTo(db, email))!.bodyText);
    expect(await openInvitation(db, token)).toMatchObject({ email, role: 'editor' });
    expect(await openInvitation(db, `${token}x`)).toBeNull();
    const stranger = await newUser();
    await expect(acceptInvitation(db, stranger.id, token)).rejects.toMatchObject({ status: 403 });
    const invited = await newUser(email);
    const org = await acceptInvitation(db, invited.id, token);
    expect(org.id).toBe(ctx.orgId);
    expect((await listMyOrgs(db, invited.id)).map((o) => o.role).sort()).toEqual([
      'editor',
      'owner',
    ]);
    await expect(acceptInvitation(db, invited.id, token)).rejects.toMatchObject({ status: 400 });
    expect(await openInvitation(db, token)).toBeNull();
  });

  it('取り消した招待は使えない', async () => {
    const { ctx } = await createOwner(db);
    const email = uniqueEmail();
    const { invitation, token } = await inviteMember(ctx, { email, role: 'viewer' });
    await revokeInvitation(ctx, invitation.id);
    expect(await openInvitation(db, token)).toBeNull();
    const user = await newUser(email);
    await expect(acceptInvitation(db, user.id, token)).rejects.toMatchObject({ status: 400 });
    expect((await listMembers(ctx)).invitations).toHaveLength(0);
  });

  it('an organization can send a limited number of invitations a day, revoked ones included', async () => {
    const { ctx } = await createOwner(db);
    const invite = () => inviteMember(ctx, { email: uniqueEmail(), role: 'viewer' });
    const { invitation } = await invite();
    await revokeInvitation(ctx, invitation.id);
    await db
      .update(rateLimits)
      .set({ count: INVITES_PER_DAY - 1 })
      .where(eq(rateLimits.key, `invite:${ctx.orgId}`));
    await invite();
    await expect(invite()).rejects.toMatchObject({ status: 429, code: 'rate_limited' });
    // Other organizations are not affected
    const other = await createOwner(db);
    await inviteMember(other.ctx, { email: uniqueEmail(), role: 'viewer' });
  });

  it('編集者は招待できず、管理者は所有者を招待できない', async () => {
    const { ctx } = await createOwner(db);
    const editorEmail = uniqueEmail();
    const { token } = await inviteMember(ctx, { email: editorEmail, role: 'editor' });
    const editor = await newUser(editorEmail);
    await acceptInvitation(db, editor.id, token);
    const editorCtx = await resolveOrgContext(db, editor.id, ctx.orgId, 'org.view');
    await expect(
      inviteMember(editorCtx, { email: uniqueEmail(), role: 'viewer' }),
    ).rejects.toMatchObject({ status: 403 });

    const adminEmail = uniqueEmail();
    const adminInv = await inviteMember(ctx, { email: adminEmail, role: 'admin' });
    const admin = await newUser(adminEmail);
    await acceptInvitation(db, admin.id, adminInv.token);
    const adminCtx = await resolveOrgContext(db, admin.id, ctx.orgId, 'org.view');
    await expect(
      inviteMember(adminCtx, { email: uniqueEmail(), role: 'owner' }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      inviteMember(adminCtx, { email: uniqueEmail(), role: 'editor' }),
    ).resolves.toBeTruthy();
  });

  it('最後の所有者は降格・削除できない。役割変更・削除後は権限が変わる', async () => {
    const { ctx, user } = await createOwner(db);
    await expect(changeMemberRole(ctx, user.id, 'editor')).rejects.toMatchObject({
      code: 'last_owner',
    });
    await expect(removeMember(ctx, user.id)).rejects.toMatchObject({ code: 'last_owner' });
    const email = uniqueEmail();
    const { token } = await inviteMember(ctx, { email, role: 'editor' });
    const member = await newUser(email);
    await acceptInvitation(db, member.id, token);
    await changeMemberRole(ctx, member.id, 'viewer');
    await expect(resolveOrgContext(db, member.id, ctx.orgId, 'site.edit')).rejects.toMatchObject({
      status: 403,
    });
    await removeMember(ctx, member.id);
    await expect(resolveOrgContext(db, member.id, ctx.orgId, 'site.view')).rejects.toMatchObject({
      status: 404,
    });
  });
});
