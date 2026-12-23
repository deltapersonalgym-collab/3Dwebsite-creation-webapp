import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigError, inspectConfig, SETTING_NAMES } from './config';

const read = (name: string) =>
  readFileSync(path.join(process.cwd(), '../../infra/fly', name), 'utf8');

/** The lines of the settings file, and the names of those that are switched off with a # */
const example = read('settings.env.example').split('\n');
const values = Object.fromEntries(
  example.flatMap((line) => {
    const [, name, value] = /^([A-Z0-9_]+)=(.*)$/.exec(line) ?? [];
    return name ? [[name, value!.replace(/^"(.*)"$/, '$1')]] : [];
  }),
);
const optional = example.flatMap((line) => /^# ([A-Z0-9_]+)=/.exec(line)?.[1] ?? []);

/** What the machines get besides: the [env] of the file, and the name of the app from Fly.io itself */
const environment = (file: string) => {
  const toml = read(file);
  const part = toml.split(/^\[env\]$/m)[1]!.split(/^\[/m)[0]!;
  return {
    ...Object.fromEntries(
      [...part.matchAll(/^\s*([A-Z0-9_]+) = "(.*)"$/gm)].map(([, name, value]) => [name!, value!]),
    ),
    FLY_APP_NAME: /^app = "(.*)"$/m.exec(toml)![1]!,
  };
};

/** As `fly storage create` sets them */
const BUCKET = {
  BUCKET_NAME: 'voxigon-files',
  AWS_ENDPOINT_URL_S3: 'https://fly.storage.tigris.dev',
  AWS_ACCESS_KEY_ID: 'tid_example',
  AWS_SECRET_ACCESS_KEY: 'tsec_example',
};

const database = (role: string, host: string) =>
  `postgresql://${role}:password@${host}.ap-southeast-1.aws.neon.tech/voxigon?sslmode=verify-full`;
const filledIn = (mode: 'live' | 'test') => ({
  APP_BASE_URL: 'https://voxigon.test',
  SITES_BASE_DOMAIN: 'voxigon-sites.test',
  DOMAIN_A_RECORDS: '203.0.113.10',
  DOMAIN_AAAA_RECORDS: '2001:db8::10',
  SESSION_SECRET: 'session-'.repeat(8),
  DATA_ENCRYPTION_KEY: 'encryption-'.repeat(6),
  DATABASE_URL: database('voxigon_app', 'ep-calm-sea-a1b2c3d4-pooler'),
  DATABASE_DIRECT_URL: database('voxigon_owner', 'ep-calm-sea-a1b2c3d4'),
  SMTP_URL: 'smtps://resend:key@smtp.resend.com:465',
  MAIL_FROM: 'voxigon <no-reply@mail.voxigon.test>',
  FLY_API_TOKEN: 'FlyV1 token',
  STRIPE_SECRET_KEY: `rk_${mode}_x`,
  STRIPE_WEBHOOK_SECRET: 'whsec_x',
  STRIPE_PRICE_PERSONAL_MONTHLY: 'price_1',
  STRIPE_PRICE_PERSONAL_YEARLY: 'price_2',
  STRIPE_PRICE_TEAM_MONTHLY: 'price_3',
  STRIPE_PRICE_TEAM_YEARLY: 'price_4',
  STRIPE_PORTAL_CONFIGURATION: 'bpc_1',
  STRIPE_TAX_RATE_ID: 'txr_1',
  LEGAL_SELLER: 'Example Inc.',
  LEGAL_REPRESENTATIVE: 'Example Person',
  LEGAL_ADDRESS: 'Example Street 1',
  LEGAL_PHONE: '000-0000-0000',
  LEGAL_EMAIL: 'legal@voxigon.test',
});

const problems = (env: Record<string, string>) => {
  try {
    return inspectConfig(env).problems;
  } catch (err) {
    return (err as ConfigError).problems;
  }
};

describe('the files for the deployment', () => {
  it('name settings that exist', () => {
    const known = [...SETTING_NAMES, 'HOSTNAME', 'PORT']; // these two belong to Next.js
    for (const file of ['fly.production.toml', 'fly.staging.toml'])
      expect(known, file).toEqual(expect.arrayContaining(Object.keys(environment(file))));
    expect(SETTING_NAMES).toEqual(expect.arrayContaining([...Object.keys(values), ...optional]));
    // What somebody has to fill in, and nothing else. The values of Stripe exist only after `billing setup`, and until
    // then their lines are switched off: nobody knows whether `fly secrets import` takes an empty value
    const empty = Object.keys(values).filter((name) => !values[name]);
    const later = optional.filter((name) => name.startsWith('STRIPE_'));
    expect([...empty, ...later].sort()).toEqual(Object.keys(filledIn('live')).sort());
  });

  it.each([
    ['fly.production.toml', 'live'],
    ['fly.staging.toml', 'test'],
  ] as const)('start the app once the settings are filled in (%s)', (file, mode) => {
    const env = { ...environment(file), ...values, ...BUCKET };
    expect(problems({ ...env, ...filledIn(mode) })).toEqual([]);
    // One forgotten line, and the release stops. These only make something worse, so `doctor` tells about them
    const goesOn = Object.keys(filledIn(mode)).filter(
      (name) => problems({ ...env, ...filledIn(mode), [name]: '' }).length === 0,
    );
    expect(goesOn.filter((name) => !name.startsWith('LEGAL_'))).toEqual([
      'DOMAIN_A_RECORDS',
      'DOMAIN_AAAA_RECORDS',
      'STRIPE_PRICE_PERSONAL_YEARLY',
      'STRIPE_PRICE_TEAM_YEARLY',
      'STRIPE_PORTAL_CONFIGURATION',
      'STRIPE_TAX_RATE_ID',
    ]);
    if (mode === 'live') expect(goesOn.some((name) => name.startsWith('LEGAL_'))).toBe(false);
  });

  it('tell in one go everything that is still missing', () => {
    const missing = problems({ ...environment('fly.production.toml'), ...values }).join('\n');
    for (const name of [
      'DATABASE_URL',
      'SESSION_SECRET',
      'DATA_ENCRYPTION_KEY',
      'APP_BASE_URL',
      'SITES_BASE_DOMAIN',
      'S3_BUCKET',
      'SMTP_URL',
      'MAIL_FROM',
      'FLY_API_TOKEN',
      'STRIPE_SECRET_KEY',
      'STRIPE_WEBHOOK_SECRET',
      'STRIPE_PRICE_PERSONAL_MONTHLY',
      'STRIPE_PRICE_TEAM_MONTHLY',
      'LEGAL_SELLER',
      'LEGAL_REPRESENTATIVE',
      'LEGAL_ADDRESS',
      'LEGAL_PHONE',
      'LEGAL_EMAIL',
    ])
      expect(missing).toContain(name);
  });
});
