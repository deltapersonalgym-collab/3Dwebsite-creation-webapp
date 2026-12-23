// The settings as Fly.io hands them to a machine: the image, [env] of fly.staging.toml, then the secrets on top.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const here = import.meta.dirname;
export const work = process.env.REHEARSAL_DIR ?? '/tmp/voxigon-rehearsal';
export const root = path.resolve(here, '../../../..');
export const app = path.join(work, 'app');
export const services = () => JSON.parse(readFileSync(path.join(work, 'services.json'), 'utf8'));

/** The lines of a settings file as `fly secrets import` reads them: comments and empty lines are left out */
export function secrets(file) {
  const out = {};
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const text = line.trim();
    if (!text || text.startsWith('#')) continue;
    const i = text.indexOf('=');
    const value = text.slice(i + 1).trim();
    out[text.slice(0, i).trim()] = /^".*"$/.test(value) ? value.slice(1, -1) : value;
  }
  return out;
}

// Node has no reader for TOML, Python 3.11 has
const toml = JSON.parse(
  execFileSync(
    'python3',
    [
      '-c',
      'import tomllib,json,sys; print(json.dumps(tomllib.load(open(sys.argv[1],"rb"))))',
      `${root}/infra/fly/fly.staging.toml`,
    ],
    { encoding: 'utf8' },
  ),
);
/** ENV of the last stage */
const image = () => {
  const stage = readFileSync(`${root}/Dockerfile`, 'utf8').split(' AS runtime\n')[1];
  const [, lines] = /^ENV ((?:.*\\\n)*.*)$/m.exec(stage);
  const value = (text) => text.replace('${APP_VERSION}', 'rehearsal').replace(/^\/app(?=\/)/, app);
  return Object.fromEntries(
    lines
      .split(/[\\\s]+/)
      .map((pair) => pair.split('='))
      .map(([name, text]) => [name, value(text)]),
  );
};

export function environment(settingsFile, extra = {}) {
  const s = services();
  return {
    PATH: process.env.PATH,
    ...image(),
    // fly.staging.toml, and what Fly.io adds itself
    ...toml.env,
    FLY_APP_NAME: toml.app,
    FLY_REGION: toml.primary_region,
    // `fly storage create`
    BUCKET_NAME: s.bucket,
    AWS_ENDPOINT_URL_S3: s.s3,
    AWS_ACCESS_KEY_ID: 'tid_rehearsal',
    AWS_SECRET_ACCESS_KEY: 'tsec_rehearsal',
    AWS_REGION: 'auto',
    ...secrets(settingsFile),
    // Only here: where the stand-ins are
    STRIPE_API_BASE: s.stripe,
    FLY_API_URL: s.fly,
    DNS_SERVERS: s.dns,
    NODE_EXTRA_CA_CERTS: `${work}/ca.pem`,
    NODE_OPTIONS: `--import=${here}/names.mjs`,
    ...extra,
  };
}
