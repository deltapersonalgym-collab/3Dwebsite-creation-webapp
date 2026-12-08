import dgram from 'node:dgram';

/**
 * 試験用の小さな DNS サーバー（UDP。TXT・CNAME・A・AAAA だけ）。独自ドメインの所有確認を、
 * 本番と同じ DNS 問い合わせの経路（node:dns の Resolver）で試すために使う。
 */
export type RecordType = 'TXT' | 'CNAME' | 'A' | 'AAAA';
const TYPES: Record<number, RecordType> = { 16: 'TXT', 5: 'CNAME', 1: 'A', 28: 'AAAA' };
const CODES: Record<RecordType, number> = { TXT: 16, CNAME: 5, A: 1, AAAA: 28 };

export class FakeDns {
  private records = new Map<string, Partial<Record<RecordType, string[]>>>();
  private socket = dgram.createSocket('udp4');
  port = 0;

  set(name: string, type: RecordType, values: string[]) {
    const key = name.toLowerCase().replace(/\.$/, '');
    const entry = this.records.get(key) ?? {};
    entry[type] = values;
    this.records.set(key, entry);
  }

  clear(name?: string) {
    if (name) this.records.delete(name.toLowerCase());
    else this.records.clear();
  }

  async start(port = 0): Promise<string> {
    this.socket.on('message', (msg, rinfo) => {
      try {
        const res = this.answer(msg);
        this.socket.send(res, rinfo.port, rinfo.address);
      } catch {
        // 壊れた問い合わせは無視する
      }
    });
    await new Promise<void>((resolve) => this.socket.bind(port, '127.0.0.1', resolve));
    this.port = this.socket.address().port;
    return `127.0.0.1:${this.port}`;
  }

  stop(): Promise<void> {
    return new Promise((resolve) => this.socket.close(() => resolve()));
  }

  private answer(q: Buffer): Buffer {
    const id = q.readUInt16BE(0);
    let off = 12;
    const labels: string[] = [];
    while (q[off] !== 0) {
      const len = q[off]!;
      labels.push(q.subarray(off + 1, off + 1 + len).toString('latin1'));
      off += len + 1;
    }
    off += 1;
    const qtype = q.readUInt16BE(off);
    const question = q.subarray(12, off + 4);
    const name = labels.join('.').toLowerCase();
    const entry = this.records.get(name);
    const type = TYPES[qtype];
    const values = (type && entry?.[type]) ?? [];
    const answers = values.map((v) => {
      const rdata = encodeRdata(type!, v);
      const rr = Buffer.alloc(12);
      rr.writeUInt16BE(0xc00c, 0); // 質問の名前を指す
      rr.writeUInt16BE(CODES[type!], 2);
      rr.writeUInt16BE(1, 4); // IN
      rr.writeUInt32BE(0, 6); // TTL
      rr.writeUInt16BE(rdata.length, 10);
      return Buffer.concat([rr, rdata]);
    });
    const header = Buffer.alloc(12);
    header.writeUInt16BE(id, 0);
    // 応答・再帰可。名前自体がなければ NXDOMAIN
    header.writeUInt16BE(entry ? 0x8180 : 0x8183, 2);
    header.writeUInt16BE(1, 4);
    header.writeUInt16BE(answers.length, 6);
    return Buffer.concat([header, question, ...answers]);
  }
}

function encodeName(name: string): Buffer {
  const parts = name.replace(/\.$/, '').split('.');
  return Buffer.concat([
    ...parts.map((p) => Buffer.concat([Buffer.from([p.length]), Buffer.from(p, 'latin1')])),
    Buffer.from([0]),
  ]);
}

function encodeRdata(type: RecordType, value: string): Buffer {
  switch (type) {
    case 'TXT': {
      const chunks: Buffer[] = [];
      const b = Buffer.from(value, 'utf8');
      for (let i = 0; i < b.length || i === 0; i += 255) {
        const c = b.subarray(i, i + 255);
        chunks.push(Buffer.from([c.length]), c);
      }
      return Buffer.concat(chunks);
    }
    case 'CNAME':
      return encodeName(value);
    case 'A':
      return Buffer.from(value.split('.').map(Number));
    case 'AAAA': {
      const [head = '', tail = ''] = value.split('::');
      const h = head ? head.split(':') : [];
      const t = tail ? tail.split(':') : [];
      const groups = value.includes('::')
        ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t]
        : value.split(':');
      const out = Buffer.alloc(16);
      groups.forEach((g, i) => out.writeUInt16BE(parseInt(g, 16), i * 2));
      return out;
    }
  }
}
