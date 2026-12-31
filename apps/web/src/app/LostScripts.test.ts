import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOST_SCRIPTS } from './LostScripts';

vi.mock('next/headers', () => ({ headers: vi.fn() }));

const SRC = '/_next/static/chunks/a.js';
const HOST = 'https://voxigon.test';
const element = (tagName: string, src: string | null = SRC) => ({
  tagName,
  src: src && HOST + src,
  getAttribute: () => src,
});
interface Added {
  src: string;
  onerror: () => void;
}

/**
 * The page that the script finds: what listens, what has been asked for, and what it put into the head.
 * @param listed what the browser says about the scripts that it asked for before
 */
function page(answer: (src: string) => Promise<unknown>, listed: Record<string, unknown> = {}) {
  const listeners = new Map<string, (e: unknown) => void>();
  const asked: string[] = [];
  const added: Added[] = [];
  runInNewContext(LOST_SCRIPTS, {
    setTimeout,
    fetch: (src: string) => (asked.push(src), answer(src)),
    addEventListener: (name: string, hear: (e: unknown) => void) => listeners.set(name, hear),
    removeEventListener: (name: string) => listeners.delete(name),
    performance: {
      getEntriesByType: () =>
        Object.entries(listed).map(([src, responseStatus]) => ({
          name: HOST + src,
          initiatorType: 'script',
          responseStatus,
        })),
    },
    document: {
      scripts: [element('SCRIPT', null), ...Object.keys(listed).map((s) => element('SCRIPT', s))],
      createElement: () => ({}),
      head: { append: (s: Added) => added.push(s) },
    },
  });
  const fail = (tagName: string, src: string | null = SRC) =>
    listeners.get('error')?.({ target: element(tagName, src) });
  const running = () => added.map((s) => s.src);
  return { asked, added, running, fail, loaded: () => listeners.get('load')!({}) };
}

describe('scripts that did not arrive', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('are got again until they are there, and then run under the address of the page', async () => {
    let n = 0;
    const p = page(async () => {
      if (++n === 1) throw new TypeError('offline');
      return { ok: n > 2, status: 502 };
    });
    p.fail('SCRIPT');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(p.asked).toEqual([SRC, SRC, SRC]);
    expect(p.running()).toEqual([SRC]);
  });

  it('are given up after seven times, in about a minute', async () => {
    const p = page(() => Promise.reject(new TypeError('offline')));
    p.fail('SCRIPT');
    await vi.advanceTimersByTimeAsync(64_000);
    expect(p.asked).toHaveLength(7);
    await vi.advanceTimersByTimeAsync(600_000);
    expect([p.asked.length, p.added.length]).toEqual([7, 0]);
  });

  it('are found, too, if they were lost before anybody listened', async () => {
    // Safari does not say how it went: it must not run a script twice for that
    const p = page(async () => ({ ok: true }), {
      '/lost.js': 0,
      '/refused.js': 503,
      '/here.js': 200,
      '/safari.js': undefined,
    });
    // The news of one comes nevertheless
    p.fail('SCRIPT', '/lost.js');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(p.running()).toEqual(['/lost.js', '/refused.js']);
  });

  it('are asked for once more if they get lost again on the way from the cache', async () => {
    const p = page(async () => ({ ok: true }));
    p.fail('SCRIPT');
    await vi.advanceTimersByTimeAsync(1_000);
    p.added[0]!.onerror();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(p.running()).toEqual([SRC, SRC]);
  });

  it('are the only thing it looks after, and only while the page loads', async () => {
    const p = page(async () => ({ ok: true }));
    p.fail('IMG');
    // An inline script has no address
    p.fail('SCRIPT', null);
    p.loaded();
    // The loader of the bundler looks after everything later itself
    p.fail('SCRIPT');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(p.asked).toEqual([]);
  });
});
