import { describe, expect, it } from 'vitest';
import { choiceIn, planChoice, withChoice } from './plan-choice';
import { safeNext, withNext } from './safe-next';

describe('a plan chosen on the pricing page', () => {
  it('survives the way through sign-up', () => {
    const chosen = { plan: 'team', every: 'year' } as const;
    const login = new URL(withNext('/login', withChoice('/app', chosen)), 'http://voxigon');
    const next = safeNext(login.searchParams.get('next')!);
    expect(next).toBe('/app?plan=team&every=year');
    expect(choiceIn(next)).toEqual(chosen);
  });

  it('is monthly unless the address says otherwise', () => {
    expect(planChoice({ plan: 'personal' })).toEqual({ plan: 'personal', every: 'month' });
    expect(planChoice({ plan: 'personal', every: 'week' })?.every).toBe('month');
  });

  it('is one that can be bought', () => {
    for (const plan of [undefined, 'free', 'enterprise', '', ['team', 'team']])
      expect(planChoice({ plan, every: 'year' }), String(plan)).toBeNull();
    expect(choiceIn('/app')).toBeNull();
  });
});
