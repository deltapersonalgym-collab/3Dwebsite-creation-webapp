/** Google leads back to this address in the browser of a person, so what went wrong is a page that they can read */
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/v1/integrations/search-console/callback/route';
import { createOwner } from '../../test/factories';
import { testDb } from '../../test/db';
import { closeDb } from './db/client';
import { authCookie } from './http';
import { createSession } from './services/sessions';

// The route reads the login from Next.js
const jar = vi.hoisted(() => new Map<string, { value: string }>());
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => jar,
}));

const service = vi.hoisted(() => ({ down: false }));
vi.mock('@/server/services/search-console', async (load) => {
  const real = await load<typeof import('./services/search-console')>();
  return {
    ...real,
    completeSearchConnect: async (...args: Parameters<typeof real.completeSearchConnect>) => {
      if (service.down) throw new Error('secret detail');
      return real.completeSearchConnect(...args);
    },
  };
});

const { db, close } = testDb();
let owner: Awaited<ReturnType<typeof createOwner>>;

beforeAll(async () => {
  owner = await createOwner(db);
});
beforeEach(async () => {
  service.down = false;
  const { token, expiresAt } = await createSession(db, owner.user.id);
  jar.set(authCookie('session', token, expiresAt).name, { value: token });
});
afterAll(async () => {
  await closeDb();
  await close();
});

const open = (query: string, headers: Record<string, string>) =>
  GET(
    new NextRequest(
      `http://localhost:3000/api/v1/integrations/search-console/callback?code=x&${query}`,
      { headers },
    ),
  );
/** Status, language, heading, text and link of the page */
async function page(query: string, headers: Record<string, string>) {
  const res = await open(query, headers);
  const html = await res.text();
  return [
    res.status,
    /<html lang="(\w+)"/.exec(html)![1],
    ...[...html.matchAll(/<(title|h1|p|a)\b[^>]*>([^<]+)</g)].map((m) => m[2]),
  ];
}

describe('the way back from Google', () => {
  it('says what went wrong in the language of the person', async () => {
    const invalid = {
      ja: [
        'Googleと接続できませんでした',
        '接続の手続きが無効です。成果の画面からやり直してください',
      ],
      en: [
        'Could not connect to Google',
        'The connection could not be completed. Start again on the Insights page.',
      ],
      ko: [
        'Google과 연결하지 못했습니다',
        '연결 절차가 유효하지 않습니다. 성과 화면에서 다시 시작해 주세요.',
      ],
    };
    const link = { ja: '管理画面を開く', en: 'Open dashboard', ko: '관리 화면 열기' };
    for (const lang of ['ja', 'en', 'ko'] as const) {
      const [title, text] = invalid[lang];
      const shown = [400, lang, title, title, text, link[lang]];
      expect(await page('state=x', { 'accept-language': lang })).toEqual(shown);
      // The language chosen in the product counts more than that of the browser
      expect(
        await page('state=x', { cookie: `vx_ui_locale=${lang}`, 'accept-language': 'ko' }),
      ).toEqual(shown);
    }
  });

  it('also when nobody expected it, without a word about the cause', async () => {
    service.down = true;
    expect(await page('state=x', { 'accept-language': 'en' })).toEqual([
      500,
      'en',
      'Could not connect to Google',
      'Could not connect to Google',
      'Something went wrong. Please try again in a moment.',
      'Open dashboard',
    ]);
  });

  it('leads to the login first when nobody is logged in', async () => {
    jar.clear();
    const res = await open('state=x', {});
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get('location')!).pathname).toBe('/login');
  });
});
