/**
 * 拡張の manifest（拡張の名前・版・互換範囲・求める権限・受け取るイベント・公開ページのブロック・設定）。
 * プラットフォームは版の提出・導入・更新のたびにこのスキーマで検証する。
 */
import { z } from 'zod';
import { isValidRange, isValidVersion } from './version';

/** 拡張が求められる権限。導入する利用者に、この説明で同意を求める */
export const EXTENSION_PERMISSIONS = {
  'site.read': {
    label: 'サイトの基本情報を読む',
    description: 'サイト名・公開URL・公開中のページの一覧',
  },
  'facts.read': {
    label: '事業情報を読む',
    description: '確認済みの事業情報（製品の仕様・所在地など）',
  },
  'facts.write': {
    label: '事業情報を登録・更新する',
    description: '「未確認」として登録され、担当者が確認するまで公開ページには使われません',
  },
  'forms.read': {
    label: 'フォームの受信内容を読む',
    description:
      '問い合わせ・資料請求の内容（氏名・メールアドレスなどの個人情報を含む）と、受信の通知',
  },
  'analytics.read': {
    label: '閲覧の集計を読む',
    description: '日・ページ・流入元ごとの閲覧数（個人を特定する情報は含みません）',
  },
  'pages.embed': {
    label: '公開ページにブロックを表示する',
    description: '拡張のサーバーが返す内容を、公開ページの枠（iframe）の中に表示します',
  },
  'pages.measure': {
    label: '公開ページに計測タグを入れる',
    description:
      '訪問者が計測に同意した後だけ、外部の計測サービスのタグを読み込みます（公式の拡張だけ）',
  },
} as const;
export type ExtensionPermission = keyof typeof EXTENSION_PERMISSIONS;
export const PERMISSION_KEYS = Object.keys(EXTENSION_PERMISSIONS) as [
  ExtensionPermission,
  ...ExtensionPermission[],
];
/** 公式の拡張（プラットフォームが動かすもの）だけが求められる権限 */
export const OFFICIAL_ONLY_PERMISSIONS: readonly ExtensionPermission[] = ['pages.measure'];

/** manifest の webhook.events で受け取りを選べるイベントと、その受け取りに必要な権限 */
export const SUBSCRIBABLE_EVENTS = {
  'site.published': 'site.read',
  'form.submitted': 'forms.read',
} as const satisfies Record<string, ExtensionPermission>;
export type SubscribableEvent = keyof typeof SUBSCRIBABLE_EVENTS;
const EVENT_KEYS = Object.keys(SUBSCRIBABLE_EVENTS) as [SubscribableEvent, ...SubscribableEvent[]];

const localHttp = (u: URL) =>
  u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');

/** https の URL（開発中の http://localhost・http://127.0.0.1 は検証では通し、本番の審査で断る） */
const ServerUrl = z
  .string()
  .max(500)
  .refine((s) => {
    try {
      const u = new URL(s);
      return (u.protocol === 'https:' || localHttp(u)) && !u.username && !u.password && !u.hash;
    } catch {
      return false;
    }
  }, 'https:// で始まる URL を指定してください（開発中は http://localhost も可）');

const PublicUrl = z
  .string()
  .max(500)
  .refine((s) => {
    try {
      return new URL(s).protocol === 'https:';
    } catch {
      return false;
    }
  }, 'https:// で始まる URL を指定してください');

const SettingKey = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/, '設定のキーは英字で始まる40文字以内の英数字と _ です');

/** 導入する利用者が入力する設定の項目（拡張の画面ではなく、プラットフォームの画面で入力する） */
export const SettingField = z
  .object({
    key: SettingKey,
    label: z.string().min(1).max(60),
    type: z.enum(['text', 'textarea', 'number', 'boolean', 'select', 'url', 'secret']),
    required: z.boolean().optional(),
    help: z.string().max(200).optional(),
    default: z.union([z.string().max(1000), z.number(), z.boolean()]).optional(),
    options: z
      .array(z.object({ value: z.string().min(1).max(100), label: z.string().min(1).max(60) }))
      .min(1)
      .max(50)
      .optional(),
    maxLength: z.number().int().min(1).max(1000).optional(),
    min: z.number().optional(),
    max: z.number().optional(),
  })
  .superRefine((f, ctx) => {
    if (f.type === 'select' && !f.options)
      ctx.addIssue({ code: 'custom', message: '選択肢（options）が必要です', path: ['options'] });
    if (f.type !== 'select' && f.options)
      ctx.addIssue({
        code: 'custom',
        message: 'options は select だけで使えます',
        path: ['options'],
      });
  });
export type SettingField = z.infer<typeof SettingField>;

export const BlockDefinition = z.object({
  id: z
    .string()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'ブロックの id は小文字の英数字と - です')
    .max(40),
  name: z.string().min(1).max(60),
  description: z.string().max(300).optional(),
  /** 公開ページの枠（iframe）で開く URL。プラットフォームが ?vx=<署名した文脈> を付ける */
  url: ServerUrl,
  /** 枠の高さ（px）。幅は本文の幅に合わせる */
  height: z.number().int().min(80).max(2000).default(320),
  /** ブロックごとの設定（ページに置くときに入力する） */
  settings: z.array(SettingField).max(20).default([]),
});
export type BlockDefinition = z.infer<typeof BlockDefinition>;

export const ExtensionManifest = z
  .object({
    manifestVersion: z.literal(1),
    /** 拡張の識別子（例 acme.business-calendar）。カタログ全体で一意で、登録後は変えられない */
    id: z
      .string()
      .max(64)
      .regex(
        /^[a-z0-9]+(-[a-z0-9]+)*(\.[a-z0-9]+(-[a-z0-9]+)*)+$/,
        '拡張の id は「提供者.名前」の形（小文字の英数字・-・.）です',
      ),
    name: z.string().min(1).max(60),
    version: z.string().refine(isValidVersion, '版は 1.2.3 の形で指定してください'),
    description: z.string().min(1).max(500),
    publisher: z.object({
      name: z.string().min(1).max(80),
      url: PublicUrl.optional(),
      email: z.email().optional(),
    }),
    /** 対応する拡張 API の版の範囲（例 ^1.0.0） */
    engine: z
      .string()
      .max(100)
      .refine(isValidRange, '互換範囲（engine）は ^1.0.0 の形で指定してください'),
    permissions: z.array(z.enum(PERMISSION_KEYS)).max(PERMISSION_KEYS.length).default([]),
    webhook: z
      .object({
        url: ServerUrl,
        events: z.array(z.enum(EVENT_KEYS)).max(EVENT_KEYS.length).default([]),
      })
      .optional(),
    blocks: z.array(BlockDefinition).max(10).default([]),
    /** 導入ごとの設定（導入するときに入力する） */
    settings: z.array(SettingField).max(20).default([]),
    support: z.object({ url: PublicUrl.optional(), email: z.email().optional() }).optional(),
    privacyPolicyUrl: PublicUrl.optional(),
  })
  .superRefine((m, ctx) => {
    const perms = new Set(m.permissions);
    if (perms.size !== m.permissions.length)
      ctx.addIssue({ code: 'custom', message: '権限が重複しています', path: ['permissions'] });
    if (m.blocks.length > 0 && !perms.has('pages.embed'))
      ctx.addIssue({
        code: 'custom',
        message: 'ブロックを持つ拡張は pages.embed の権限が必要です',
        path: ['permissions'],
      });
    for (const [i, e] of (m.webhook?.events ?? []).entries()) {
      const need = SUBSCRIBABLE_EVENTS[e];
      if (!perms.has(need))
        ctx.addIssue({
          code: 'custom',
          message: `${e} を受け取るには ${need} の権限が必要です`,
          path: ['webhook', 'events', i],
        });
    }
    const ids = new Set<string>();
    for (const [i, b] of m.blocks.entries()) {
      if (ids.has(b.id))
        ctx.addIssue({
          code: 'custom',
          message: 'ブロックの id が重複しています',
          path: ['blocks', i, 'id'],
        });
      ids.add(b.id);
      checkSettings(b.settings, ['blocks', i, 'settings'], ctx);
      for (const [j, f] of b.settings.entries()) {
        if (f.type === 'secret')
          ctx.addIssue({
            code: 'custom',
            message:
              'ブロックの設定は公開ページの枠の URL に入るため secret は使えません（導入の設定 settings に置いてください）',
            path: ['blocks', i, 'settings', j, 'type'],
          });
      }
    }
    checkSettings(m.settings, ['settings'], ctx);
  });
export type ExtensionManifest = z.infer<typeof ExtensionManifest>;
export type ExtensionManifestInput = z.input<typeof ExtensionManifest>;

function checkSettings(fields: SettingField[], path: (string | number)[], ctx: z.RefinementCtx) {
  const keys = new Set<string>();
  for (const [i, f] of fields.entries()) {
    if (keys.has(f.key))
      ctx.addIssue({
        code: 'custom',
        message: '設定のキーが重複しています',
        path: [...path, i, 'key'],
      });
    keys.add(f.key);
  }
}

/** manifest を型付きで書くための補助（検証はしない。validateManifest で確かめる） */
export const defineManifest = (m: ExtensionManifestInput): ExtensionManifestInput => m;

export interface ManifestIssue {
  path: string;
  message: string;
}

export type ManifestResult =
  | { ok: true; manifest: ExtensionManifest }
  | { ok: false; issues: ManifestIssue[] };

/** manifest を検証する。問題は「どこが・なぜ」の一覧で返す */
export function validateManifest(input: unknown): ManifestResult {
  const r = ExtensionManifest.safeParse(input);
  if (r.success) return { ok: true, manifest: r.data };
  return {
    ok: false,
    issues: r.error.issues.map((i) => ({
      path: i.path.join('.') || '(全体)',
      message: i.message,
    })),
  };
}

/** 設定の値（文字列・数値・真偽値）。secret は保存時に暗号化され、拡張には渡らない */
export type SettingValue = string | number | boolean;
export type SettingValues = Record<string, SettingValue>;

/** Why a setting is refused. For programs that say it in their own words (`validateSettings` says it in Japanese) */
export type SettingProblem =
  | { code: 'required' | 'number' | 'choice' | 'url' }
  | { code: 'min' | 'max' | 'too_long'; limit: number };

/** Checks the values of the settings (required, type, choices, length) and fills in the defaults */
export function parseSettings(
  fields: SettingField[],
  input: Record<string, unknown>,
): { values: SettingValues; problems: Record<string, SettingProblem> } {
  const values: SettingValues = {};
  const problems: Record<string, SettingProblem> = {};
  for (const f of fields) {
    let v = input[f.key];
    if (v === undefined || v === null || v === '') v = f.default;
    if (v === undefined || v === '') {
      if (f.required && f.type !== 'boolean') problems[f.key] = { code: 'required' };
      continue;
    }
    const checked = f.type === 'number' ? asNumber(f, v) : asText(f, v);
    if (typeof checked === 'object') problems[f.key] = checked;
    else values[f.key] = checked;
  }
  return { values, problems };
}

function asNumber(f: SettingField, v: unknown): SettingValue | SettingProblem {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return { code: 'number' };
  if (f.min !== undefined && n < f.min) return { code: 'min', limit: f.min };
  if (f.max !== undefined && n > f.max) return { code: 'max', limit: f.max };
  return n;
}

function asText(f: SettingField, v: unknown): SettingValue | SettingProblem {
  if (f.type === 'boolean') return v === true || v === 'true' || v === 'on';
  const s = String(v);
  if (f.type === 'select') return f.options?.some((o) => o.value === s) ? s : { code: 'choice' };
  if (f.type === 'url') return isWebAddress(s) ? s : { code: 'url' };
  const max = f.maxLength ?? (f.type === 'textarea' ? 1000 : 200);
  return s.length > max ? { code: 'too_long', limit: max } : s;
}

function isWebAddress(s: string): boolean {
  try {
    return ['https:', 'http:'].includes(new URL(s).protocol);
  } catch {
    return false;
  }
}

function settingProblemText(label: string, p: SettingProblem): string {
  switch (p.code) {
    case 'required':
      return `${label}を入力してください`;
    case 'number':
      return `${label}は数値で入力してください`;
    case 'min':
      return `${label}は${p.limit}以上です`;
    case 'max':
      return `${label}は${p.limit}以下です`;
    case 'choice':
      return `${label}の選択肢から選んでください`;
    case 'url':
      return `${label}はURLで入力してください`;
    case 'too_long':
      return `${label}は${p.limit}文字以内です`;
  }
}

/**
 * 設定の値を検証する（必須・型・選択肢・長さ）。既定値を補う。
 * @returns 正規化した値と、項目ごとの誤り
 */
export function validateSettings(
  fields: SettingField[],
  input: Record<string, unknown>,
): { values: SettingValues; errors: Record<string, string> } {
  const { values, problems } = parseSettings(fields, input);
  const errors: Record<string, string> = {};
  for (const f of fields) {
    const p = problems[f.key];
    if (p) errors[f.key] = settingProblemText(f.label, p);
  }
  return { values, errors };
}
