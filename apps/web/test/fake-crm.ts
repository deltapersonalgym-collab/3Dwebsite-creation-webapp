import http from 'node:http';

/**
 * 試験用の CRM（Webhook の受け手）。届いた要求を記録し、指定した状態コードを返す。
 * 結合試験ではプロセス内で、E2E では `node --experimental-strip-types test/fake-crm.ts <port>` で動かす。
 * E2E からは GET /_requests で記録を、POST /_respond {status, times} で応答を変える。
 */
export interface CrmRequest {
  path: string;
  headers: Record<string, string>;
  body: string;
}

export class FakeCrm {
  readonly requests: CrmRequest[] = [];
  /** 先頭から順に使う状態コード（空なら 200） */
  private queue: number[] = [];
  private server = http.createServer((req, res) => this.handle(req, res));
  url = '';

  /** 次の times 回、status を返す */
  respondWith(status: number, times = 1) {
    for (let i = 0; i < times; i++) this.queue.push(status);
  }

  reset() {
    this.requests.length = 0;
    this.queue = [];
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      const url = req.url ?? '/';
      if (req.method === 'GET' && url === '/_requests') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(this.requests));
        return;
      }
      if (req.method === 'POST' && url === '/_respond') {
        const { status = 200, times = 1 } = JSON.parse(body || '{}') as {
          status?: number;
          times?: number;
        };
        this.respondWith(status, times);
        res.writeHead(204).end();
        return;
      }
      if (req.method === 'POST' && url === '/_reset') {
        this.reset();
        res.writeHead(204).end();
        return;
      }
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers[k] = v;
      this.requests.push({ path: url, headers, body });
      const status = this.queue.shift() ?? 200;
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(status < 300 ? { received: true } : { error: 'unavailable' }));
    });
  }

  async start(port = 0): Promise<string> {
    await new Promise<void>((resolve) => this.server.listen(port, '127.0.0.1', resolve));
    const addr = this.server.address();
    const p = typeof addr === 'object' && addr ? addr.port : port;
    this.url = `http://127.0.0.1:${p}`;
    return this.url;
  }

  close(): Promise<void> {
    return new Promise((resolve) => this.server.close(() => resolve()));
  }
}

// E2E 用に単独で起動する
if (process.argv[1]?.endsWith('fake-crm.ts')) {
  const crm = new FakeCrm();
  void crm
    .start(Number(process.argv[2] ?? 4010))
    .then((url) => process.stdout.write(`fake CRM: ${url}\n`));
}
