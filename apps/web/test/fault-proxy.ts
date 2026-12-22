import net from 'node:net';
import { TLSSocket } from 'node:tls';

type Mode =
  /** Forward everything */
  | 'pass'
  /** Accept and hang up */
  | 'reset'
  /** Answer like a server that is still starting (57P03) */
  | 'starting'
  /** Answer like Neon's proxy when the compute is not ready yet */
  | 'waking'
  /** Answer like Neon after the monthly spending limit was reached */
  | 'suspended'
  /** Accept and never answer */
  | 'silent';

function errorResponse(code: string, message: string, detail = ''): Buffer {
  const parts = ['SFATAL', 'VFATAL', `C${code}`, `M${message}`, detail && `D${detail}`];
  const fields = parts
    .filter(Boolean)
    .map((f) => `${f}\0`)
    .join('');
  const body = Buffer.from(`${fields}\0`);
  const head = Buffer.alloc(5);
  head.write('E');
  head.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
}

const ANSWERS = {
  starting: errorResponse('57P03', 'the database system is starting up'),
  waking: errorResponse('XX000', "Couldn't connect to compute node"),
  suspended: errorResponse('57P03', 'compute is suspended', 'SPENDING_LIMIT_EXCEEDED'),
};

/**
 * A TCP proxy in front of PostgreSQL that fails in the ways a serverless database does.
 * `mode` applies to new connections; cut() and freeze() to the existing ones.
 */
export class FaultProxy {
  mode: Mode = 'pass';
  /** Connections accepted so far */
  accepted = 0;
  private readonly server = net.createServer((socket) =>
    this.certificate ? this.encrypt(socket) : this.accept(socket),
  );
  private readonly open = new Set<net.Socket>();
  private frozen = new WeakSet<net.Socket>();
  private answerToDrop: string | null = null;

  constructor(
    private readonly target: string,
    private listenPort = 0,
    /** Clients must use TLS. It ends here, as it does at Neon's proxy */
    private readonly certificate?: { key: string; cert: string },
  ) {}

  /** The connection string of the target with this proxy in between */
  get url(): string {
    const url = new URL(this.target);
    url.hostname = '127.0.0.1';
    url.port = String(this.listenPort);
    return url.toString();
  }

  async start(): Promise<this> {
    await new Promise<void>((resolve) =>
      this.server.listen(this.listenPort, '127.0.0.1', () => resolve()),
    );
    this.listenPort = (this.server.address() as net.AddressInfo).port;
    return this;
  }

  /** Drop all existing connections at once */
  cut(): void {
    for (const s of this.open) s.resetAndDestroy();
  }

  /** Existing connections stop answering but stay open (a lost network path) */
  freeze(): void {
    for (const s of this.open) this.frozen.add(s);
  }

  /** Pass on the statement that contains `text`, but drop the connection instead of the answer */
  loseAnswerTo(text: string): void {
    this.answerToDrop = text;
  }

  async stop(): Promise<void> {
    this.cut();
    if (!this.server.listening) return;
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private encrypt(socket: net.Socket): void {
    socket.on('error', () => undefined);
    // The client first asks whether the server speaks TLS (SSLRequest)
    socket.once('data', () => {
      socket.write('S');
      this.accept(socket, new TLSSocket(socket, { ...this.certificate, isServer: true }));
    });
  }

  /** `client` is what the client sends and receives: the connection itself, or the TLS in it */
  private accept(socket: net.Socket, client: net.Socket = socket): void {
    this.accepted++;
    this.open.add(socket);
    socket.on('close', () => this.open.delete(socket));
    client.on('error', () => undefined);
    if (this.mode === 'reset') return void socket.resetAndDestroy();
    if (this.mode === 'silent') return;
    if (this.mode !== 'pass') {
      const answer = ANSWERS[this.mode];
      client.once('data', () => client.end(answer));
      return;
    }
    const { hostname, port } = new URL(this.target);
    const server = net.connect(Number(port || 5432), hostname);
    let dropAnswer = false;
    server.on('error', () => socket.destroy());
    server.on('close', () => socket.destroy());
    socket.on('close', () => server.destroy());
    client.on('data', (chunk) => {
      if (this.frozen.has(socket)) return;
      if (this.answerToDrop && chunk.includes(this.answerToDrop)) {
        this.answerToDrop = null;
        dropAnswer = true;
      }
      server.write(chunk);
    });
    server.on('data', (chunk) => {
      if (this.frozen.has(socket)) return;
      if (dropAnswer) return void socket.resetAndDestroy();
      client.write(chunk);
    });
  }
}

/** A port that nobody listens on */
export async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as net.AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}
