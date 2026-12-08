import { sql } from 'drizzle-orm';
import { auditEvents, users } from '../db/schema';
import type { Tx } from '../db/tenant';

export interface AuditInput {
  orgId: string | null;
  actorUserId: string | null;
  action: string;
  targetType: string;
  targetId?: string | null;
  data?: Record<string, unknown>;
}

/**
 * 監査履歴。業務処理と同じトランザクションで記録する（処理が失敗したら履歴も残らない）。
 * 担当者の名前・メールアドレスは記録の時点の値を写して残す（退会・改名の後も照合できる。M09）。
 * 履歴は DB のトリガーで追記だけに制限している。
 */
export async function recordAudit(tx: Tx, input: AuditInput): Promise<void> {
  const actor = input.actorUserId;
  await tx.insert(auditEvents).values({
    orgId: input.orgId,
    actorUserId: actor,
    actorName: actor
      ? sql`(select ${users.displayName} from ${users} where ${users.id} = ${actor})`
      : null,
    actorEmail: actor
      ? sql`(select ${users.email} from ${users} where ${users.id} = ${actor})`
      : null,
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId ?? null,
    data: input.data ?? {},
  });
}
