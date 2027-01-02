import { describe, expect, it } from 'vitest';
import { UI_LOCALES } from '@/i18n/locales';
import { formNotifyMail, type FormMessage } from './forms';

const MESSAGE: FormMessage = {
  siteName: 'Aoki\nArchitects',
  heading: 'Contact us',
  purpose: 'inquiry',
  page: '/contact',
  receivedAt: new Date('2026-12-23T00:40:00Z'),
  timeZone: 'Asia/Tokyo',
  number: 'e079356f',
  lang: 'ja',
  fields: [
    { name: 'name', label: 'Name', value: 'Ken' },
    { name: 'note', label: 'Note', value: '' },
  ],
  replyTo: null,
  inbox: null,
  stop: 'https://app.example.test/notifications?token=t',
};

describe('the mail about a form message', () => {
  it('names the form in the subject only when that says more than what has come in', () => {
    const subjects = (heading: string) =>
      UI_LOCALES.map((l) => formNotifyMail(l, { ...MESSAGE, heading }).subject);
    expect(subjects('Contact us')).toEqual([
      '【Aoki Architects】お問い合わせがありました：Contact us',
      '[Aoki Architects] New inquiry: Contact us',
      '[Aoki Architects] 문의가 들어왔습니다: Contact us',
    ]);
    expect(subjects('お問い合わせ')[0]).toBe('【Aoki Architects】お問い合わせがありました');
    expect(subjects('Inquiry')[1]).toBe('[Aoki Architects] New inquiry');
    expect(subjects('문의')[2]).toBe('[Aoki Architects] 문의가 들어왔습니다');
  });

  it('gives the time of the site and says what was left empty', () => {
    const [ja, en, ko] = UI_LOCALES.map((l) => formNotifyMail(l, MESSAGE).text);
    expect(ja).toContain('9:40');
    expect(ja).toContain('Note：（未入力）');
    expect(en).toContain('9:40');
    expect(en).toContain('Note: (left empty)');
    expect(ko).toContain('9:40');
    expect(ko).toContain('Note: (미입력)');
    // Only a page in another language than the mail is worth a line
    expect(ja).not.toContain('ページの言語');
    expect(en).toContain('Language of the page: Japanese');
    expect(ko).toContain('페이지 언어: 일본어');
  });

  it('offers the inbox to members and an answer when there is an address', () => {
    const { text } = formNotifyMail('en', {
      ...MESSAGE,
      replyTo: 'ken@example.test',
      inbox: 'https://app.example.test/app/aoki/sites/1/forms',
    });
    expect(text).toContain('Reply to this email to answer ken@example.test.');
    expect(text).toContain('All messages: https://app.example.test/app/aoki/sites/1/forms');
    expect(formNotifyMail('en', MESSAGE).text).not.toMatch(/Reply to this email|All messages/);
  });
});
