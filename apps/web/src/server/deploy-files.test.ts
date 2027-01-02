import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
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
  it('give the web server the time to close the connections that it keeps open', () => {
    const docker = readFileSync(path.join(process.cwd(), '../../Dockerfile'), 'utf8');
    const kept = Number(/^ENV KEEP_ALIVE_TIMEOUT=(\d+)$/m.exec(docker)![1]) / 1000;
    // More than the 5 seconds of Node. Measured: the server ends about a second after that time
    expect(kept).toBeGreaterThan(5);
    for (const file of ['fly.staging.toml', 'fly.production.toml'])
      expect(kept + 5, file).toBeLessThan(Number(/^kill_timeout = (\d+)$/m.exec(read(file))![1]));
  });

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
      'STRIPE_PRICE_PERSONAL_YEARLY',
      'STRIPE_PRICE_TEAM_YEARLY',
      'STRIPE_PORTAL_CONFIGURATION',
      'STRIPE_TAX_RATE_ID',
    ]);
    if (mode === 'live') expect(goesOn.some((name) => name.startsWith('LEGAL_'))).toBe(false);
  });

  // Chapter 17 of the launch guide. The file with [env] stays as it is: CI checks it without the secrets
  it.each(['fly.production.toml', 'fly.staging.toml'])('take AI from the settings (%s)', (file) => {
    const commented = Object.fromEntries(
      example.flatMap((line) => {
        const [, name, value] = /^# (AI_[A-Z0-9_]+)=(.*)$/.exec(line) ?? [];
        return name ? [[name, value!]] : [];
      }),
    );
    expect(commented.AI_DRIVER).toBe('openai_compatible');
    const mode = file.includes('production') ? 'live' : 'test';
    const env = { ...environment(file), ...values, ...BUCKET, ...filledIn(mode), ...commented };
    const missing = problems(env).join('\n');
    const ai = Object.keys(commented).filter((name) => name !== 'AI_DRIVER');
    // Without an allowance AI runs for the paid plans alone, so nothing is missing
    for (const name of ai.filter((name) => name !== 'AI_FREE_ALLOWANCE_YEN'))
      expect(missing).toContain(name);
    const filled = Object.fromEntries(ai.map((name) => [name, '1']));
    expect(
      problems({
        ...env,
        ...filled,
        AI_BASE_URL: 'https://inference.example/v1',
        LEGAL_PROCESSORS: `${values.LEGAL_PROCESSORS}; ai=Example Inc. (JP)`,
      }),
    ).toEqual([]);
  });

  it('tell in one go everything that is still missing', () => {
    const missing = problems({ ...environment('fly.production.toml'), ...values }).join('\n');
    for (const name of [
      'DATABASE_URL',
      'SESSION_SECRET',
      'DATA_ENCRYPTION_KEY',
      'APP_BASE_URL',
      'SITES_BASE_DOMAIN',
      'DOMAIN_A_RECORDS',
      'DOMAIN_AAAA_RECORDS',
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

describe('the deployment', () => {
  const workflow = readFileSync(
    path.join(process.cwd(), '../../.github/workflows/deploy.yml'),
    'utf8',
  );
  const dir = mkdtempSync(path.join(os.tmpdir(), 'voxigon-deploy-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  /** Runs the step as GitHub does, and returns what it leaves in the file for the outputs */
  const outputs = (step: string, docker: string) => {
    const run = new RegExp(`- name: ${step}\\n(?: {8}.*\\n)*? {8}run: \\|\\n((?: {10}.*\\n)+)`);
    const script = run.exec(workflow)![1]!.replace(/^ {10}/gm, '');
    writeFileSync(path.join(dir, 'docker'), `#!/bin/sh\n${docker}\n`, { mode: 0o755 });
    const file = path.join(dir, 'outputs');
    writeFileSync(file, '');
    execFileSync('bash', ['-e', '-c', script], {
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH}`,
        GITHUB_OUTPUT: file,
        KEPT: 'ghcr.io/acme/voxigon:abc',
      },
      stdio: 'pipe',
    });
    return readFileSync(file, 'utf8');
  };

  it('takes the image that exists, and builds one only when there is none', () => {
    const step = 'Look for the image of this commit';
    // As docker does: with --quiet it prints the name of an image that it could pull
    expect(outputs(step, 'test "$1 $2" = "pull --quiet" && echo "$3"')).toBe('found=true\n');
    expect(outputs(step, 'echo "manifest unknown" >&2; exit 1')).toBe('found=false\n');
    expect(workflow).toContain(
      "- name: Build the image\n        if: steps.kept.outputs.found == 'false'\n",
    );
  });
});

/** Answers like GitHub: the runs of a workflow that match all of the filters, the newest first */
const FAKE_GH = `#!/usr/bin/env node
const [command, address, option, filter] = process.argv.slice(2);
const { pathname, searchParams: q } = new URL(address, 'https://api.github.com/');
if (command !== 'api' || option !== '--jq' || !process.env.RUNS) throw new Error('not reachable');
if (pathname !== '/repos/acme/voxigon/actions/workflows/ci.yml/runs') throw new Error('404');
const found = JSON.parse(process.env.RUNS).filter(
  (r) =>
    r.head_sha === q.get('head_sha') &&
    r.event === q.get('event') &&
    [null, r.status, r.conclusion].includes(q.get('status')),
);
const input = JSON.stringify({
  total_count: found.length,
  workflow_runs: found.slice(0, Number(q.get('per_page'))),
});
process.stdout.write(require('node:child_process').execFileSync('jq', ['-r', filter], { input }));
`;

describe('the gate before production', () => {
  const root = path.join(process.cwd(), '../..');
  const dir = mkdtempSync(path.join(os.tmpdir(), 'voxigon-gate-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.test', ...args], {
      cwd: dir,
      encoding: 'utf8',
    }).trim();
  git('init', '--quiet');
  const commit = (name: string) => {
    git('-c', 'commit.gpgsign=false', 'commit', '--quiet', '--allow-empty', '-m', name);
    return git('rev-parse', 'HEAD');
  };
  const [earlier, sha] = [commit('earlier'), commit('on main')];
  git('update-ref', 'refs/remotes/origin/main', sha);
  const elsewhere = commit('on a branch');
  mkdirSync(path.join(dir, 'bin'));
  writeFileSync(path.join(dir, 'bin/gh'), FAKE_GH, { mode: 0o755 });

  interface Run {
    head_sha: string;
    event: string;
    status: string;
    conclusion: string | null;
    html_url: string;
  }
  const run = (conclusion: string | null, over: Partial<Run> = {}): Run => ({
    head_sha: sha,
    event: 'push',
    status: conclusion ? 'completed' : 'in_progress',
    conclusion,
    html_url: `https://github.com/acme/voxigon/actions/runs/${conclusion ?? 'now'}`,
    ...over,
  });
  const check = (commit: string, runs?: Run[]) => {
    const r = spawnSync(path.join(root, '.github/scripts/release-check.sh'), [commit], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`,
        GITHUB_REPOSITORY: 'acme/voxigon',
        RUNS: runs ? JSON.stringify(runs) : '',
      },
    });
    return { passed: r.status === 0, says: r.stdout };
  };

  it('opens for a commit whose run is green, also after attempts that failed', () => {
    for (const runs of [
      [run('success')],
      [run('success'), run('failure')],
      [run('cancelled'), run('success')],
      [run(null), run('success')],
    ])
      expect(check(sha, runs).passed).toBe(true);
    // Going back to an earlier version
    expect(check(earlier, [run('success', { head_sha: earlier })]).passed).toBe(true);
  });

  it('stays closed as long as a job has failed, and says where to go on', () => {
    // One of the three parts of the browser tests is enough: GitHub calls the whole run a failure
    for (const result of ['failure', 'cancelled', 'timed_out']) {
      const { passed, says } = check(sha, [run(result), run('failure')]);
      expect(passed, result).toBe(false);
      expect(says).toContain(`::error::CI did not pass for ${sha} (${result})`);
      expect(says).toContain(`/actions/runs/${result}`);
    }
    const running = check(sha, [run(null), run('failure')]);
    expect(running.passed).toBe(false);
    expect(running.says).toContain('still running');
  });

  it('does not take the word of another run', () => {
    for (const runs of [
      [],
      [run('success', { event: 'pull_request' })],
      [run('success', { head_sha: earlier })],
    ]) {
      const { passed, says } = check(sha, runs);
      expect(passed).toBe(false);
      expect(says).toContain(`CI has no run for ${sha} that a push started`);
    }
  });

  it('stays closed without an answer, for other commits and for half an address', () => {
    expect(check(sha).passed).toBe(false);
    const branch = check(elsewhere, [run('success', { head_sha: elsewhere })]);
    expect(branch).toEqual({ passed: false, says: `::error::${elsewhere} is not on main\n` });
    for (const wrong of [sha.slice(0, 12), `${sha}&event=x`, 'main', ''])
      expect(check(wrong, [run('success')]).says, wrong).toContain('all 40 characters');
  });

  it('is what the workflow asks before it deploys', () => {
    const workflow = readFileSync(
      path.join(root, '.github/workflows/deploy-production.yml'),
      'utf8',
    );
    const [gate, deployment] = workflow.split('\n  production:\n');
    expect(gate).toContain('run: .github/scripts/release-check.sh "$SHA"');
    expect(gate).toContain('\n      actions: read\n');
    expect(deployment).toMatch(/^ {4}needs: check\n/);
  });
});
