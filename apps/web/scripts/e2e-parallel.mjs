// Runs the browser tests in several slots side by side. Each slot has its own ports, database and
// storage (e2e/env.ts), so the runs do not touch each other. Needs a finished `pnpm build`.
//
//   node scripts/e2e-parallel.mjs 3                 all specs in 3 slots
//   node scripts/e2e-parallel.mjs 2 e2e/scene.spec.ts e2e/publish.spec.ts
//
// Output goes to test-results/slot-<n>.log; the summary and the failures are printed here.
import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, readFileSync } from 'node:fs';

const [countArg, ...args] = process.argv.slice(2);
const count = Number(countArg ?? 3);
if (!Number.isInteger(count) || count < 1 || count > 8) {
  console.error('usage: node scripts/e2e-parallel.mjs <slots 1-8> [playwright arguments]');
  process.exit(2);
}
mkdirSync('test-results', { recursive: true });

function run(command, slot, out) {
  return new Promise((resolve) => {
    const child = spawn(command[0], command.slice(1), {
      env: { ...process.env, E2E_SLOT: String(slot) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.pipe(out, { end: false });
    child.stderr.pipe(out, { end: false });
    child.on('close', (code) => resolve(code ?? 1));
  });
}

const started = Date.now();
const codes = await Promise.all(
  Array.from({ length: count }, async (_, i) => {
    const slot = i + 1;
    const out = createWriteStream(`test-results/slot-${slot}.log`);
    let code = await run(['npx', 'tsx', 'scripts/e2e-prepare.ts'], slot, out);
    if (code === 0)
      code = await run(
        ['npx', 'playwright', 'test', `--shard=${slot}/${count}`, '--trace', 'off', ...args],
        slot,
        out,
      );
    await new Promise((r) => out.end(r));
    return code;
  }),
);

for (const [i, code] of codes.entries()) {
  const log = readFileSync(`test-results/slot-${i + 1}.log`, 'utf8');
  const lines = log.split('\n');
  const summary = lines.filter((l) => /^\s+\d+ (passed|failed|skipped|flaky|did not run)/.test(l));
  const failed = lines.filter((l) => /^\s+✘/.test(l));
  console.log(`slot ${i + 1}: exit ${code} ${summary.map((l) => l.trim()).join(', ')}`);
  for (const l of failed) console.log(l);
}
console.log(`${Math.round((Date.now() - started) / 1000)}s`);
process.exit(codes.some((c) => c !== 0) ? 1 : 0);
