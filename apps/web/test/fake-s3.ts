import http from 'node:http';
import type { AddressInfo } from 'node:net';

/** As much of an S3 server as the storage needs: one bucket, addressed by path, with the errors of the real one */
export class FakeS3 {
  readonly objects = new Map<string, { body: Buffer; type: string }>();
  /** Answers that a real server gives for a wrong setting. null: everything works */
  refuse: { status: number; code: string } | null = null;
  /** Whether requests without a signature may read */
  isPublic = false;
  private readonly server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const error = (status: number, code: string) => {
        res.writeHead(status, { 'content-type': 'application/xml' });
        res.end(
          `<?xml version="1.0"?><Error><Code>${code}</Code><Message>${code}</Message></Error>`,
        );
      };
      const [, bucket, ...rest] = new URL(req.url!, 'http://s3').pathname.split('/');
      const key = decodeURIComponent(rest.join('/'));
      const signed = !!req.headers.authorization;
      if (this.refuse) return error(this.refuse.status, this.refuse.code);
      if (!signed && !(this.isPublic && req.method === 'GET')) return error(403, 'AccessDenied');
      if (bucket !== this.bucket) return error(404, 'NoSuchBucket');
      if (req.method === 'PUT') {
        this.objects.set(key, {
          body: unchunked(Buffer.concat(chunks), req.headers),
          type: req.headers['content-type'] ?? 'application/octet-stream',
        });
        return res.writeHead(200).end();
      }
      if (req.method === 'DELETE') {
        this.objects.delete(key);
        return res.writeHead(204).end();
      }
      const object = this.objects.get(key);
      if (!object) return error(404, 'NoSuchKey');
      res.writeHead(200, { 'content-type': object.type, 'content-length': object.body.length });
      res.end(req.method === 'HEAD' ? undefined : object.body);
    });
  });

  constructor(readonly bucket: string) {}

  async start(): Promise<string> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    return this.url;
  }

  get url(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  stop(): Promise<void> {
    this.server.closeAllConnections();
    return new Promise((resolve) => this.server.close(() => resolve()));
  }
}

/** The SDK may send a body in signed or checksummed chunks: "<length in hex>[;…]\r\n<bytes>\r\n", ended by one of length 0 */
function unchunked(body: Buffer, headers: http.IncomingHttpHeaders): Buffer {
  if (!headers['content-encoding']?.includes('aws-chunked')) return body;
  const parts: Buffer[] = [];
  for (let at = 0; ; ) {
    const line = body.indexOf('\r\n', at);
    const length = parseInt(body.subarray(at, line).toString('latin1'), 16);
    if (!length) return Buffer.concat(parts);
    parts.push(body.subarray(line + 2, line + 2 + length));
    at = line + 2 + length + 2;
  }
}
