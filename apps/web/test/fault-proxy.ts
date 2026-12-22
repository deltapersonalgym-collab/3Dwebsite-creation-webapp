import net from 'node:net';

type Mode =
  /** Forward everything */
  | 'pass'
  /** Accept and hang up */
  | 'reset'
  /** Answer like a server that is still starting (57P03) */
  | 'starting'
  /** Answer like Neon's proxy when the compute is not ready yet */
  | 'waking'
  /** Accept and never answer */
  | 'silent';

function errorResponse(code: string, message: string): Buffer {
  const fields = ['SFATAL', 'VFATAL', `C${code}`, `M${message}`].map((f) => `${f}\0`).join('');
  const body = Buffer.from(`${fields}\0`);
  const head = Buffer.alloc(5);
  head.write('E');
  head.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
}

/**
 * A TCP proxy in front of PostgreSQL that fails in the ways a serverless database does.
 * `mode` applies to new connections; cut() and freeze() to the existing ones.
 */
export class FaultProxy {
  mode: Mode = 'pass';
  /** Connections accepted so far */
  accepted = 0;
  private readonly server = net.createServer((socket) => this.accept(socket));
  private readonly open = new Set<net.Socket>();
  private frozen = new WeakSet<net.Socket>();
  private answerToDrop: string | null = null;

  constructor(
    private readonly target: string,
    private listenPort = 0,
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

  private accept(client: net.Socket): void {
    this.accepted++;
    this.open.add(client);
    client.on('close', () => this.open.delete(client));
    client.on('error', () => undefined);
    if (this.mode === 'reset') return void client.resetAndDestroy();
    if (this.mode === 'silent') return;
    if (this.mode !== 'pass') {
      const answer =
        this.mode === 'starting'
          ? errorResponse('57P03', 'the database system is starting up')
          : errorResponse('XX000', "Couldn't connect to compute node");
      client.once('data', () => client.end(answer));
      return;
    }
    const { hostname, port } = new URL(this.target);
    const server = net.connect(Number(port || 5432), hostname);
    let dropAnswer = false;
    server.on('error', () => client.destroy());
    server.on('close', () => client.destroy());
    client.on('close', () => server.destroy());
    client.on('data', (chunk) => {
      if (this.frozen.has(client)) return;
      if (this.answerToDrop && chunk.includes(this.answerToDrop)) {
        this.answerToDrop = null;
        dropAnswer = true;
      }
      server.write(chunk);
    });
    server.on('data', (chunk) => {
      if (this.frozen.has(client)) return;
      if (dropAnswer) return void client.resetAndDestroy();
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
