import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOST_SCRIPTS } from './LostScripts';

vi.mock('next/headers', () => ({ headers: vi.fn() }));

const SRC = '/_next/static/chunks/a.js';

/** The page that the script finds: what listens, what has been asked for, and what it put into the head. */
function page(answer: (src: string) => Promise<unknown>) {
  const listeners = new Map<string, (e: unknown) => void>();
  const asked: string[] = [];
  const added: unknown[] = [];
  runInNewContext(LOST_SCRIPTS, {
    setTimeout,
    fetch: (src: string) => (asked.push(src), answer(src)),
    addEventListener: (name: string, hear: (e: unknown) => void) => listeners.set(name, hear),
    removeEventListener: (name: string) => listeners.delete(name),
    document: {
      createElement: (tag: string) => ({ tag }),
      head: { append: (s: unknown) => added.push(s) },
    },
  });
  const fail = (tagName: string, src: string | null = SRC) =>
    listeners.get('error')?.({ target: { tagName, getAttribute: () => src } });
  return { asked, added, fail, loaded: () => listeners.get('load')!({}) };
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
    expect(p.added).toEqual([{ tag: 'script', src: SRC }]);
  });

  it('are given up after seven times, in about a minute', async () => {
    const p = page(() => Promise.reject(new TypeError('offline')));
    p.fail('SCRIPT');
    await vi.advanceTimersByTimeAsync(64_000);
    expect(p.asked).toHaveLength(7);
    await vi.advanceTimersByTimeAsync(600_000);
    expect([p.asked.length, p.added.length]).toEqual([7, 0]);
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
