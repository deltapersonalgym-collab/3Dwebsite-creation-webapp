import { randomUUID } from 'node:crypto';
import { access } from 'node:fs/promises';
import path from 'node:path';
import { aiForEverybody } from '../billing/connection';
import type { AppConfig } from '../config';
import { senderDomain } from '../config';
import type { DnsLookup } from '../domains/dns';
import { FACE_IDS } from '../fonts/families';
import { packedFonts, packedName } from '../fonts/library';
import { smtpDriver } from '../mail';
import { loadRuntimeBundle, RuntimeMissingError } from '../publish/runtime';
import { createStorage } from '../storage';
import { DELETED_FILES_DAYS } from '../storage/history';
import type { Add } from './report';

export const TIMEOUT_MS = 10_000;

/** The first piece of advice whose pattern matches, followed by what the service itself said */
export function advise(advice: [RegExp, string][], fallback: string, reason: string): string {
  return `${advice.find(([pattern]) => pattern.test(reason))?.[1] ?? fallback}（${reason.slice(0, 300)}）`;
}

const seconds = (from: number) => `${((performance.now() - from) / 1000).toFixed(2)} 秒`;

// --- Storage ---

const STORAGE_ADVICE: [RegExp, string][] = [
  [/NoSuchBucket/, 'S3_BUCKET の名前のバケットがありません'],
  [/InvalidAccessKeyId/, 'S3_ACCESS_KEY_ID が違います'],
  [/SignatureDoesNotMatch/, 'S3_SECRET_ACCESS_KEY が違います'],
  [
    /PermanentRedirect|AuthorizationHeaderMalformed|IllegalLocation/,
    'S3_REGION か S3_ENDPOINT が違います',
  ],
  [
    /AccessDenied|Forbidden|403/,
    'この鍵には、バケットのファイルを読み書きする権限がありません（削除と一覧の権限も要ります）',
  ],
  [
    /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|Timeout|certificate/i,
    'S3_ENDPOINT につながりません',
  ],
];

export async function checkStorage(add: Add, config: AppConfig, doFetch: typeof fetch) {
  if (config.STORAGE_DRIVER !== 's3')
    return add('info', '保存先', 'このコンピューターのフォルダーです（開発・試験用）');
  // What is missing stands in the section of the settings
  if (!config.S3_BUCKET || !config.S3_ACCESS_KEY_ID || !config.S3_SECRET_ACCESS_KEY) return;
  const storage = createStorage(config);
  const key = `system/doctor/${randomUUID()}`;
  const started = performance.now();
  try {
    await storage.put(key, Buffer.from('voxigon'), 'text/plain');
    try {
      const same = (await storage.get(key))?.body.toString() === 'voxigon';
      if (!same) return add('error', '読み書き', '書き込んだファイルを、同じ内容で読み戻せません');
      // The deletion of an organization looks through its folders
      if (!(await storage.list('system/doctor/')).some((f) => f.key === key))
        return add('error', '読み書き', '書き込んだファイルが、一覧に出ません');
      if (await isPublic(config, key, doFetch))
        add(
          'error',
          '公開の範囲',
          'バケットのファイルを、鍵なしでだれでも読めます。公開前の素材や資料も読めてしまうため、バケットを非公開にしてください',
        );
      else add('ok', '公開の範囲', '鍵のない相手は読めません');
    } finally {
      await storage.delete(key);
    }
    add(
      'ok',
      '読み書き',
      `${config.S3_BUCKET} に書き込み、読み戻し、削除しました（${seconds(started)}）`,
    );
    if (await storage.history!.isKept())
      add('ok', '消したファイル', `${DELETED_FILES_DAYS} 日のあいだは戻せます`);
    else
      add(
        'warn',
        '消したファイル',
        '消したり上書きしたりしたファイルを戻せません。バケットの版の保存（Tigris では Bucket Settings の Storage Settings で Snapshot）をオンにしてください',
      );
  } catch (err) {
    const e = err as { name?: string; message?: string; code?: string };
    const reason = [e.code, e.name, e.message].filter(Boolean).join('：');
    add('error', '読み書き', advise(STORAGE_ADVICE, '保存先を使えません', reason));
  }
}

async function isPublic(config: AppConfig, key: string, doFetch: typeof fetch): Promise<boolean> {
  const url = new URL(config.S3_ENDPOINT ?? `https://s3.${config.S3_REGION}.amazonaws.com`);
  if (config.S3_FORCE_PATH_STYLE) url.pathname = `/${config.S3_BUCKET}/${key}`;
  else {
    url.hostname = `${config.S3_BUCKET}.${url.hostname}`;
    url.pathname = `/${key}`;
  }
  const res = await doFetch(url, {
    redirect: 'manual',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null);
  return res?.status === 200;
}

// --- Mail ---

const MAIL_ADVICE: [RegExp, string][] = [
  [/EAUTH|535|534/, 'SMTP_URL の利用者名かパスワードが違います'],
  [/ETLS|STARTTLS/, 'メールサーバーが暗号化に応じません。SMTP_URL のポート番号を確かめてください'],
  [
    /EDNS|ENOTFOUND|EAI_AGAIN|ESOCKET|ECONNECTION|ECONNREFUSED|ETIMEDOUT|EPROTOCOL|Greeting/,
    'メールサーバーにつながりません。SMTP_URL のホスト名とポート番号を確かめてください',
  ],
  [
    /EENVELOPE|550|553|554/,
    'メールサーバーが、送信元か宛先を受け付けません。MAIL_FROM のドメインを、メールの事業者で確認してください',
  ],
];

export async function checkMail(add: Add, config: AppConfig, dns: DnsLookup, mailTo?: string) {
  if (config.MAIL_DRIVER !== 'smtp')
    return add('info', '送信', '送らずに記録だけします（開発・試験用）');
  if (config.SMTP_URL) {
    const driver = smtpDriver(config.SMTP_URL, config.MAIL_FROM, config.APP_ENV === 'production');
    try {
      await driver.check!();
      add('ok', '接続', 'メールサーバーにログインできました');
      if (mailTo) {
        await driver.send({ to: mailTo, subject: '【voxigon】送信の確認', text: TEST_MAIL });
        add(
          'ok',
          '送信',
          `${mailTo} に確認のメールを1通送りました。届いたメールの詳しい情報で、SPF・DKIM・DMARC がすべて合格（pass）になっているかを確かめてください`,
        );
      } else
        add(
          'info',
          '送信',
          '送っていません。--mail <メールアドレス> を付けると、確認のメールを1通送ります',
        );
    } catch (err) {
      const e = err as { code?: string; message?: string };
      const reason = [e.code, e.message].filter(Boolean).join('：');
      add('error', '接続', advise(MAIL_ADVICE, 'メールを送れません', reason));
    }
  }
  const domain = senderDomain(config.MAIL_FROM);
  if (!domain) return;
  try {
    const policy = await dmarcPolicy(domain, dns);
    if (policy) add('ok', '送信元のドメイン', `${domain} の DMARC の設定があります（${policy}）`);
    else
      add(
        'warn',
        '送信元のドメイン',
        `${domain} に DMARC の設定がありません。迷惑メールに入りやすくなるため、_dmarc.${domain} に TXT「v=DMARC1; p=none; rua=mailto:<報告を受け取るアドレス>」を追加してください`,
      );
  } catch (err) {
    add('warn', '送信元のドメイン', `DMARC の設定を確かめられません（${(err as Error).message}）`);
  }
}

const TEST_MAIL = [
  '運用のコマンド（doctor --mail）から送った、送信の確認です。',
  'このメールが受信トレイに届いていれば、送信の設定は正しく動いています。',
  '',
  '—',
  'voxigon',
  '',
].join('\n');

/** The policy of the domain itself or of the nearest domain above it, as receivers look it up */
async function dmarcPolicy(domain: string, dns: DnsLookup): Promise<string | null> {
  const labels = domain.split('.');
  for (let i = 0; i <= labels.length - 2; i++) {
    const records = await dns.txt(`_dmarc.${labels.slice(i).join('.')}`);
    const found = records.find((r) => /^v=DMARC1\b/i.test(r));
    if (found) return /\bp=\w+/i.exec(found)?.[0] ?? 'p なし';
  }
  return null;
}

// --- Inference ---

/** Asks for the list of models. That costs nothing: no text is generated */
export async function checkInference(add: Add, config: AppConfig, doFetch: typeof fetch) {
  if (config.AI_DRIVER === 'none')
    return add('info', '推論', 'AI を付けていません（AI_DRIVER=none）。画面にも料金表にも出ません');
  if (config.AI_DRIVER === 'simulated')
    return add('info', '推論', '規則で応答する模擬です（開発・試験用）');
  add(
    'info',
    '無料の枠',
    aiForEverybody(config)
      ? `Free でも、1人・1か月に ${config.AI_FREE_ALLOWANCE_YEN} 円まで AI を使えます`
      : 'Free では AI を使えません。トップページにも「どんなサイトを作りますか」の欄は出ません（AI_FREE_ALLOWANCE_YEN）',
  );
  if (!config.AI_BASE_URL || !config.AI_MODEL) return;
  let res: Response;
  try {
    res = await doFetch(`${config.AI_BASE_URL.replace(/\/$/, '')}/models`, {
      headers: config.AI_API_KEY ? { authorization: `Bearer ${config.AI_API_KEY}` } : {},
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    return add(
      'error',
      '接続',
      `推論サービスにつながりません。AI_BASE_URL を確かめてください（${String(err)}）`,
    );
  }
  if (res.status === 401 || res.status === 403)
    return add('error', '接続', `推論サービスが AI_API_KEY を受け付けません（${res.status}）`);
  if (res.status === 404 || res.status === 405)
    return add(
      'info',
      '接続',
      `推論サービスにつながりました。モデルの一覧がないサービスなので、${config.AI_MODEL} があるかは確かめていません`,
    );
  if (!res.ok) return add('error', '接続', `推論サービスがエラーを返しました（${res.status}）`);
  add('ok', '接続', '推論サービスが鍵を受け付けました（推論はしていないので、費用はかかりません）');
  const list = (await res.json().catch(() => null)) as { data?: { id?: string }[] } | null;
  if (!Array.isArray(list?.data)) return;
  if (list.data.some((m) => m.id === config.AI_MODEL))
    add('ok', 'モデル', `${config.AI_MODEL} を使えます`);
  else
    add(
      'error',
      'モデル',
      `${config.AI_MODEL} が、推論サービスの一覧にありません。AI_MODEL を確かめてください`,
    );
}

// --- Files for published sites ---

export async function checkRuntime(add: Add, config: AppConfig) {
  try {
    const { manifest } = await loadRuntimeBundle(config.SITE_RUNTIME_DIR);
    add('ok', '実行ファイル', `${manifest.files.length} 個のファイルがそろっています`);
  } catch (err) {
    if (!(err instanceof RuntimeMissingError)) throw err;
    add('error', '実行ファイル', err.message);
  }
  const fonts = config.FONTS_DIR ?? 'dist/fonts';
  try {
    await packedFonts(fonts);
    await Promise.all(FACE_IDS.map((face) => access(path.resolve(fonts, packedName(face)))));
    add('ok', '書体', `${FACE_IDS.length} 個のファイルがそろっています`);
  } catch (err) {
    add(
      'error',
      '書体',
      `voxigon が配る書体を使うサイトを公開できません。FONTS_DIR の場所に、pnpm build で作る dist/fonts があるかを確かめてください（${(err as Error).message}）`,
    );
  }
}
