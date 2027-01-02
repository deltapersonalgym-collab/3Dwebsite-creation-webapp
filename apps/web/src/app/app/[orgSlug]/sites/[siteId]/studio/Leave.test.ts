import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserHistory } from './Leave';

const navigation = new EventTarget();
afterEach(() => void vi.unstubAllGlobals());

describe('the history of the browser', () => {
  it.each([
    ['Chrome', 'Google Inc.', { navigation }, navigation],
    ['Firefox', '', { navigation }, navigation],
    ['a browser without the Navigation API', '', {}, undefined],
    ['Safari', 'Apple Computer, Inc.', { navigation }, undefined],
  ])('in %s', (_name, vendor, window, expected) => {
    vi.stubGlobal('navigator', { vendor });
    vi.stubGlobal('window', window);
    expect(browserHistory()).toBe(expected);
  });
});
