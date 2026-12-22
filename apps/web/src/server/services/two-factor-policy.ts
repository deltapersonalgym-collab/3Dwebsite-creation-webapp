/** An organization can demand two-factor login. After a grace period, members without it are sent to set it up first */
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { memberships, organizations, users, userTwoFactor } from '../db/schema';
import { conflict } from '../errors';
import { recordAudit } from './audit';
import { inOrg, requirePermission, type OrgContext } from './context';
import { twoFactorStatus } from './two-factor';

const DAY = 86_400_000;
export const MAX_GRACE_DAYS = 30;

const Input = z.discriminatedUnion('required', [
  z.object({
    required: z.literal(true),
    /** Days until members without two-factor login are kept out. 0: at once */
    graceDays: z.number().int().min(0).max(MAX_GRACE_DAYS),
  }),
  z.object({ required: z.literal(false) }),
]);

export async function setTwoFactorPolicy(
  ctx: OrgContext,
  raw: unknown,
): Promise<{ requiredFrom: Date | null }> {
  requirePermission(ctx, 'org.security');
  const input = Input.parse(raw);
  if (input.required) {
    // PLAN GATE (not implemented here): requiring two-factor login is meant for the team and enterprise plans. The
    // check of the plan goes here. It must not apply to turning the requirement off, or an organization that changes
    // to a smaller plan could never get rid of it.
    if (!(await twoFactorStatus(ctx.db, ctx.userId)).enabledAt)
      throw conflict(
        'two_factor_owner_first',
        '必須にする前に、ご自身の2段階認証をアカウントの画面で設定してください',
      );
  }
  const requiredFrom = input.required ? new Date(Date.now() + input.graceDays * DAY) : null;
  return inOrg(ctx, async (tx) => {
    const [before] = await tx
      .select({ from: organizations.requireTwoFactorFrom })
      .from(organizations)
      .where(eq(organizations.id, ctx.orgId))
      .for('update');
    if (!requiredFrom && !before?.from) return { requiredFrom };
    await tx
      .update(organizations)
      .set({ requireTwoFactorFrom: requiredFrom, updatedAt: new Date() })
      .where(eq(organizations.id, ctx.orgId));
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: requiredFrom ? 'org.two_factor.require' : 'org.two_factor.optional',
      targetType: 'organization',
      targetId: ctx.orgId,
      data: requiredFrom ? { from: requiredFrom.toISOString() } : {},
    });
    return { requiredFrom };
  });
}

/** Whom an owner has to remind */
export async function membersWithoutTwoFactor(
  ctx: OrgContext,
): Promise<{ userId: string; displayName: string; email: string }[]> {
  requirePermission(ctx, 'org.security');
  return inOrg(ctx, (tx) =>
    tx
      .select({ userId: users.id, displayName: users.displayName, email: users.email })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .leftJoin(
        userTwoFactor,
        and(eq(userTwoFactor.userId, users.id), isNotNull(userTwoFactor.confirmedAt)),
      )
      .where(and(eq(memberships.orgId, ctx.orgId), isNull(userTwoFactor.userId)))
      .orderBy(users.displayName),
  );
}
