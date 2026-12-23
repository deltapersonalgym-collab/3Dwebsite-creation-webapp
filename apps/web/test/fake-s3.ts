import http from 'node:http';
import type { AddressInfo } from 'node:net';

interface Version {
  id: string;
  at: Date;
  /** null: the marker of a deletion */
  content: { body: Buffer; type: string } | null;
}

/** As much of an S3 server as the storage needs: one bucket, addressed by path, with the errors of the real one */
export class FakeS3 {
  /** Every file with its versions, the newest first */
  readonly versions = new Map<string, Version[]>();
  /** Answers that a real server gives for a wrong setting. null: everything works */
  refuse: { status: number; code: string } | null = null;
  /** Whether requests without a signature may read */
  isPublic = false;
  /** Whether deleted and replaced files stay in the bucket. null: a store that does not know versions */
  keepsVersions: boolean | null = false;
  /** Versions in one answer of the list */
  pageSize = 1000;
  /** Whether the list has the deletions of a file after all its contents, and not where they belong in time */
  deletionsLast = false;
  now = () => new Date();
  private count = 0;

  private readonly server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const xml = (status: number, body: string) => {
        res.writeHead(status, { 'content-type': 'application/xml' });
        res.end(`<?xml version="1.0" encoding="UTF-8"?>${body}`);
      };
      const error = (status: number, code: string) =>
        xml(status, `<Error><Code>${code}</Code><Message>${code}</Message></Error>`);
      const { pathname, searchParams: query } = new URL(req.url!, 'http://s3');
      const [, bucket, ...rest] = pathname.split('/');
      const key = decodeURIComponent(rest.join('/'));
      const signed = !!req.headers.authorization;
      if (this.refuse) return error(this.refuse.status, this.refuse.code);
      if (!signed && !(this.isPublic && req.method === 'GET')) return error(403, 'AccessDenied');
      if (bucket !== this.bucket) return error(404, 'NoSuchBucket');
      if (query.has('versioning') || query.has('versions')) {
        if (this.keepsVersions === null) return error(501, 'NotImplemented');
        if (query.has('versions')) return xml(200, this.list(query));
        const status = this.keepsVersions ? '<Status>Enabled</Status>' : '';
        return xml(200, `<VersioningConfiguration>${status}</VersioningConfiguration>`);
      }
      if (query.get('list-type') === '2') return xml(200, this.folder(query));
      if (req.method === 'PUT') {
        const id = this.add(key, {
          body: unchunked(Buffer.concat(chunks), req.headers),
          type: req.headers['content-type'] ?? 'application/octet-stream',
        });
        return res.writeHead(200, id ? { 'x-amz-version-id': id } : {}).end();
      }
      if (req.method === 'DELETE') {
        const id = query.get('versionId');
        if (id || !this.keepsVersions) this.remove(key, id);
        else this.add(key, null);
        return res.writeHead(204).end();
      }
      const object = this.object(key);
      if (!object) return error(404, 'NoSuchKey');
      res.writeHead(200, { 'content-type': object.type, 'content-length': object.body.length });
      res.end(req.method === 'HEAD' ? undefined : object.body);
    });
  });

  constructor(readonly bucket: string) {}

  /** The names of the files that can be read */
  get files(): string[] {
    return [...this.versions.keys()].filter((key) => this.object(key)).sort();
  }

  object(key: string) {
    return this.versions.get(key)?.[0]?.content ?? null;
  }

  private add(key: string, content: Version['content']): string | null {
    const id = `v${++this.count}`;
    const older = this.keepsVersions ? (this.versions.get(key) ?? []) : [];
    this.versions.set(key, [{ id, at: this.now(), content }, ...older]);
    return this.keepsVersions ? id : null;
  }

  private remove(key: string, id: string | null) {
    const left = id ? (this.versions.get(key) ?? []).filter((v) => v.id !== id) : [];
    if (left.length > 0) this.versions.set(key, left);
    else this.versions.delete(key);
  }

  /** The answer to ListObjectVersions: contents and deletions apart, as many as fit */
  private list(query: URLSearchParams): string {
    const all = [...this.versions.keys()].sort().flatMap((key) => {
      const file = this.versions.get(key)!.map((v, i) => ({ ...v, key, latest: i === 0 }));
      if (this.deletionsLast) file.sort((a, b) => Number(!a.content) - Number(!b.content));
      return file;
    });
    const last = all.findIndex(
      (v) => v.key === query.get('key-marker') && v.id === query.get('version-id-marker'),
    );
    const page = all.slice(last + 1, last + 1 + this.pageSize);
    const end = page.at(-1);
    const more = last + 1 + page.length < all.length;
    const entries = page.map((v) => {
      const tag = v.content ? 'Version' : 'DeleteMarker';
      return `<${tag}><Key>${v.key}</Key><VersionId>${v.id}</VersionId><IsLatest>${v.latest}</IsLatest><LastModified>${v.at.toISOString()}</LastModified></${tag}>`;
    });
    return `<ListVersionsResult><Name>${this.bucket}</Name><IsTruncated>${more}</IsTruncated>${
      more
        ? `<NextKeyMarker>${end!.key}</NextKeyMarker><NextVersionIdMarker>${end!.id}</NextVersionIdMarker>`
        : ''
    }${entries.join('')}</ListVersionsResult>`;
  }

  /** The answer to ListObjectsV2: the files whose names begin with a prefix, as many as fit */
  private folder(query: URLSearchParams): string {
    const all = this.files.filter((key) => key.startsWith(query.get('prefix') ?? ''));
    const last = all.indexOf(query.get('continuation-token') ?? '');
    const page = all.slice(last + 1, last + 1 + this.pageSize);
    const more = last + 1 + page.length < all.length;
    const entries = page.map(
      (key) =>
        `<Contents><Key>${key}</Key><LastModified>${this.versions.get(key)![0]!.at.toISOString()}</LastModified></Contents>`,
    );
    return `<ListBucketResult><Name>${this.bucket}</Name><IsTruncated>${more}</IsTruncated>${
      more ? `<NextContinuationToken>${page.at(-1)}</NextContinuationToken>` : ''
    }${entries.join('')}</ListBucketResult>`;
  }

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
