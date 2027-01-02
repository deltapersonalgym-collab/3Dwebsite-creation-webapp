/**
 * 営業カレンダーの拡張のサーバー。
 *
 *   POST /hooks             プラットフォームからのイベント（署名を確かめ、同じイベントの再送は1回だけ処理する）
 *   GET  /blocks/calendar   公開ページの枠（?vx= の署名した文脈を確かめて、カレンダーを返す）
 *   GET  /static/block.js   枠の中のスクリプト（SDK の notifyBlockReady で表示できたことを知らせる）
 *   GET  /status            導入ごとの状態（STATUS_TOKEN を指定したときだけ。動作確認用）
 *   GET  /healthz
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import {
  ExtensionApiError,
  ExtensionClient,
  SignatureError,
  verifyBlockContext,
  verifyWebhook,
  type ExtensionEvent,
} from '@voxigon/extension-sdk';
import { escapeHtml, parseHolidays, renderCalendar, type CalendarOptions } from './calendar';
import { Store } from './store';

export interface AppConfig {
  /** プラットフォームの URL（例 https://app.example.jp） */
  platformUrl: string;
  /** manifest の id（API のアクセスの鍵を受け取るときの利用者名） */
  extensionId: string;
  /** 登録したときに一度だけ表示された秘密鍵（vxs_…） */
  secret: string;
  store?: Store;
  /** 動作確認用の GET /status の鍵（未指定なら /status は 404） */
  statusToken?: string;
  /** 試験用 */
  fetch?: typeof fetch;
  now?: () => Date;
  log?: (msg: string, data?: Record<string, unknown>) => void;
}

const MAX_BODY = 1024 * 1024;

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function send(
  res: ServerResponse,
  status: number,
  body: string,
  headers: Record<string, string> = {},
) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'x-content-type-options': 'nosniff',
    ...headers,
  });
  res.end(body);
}
const json = (res: ServerResponse, status: number, body: unknown) =>
  send(res, status, JSON.stringify(body));

/** 枠の中のページ。公開ページはどの独自ドメインにもなりうるので frame-ancestors は * にする */
const BLOCK_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'content-security-policy':
    "default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; img-src 'self' data:; frame-ancestors *; base-uri 'none'; form-action 'none'",
  'referrer-policy': 'no-referrer',
  'cache-control': 'private, max-age=60',
};

const STYLE = `
:root{color-scheme:light;font-family:system-ui,-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif;color:#1c1f23}
body{margin:0;background:transparent}
main{padding:12px 4px}
h2{font-size:1.1rem;margin:0 0 8px}
.months{display:flex;flex-wrap:wrap;gap:16px}
table{border-collapse:collapse;min-width:240px;flex:1}
caption{text-align:left;font-weight:600;padding:4px 0}
th,td{text-align:center;padding:4px 2px;font-size:.9rem;border:1px solid #e3e5e8;width:14.28%}
th:first-child,td:first-child{color:#b42318}
td.closed{background:#fdecea;color:#b42318}
td small{display:block;font-size:.65rem}
td.today span{display:inline-block;min-width:1.6em;border-radius:999px;background:#1f5eff;color:#fff}
.legend,.hours,.note{margin:8px 0 0;font-size:.85rem}
.key{display:inline-block;padding:0 6px;background:#fdecea;color:#b42318;border-radius:4px}
`;

/** 枠の中のページ。ready が false なら表示できたことを知らせない（公開ページは代わりの表示に戻す） */
function blockPage(content: string, ready = true) {
  const script = ready ? '<script src="/static/block.js" defer></script>' : '';
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>営業カレンダー</title><style>${STYLE}</style></head><body><main id="calendar">${content}</main>${script}</body></html>`;
}

/** 枠の中のスクリプトを SDK ごと1つにまとめる（起動後の最初の要求で作り、以後は使い回す） */
let blockScript: Promise<string> | null = null;
async function buildBlockScript(): Promise<string> {
  const { build } = await import('esbuild');
  const r = await build({
    entryPoints: [fileURLToPath(new URL('./block-client.ts', import.meta.url))],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: 'es2020',
    minify: true,
  });
  return r.outputFiles[0]!.text;
}

const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v : fallback);

export function createApp(config: AppConfig) {
  const store = config.store ?? new Store();
  const now = config.now ?? (() => new Date());
  const log = config.log ?? (() => undefined);
  const clients = new Map<string, ExtensionClient>();
  const clientFor = (installationId: string) => {
    let c = clients.get(installationId);
    if (!c) {
      c = new ExtensionClient({
        baseUrl: config.platformUrl,
        extensionId: config.extensionId,
        secret: config.secret,
        installationId,
        fetch: config.fetch,
      });
      clients.set(installationId, c);
    }
    return c;
  };

  /** イベントを処理する。API の失敗は投げて、プラットフォームに送り直してもらう */
  async function handleEvent(event: ExtensionEvent) {
    const { installationId, siteId } = event;
    switch (event.type) {
      case 'installation.created':
      case 'installation.updated':
      case 'installation.enabled':
      case 'installation.disabled':
        store.upsert(installationId, siteId, {
          version: event.data.version,
          status: event.data.status,
          permissions: event.data.permissions,
        });
        return;
      case 'installation.deleted':
        // 削除されたら、その導入のために保存したデータを消す
        store.remove(installationId);
        clients.delete(installationId);
        return;
      case 'site.published': {
        const client = clientFor(installationId);
        const inst = await client.getInstallation();
        const site = await client.getSite();
        let hours: string | null = null;
        if (inst.permissions.includes('facts.read')) {
          const facts = await client.listFacts();
          hours =
            facts.find((f) => f.key === 'business_hours' || f.label.includes('営業時間'))?.value ??
            null;
        }
        store.upsert(installationId, siteId, {
          version: inst.version,
          status: inst.status,
          permissions: inst.permissions,
          siteName: site.name,
          publishedUrl: event.data.url,
          publishedPages: event.data.pages.length,
          lastPublishedAt: event.data.publishedAt,
          hours,
        });
        return;
      }
      default:
        // 受け取りを選んでいないイベント（form.submitted など）は何もしない
        return;
    }
  }

  async function hooks(req: IncomingMessage, res: ServerResponse) {
    const raw = await readBody(req);
    let event: ExtensionEvent;
    try {
      event = verifyWebhook(config.secret, raw, req.headers);
    } catch (err) {
      if (err instanceof SignatureError) {
        log('signature rejected', { code: err.code });
        return json(res, 401, { error: { code: `signature_${err.code}`, message: err.message } });
      }
      throw err;
    }
    if (store.hasSeen(event.id)) return json(res, 200, { ok: true, duplicate: true });
    try {
      await handleEvent(event);
    } catch (err) {
      // 2xx 以外を返すと、プラットフォームが間隔をあけて同じイベントを送り直す
      const status = err instanceof ExtensionApiError ? err.status : 0;
      log('event failed', { type: event.type, status, message: (err as Error).message });
      return json(res, 503, { error: { code: 'temporarily_unavailable' } });
    }
    store.markSeen(event.id);
    const cur = store.get(event.installationId);
    if (cur) store.upsert(event.installationId, event.siteId, { events: cur.events + 1 });
    log('event handled', { type: event.type, installationId: event.installationId });
    return json(res, 200, { ok: true });
  }

  function block(url: URL, res: ServerResponse) {
    let ctx;
    try {
      ctx = verifyBlockContext(config.secret, url.searchParams.get('vx'), {
        now: now().getTime(),
      });
    } catch (err) {
      // 表示できたことを知らせないので、公開ページはサイト側の代わりの表示に戻す
      const message = err instanceof SignatureError ? err.message : '表示できません';
      return send(res, 403, blockPage(`<p>${escapeHtml(message)}</p>`, false), BLOCK_HEADERS);
    }
    const state = store.get(ctx.installationId);
    if (state?.status === 'disabled')
      return send(res, 403, blockPage('<p>この拡張は無効になっています</p>', false), BLOCK_HEADERS);
    const s = ctx.settings;
    const closed = str(s.closedWeekdays, 'sat_sun');
    const opts: CalendarOptions = {
      today: now(),
      months: typeof s.months === 'number' ? s.months : 2,
      closedWeekdays: closed === 'sun' || closed === 'none' ? closed : 'sat_sun',
      holidays: parseHolidays(s.holidays),
      title: str(s.title, '営業カレンダー') || '営業カレンダー',
      note: str(s.note) || undefined,
      hours: state?.hours ?? null,
    };
    return send(res, 200, blockPage(renderCalendar(opts)), BLOCK_HEADERS);
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/healthz') return json(res, 200, { ok: true });
    if (req.method === 'POST' && url.pathname === '/hooks') return hooks(req, res);
    if (req.method === 'GET' && url.pathname === '/blocks/calendar') return block(url, res);
    if (req.method === 'GET' && url.pathname === '/static/block.js') {
      blockScript ??= buildBlockScript();
      return send(res, 200, await blockScript, {
        'content-type': 'text/javascript; charset=utf-8',
        'cache-control': 'public, max-age=300',
      });
    }
    if (req.method === 'GET' && url.pathname === '/status' && config.statusToken) {
      if (req.headers.authorization !== `Bearer ${config.statusToken}`)
        return json(res, 401, { error: { code: 'unauthorized' } });
      return json(res, 200, { installations: store.all() });
    }
    return json(res, 404, { error: { code: 'not_found' } });
  }

  const server: Server = createServer((req, res) => {
    handle(req, res).catch((err: unknown) => {
      log('request failed', { message: (err as Error).message });
      if (!res.headersSent) json(res, 500, { error: { code: 'internal' } });
      else res.end();
    });
  });
  return { server, store, handleEvent };
}
