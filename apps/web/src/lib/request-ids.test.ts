import { describe, expect, it } from 'vitest';
import { RequestIds } from './request-ids';

describe('RequestIds', () => {
  it('keeps the name of what is sent again, and gives a correction a new one', () => {
    const ids = new RequestIds('inq');
    const first = ids.idFor({ email: 'a@example.con', message: 'Hello' });
    expect(first).toMatch(/^inq_[0-9a-f]{32}$/);
    expect(ids.idFor({ email: 'a@example.con', message: 'Hello' })).toBe(first);
    expect(ids.idFor({ email: 'a@example.com', message: 'Hello' })).not.toBe(first);
  });

  it('takes the same words for a new message once the first has arrived', () => {
    const ids = new RequestIds();
    const first = ids.idFor('Thank you');
    ids.done();
    expect(ids.idFor('Thank you')).not.toBe(first);
  });
});
