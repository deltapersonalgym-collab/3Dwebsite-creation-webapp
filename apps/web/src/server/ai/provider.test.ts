import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AiError, costMicroYen, extractJson, OpenAiCompatibleProvider } from './provider';

// OpenAI 互換サーバーの代わりに、応答を選べるローカルの HTTP サーバーを立てる
let server: Server;
let baseUrl = '';
const seen: {
  body: Record<string, unknown>;
  auth: string | undefined;
  clientRequestId: string | undefined;
}[] = [];

async function readBody(req: IncomingMessage) {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  return JSON.parse(raw) as Record<string, unknown>;
}

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const body = await readBody(req);
    seen.push({
      body,
      auth: req.headers.authorization,
      clientRequestId: req.headers['x-client-request-id'] as string | undefined,
    });
    const mode = String((body.messages as { content: string }[])[1]?.content ?? '');
    // 推論サービスの要求の ID（P1-D13-5）：見出しの x-request-id と本文の id
    if (mode === 'reqid-header')
      return res
        .writeHead(200, { 'content-type': 'application/json', 'x-request-id': 'req_abc-123' })
        .end('{"id":"chatcmpl-1","choices":[{"message":{"content":"{}"}}]}');
    if (mode === 'reqid-body')
      return res
        .writeHead(200, { 'content-type': 'application/json' })
        .end('{"id":"chatcmpl-9z","choices":[{"message":{"content":"{}"}}]}');
    if (mode === 'reqid-bad')
      return res
        .writeHead(200, { 'content-type': 'application/json' })
        .end('{"id":"bad id with spaces","choices":[{"message":{"content":"{}"}}]}');
    if (mode === 'reqid-429') return res.writeHead(429, { 'x-request-id': 'req_rate-1' }).end('{}');
    if (mode === 'slow') return; // 応答しない（時間切れ）
    if (mode === '429') return res.writeHead(429).end('{}');
    if (mode === '500') return res.writeHead(500).end('{}');
    if (mode === '400') return res.writeHead(400).end('{"error":"bad model"}');
    if (mode === '408') return res.writeHead(408).end('{"error":{"message":"request timeout"}}');
    // 誤りの応答に利用量の報告が付く形（再監査の指摘 5）
    if (mode === '429zero')
      return res
        .writeHead(429, { 'content-type': 'application/json' })
        .end('{"error":"slow down","usage":{"prompt_tokens":0,"completion_tokens":0}}');
    if (mode === '503usage')
      return res
        .writeHead(503, { 'content-type': 'application/json' })
        .end('{"error":"overloaded","usage":{"prompt_tokens":1200,"completion_tokens":50}}');
    if (mode === '400partial')
      return res
        .writeHead(400, { 'content-type': 'application/json' })
        .end('{"error":"bad","usage":{"prompt_tokens":1200}}');
    if (mode === 'empty') return res.writeHead(200).end('{"choices":[]}');
    if (mode === 'notjson') return res.writeHead(200).end('<html>proxy</html>');
    // 利用量の報告の形（D-13、再監査の指摘 4）
    const usage: Record<string, unknown> | undefined =
      mode === 'nousage'
        ? undefined
        : mode === 'zero'
          ? { prompt_tokens: 0, completion_tokens: 0 }
          : mode === 'negative'
            ? { prompt_tokens: -5, completion_tokens: 300 }
            : mode === 'string'
              ? { prompt_tokens: '1200', completion_tokens: 300 }
              : mode === 'fraction'
                ? { prompt_tokens: 1200.5, completion_tokens: 300 }
                : mode === 'partial'
                  ? { prompt_tokens: 1200 }
                  : { prompt_tokens: 1200, completion_tokens: 300 };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        choices: [{ message: { content: '{"status":"ok"}' }, finish_reason: 'stop' }],
        ...(usage ? { usage } : {}),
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
const ask = (
  p: OpenAiCompatibleProvider,
  content: string,
  signal?: AbortSignal,
  clientRequestId?: string,
) =>
  p.complete({
    ...(clientRequestId ? { clientRequestId } : {}),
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

describe('利用量の報告と、要求が届いたか（D-13、再監査の指摘 4）', () => {
  it('正しい利用量は確かな値。明示の 0 も確かな 0', async () => {
    const ok = await ask(provider(), 'ok');
    expect([ok.usageConfirmed, ok.usage]).toEqual([true, { inputTokens: 1200, outputTokens: 300 }]);
    const zero = await ask(provider(), 'zero');
    expect([zero.usageConfirmed, zero.usage]).toEqual([true, { inputTokens: 0, outputTokens: 0 }]);
  });

  it('利用量の報告がない・不正（負・文字列・小数・片方だけ）なら確かな値として扱わない（0 にしない）', async () => {
    for (const mode of ['nousage', 'negative', 'string', 'fraction', 'partial']) {
      const r = await ask(provider(), mode);
      expect([mode, r.usageConfirmed]).toEqual([mode, false]);
    }
  });

  it('送った後の時間切れ・中止・サービスの障害・読めない応答は「届いた可能性あり」、利用量は確かめられない', async () => {
    const t = await fail(ask(provider(), 'slow'));
    expect([t.code, t.dispatched, t.usageConfirmed]).toEqual(['ai_timeout', true, false]);
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 50);
    const c = await fail(ask(provider({ timeoutMs: 5000 }), 'slow', ac.signal));
    expect([c.code, c.dispatched]).toEqual(['ai_cancelled', true]);
    const e500 = await fail(ask(provider(), '500'));
    expect([e500.code, e500.dispatched]).toEqual(['ai_unavailable', true]);
    const bad = await fail(ask(provider(), 'notjson'));
    expect([bad.code, bad.dispatched, bad.usageConfirmed]).toEqual([
      'ai_invalid_output',
      true,
      false,
    ]);
  });

  it('「届いていない」は送る前の失敗だと分かるもの（接続を拒まれた・送る前の中止）だけ', async () => {
    // 閉じたポート（接続を拒まれる）
    const closed = await new Promise<number>((resolve) => {
      const s = createServer();
      s.listen(0, '127.0.0.1', () => {
        const port = (s.address() as AddressInfo).port;
        s.close(() => resolve(port));
      });
    });
    const refused = await fail(ask(provider({ baseUrl: `http://127.0.0.1:${closed}/v1` }), 'ok'));
    expect([refused.code, refused.dispatched]).toEqual(['ai_unavailable', false]);
    const ac = new AbortController();
    ac.abort();
    const before = await fail(ask(provider(), 'ok', ac.signal));
    expect([before.code, before.dispatched]).toEqual(['ai_cancelled', false]);
  });
});

describe('HTTP の誤りの応答の精算（D-13、再監査の指摘 5）', () => {
  it('408・429・400・500 の応答は「届いている」。利用量の報告がなければ確かめられない（再試行の可否は従来どおり）', async () => {
    const cases = [
      ['408', 'ai_rejected', false],
      ['429', 'ai_rate_limited', true],
      ['400', 'ai_rejected', false],
      ['500', 'ai_unavailable', true],
    ] as const;
    for (const [mode, code, retryable] of cases) {
      const e = await fail(ask(provider(), mode));
      expect([mode, e.code, e.retryable, e.dispatched, e.usageConfirmed, e.usage]).toEqual([
        mode,
        code,
        retryable,
        true,
        false,
        undefined,
      ]);
    }
    // 片方だけの利用量は確かな値ではない
    const partial = await fail(ask(provider(), '400partial'));
    expect([partial.dispatched, partial.usageConfirmed, partial.usage]).toEqual([
      true,
      false,
      undefined,
    ]);
  });

  it('誤りの応答に確かな利用量の報告（明示の 0 を含む）があれば、その値を確かな利用量とする', async () => {
    const zero = await fail(ask(provider(), '429zero'));
    expect([zero.code, zero.retryable, zero.dispatched, zero.usageConfirmed]).toEqual([
      'ai_rate_limited',
      true,
      true,
      true,
    ]);
    expect(zero.usage).toMatchObject({ inputTokens: 0, outputTokens: 0, calls: 1 });
    const used = await fail(ask(provider(), '503usage'));
    expect([used.code, used.dispatched, used.usageConfirmed]).toEqual([
      'ai_unavailable',
      true,
      true,
    ]);
    expect(used.usage).toMatchObject({ inputTokens: 1200, outputTokens: 50, calls: 1 });
  });
});

describe('要求に足す項目（AI_REQUEST_EXTRA、P1）', () => {
  it('思考の制御などを要求に足し、モデル・メッセージ・出力の上限・応答形式はこちらの値が優先する', async () => {
    await ask(
      provider({
        extraBody: {
          chat_template_kwargs: { enable_thinking: false },
          // 設定の検査を通らない名前でも、送る値は上書きされない（二重の守り）
          max_tokens: 99_999,
          model: 'other/model',
          response_format: { type: 'text' },
        },
      }),
      'ok',
    );
    const body = seen.at(-1)!.body;
    expect(body.chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(body.max_tokens).toBe(100);
    expect(body.model).toBe('example/model');
    expect(body.response_format).toEqual({ type: 'json_object' });
    await ask(provider(), 'ok');
    expect(seen.at(-1)!.body.chat_template_kwargs).toBeUndefined();
  });
});

describe('推論サービスの記録との照合のための要求の ID（P1-D13-5）', () => {
  it('推論1回の記録の ID を要求の見出しで送る（設定がなければ送らない）', async () => {
    await ask(
      provider({ clientRequestIdHeader: 'X-Client-Request-Id' }),
      'ok',
      undefined,
      'call-1',
    );
    expect(seen.at(-1)!.clientRequestId).toBe('call-1');
    await ask(provider(), 'ok', undefined, 'call-2');
    expect(seen.at(-1)!.clientRequestId).toBeUndefined();
  });

  it('推論サービスの要求の ID は見出しの x-request-id、なければ本文の id。形の不正な ID は記録しない', async () => {
    expect((await ask(provider(), 'reqid-header')).providerRequestId).toBe('req_abc-123');
    expect((await ask(provider(), 'reqid-body')).providerRequestId).toBe('chatcmpl-9z');
    expect((await ask(provider(), 'reqid-bad')).providerRequestId).toBeNull();
    const e = await fail(ask(provider(), 'reqid-429'));
    expect(e.providerRequestId).toBe('req_rate-1');
    expect((await fail(ask(provider(), 'slow'))).providerRequestId).toBeNull();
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
