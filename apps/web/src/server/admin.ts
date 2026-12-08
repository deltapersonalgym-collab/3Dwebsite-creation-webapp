/** 運用の管理コマンドの本体（admin-cli.ts から呼ぶ。試験から直接呼べるよう分けている） */
import { eq } from 'drizzle-orm';
import type { Database } from './db/client';
import { users } from './db/schema';
import { withSystem } from './db/tenant';
import { recordAudit } from './services/audit';

const USAGE = [
  '使い方:',
  '  operator grant <メールアドレス>   運営者にする',
  '  operator revoke <メールアドレス>  運営者から外す',
  '  operator list                     運営者の一覧',
].join('\n');

export async function runAdminCommand(
  db: Database,
  argv: string[],
): Promise<{ code: number; message: string }> {
  const [group, action, arg] = argv;
  if (group !== 'operator' || !action) return { code: 2, message: USAGE };
  if (action === 'list') {
    const rows = await withSystem(db, (tx) =>
      tx
        .select({ email: users.email, name: users.displayName })
        .from(users)
        .where(eq(users.platformRole, 'operator'))
        .orderBy(users.email),
    );
    return {
      code: 0,
      message: rows.length
        ? rows.map((r) => `${r.email}\t${r.name}`).join('\n')
        : '運営者はいません',
    };
  }
  if ((action !== 'grant' && action !== 'revoke') || !arg) return { code: 2, message: USAGE };
  const email = arg.trim().toLowerCase();
  return withSystem(db, async (tx) => {
    const [user] = await tx.select().from(users).where(eq(users.email, email));
    if (!user)
      return {
        code: 1,
        message: `${email} の利用者が見つかりません（先にアカウントを作ってください）`,
      };
    const role = action === 'grant' ? ('operator' as const) : null;
    if (user.platformRole === role)
      return {
        code: 0,
        message: `${email} はすでに${role ? '運営者です' : '運営者ではありません'}`,
      };
    await tx
      .update(users)
      .set({ platformRole: role, updatedAt: new Date() })
      .where(eq(users.id, user.id));
    await recordAudit(tx, {
      orgId: null,
      actorUserId: null,
      action: role ? 'platform.operator_grant' : 'platform.operator_revoke',
      targetType: 'user',
      targetId: user.id,
      data: { via: 'admin-cli' },
    });
    return {
      code: 0,
      message: role ? `${email} を運営者にしました` : `${email} を運営者から外しました`,
    };
  });
}
