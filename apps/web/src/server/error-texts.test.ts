import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { UI_LOCALES } from '@/i18n/locales';
import { ALL_MESSAGES } from '@/i18n/messages';
import { SERVER_ERRORS } from './error-texts';
import { inLanguage, localizeError, refusal, rule, validationText } from './i18n-errors';

const HERE = path.join(process.cwd(), 'src/server');
/** The evaluation of the AI has errors of its own, which nobody sees in the product */
const FILES = readdirSync(HERE, { recursive: true, encoding: 'utf8' }).filter(
  (f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !f.startsWith(path.join('ai', 'eval')),
);
const JAPANESE = /[ぁ-んァ-ヶ一-龠]/;

/** Screens of the operators are in Japanese */
const FOR_OPERATORS = [
  'account_is_operator',
  'not_submitted',
  'not_approved',
  'not_suspended',
  'not_enterprise',
  'stripe_subscription_active',
  'several_subscriptions',
  'ticket_closed',
];
/** Only a program that uses the API in a wrong way gets these */
const FOR_PROGRAMS = ['bad_request', 'bad_cursor', 'request_id_conflict', 'still_outdated'];
/** Built from other entries (`planErrorText`) */
const BUILT = ['plan_limit', 'plan_feature'];

/** `badRequest` says no more than "check what you entered" in English and Korean. That is enough where … */
const WITHOUT_OWN_CODE = [
  // … only a program can cause it
  'JSONの形式が正しくありません',
  '使えない名前（__proto__・constructor・prototype）を含むため受け付けません',
  '使えない名前（__proto__ など）を含む設計データは受け付けません',
  '使えない名前（__proto__ など）を含む編集は保存できません',
  '保存できない文字が含まれているか、IDや数値の形式が正しくありません',
  '基準版が見つかりません',
  '続きの位置が正しくありません',
  '3Dの静止画を読み取れません',
  'multipart/form-dataで送信してください',
  'fileがありません',
  '送り直せるのは失敗した配送だけです',
  '依頼の種類と依頼文を入力してください',
  '部品単位の依頼は、部品を選んだ部分修正だけで使えます',
  '依頼文を入力してください',
  '確認への回答を入力してください',
  // … the page has a text of its own for it
  'URLが無効か期限切れです。もう一度再設定を申請してください',
  'URLが無効か期限切れです',
  // … operators read it
  '却下する理由を書いてください（開発者に伝わります）',
  'カタログから外す理由を書いてください',
];

const found = (pattern: RegExp) => {
  const where = new Map<string, string>();
  for (const file of FILES)
    for (const m of readFileSync(path.join(HERE, file), 'utf8').matchAll(pattern))
      where.set(m[1]!, file);
  return where;
};

describe('answers of the server', () => {
  it('have a text in every language for each code', () => {
    const codes = new Map([
      ...found(/new AppError\(\s*\d+,\s*'(\w+)'/g),
      ...found(/\bconflict\(\s*'(\w+)'/g),
    ]);
    const known = [...Object.keys(ALL_MESSAGES.errors.ja), ...Object.keys(SERVER_ERRORS.ja)];
    const others = [...FOR_OPERATORS, ...FOR_PROGRAMS, ...BUILT];
    expect(codes.size).toBeGreaterThan(50);
    expect([...codes].filter(([code]) => !known.includes(code) && !others.includes(code))).toEqual(
      [],
    );
    expect(others.filter((code) => !codes.has(code) || known.includes(code))).toEqual([]);
  });

  it('have a text for each reason that a job leaves behind for the people of an organization', () => {
    // The other reasons are worded by the screens: of publications, domains and deliveries
    const jobs = ['services/ai.ts', 'services/fact-sync.ts', 'services/org-data.ts'];
    const codes = new Set([
      ...found(/new (?:AiError|SearchProviderError)\(\s*'(\w+)'/g).keys(),
      ...found(/new SearchProviderError\([^;]*?'(search_\w+)'/g).keys(),
      ...jobs.flatMap((file) =>
        [
          ...readFileSync(path.join(HERE, file), 'utf8').matchAll(
            /'code', '(\w+)'|\bcode: [^,{}]*'(\w+)'|new JobError\([^;]*?'([a-z]\w+)'/g,
          ),
        ].map((m) => m[1] ?? m[2] ?? m[3]!),
      ),
    ]);
    // These end a job without a word to the row, which is given up later (`ai_job_lost`)
    const silent = ['bad_payload', 'no_draft', 'lock_lost'];
    const known = { ...ALL_MESSAGES.errors.ja, ...SERVER_ERRORS.ja };
    expect(codes.size).toBeGreaterThan(20);
    expect([...codes].filter((code) => !Object.hasOwn(known, code)).sort()).toEqual(silent.sort());
  });

  it('have a code of their own where somebody can do something about it', () => {
    const texts = found(/\bbadRequest\(\s*'([^']+)'/g);
    expect([...texts].filter(([text]) => !WITHOUT_OWN_CODE.includes(text))).toEqual([]);
    expect(WITHOUT_OWN_CODE.filter((text) => !texts.has(text))).toEqual([]);
  });

  it('use every entry of the list', () => {
    const code = FILES.map((f) => readFileSync(path.join(HERE, f), 'utf8')).join('\n');
    // The errors of the connection to Google come with their codes from the provider (search/provider.ts)
    expect(
      Object.keys(SERVER_ERRORS.ja).filter(
        (key) => code.split(`'${key}'`).length < 2 && !['too_long', 'ai_not_saved'].includes(key),
      ),
    ).toEqual([]);
  });

  it('are filled with the same values in every language', () => {
    const e = refusal(409, 'version_not_newer', { version: '1.2.0', newest: '1.3.0' });
    expect(e.message).toBe('版1.2.0は、提出済みの版1.3.0より新しくありません');
    expect(localizeError('en', e.code, e.message, e.details)).toBe(
      'Version 1.2.0 is not newer than version 1.3.0, which you submitted.',
    );
    expect(localizeError('ko', e.code, e.message, e.details)).toBe(
      '버전 1.2.0은 제출한 버전 1.3.0보다 새 버전이 아닙니다.',
    );
    // Numbers get their separators, and lists or objects in the details do not get into a text
    const rows = refusal(422, 'too_many_rows', { max: 10_000 }, { usage: [{ max: 1 }] });
    expect(rows.message).toContain('10,000件');
    expect(localizeError('en', rows.code, rows.message, rows.details)).toContain('10,000 entries');
  });
});

describe('the reason why a job has failed', () => {
  const row = { id: 'x', error: { code: 'search_auth', message: 'Googleの認可が…', detail: 4 } };

  it('is in the language of whoever asks, and as it was written in Japanese', () => {
    expect(inLanguage('ja', row)).toEqual(row);
    expect(inLanguage('en', row)).toEqual({
      id: 'x',
      error: {
        code: 'search_auth',
        message: 'Google no longer allows access, or it has expired. Reconnect to Google.',
        detail: 4,
      },
    });
    expect(inLanguage('ko', { ...row, error: null })).toEqual({ id: 'x', error: null });
  });

  it('names what the editor has refused when the AI could not save its changes', () => {
    const error = { code: 'ai_site_archived', message: 'AIの変更を保存できませんでした：…' };
    expect(inLanguage('en', { error }).error!.message).toBe(
      `The AI’s changes were not saved. ${SERVER_ERRORS.en.site_archived}`,
    );
    expect(inLanguage('ko', { error }).error!.message).toBe(
      `AI의 변경을 저장하지 못했습니다. ${SERVER_ERRORS.ko.site_archived}`,
    );
    expect(inLanguage('ja', { error }).error).toEqual(error);
  });
});

describe('what a schema says', () => {
  const Schema = z.object({
    name: z.string().min(1, rule('name_missing')).max(20),
    size: z.number().max(10).optional(),
  });
  const said = (locale: (typeof UI_LOCALES)[number], raw: unknown) =>
    validationText(locale, Schema.safeParse(raw).error!.issues);

  it('is in the language of the person', () => {
    expect(UI_LOCALES.map((l) => said(l, { name: '' }))).toEqual([
      '名前を入力してください',
      'Enter a name.',
      '이름을 입력해 주세요.',
    ]);
  });

  it('tells how long a text can be, also without a text of its own', () => {
    expect(UI_LOCALES.map((l) => said(l, { name: 'x'.repeat(21) }))).toEqual([
      '長すぎる項目があります。20文字以内にしてください',
      'One of the fields is too long. It takes up to 20 characters.',
      '너무 긴 항목이 있습니다. 20자 이내로 입력해 주세요.',
    ]);
  });

  it('never shows the sentences that zod has for developers', () => {
    for (const raw of [{}, { name: 1 }, { name: 'a', size: 11 }])
      for (const l of UI_LOCALES) expect(said(l, raw)).toBe(ALL_MESSAGES.errors[l].validation);
  });

  it('takes the Japanese text of a rule only to Japanese readers', () => {
    const Own = z.string().min(1, '件名を書いてください');
    const { issues } = Own.safeParse('').error!;
    expect(validationText('ja', issues)).toBe('件名を書いてください');
    expect(validationText('en', issues)).not.toMatch(JAPANESE);
  });
});
