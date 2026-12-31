import { describe, expect, it } from 'vitest';
import {
  hostOfAddress,
  hostRulesFromEnv,
  isAppHost,
  listenHostProblem,
  normalizeHost,
  subdomainOf,
} from './hosts';

describe('ホスト名の振り分け', () => {
  const prod = hostRulesFromEnv({
    APP_ENV: 'production',
    APP_BASE_URL: 'https://app.example.jp',
    APP_EXTRA_HOSTS: 'voxigon-prod.fly.dev, Admin.Example.jp',
    SITES_BASE_DOMAIN: 'example-sites.jp',
  });

  it('Host ヘッダーを整える', () => {
    expect(normalizeHost('Shop.Example.COM:443')).toBe('shop.example.com');
    expect(normalizeHost('shop.example.com.')).toBe('shop.example.com');
    expect(normalizeHost('[::1]:3000')).toBe('[::1]');
    expect(normalizeHost('bad host')).toBeNull();
    expect(normalizeHost('')).toBeNull();
  });

  it('管理画面のホスト名・IP直指定は管理画面、それ以外は公開サイト', () => {
    expect(isAppHost('app.example.jp', prod)).toBe(true);
    expect(isAppHost('voxigon-prod.fly.dev', prod)).toBe(true);
    expect(isAppHost('admin.example.jp', prod)).toBe(true);
    expect([...prod.extraHosts]).toEqual(['voxigon-prod.fly.dev', 'admin.example.jp']);
    // 配備先の稼働確認は IP アドレスで届く
    expect(isAppHost('172.19.0.10', prod)).toBe(true);
    expect(isAppHost('[fdaa::3]', prod)).toBe(true);
    expect(isAppHost('r1.example-sites.jp', prod)).toBe(false);
    expect(isAppHost('www.customer.co.jp', prod)).toBe(false);
    // 本番では localhost も公開サイト扱い（管理画面にしない）
    expect(isAppHost('localhost', prod)).toBe(false);
    const dev = hostRulesFromEnv({ APP_ENV: 'test' });
    expect(isAppHost('localhost', dev)).toBe(true);
    expect(isAppHost('r1.sites.localhost', dev)).toBe(false);
  });

  it('サブドメインのラベルを取り出す（1段だけ）', () => {
    expect(subdomainOf('r1-abc.example-sites.jp', 'example-sites.jp')).toBe('r1-abc');
    expect(subdomainOf('a.b.example-sites.jp', 'example-sites.jp')).toBeNull();
    expect(subdomainOf('example-sites.jp', 'example-sites.jp')).toBeNull();
    expect(subdomainOf('www.customer.jp', 'example-sites.jp')).toBeNull();
  });
});

describe('the host in a reported address', () => {
  it('is found however the address was written down', () => {
    for (const address of [
      'shop.example.jp',
      ' https://shop.example.jp/ ',
      'HTTP://Shop.Example.JP:8080/a/b?c=d&e=f#g',
      'shop.example.jp/login',
      'shop.example.jp.',
      'hxxps://shop[.]example[.]jp/login',
      'https://shop.example.jp/。',
      // What stands before the @ is there to deceive: this opens shop.example.jp
      'https://www.bank.example@shop.example.jp/login',
    ])
      expect(hostOfAddress(address), address).toBe('shop.example.jp');
    expect(hostOfAddress('https://花屋.example/')).toBe('xn--ogt960g.example');
  });

  it('is not made up where there is none', () => {
    // A mail address is that of a person: `site stop` with it must not stop the site of their domain
    for (const address of ['', '   ', 'https://', 'a b', 'owner@shop.example.jp'])
      expect(hostOfAddress(address), address).toBeNull();
  });
});

describe('待ち受けアドレス', () => {
  it('ループバックの IP で待ち受けると公開サイトを配信できないため起動時に止める', () => {
    expect(listenHostProblem('127.0.0.1')).toMatch(/0\.0\.0\.0 か localhost/);
    expect(listenHostProblem('::1')).not.toBeNull();
    expect(listenHostProblem('0.0.0.0')).toBeNull();
    expect(listenHostProblem('localhost')).toBeNull();
    expect(listenHostProblem(undefined)).toBeNull();
  });
});
