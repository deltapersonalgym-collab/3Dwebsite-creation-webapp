/**
 * Measures how a published page arrives on a phone, and writes the numbers that the front page shows
 * into src/marketing/measured.ts. The page has to be the published template named there, served by a
 * production build:
 *
 *   pnpm measure:published http://<site>.<domain>/ [template]
 *
 * Chrome slows the processor down. The line is a proxy in this script: it delays and rations the bytes
 * themselves, so that setting up connections and their slow start cost what they cost outside. An
 * address without https is charged for the handshake that the real one has.
 */
import { writeFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { chromium, type Browser } from '@playwright/test';
import { TEMPLATE_KEYS } from '../src/templates';

/** The slow 4G line and the mid-range phone that Lighthouse assumes, so that others can compare. */
const LINE = { down: 1.6, up: 0.75, rtt: 150 };
const CPU = 4;
const RUNS = 5;
const PHONE = { width: 412, height: 823 };
const FILE = path.resolve('src/marketing/measured.ts');

const [address, template = 'event'] = process.argv.slice(2);
if (!address || !(TEMPLATE_KEYS as readonly string[]).includes(template)) {
  console.error('pnpm measure:published <address of the published page> [template]');
  process.exit(1);
}
const url = new URL(address);
const secure = url.protocol === 'https:';
const port = Number(url.port) || (secure ? 443 : 80);
/** First window of a connection. It doubles with every round trip. */
const WINDOW = 10 * 1460;

/** One line for all connections of a visit. */
function openLine() {
  let first = true;
  const free = { down: 0, up: 0 };
  const pump = (from: net.Socket, to: net.Socket, way: 'down' | 'up', ready: number) => {
    const waiting: { at: number; part: Buffer | null }[] = [];
    let timer: NodeJS.Timeout | undefined;
    let window = WINDOW;
    let sent = 0;
    let round = 0;
    const flush = () => {
      while (waiting[0] && waiting[0].at <= performance.now()) {
        const { part } = waiting.shift()!;
        if (to.destroyed) return;
        if (part) to.write(part);
        else to.end();
      }
      if (waiting[0]) timer = setTimeout(flush, waiting[0].at - performance.now());
      else timer = undefined;
    };
    const send = (at: number, part: Buffer | null) => {
      waiting.push({ at, part });
      timer ??= setTimeout(flush, at - performance.now());
    };
    from.on('data', (data) => {
      for (let i = 0; i < data.length; i += 4 * 1460) {
        const part = data.subarray(i, i + 4 * 1460);
        const now = Math.max(performance.now(), ready);
        if (now - round > LINE.rtt * 4) [round, sent] = [now, 0];
        if (sent + part.length > window) {
          round = Math.max(round + LINE.rtt, now);
          sent = 0;
          window *= 2;
        }
        sent += part.length;
        free[way] = Math.max(now, round, free[way]) + (part.length * 8) / (LINE[way] * 1000);
        send(free[way] + LINE.rtt / 2, part);
      }
    });
    from.on('end', () => send(Math.max(free[way], performance.now()) + LINE.rtt / 2, null));
    from.on('error', () => to.destroy());
  };
  const server = net.createServer((client) => {
    // The name is looked up once; every connection is set up, and encrypted
    const trips = (first ? 1 : 0) + 1 + (secure ? 0 : 1);
    first = false;
    const ready = performance.now() + trips * LINE.rtt;
    const host = net.connect(port, url.hostname.endsWith('localhost') ? '127.0.0.1' : url.hostname);
    pump(client, host, 'up', ready);
    pump(host, client, 'down', 0);
  });
  return new Promise<{ port: number; close: () => void }>((ok) =>
    server.listen(0, '127.0.0.1', () =>
      ok({ port: (server.address() as net.AddressInfo).port, close: () => server.close() }),
    ),
  );
}

interface Visit {
  seconds: number;
  before: number;
  after: number;
}

async function visit(browser: Browser): Promise<Visit> {
  const context = await browser.newContext({
    viewport: PHONE,
    deviceScaleFactor: 2.625,
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  const session = await context.newCDPSession(page);
  await session.send('Network.enable');
  await session.send('Emulation.setCPUThrottlingRate', { rate: CPU });
  let begin = 0;
  const loads: { at: number; bytes: number }[] = [];
  session.on('Network.requestWillBeSent', (e) => {
    begin ||= e.timestamp;
  });
  session.on('Network.loadingFinished', (e) => {
    loads.push({ at: (e.timestamp - begin) * 1000, bytes: e.encodedDataLength });
  });
  // What fills the whole window does not count as its largest thing, so both are timed by name
  await page.addInitScript(() => {
    // Without a graphics chip the 3D would wait for a visitor who asks for it
    if (location.protocol.startsWith('http')) sessionStorage.setItem('voxigon-3d', 'on');
    new MutationObserver(() => {
      document.querySelector('.site-scene__poster img')?.setAttribute('elementtiming', 'still');
      document.querySelector('h1')?.setAttribute('elementtiming', 'words');
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto(url.href, { waitUntil: 'load', timeout: 60_000 });
  await page
    .locator('.site-scene[data-scene-state="ready"]')
    .first()
    .waitFor({ state: 'attached', timeout: 60_000 });
  const seen = await page.evaluate(
    () =>
      new Promise<Record<string, number>>((ok) => {
        new PerformanceObserver((list) =>
          ok(
            Object.fromEntries(
              (list.getEntries() as (PerformanceEntry & { identifier: string })[]).map((e) => [
                e.identifier,
                e.startTime,
              ]),
            ),
          ),
        ).observe({ type: 'element', buffered: true });
      }),
  );
  await context.close();
  if (!seen.words || !seen.still) throw new Error('the page has no heading, or no still of its 3D');
  const at = Math.max(seen.words, seen.still);
  const sum = (part: typeof loads) => part.reduce((n, l) => n + l.bytes, 0);
  return {
    seconds: at / 1000,
    before: sum(loads.filter((l) => l.at <= at)) / 1000,
    after: sum(loads.filter((l) => l.at > at)) / 1000,
  };
}

const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]!;

const visits: Visit[] = [];
for (let i = 0; i < RUNS; i++) {
  const line = await openLine();
  const browser = await chromium.launch({
    args: [
      `--host-resolver-rules=MAP ${url.hostname}:${port} 127.0.0.1:${line.port}`,
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
    ],
  });
  try {
    const it = await visit(browser);
    visits.push(it);
    console.log(
      `${i + 1}  ${it.seconds.toFixed(2)} s  before ${it.before.toFixed(0)} KB  after ${it.after.toFixed(0)} KB`,
    );
  } finally {
    await browser.close();
    line.close();
  }
}
const result = {
  template,
  seconds: Number(median(visits.map((v) => v.seconds)).toFixed(1)),
  before: Math.round(median(visits.map((v) => v.before))),
  after: Math.round(median(visits.map((v) => v.after))),
  down: LINE.down,
  rtt: LINE.rtt,
  cpu: CPU,
  runs: RUNS,
  date: new Date().toISOString().slice(0, 10),
};
const lines = Object.entries(result).map(
  ([key, value]) => `  ${key}: ${typeof value === 'string' ? `'${value}'` : value},`,
);
await writeFile(
  FILE,
  `/** How a published page arrives. Written by \`pnpm measure:published\`. */
export const MEASURED = {
${lines.join('\n')}
} as const;
`,
);
console.log(path.relative(process.cwd(), FILE), result);
