import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../config';
import { aiForEverybody } from './connection';

const config = (ai: Partial<AppConfig>) => ai as AppConfig;

describe('aiForEverybody', () => {
  it.each<[string, Partial<AppConfig>, boolean]>([
    ['there is no AI', { AI_DRIVER: 'none', AI_FREE_ALLOWANCE_YEN: 20 }, false],
    ['only paid plans have AI', { AI_DRIVER: 'openai_compatible' }, false],
    ['the free allowance is zero', { AI_DRIVER: 'simulated', AI_FREE_ALLOWANCE_YEN: 0 }, false],
    ['Free has an allowance', { AI_DRIVER: 'openai_compatible', AI_FREE_ALLOWANCE_YEN: 20 }, true],
  ])('when %s', (_, ai, offered) => {
    expect(aiForEverybody(config(ai))).toBe(offered);
  });
});
