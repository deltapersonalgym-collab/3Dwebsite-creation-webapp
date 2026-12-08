import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AiError, costMicroYen, extractJson, OpenAiCompatibleProvider } from './provider';

// OpenAI 互換サーバーの代わりに、応答を選べるローカルの HTTP サーバーを立てる
let server: Server;
let baseUrl = '';
const seen: { body: Record<string, unknown>; auth: string | undefined }[] = [];

async function readBody(req: IncomingMessage) {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  return JSON.parse(raw) as Record<string, unknown>;
}

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const body = await readBody(req);
    seen.push({ body, auth: req.headers.authorization });
    const mode = String((body.messages as { content: string }[])[1]?.content ?? '');
    if (mode === 'slow') return; // 応答しない（時間切れ）
    if (mode === '429') return res.writeHead(429).end('{}');
    if (mode === '500') return res.writeHead(500).end('{}');
    if (mode === '400') return res.writeHead(400).end('{"error":"bad model"}');
    if (mode === 'empty') return res.writeHead(200).end('{"choices":[]}');
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        choices: [{ message: { content: '{"status":"ok"}' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1200, completion_tokens: 300 },
      }),
    );
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const provider = (opts: Partial<ConstructorParameters<typeof OpenAiCompatibleProvider>[0]> = {}) =>
  new OpenAiCompatibleProvider({
    baseUrl,
    apiKey: 'test-key',
    model: 'example/model',
    revision: 'r1',
    responseFormat: 'json_object',
    timeoutMs: 300,
    ...opts,
  });
/** 失敗するはずの呼び出しから AiError を取り出す */
const fail = (p: Promise<unknown>) =>
  p.then(
    () => {
      throw new Error('成功してしまった');
    },
    (e: unknown) => {
      if (!(e instanceof AiError)) throw e;
      return e;
    },
  );
const ask = (p: OpenAiCompatibleProvider, content: string, signal?: AbortSignal) =>
  p.complete({
    messages: [
      { role: 'system', content: 's' },
      { role: 'user', content },
    ],
    schemaName: 'x',
    jsonSchema: { type: 'object' },
    maxTokens: 100,
    temperature: 0.1,
    signal,
  });

describe('OpenAI 互換の推論アダプター', () => {
  it('応答本文と利用量を返し、モデル・応答形式・鍵を送る', async () => {
    const r = await ask(provider(), 'ok');
    expect(r.text).toBe('{"status":"ok"}');
    expect(r.usage).toEqual({ inputTokens: 1200, outputTokens: 300 });
    const last = seen.at(-1)!;
    expect(last.body.model).toBe('example/model');
    expect(last.body.response_format).toEqual({ type: 'json_object' });
    expect(last.auth).toBe('Bearer test-key');
    await ask(provider({ responseFormat: 'json_schema' }), 'ok');
    expect(seen.at(-1)!.body.response_format).toEqual({
      type: 'json_schema',
      json_schema: { name: 'x', schema: { type: 'object' } },
    });
  });

  it('混雑・障害は再試行可、要求の誤りは再試行しない', async () => {
    const e429 = await fail(ask(provider(), '429'));
    expect([e429.code, e429.retryable]).toEqual(['ai_rate_limited', true]);
    const e500 = await fail(ask(provider(), '500'));
    expect([e500.code, e500.retryable]).toEqual(['ai_unavailable', true]);
    const e400 = await fail(ask(provider(), '400'));
    expect([e400.code, e400.retryable]).toEqual(['ai_rejected', false]);
    const empty = await fail(ask(provider(), 'empty'));
    expect(empty.code).toBe('ai_invalid_output');
  });

  it('時間切れと中止を区別する', async () => {
    const t = await fail(ask(provider(), 'slow'));
    expect([t.code, t.retryable]).toEqual(['ai_timeout', true]);
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 50);
    const c = await fail(ask(provider({ timeoutMs: 5000 }), 'slow', ac.signal));
    expect(c.code).toBe('ai_cancelled');
  });

  it('接続できないときは再試行可', async () => {
    const e = await fail(ask(provider({ baseUrl: 'http://127.0.0.1:9/v1' }), 'ok'));
    expect([e.code, e.retryable]).toEqual(['ai_unavailable', true]);
  });
});

describe('応答の読み取りと原価', () => {
  it('前置きやコードブロックがあっても JSON を取り出す', () => {
    expect(extractJson('はい。\n```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('結果: {"a":{"b":2}} です')).toEqual({ a: { b: 2 } });
    expect(() => extractJson('なし')).toThrow();
  });
  it('100万トークンあたりの単価からマイクロ円を計算する', () => {
    // 入力 1,200 × 30円 + 出力 300 × 120円 = 36,000 + 36,000 マイクロ円 = 0.072円
    expect(
      costMicroYen(
        { inputTokens: 1200, outputTokens: 300 },
        { inputYenPerMTok: 30, outputYenPerMTok: 120 },
      ),
    ).toBe(72_000);
  });
});
