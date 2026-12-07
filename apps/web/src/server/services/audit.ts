import { auditEvents } from '../db/schema';
import type { Tx } from '../db/tenant';

export interface AuditInput {
  orgId: string | null;
  actorUserId: string | null;
  action: string;
  targetType: string;
  targetId?: string | null;
  data?: Record<string, unknown>;
}

/** 監査履歴。業務処理と同じトランザクションで記録する（処理が失敗したら履歴も残らない）。 */
export async function recordAudit(tx: Tx, input: AuditInput): Promise<void> {
  await tx.insert(auditEvents).values({
    orgId: input.orgId,
    actorUserId: input.actorUserId,
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId ?? null,
    data: input.data ?? {},
  });
}
