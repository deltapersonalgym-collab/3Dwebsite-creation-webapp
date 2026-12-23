import { formatDateTime } from '@/i18n/format';
import type { UiLocale } from '@/i18n/locales';

/** What an export says about itself, in the language of the person who asked for it. File names stay in English */

const FILES = [
  'organization.json',
  'sites/<site>/site.json',
  'sites/<site>/revisions/',
  'sites/<site>/business-facts.json',
  'sites/<site>/reviews.json',
  'sites/<site>/form-settings.json',
  'sites/<site>/form-submissions.*',
  'assets/',
  'audit-events.jsonl',
] as const;

interface Texts {
  title: (org: string, at: string) => string;
  parts: (n: number) => string;
  files: Record<(typeof FILES)[number], string>;
  /** Columns of form-submissions.csv: received, form, purpose, page, language, content */
  columns: string[];
}

const TEXTS: Record<UiLocale, Texts> = {
  ja: {
    title: (org, at) => `「${org}」のデータの書き出し（${at}）`,
    parts: (n) =>
      `${n} つの ZIP のうちの1つ目です。目録（manifest.json）に、すべてのファイルと、入っている ZIP の番号があります。`,
    files: {
      'organization.json': '組織・メンバー・招待中・契約の状態',
      'sites/<site>/site.json': 'サイトの設定・独自ドメイン・公開の履歴',
      'sites/<site>/revisions/': '各版の設計データ（JSON）。一覧は revisions.json',
      'sites/<site>/business-facts.json': '事業情報',
      'sites/<site>/reviews.json': '公開の承認の履歴',
      'sites/<site>/form-settings.json': 'フォームの通知先・CRM・送る資料（設定したサイトだけ）',
      'sites/<site>/form-submissions.*': 'フォームの受信内容。個人情報を含みます',
      'assets/': '素材のファイル（今の版）。権利と出典は assets.json',
      'audit-events.jsonl': '監査履歴（1行に1件）',
    },
    columns: ['受信日時', 'フォーム', '目的', 'ページ', '言語', '内容'],
  },
  en: {
    title: (org, at) => `Data of “${org}”, exported ${at} (Japan time)`,
    parts: (n) =>
      `This is the first of ${n === 1 ? 'one ZIP file' : `${n} ZIP files`}. manifest.json lists every file and the number of the ZIP file it is in.`,
    files: {
      'organization.json': 'Organization, members, open invitations, contract',
      'sites/<site>/site.json': 'Settings, custom domains and publishes of the site',
      'sites/<site>/revisions/': 'Design data of every version (JSON), listed in revisions.json',
      'sites/<site>/business-facts.json': 'Business info',
      'sites/<site>/reviews.json': 'Approval history',
      'sites/<site>/form-settings.json':
        'Who is told about form submissions, CRM, documents (only where set)',
      'sites/<site>/form-submissions.*': 'Form submissions. Contains personal data',
      'assets/': 'Asset files (current version). Rights and sources are in assets.json',
      'audit-events.jsonl': 'Audit log, one event per line',
    },
    columns: ['Received', 'Form', 'Purpose', 'Page', 'Language', 'Content'],
  },
  ko: {
    title: (org, at) => `“${org}” 데이터 내보내기(${at})`,
    parts: (n) =>
      `ZIP ${n}개 중 첫 번째 파일입니다. 모든 파일과 각 파일이 들어 있는 ZIP의 번호는 목록(manifest.json)에 있습니다.`,
    files: {
      'organization.json': '조직, 멤버, 대기 중인 초대, 계약 상태',
      'sites/<site>/site.json': '사이트 설정, 자체 도메인, 공개 기록',
      'sites/<site>/revisions/': '각 버전의 설계 데이터(JSON). 목록은 revisions.json',
      'sites/<site>/business-facts.json': '사업 정보',
      'sites/<site>/reviews.json': '공개 승인 기록',
      'sites/<site>/form-settings.json': '폼 알림 받는 곳, CRM, 보낼 자료(설정한 사이트만)',
      'sites/<site>/form-submissions.*': '폼 수신 내용. 개인정보가 들어 있습니다',
      'assets/': '소재 파일(현재 버전). 권리와 출처는 assets.json',
      'audit-events.jsonl': '감사 기록(한 줄에 1건)',
    },
    columns: ['수신 일시', '폼', '목적', '페이지', '언어', '내용'],
  },
};

export const submissionColumns = (locale: UiLocale) => TEXTS[locale].columns;

export function exportReadme(locale: UiLocale, org: string, at: Date, parts: number): string {
  const t = TEXTS[locale];
  const width = Math.max(...FILES.map((f) => f.length)) + 2;
  return [
    t.title(org, formatDateTime(at, locale, { style: 'long' })),
    '',
    t.parts(parts),
    '',
    ...FILES.map((f) => f.padEnd(width) + t.files[f]),
    '',
  ].join('\n');
}
