import decodeQR from 'qr/decode.js';
import { describe, expect, it } from 'vitest';
import { deviceName } from './device-name';
import { qrCode } from './qr';
import { hashRecoveryCode, newRecoveryCodes, RECOVERY_CODE_COUNT } from './recovery-codes';
import { base32, matchTotp, newTotpSecret, totpCode, totpStep, totpUri } from './totp';

describe('TOTP', () => {
  const secret = Buffer.from('12345678901234567890');

  it('gives the values of RFC 6238, appendix B', () => {
    // The appendix lists eight digits; six-digit codes are their last six
    for (const [seconds, code] of [
      [59, '94287082'],
      [1111111109, '07081804'],
      [1111111111, '14050471'],
      [1234567890, '89005924'],
      [2000000000, '69279037'],
      [20000000000, '65353130'],
    ] as const)
      expect(totpCode(secret, totpStep(seconds * 1000))).toBe(code.slice(2));
  });

  it('gives the values of RFC 4226, appendix D', () => {
    expect(Array.from({ length: 10 }, (_, i) => totpCode(secret, i))).toEqual([
      '755224',
      '287082',
      '359152',
      '969429',
      '338314',
      '254676',
      '287922',
      '162583',
      '399871',
      '520489',
    ]);
  });

  it('accepts one step before and after, and says which step it was', () => {
    const at = 1_700_000_010_000;
    const now = totpStep(at);
    for (const step of [now - 1, now, now + 1])
      expect(matchTotp(secret, totpCode(secret, step), at)).toBe(step);
    for (const step of [now - 2, now + 2])
      expect(matchTotp(secret, totpCode(secret, step), at)).toBeNull();
  });

  it('refuses anything that is not exactly the code', () => {
    const at = 59_000;
    expect(matchTotp(secret, '287082', at)).toBe(1);
    for (const wrong of ['', '28708', '2870820', '287083', ' 287082', '２８７０８２'])
      expect(matchTotp(secret, wrong, at)).toBeNull();
  });

  it('encodes keys as in RFC 4648', () => {
    for (const [plain, encoded] of [
      ['', ''],
      ['f', 'MY'],
      ['fo', 'MZXQ'],
      ['foo', 'MZXW6'],
      ['foob', 'MZXW6YQ'],
      ['fooba', 'MZXW6YTB'],
      ['foobar', 'MZXW6YTBOI'],
    ] as const)
      expect(base32(Buffer.from(plain))).toBe(encoded);
    expect(base32(newTotpSecret())).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32(Buffer.alloc(20, 255))).toBe('7'.repeat(32));
  });
});

describe('QR code', () => {
  /** Draws the path as a browser would (even widths, one pixel block per module) and reads it back */
  function read({ size, path }: { size: number; path: string }): string {
    const scale = 4;
    const width = size * scale;
    const data = new Uint8ClampedArray(width * width * 4).fill(255);
    for (const [, x, y, w, back] of path.matchAll(/M(\d+) (\d+)h(\d+)v1H(\d+)z/g)) {
      expect(back).toBe(x);
      for (let py = Number(y) * scale; py < (Number(y) + 1) * scale; py++)
        for (let px = Number(x) * scale; px < (Number(x) + Number(w)) * scale; px++)
          data.fill(0, (py * width + px) * 4, (py * width + px) * 4 + 3);
    }
    return decodeQR({ width, height: width, data });
  }

  it('contains what an authenticator app needs, also for a long address', () => {
    const secret = newTotpSecret();
    for (const account of [
      'owner+shop@example.com',
      `${'a'.repeat(64)}@${'b'.repeat(180)}.example`,
    ]) {
      const uri = totpUri(secret, 'voxigon', account);
      const url = new URL(read(qrCode(uri)));
      expect(url.href).toBe(new URL(uri).href);
      expect(decodeURIComponent(url.pathname)).toContain(`voxigon:${account}`);
      expect(Object.fromEntries(url.searchParams)).toEqual({
        secret: base32(secret),
        issuer: 'voxigon',
        algorithm: 'SHA1',
        digits: '6',
        period: '30',
      });
    }
  });

  it('is nothing but path data', () => {
    expect(qrCode('</svg><script>').path).toMatch(/^(M\d+ \d+h\d+v1H\d+z)+$/);
  });
});

describe('recovery codes', () => {
  it('are ten different codes in groups of four', () => {
    const codes = newRecoveryCodes();
    expect(new Set(codes).size).toBe(RECOVERY_CODE_COUNT);
    for (const c of codes) expect(c).toMatch(/^([0-9a-hjkmnp-tv-z]{4}-){3}[0-9a-hjkmnp-tv-z]{4}$/);
  });

  it('are recognised however they are written down', () => {
    const hash = hashRecoveryCode('0a1b-2c3d-4e5f-6g7h');
    for (const same of [
      '0A1B-2C3D-4E5F-6G7H',
      '0a1b2c3d4e5f6g7h',
      ' 0a1b 2c3d 4e5f 6g7h\n',
      'oaib-2c3d-4e5f-6g7h',
      'OALB-2C3D-4E5F-6G7H',
      '０ａ１ｂ－２ｃ３ｄ－４ｅ５ｆ－６ｇ７ｈ',
    ])
      expect(hashRecoveryCode(same)).toBe(hash);
    expect(hashRecoveryCode('0a1b-2c3d-4e5f-6g7j')).not.toBe(hash);
  });
});

describe('device name', () => {
  it('names common browsers and systems', () => {
    const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';
    const cases: [string | null, string | null, string | null][] = [
      [
        `${mac} AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15`,
        'Safari',
        'Mac',
      ],
      [
        `${mac} AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36`,
        'Chrome',
        'Mac',
      ],
      [
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
        'Microsoft Edge',
        'Windows',
      ],
      [
        'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0 Mobile/15E148 Safari/604.1',
        'Chrome',
        'iPhone',
      ],
      [
        'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36',
        'Samsung Internet',
        'Android',
      ],
      [
        'Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0',
        'Firefox',
        'Linux',
      ],
      ['<script>alert(1)</script>', null, null],
      ['', null, null],
      [null, null, null],
    ];
    for (const [ua, browser, system] of cases) expect(deviceName(ua)).toEqual({ browser, system });
  });
});
