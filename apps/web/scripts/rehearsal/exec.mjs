// node exec.mjs [NAME=value …] <file below /app> [arguments]: one command inside the image, with the settings of Fly.io only
import { spawn } from 'node:child_process';
import path from 'node:path';
import { app, environment, work } from './env.mjs';

const args = process.argv.slice(2);
const extra = {};
while (/^[A-Z_0-9]+=/.test(args[0] ?? '')) {
  const [name, ...value] = args.shift().split('=');
  extra[name] = value.join('=');
}
const child = spawn(process.execPath, args, {
  cwd: app,
  env: environment(path.join(work, 'voxigon-staging.env'), extra),
  stdio: 'inherit',
});
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => child.kill(s));
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
