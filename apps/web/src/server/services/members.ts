import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { enforceFeature, enforceLimit } from '../billing/usage';
import { randomToken, sha256 } from '../auth/crypto';
import { consumeRateLimit } from '../auth/rate-limit';
import { getConfig } from '../config';
import type { Database } from '../db/client';
import {
  invitations,
  memberRole,
  memberships,
  organizations,
  users,
  type MemberRole,
} from '../db/schema';
import { withSystem, type Tx } from '../db/tenant';
import { forbidden, notFound, tooManyRequests } from '../errors';
import { refusal, rule } from '../i18n-errors';
import { memberLeaves, releaseForMember } from '../forms/addresses';
import { queueEmail } from '../mail';
import { invitationMail } from '../mail/templates';
import { UI_LOCALES } from '@/i18n/locales';
import { recordAudit } from './audit';
import { Email, createOrganization, OrgName } from './accounts';
import { holdOrg, inOrg, requirePermission, type OrgContext } from './context';

const INVITE_TTL_MS = 7 * 24 * 3600 * 1000;
/** 1つの組織が1日に送れる招待の数 */
export const INVITES_PER_DAY = 100;
export const Role = z.enum(memberRole.enumValues);

export async function createOrgForUser(db: Database, userId: string, nameRaw: unknown) {
  const name = OrgName.parse(nameRaw);
  return withSystem(db, (tx) => createOrganization(tx, { name, ownerUserId: userId }));
}

export async function updateOrg(ctx: OrgContext, raw: unknown) {
  requirePermission(ctx, 'org.manage');
  const input = z
    .object({
      name: OrgName.optional(),
      slug: z
        .string()
        .regex(/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/, rule('org_slug_format'))
        .optional(),
      /** 公開の前に承認を必須にする（M09） */
      requirePublishApproval: z.boolean().optional(),
    })
    .parse(raw);
  return inOrg(ctx, async (tx) => {
    try {
      const [before] = await tx
        .select({ requirePublishApproval: organizations.requirePublishApproval })
        .from(organizations)
        .where(eq(organizations.id, ctx.orgId))
        .for('update');
      // Switching the requirement on needs the plan (T-97). A requirement that is in force stays in force after a
      // downgrade, until an owner or admin switches it off
      if (input.requirePublishApproval && !before?.requirePublishApproval)
        await enforceFeature(tx, ctx.orgId, 'approvals');
      const [org] = await tx
        .update(organizations)
        .set({ ...input, updatedAt: new Date() })
        .where(eq(organizations.id, ctx.orgId))
        .returning();
      const { requirePublishApproval, ...profile } = input;
      if (Object.keys(profile).length > 0)
        await recordAudit(tx, {
          orgId: ctx.orgId,
          actorUserId: ctx.userId,
          action: 'org.update',
          targetType: 'organization',
          targetId: ctx.orgId,
          data: profile,
        });
      if (
        requirePublishApproval !== undefined &&
        requirePublishApproval !== before?.requirePublishApproval
      )
        await recordAudit(tx, {
          orgId: ctx.orgId,
          actorUserId: ctx.userId,
          action: requirePublishApproval ? 'org.approval.require' : 'org.approval.optional',
          targetType: 'organization',
          targetId: ctx.orgId,
          data: { requirePublishApproval },
        });
      return org!;
    } catch (err) {
      if (
        (err as { code?: string }).code === '23505' ||
        (err as { cause?: { code?: string } }).cause?.code === '23505'
      )
        throw refusal(409, 'slug_taken', { slug: input.slug });
      throw err;
    }
  });
}

export async function listMembers(ctx: OrgContext) {
  return inOrg(ctx, async (tx) => {
    const members = await tx
      .select({
        userId: users.id,
        email: users.email,
        displayName: users.displayName,
        role: memberships.role,
        joinedAt: memberships.createdAt,
      })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.orgId, ctx.orgId))
      .orderBy(memberships.createdAt);
    const pending = await tx
      .select({
        id: invitations.id,
        email: invitations.email,
        role: invitations.role,
        expiresAt: invitations.expiresAt,
        createdAt: invitations.createdAt,
      })
      .from(invitations)
      .where(
        and(
          eq(invitations.orgId, ctx.orgId),
          isNull(invitations.acceptedAt),
          isNull(invitations.revokedAt),
          gt(invitations.expiresAt, sql`now()`),
        ),
      );
    return { members, invitations: pending };
  });
}

/** 招待を作成し、招待URLをメールで送る。所有者の招待は所有者のみ可能。 */
export async function inviteMember(ctx: OrgContext, raw: unknown) {
  requirePermission(ctx, 'members.manage');
  const input = z
    .object({ email: Email, role: Role, locale: z.enum(UI_LOCALES).optional() })
    .parse(raw);
  if (input.role === 'owner' && ctx.role !== 'owner') throw refusal(403, 'owner_only');
  // 招待のメールは、頼んでいない人にも届く。取り消して送り直せば人数の上限にかからないので、数も制限する
  const limit = await consumeRateLimit(ctx.db, `invite:${ctx.orgId}`, INVITES_PER_DAY, 86_400);
  if (!limit.allowed) throw tooManyRequests(limit.retryAfterSeconds);
  const token = randomToken();
  return inOrg(ctx, async (tx) => {
    // すでにメンバーの人は招待しない（役割の変更は「役割の変更」で行う。招待の受諾で役割を書き換えない）
    const [existing] = await tx
      .select({ userId: memberships.userId })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.orgId, ctx.orgId), eq(users.email, input.email)));
    if (existing) throw refusal(409, 'already_member');
    await enforceLimit(tx, ctx.orgId, 'members');
    const [org] = await tx.select().from(organizations).where(eq(organizations.id, ctx.orgId));
    const [inv] = await tx
      .insert(invitations)
      .values({
        orgId: ctx.orgId,
        email: input.email,
        role: input.role,
        tokenHash: sha256(token),
        invitedBy: ctx.userId,
        expiresAt: new Date(Date.now() + INVITE_TTL_MS),
      })
      .returning();
    await queueEmail(tx, {
      to: input.email,
      kind: 'invitation',
      until: inv!.expiresAt,
      ...invitationMail(
        input.locale ?? 'ja',
        org!.name,
        `${getConfig().APP_BASE_URL}/invite?token=${token}`,
      ),
    });
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'member.invite',
      targetType: 'invitation',
      targetId: inv!.id,
      data: { email: input.email, role: input.role },
    });
    return { invitation: inv!, token };
  });
}

export async function revokeInvitation(ctx: OrgContext, invitationId: string) {
  requirePermission(ctx, 'members.manage');
  return inOrg(ctx, async (tx) => {
    const [inv] = await tx
      .update(invitations)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(invitations.id, invitationId),
          eq(invitations.orgId, ctx.orgId),
          isNull(invitations.acceptedAt),
        ),
      )
      .returning();
    if (!inv) throw notFound('招待');
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'member.invite_revoke',
      targetType: 'invitation',
      targetId: inv.id,
    });
  });
}

/** What an invitation link leads to, before somebody accepts it. Null when the link cannot be used (any more) */
export async function openInvitation(db: Database, token: string) {
  return withSystem(db, async (tx) => {
    const [row] = await tx
      .select({ email: invitations.email, role: invitations.role, orgName: organizations.name })
      .from(invitations)
      .innerJoin(organizations, eq(organizations.id, invitations.orgId))
      .where(
        and(
          eq(invitations.tokenHash, sha256(token)),
          isNull(invitations.revokedAt),
          isNull(invitations.acceptedAt),
          gt(invitations.expiresAt, new Date()),
        ),
      );
    return row ?? null;
  });
}

/** 招待を受諾する。招待先メールアドレスとログイン中の利用者が一致する必要がある。 */
export async function acceptInvitation(db: Database, userId: string, token: string) {
  return withSystem(db, async (tx) => {
    const unusable = () => refusal(400, 'invitation_unusable');
    const ofToken = eq(invitations.tokenHash, sha256(token));
    const [ref] = await tx.select({ orgId: invitations.orgId }).from(invitations).where(ofToken);
    if (!ref) throw unusable();
    // The organization may be going at this moment, and the invitation with it
    await holdOrg(tx, ref.orgId, unusable);
    const [inv] = await tx.select().from(invitations).where(ofToken);
    if (!inv || inv.revokedAt || inv.acceptedAt || inv.expiresAt < new Date()) throw unusable();
    const [user] = await tx.select().from(users).where(eq(users.id, userId));
    if (!user || user.email !== inv.email) {
      throw forbidden('招待されたメールアドレスのアカウントでログインしてください');
    }
    // 招待の URL はこのメールアドレスに届いたもの。受諾でメールアドレスの確認とする（D-13：AI の利用の条件）
    if (!user.emailVerifiedAt)
      await tx.update(users).set({ emailVerifiedAt: new Date() }).where(eq(users.id, userId));
    // すでにメンバーなら役割を変えない（招待の受諾で所有者・管理者の役割が下がる・上がることを防ぐ）
    await tx
      .insert(memberships)
      .values({ orgId: inv.orgId, userId, role: inv.role })
      .onConflictDoNothing({ target: [memberships.orgId, memberships.userId] });
    await releaseForMember(tx, userId);
    await tx.update(invitations).set({ acceptedAt: new Date() }).where(eq(invitations.id, inv.id));
    await recordAudit(tx, {
      orgId: inv.orgId,
      actorUserId: userId,
      action: 'member.join',
      targetType: 'membership',
      targetId: userId,
      data: { role: inv.role },
    });
    const [org] = await tx.select().from(organizations).where(eq(organizations.id, inv.orgId));
    return org!;
  });
}

/**
 * 所有者の数。所有者の行をロックして数える（2人の所有者が同時にお互いを外して、所有者がいなくなることを防ぐ）
 */
async function ownerCount(tx: Tx, orgId: string): Promise<number> {
  const rows = await tx
    .select({ userId: memberships.userId })
    .from(memberships)
    .where(and(eq(memberships.orgId, orgId), eq(memberships.role, 'owner')))
    .for('update');
  return rows.length;
}

export async function changeMemberRole(ctx: OrgContext, targetUserId: string, roleRaw: unknown) {
  requirePermission(ctx, 'members.manage');
  const role: MemberRole = Role.parse(roleRaw);
  return inOrg(ctx, async (tx) => {
    const [current] = await tx
      .select()
      .from(memberships)
      .where(and(eq(memberships.orgId, ctx.orgId), eq(memberships.userId, targetUserId)));
    if (!current) throw notFound('メンバー');
    if ((current.role === 'owner' || role === 'owner') && ctx.role !== 'owner')
      throw refusal(403, 'owner_only');
    if (current.role === 'owner' && role !== 'owner' && (await ownerCount(tx, ctx.orgId)) <= 1) {
      throw refusal(409, 'last_owner');
    }
    await tx
      .update(memberships)
      .set({ role })
      .where(and(eq(memberships.orgId, ctx.orgId), eq(memberships.userId, targetUserId)));
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'member.role_change',
      targetType: 'membership',
      targetId: targetUserId,
      data: { from: current.role, to: role },
    });
  });
}

export async function removeMember(ctx: OrgContext, targetUserId: string) {
  if (targetUserId !== ctx.userId) requirePermission(ctx, 'members.manage');
  return inOrg(ctx, async (tx) => {
    const [current] = await tx
      .select()
      .from(memberships)
      .where(and(eq(memberships.orgId, ctx.orgId), eq(memberships.userId, targetUserId)));
    if (!current) throw notFound('メンバー');
    if (current.role === 'owner' && targetUserId !== ctx.userId && ctx.role !== 'owner')
      throw forbidden();
    if (current.role === 'owner' && (await ownerCount(tx, ctx.orgId)) <= 1) {
      throw refusal(409, 'last_owner');
    }
    await memberLeaves(tx, ctx.orgId, targetUserId);
    await tx
      .delete(memberships)
      .where(and(eq(memberships.orgId, ctx.orgId), eq(memberships.userId, targetUserId)));
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'member.remove',
      targetType: 'membership',
      targetId: targetUserId,
      data: { role: current.role },
    });
  });
}
