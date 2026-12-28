// Chapters 4 to 7: the example, copied and filled in as the guide says
import { execFileSync } from 'node:child_process';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { root, services, work } from './env.mjs';

const s = services();
const db = JSON.parse(readFileSync(path.join(work, 'database.json'), 'utf8'));
const random = () =>
  execFileSync('openssl', ['rand', '-base64', '48'], { encoding: 'utf8' }).trim();
let text = readFileSync(`${root}/infra/fly/settings.env.example`, 'utf8');
const set = (name, value) => {
  const line = new RegExp(`^(# )?${name}=.*$`, 'm');
  if (!line.test(text)) throw new Error(`${name} is not in the example`);
  text = text.replace(line, () => `${name}=${value}`);
};
set('APP_BASE_URL', `https://${s.ADMIN}`);
set('SITES_BASE_DOMAIN', s.SITES);
set('DOMAIN_A_RECORDS', s.V4);
set('DOMAIN_AAAA_RECORDS', s.V6);
set('SESSION_SECRET', random());
set('DATA_ENCRYPTION_KEY', random());
set('DATABASE_URL', db.app);
set('DATABASE_DIRECT_URL', db.owner);
set('SMTP_URL', s.smtp);
set('MAIL_FROM', '"voxigon <no-reply@mail.voxigon.test>"');
set('FLY_API_TOKEN', `"${s.TOKEN}"`);
set('STRIPE_SECRET_KEY', 'rk_test_app');
set('LEGAL_SELLER', '株式会社ためし');
set('LEGAL_REPRESENTATIVE', '試験 太郎');
set('LEGAL_ADDRESS', '〒100-0001 東京都千代田区千代田1-1');
set('LEGAL_PHONE', '"03-0000-0000 (平日10時〜17時)"');
set('LEGAL_EMAIL', 'support@voxigon.test');
const file = path.join(work, 'voxigon-staging.env');
writeFileSync(file, text);
chmodSync(file, 0o600);
// Chapter 9, step 4: what `billing setup --apply` printed takes the place of the lines in the file
const printed = process.argv[2] && readFileSync(process.argv[2], 'utf8');
if (printed) {
  for (const [, name, value] of printed.matchAll(/^\s*(STRIPE_[A-Z_]+)=(\S+)$/gm)) set(name, value);
  set('STRIPE_TAX_RATE_ID', 'txr_rehearsal');
  writeFileSync(file, text);
}
const names = text
  .split('\n')
  .filter((l) => /^[A-Z]/.test(l))
  .map((l) => l.split('=')[0]);
console.log(names.join(' '));
