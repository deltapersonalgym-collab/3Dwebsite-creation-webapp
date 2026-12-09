/**
 * 推論サービスの利用の記録との照合（P1-D13-5）。利用量を確かめられず押さえた額のまま残っている推論（unconfirmed、
 * 推論中に止まって残った pending）を、推論サービスが出す利用の記録（要求の ID と入力・出力のトークン数）と突き合わせ、
 * 確かな原価で精算する。
 *
 * - 突き合わせは要求の ID だけで行う：推論1回の記録の ID（ai_run_calls.id。要求の見出し AI_CLIENT_REQUEST_ID_HEADER で
 *   送っている）か、推論サービスが付けた ID（provider_request_id。応答の x-request-id・本文の id）
 * - 精算は押さえ（pending）・確かめられない記録（unconfirmed）からの1回だけ。精算済みは変えない（何度流しても同じ。冪等）
 * - 原価は記録のトークン数×設定の単価（推論サービスの請求額とは別に、単価の設定が正しいことは請求で確かめる）
 * - 精算と監査ログ（ai.usage_reconciled）は組織ごとの同じトランザクション
 * - 推論中かもしれない新しい pending（既定 1 時間以内）は触らない
 * - 同じ要求の ID に違う利用量の記録が複数あるもの・複数の推論に当たるものは精算しない（衝突として報告）
 * - 記録のない押さえは押さえたまま（少なく数えない）
 */
import { and, inArray, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Pricing } from '../ai/budget';
import { costMicroYen } from '../ai/provider';
import type { Database } from '../db/client';
import { aiRunCalls } from '../db/schema';
import { withOrg, withSystem } from '../db/tenant';
import { recordAudit } from './audit';
import { settleCallTx } from './ai-metering';

/** 推論サービスの利用の記録の1行 */
export const UsageRecord = z.object({
  requestId: z.string().regex(/^[A-Za-z0-9._:-]{1,200}$/),
  inputTokens: z.number().int().min(0).max(100_000_000),
  outputTokens: z.number().int().min(0).max(100_000_000),
});
export type UsageRecord = z.infer<typeof UsageRecord>;

export interface ReconcileOptions {
  pricing: Pricing;
  /** 記録の出どころ（ファイル名など。監査ログに残す） */
  source: string;
  /** true なら何も変えずに結果だけを返す */
  dryRun?: boolean;
  /** pending はこの時間（ms）より前のものだけ照合する（推論中のものを避ける） */
  pendingOlderThanMs?: number;
  now?: Date;
}

export interface ReconcileReport {
  records: number;
  settled: {
    callId: string;
    runId: string;
    orgId: string;
    requestId: string;
    holdMicroYen: number;
    costMicroYen: number;
  }[];
  /** 当たった推論がすでに精算済み（変えない） */
  alreadySettled: string[];
  /** 当たる推論がない */
  unmatched: string[];
  /** 同じ ID に違う利用量の記録がある・複数の推論に当たる（精算しない） */
  conflicts: string[];
  /** 推論中かもしれない pending（触らない） */
  inFlight: string[];
  /** 照合で戻った額（押さえ − 確かな原価） */
  releasedMicroYen: number;
  /** 照合の後も押さえたままの推論（unconfirmed と古い pending） */
  remaining: { calls: number; heldMicroYen: number };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 利用の記録を読む（JSON の配列か CSV。項目名は request_id／requestId、input_tokens／inputTokens など） */
export function parseUsageRecords(text: string): { records: UsageRecord[]; invalid: number } {
  const rows: Record<string, unknown>[] = [];
  const body = text.trim();
  if (body.startsWith('[') || body.startsWith('{')) {
    const json = JSON.parse(body) as unknown;
    const list = Array.isArray(json) ? json : (json as { data?: unknown }).data;
    if (!Array.isArray(list))
      throw new Error('JSON は記録の配列（または data に配列）にしてください');
    rows.push(...(list as Record<string, unknown>[]));
  } else {
    const [head, ...lines] = body.split(/\r?\n/).filter((l) => l.trim());
    const cols = (head ?? '').split(',').map((c) => c.trim());
    for (const l of lines) {
      const cells = l.split(',').map((c) => c.trim());
      rows.push(Object.fromEntries(cols.map((c, i) => [c, cells[i]])));
    }
  }
  const pick = (r: Record<string, unknown>, ...keys: string[]) =>
    keys.map((k) => r[k]).find((v) => v !== undefined && v !== '');
  const num = (v: unknown) => (typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v);
  const records: UsageRecord[] = [];
  let invalid = 0;
  for (const r of rows) {
    const parsed = UsageRecord.safeParse({
      requestId: pick(r, 'requestId', 'request_id', 'id'),
      inputTokens: num(pick(r, 'inputTokens', 'input_tokens', 'prompt_tokens')),
      outputTokens: num(pick(r, 'outputTokens', 'output_tokens', 'completion_tokens')),
    });
    if (parsed.success) records.push(parsed.data);
    else invalid++;
  }
  return { records, invalid };
}

export async function reconcileAiUsage(
  db: Database,
  input: UsageRecord[],
  o: ReconcileOptions,
): Promise<ReconcileReport> {
  const now = o.now ?? new Date();
  const pendingBefore = new Date(now.getTime() - (o.pendingOlderThanMs ?? 3_600_000));
  const report: ReconcileReport = {
    records: input.length,
    settled: [],
    alreadySettled: [],
    unmatched: [],
    conflicts: [],
    inFlight: [],
    releasedMicroYen: 0,
    remaining: { calls: 0, heldMicroYen: 0 },
  };

  // 同じ ID の記録：同じ利用量なら 1 件として扱い、違えば衝突
  const byId = new Map<string, UsageRecord>();
  const conflicted = new Set<string>();
  for (const r of input.map((x) => UsageRecord.parse(x))) {
    const prev = byId.get(r.requestId);
    if (prev && (prev.inputTokens !== r.inputTokens || prev.outputTokens !== r.outputTokens))
      conflicted.add(r.requestId);
    byId.set(r.requestId, r);
  }
  const ids = [...byId.keys()];
  const callIds = ids.filter((x) => UUID.test(x));
  // 組織をまたいで ID で探す（読むだけ。精算は組織ごとのトランザクション）
  const found = ids.length
    ? await withSystem(db, (tx) =>
        tx
          .select({
            id: aiRunCalls.id,
            orgId: aiRunCalls.orgId,
            runId: aiRunCalls.runId,
            status: aiRunCalls.status,
            holdMicroYen: aiRunCalls.holdMicroYen,
            providerRequestId: aiRunCalls.providerRequestId,
            createdAt: aiRunCalls.createdAt,
          })
          .from(aiRunCalls)
          .where(
            or(
              callIds.length ? inArray(aiRunCalls.id, callIds) : sql`false`,
              inArray(aiRunCalls.providerRequestId, ids),
            ),
          ),
      )
    : [];

  for (const [requestId, rec] of byId) {
    const hits = found.filter((c) => c.id === requestId || c.providerRequestId === requestId);
    if (conflicted.has(requestId) || new Set(hits.map((h) => h.id)).size > 1) {
      report.conflicts.push(requestId);
      continue;
    }
    const call = hits[0];
    if (!call) {
      report.unmatched.push(requestId);
      continue;
    }
    if (call.status === 'settled') {
      report.alreadySettled.push(requestId);
      continue;
    }
    if (call.status === 'pending' && call.createdAt >= pendingBefore) {
      report.inFlight.push(requestId);
      continue;
    }
    const cost = costMicroYen(rec, o.pricing);
    if (o.dryRun) {
      report.settled.push({
        callId: call.id,
        runId: call.runId,
        orgId: call.orgId,
        requestId,
        holdMicroYen: call.holdMicroYen,
        costMicroYen: cost,
      });
      report.releasedMicroYen += Math.max(0, call.holdMicroYen - cost);
      continue;
    }
    const changed = await withOrg(db, call.orgId, async (tx) => {
      const runId = await settleCallTx(
        tx,
        call.id,
        {
          kind: 'confirmed',
          costMicroYen: cost,
          inputTokens: rec.inputTokens,
          outputTokens: rec.outputTokens,
          ...(requestId !== call.id ? { providerRequestId: requestId } : {}),
        },
        { reconciledAt: now },
      );
      if (!runId) return false;
      await recordAudit(tx, {
        orgId: call.orgId,
        actorUserId: null,
        action: 'ai.usage_reconciled',
        targetType: 'ai_run',
        targetId: runId,
        data: {
          via: 'admin-cli',
          source: o.source,
          callId: call.id,
          requestId,
          from: call.status,
          holdYen: call.holdMicroYen / 1_000_000,
          costYen: cost / 1_000_000,
          inputTokens: rec.inputTokens,
          outputTokens: rec.outputTokens,
        },
      });
      return true;
    });
    if (!changed) {
      // 照合の間に別の精算が済んだ
      report.alreadySettled.push(requestId);
      continue;
    }
    report.settled.push({
      callId: call.id,
      runId: call.runId,
      orgId: call.orgId,
      requestId,
      holdMicroYen: call.holdMicroYen,
      costMicroYen: cost,
    });
    report.releasedMicroYen += Math.max(0, call.holdMicroYen - cost);
  }

  // 照合の後も押さえたままの推論（記録が届いていないもの）
  const [rest] = await withSystem(db, (tx) =>
    tx
      .select({
        calls: sql<number>`count(*)::int`,
        held: sql<string>`coalesce(sum(${aiRunCalls.holdMicroYen}), 0)`,
      })
      .from(aiRunCalls)
      .where(
        or(
          sql`${aiRunCalls.status} = 'unconfirmed'`,
          and(sql`${aiRunCalls.status} = 'pending'`, lt(aiRunCalls.createdAt, pendingBefore)),
        ),
      ),
  );
  // 試しの実行（dryRun）では、精算するはずの分も押さえたままとして数える
  report.remaining = { calls: rest?.calls ?? 0, heldMicroYen: Number(rest?.held ?? 0) };
  return report;
}
