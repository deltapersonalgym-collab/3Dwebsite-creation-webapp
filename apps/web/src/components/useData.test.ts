import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askAgain } from './useData';

const PAUSE = 1000;
const after = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

describe('asking the server again and again', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('waits for an answer that takes longer than the pause', async () => {
    const asked: number[] = [];
    const answered: number[] = [];
    const start = Date.now();
    const stop = askAgain(async () => {
      asked.push(Date.now() - start);
      await after(2500);
      answered.push(Date.now() - start);
    }, PAUSE);
    await vi.advanceTimersByTimeAsync(8100);
    stop();
    // Never two questions at a time, and no answer that a later question has made out of date
    expect(asked).toEqual([1000, 4500, 8000]);
    expect(answered).toEqual([3500, 7000]);
  });

  it('goes on after a question that failed', async () => {
    const ask = vi.fn().mockRejectedValueOnce(new Error('no connection')).mockResolvedValue(null);
    const stop = askAgain(ask, PAUSE);
    await vi.advanceTimersByTimeAsync(3000);
    stop();
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it('asks nothing after it was stopped, also while an answer is on its way', async () => {
    const ask = vi.fn(() => after(500));
    askAgain(ask, PAUSE)();
    await vi.advanceTimersByTimeAsync(5000);
    expect(ask).not.toHaveBeenCalled();
    const stop = askAgain(ask, PAUSE);
    await vi.advanceTimersByTimeAsync(1200);
    stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(ask).toHaveBeenCalledTimes(1);
  });
});
