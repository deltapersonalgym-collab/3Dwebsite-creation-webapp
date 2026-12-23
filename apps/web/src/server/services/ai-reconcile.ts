/**
 * 推論サービスの利用の記録との照合（P1-D13-5）。利用量を確かめられず押さえた額のまま残っている推論（unconfirmed、
 * 推論中に止まって残った pending）を、推論サービスが出す利用の記録（要求の ID と入力・出力のトークン数）と突き合わせ、
 * 確かな原価で精算する。
 *
 * - 突き合わせは要求の ID だけで行う：推論1回の記録の ID（ai_run_calls.id。要求の見出し AI_CLIENT_REQUEST_ID_HEADER で
 *   送っている）か、推論サービスが付けた ID（provider_request_id。応答の x-request-id・本文の id）
 * - 判断の前に、すべての ID を推論（記録の行）に解決し、推論ごとにまとめる（P1-A-001）。同じ推論の 2 つの ID は
 *   記録の並び順に依らず 1 回だけ判断する：利用量が同じなら 1 回だけ精算、違えば精算せず衝突として報告する
 * - 精算は押さえ（pending）・確かめられない記録（unconfirmed）からの1回だけ。精算済みは変えない（何度流しても同じ。冪等）
 * - 原価は記録のトークン数×推論の時の単価（ai_run_calls に押さえと一緒に残した単価。P1-A-002）。今の設定の単価は
 *   使わない。推論の時の単価が記録にない推論（移行 0023 より前）は原価を決められないので精算せず、押さえたまま
 *   理由を報告する（pricingUnknown）。明示の 0 円は 0 で精算する。単価の設定が請求と合うことは請求で確かめる
 * - 精算と監査ログ（ai.usage_reconciled）は組織ごとの同じトランザクション
 * - 推論中かもしれない新しい pending（既定 1 時間以内）は触らない
 * - 同じ推論に違う利用量の記録があるもの（同じ ID・別の ID とも）、複数の推論に当たる ID とその推論は精算しない
 *   （衝突として報告）
 * - 記録のない押さえは押さえたまま（少なく数えない）
 */
import { and, inArray, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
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
  /** 精算した推論（推論の ID の順）。requestIds はその推論に当たった記録の ID（並べ替え済み） */
  settled: {
    callId: string;
    runId: string;
    orgId: string;
    requestIds: string[];
    holdMicroYen: number;
    costMicroYen: number;
  }[];
  /** 当たった推論がすでに精算済み（変えない）。記録の ID */
  alreadySettled: string[];
  /** 当たる推論がない。記録の ID */
  unmatched: string[];
  /** 精算しなかった衝突の記録の ID（同じ推論に違う利用量・複数の推論に当たる ID） */
  conflicts: string[];
  /** 衝突の内訳 */
  conflictDetails: ConflictDetail[];
  /** 推論中かもしれない pending（触らない） */
  inFlight: string[];
  /** 推論の時の単価が記録にない推論（精算しない。押さえたまま） */
  pricingUnknown: {
    callId: string;
    runId: string;
    orgId: string;
    requestIds: string[];
    holdMicroYen: number;
    explanation: string;
  }[];
  /** 照合で戻った額（押さえ − 確かな原価） */
  releasedMicroYen: number;
  /** 照合の後も押さえたままの推論（unconfirmed と古い pending） */
  remaining: { calls: number; heldMicroYen: number };
}

export interface ConflictDetail {
  /** usage_mismatch：同じ推論に違う利用量の記録。ambiguous_id：1 つの ID が複数の推論に当たる */
  reason: 'usage_mismatch' | 'ambiguous_id';
  callIds: string[];
  requestIds: string[];
}

/** 推論の時の単価が記録にない推論を精算しない理由（報告・運用のコマンドに出す） */
export const PRICING_UNKNOWN =
  '推論の時の単価の記録がない（移行 0023 より前の推論）。今の設定の単価で精算すると、単価を変えた後では誤った原価になり、明示の 0 円とも区別できないため、精算せず押さえたまま残しました（少なく数えない）';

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
    conflictDetails: [],
    inFlight: [],
    pricingUnknown: [],
    releasedMicroYen: 0,
    remaining: { calls: 0, heldMicroYen: 0 },
  };

  // 記録の ID ごとの利用量（同じ利用量の重複は 1 つ）
  const usageOf = (r: UsageRecord) => `${r.inputTokens}/${r.outputTokens}`;
  const byId = new Map<string, Map<string, UsageRecord>>();
  for (const r of input.map((x) => UsageRecord.parse(x))) {
    const m = byId.get(r.requestId) ?? new Map<string, UsageRecord>();
    m.set(usageOf(r), r);
    byId.set(r.requestId, m);
  }
  const ids = [...byId.keys()].sort();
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
            priceInputYenPerMTok: aiRunCalls.priceInputYenPerMTok,
            priceOutputYenPerMTok: aiRunCalls.priceOutputYenPerMTok,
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
  type Call = (typeof found)[number];

  // 1. すべての ID を推論に解決する（判断の前。記録の並び順に依らない）
  const groups = new Map<string, { call: Call; ids: string[] }>();
  /** 複数の推論に当たる ID に関わった推論（どれの記録か分からないので精算しない） */
  const ambiguousCalls = new Set<string>();
  for (const id of ids) {
    const hits = [
      ...new Map(
        found.filter((c) => c.id === id || c.providerRequestId === id).map((c) => [c.id, c]),
      ).values(),
    ];
    if (!hits.length) {
      report.unmatched.push(id);
      continue;
    }
    if (hits.length > 1) {
      for (const h of hits) ambiguousCalls.add(h.id);
      report.conflictDetails.push({
        reason: 'ambiguous_id',
        callIds: hits.map((h) => h.id).sort(),
        requestIds: [id],
      });
      continue;
    }
    const g = groups.get(hits[0]!.id) ?? { call: hits[0]!, ids: [] };
    g.ids.push(id);
    groups.set(g.call.id, g);
  }
  // あいまいな ID に関わった推論の、ほかの ID も同じ衝突に入れる
  for (const d of report.conflictDetails)
    for (const callId of d.callIds) {
      const g = groups.get(callId);
      if (g) d.requestIds = [...new Set([...d.requestIds, ...g.ids])].sort();
    }

  // 2. 推論ごとに 1 回だけ判断する（推論の ID の順）
  for (const [callId, { call, ids: aliases }] of [...groups].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    const requestIds = [...aliases].sort();
    if (ambiguousCalls.has(callId)) continue;
    const usages = new Map<string, UsageRecord>();
    for (const id of requestIds) for (const [k, u] of byId.get(id)!) usages.set(k, u);
    if (usages.size > 1) {
      report.conflictDetails.push({ reason: 'usage_mismatch', callIds: [callId], requestIds });
      continue;
    }
    const rec = [...usages.values()][0]!;
    if (call.status === 'settled') {
      report.alreadySettled.push(...requestIds);
      continue;
    }
    if (call.status === 'pending' && call.createdAt >= pendingBefore) {
      report.inFlight.push(...requestIds);
      continue;
    }
    if (call.priceInputYenPerMTok === null || call.priceOutputYenPerMTok === null) {
      report.pricingUnknown.push({
        callId: call.id,
        runId: call.runId,
        orgId: call.orgId,
        requestIds,
        holdMicroYen: call.holdMicroYen,
        explanation: PRICING_UNKNOWN,
      });
      continue;
    }
    const price = {
      inputYenPerMTok: call.priceInputYenPerMTok,
      outputYenPerMTok: call.priceOutputYenPerMTok,
    };
    const cost = costMicroYen(rec, price);
    const entry = {
      callId: call.id,
      runId: call.runId,
      orgId: call.orgId,
      requestIds,
      holdMicroYen: call.holdMicroYen,
      costMicroYen: cost,
    };
    if (o.dryRun) {
      report.settled.push(entry);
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
          requestIds,
          from: call.status,
          holdYen: call.holdMicroYen / 1_000_000,
          costYen: cost / 1_000_000,
          priceInputYenPerMTok: price.inputYenPerMTok,
          priceOutputYenPerMTok: price.outputYenPerMTok,
          inputTokens: rec.inputTokens,
          outputTokens: rec.outputTokens,
        },
      });
      return true;
    });
    if (!changed) {
      // 照合の間に別の精算が済んだ
      report.alreadySettled.push(...requestIds);
      continue;
    }
    report.settled.push(entry);
    report.releasedMicroYen += Math.max(0, call.holdMicroYen - cost);
  }
  report.conflictDetails.sort((a, b) =>
    a.requestIds[0]! < b.requestIds[0]! ? -1 : a.requestIds[0]! > b.requestIds[0]! ? 1 : 0,
  );
  report.conflicts = [...new Set(report.conflictDetails.flatMap((d) => d.requestIds))].sort();
  report.alreadySettled.sort();
  report.inFlight.sort();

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
