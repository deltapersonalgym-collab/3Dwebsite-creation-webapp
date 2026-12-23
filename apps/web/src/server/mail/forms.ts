import { oneLine } from '@mirai/site-schema';
import { formatDateTime } from '@/i18n/format';
import { INTL_LOCALE, type UiLocale } from '@/i18n/locales';
import { PRODUCT_NAME } from '@/lib/brand';
import type { PublishedForm, SubmittedField } from '../db/schema';
import type { MailText } from './templates';

/** The mails around the forms of published sites */

const sign = `\n—\n${PRODUCT_NAME}\n`;

/** Asks the owner of an address whether the form messages of an organization may be sent there */
export function notificationAddressMail(locale: UiLocale, org: string, url: string): MailText {
  switch (locale) {
    case 'en':
      return {
        subject: `Receive form messages from ${org}? (${PRODUCT_NAME})`,
        text: `${org} wants to send the messages from its website forms to this address.\nOpen the page below and choose “Receive” to get them. Until then, nothing is sent.\n${url}\n\nIf you don’t know ${org}, you can ignore this email. If you choose “Don’t receive”, ${org} cannot ask you again.\n${sign}`,
      };
    case 'ko':
      return {
        subject: `${org}의 폼 알림을 받으시겠습니까?(${PRODUCT_NAME})`,
        text: `${org}에서 사이트의 폼으로 들어온 내용을 이 메일 주소로 알리도록 설정했습니다.\n아래 페이지에서 ‘받기’를 선택하면 알림이 오기 시작합니다. 선택하기 전에는 아무것도 보내지 않습니다.\n${url}\n\n짐작 가는 곳이 없다면 이 메일은 무시하셔도 됩니다. ‘받지 않기’를 선택하면 ${org}에서 다시 확인 메일을 보낼 수 없습니다.\n${sign}`,
      };
    default:
      return {
        subject: `${org} のフォームの通知を受け取りますか`,
        text: `${org} が、サイトのフォームに届いた内容を、このメールアドレスに知らせるように設定しました。\n次のページで「受け取る」を選ぶと、通知が届くようになります。選ぶまでは、何も送りません。\n${url}\n\n心当たりがない場合は、このメールを破棄してください。「受け取らない」を選ぶと、${org} から同じ確認が届くこともなくなります。\n${sign}`,
      };
  }
}

export interface FormMessage {
  siteName: string;
  purpose: PublishedForm['purpose'];
  heading: string;
  /** Path of the page with the form */
  page: string;
  /** Language in which the visitor read it. Null: not recorded */
  lang: UiLocale | null;
  receivedAt: Date;
  timeZone: string;
  /** First part of its id, as in the inbox */
  number: string;
  fields: SubmittedField[];
  /** Who wrote it. An answer to the mail goes there */
  replyTo: string | null;
  /** The inbox of the site, for people who can open it */
  inbox: string | null;
  /** Where the owner of the address stops these mails */
  stop: string;
}

/** Tells somebody in the organization about a message that came in through a form */
export function formNotifyMail(locale: UiLocale, m: FormMessage): MailText {
  const site = oneLine(m.siteName);
  const heading = oneLine(m.heading);
  const received = formatDateTime(m.receivedAt, locale, { timeZone: m.timeZone });
  // Said only if it is not the language of the mail: it tells in which one to answer
  const language =
    m.lang && m.lang !== locale
      ? new Intl.DisplayNames(INTL_LOCALE[locale], { type: 'language' }).of(m.lang)!
      : null;
  const content = (empty: string, colon: string) =>
    m.fields.map((f) => `${oneLine(f.label)}${colon}${f.value || empty}`);
  const lines = (...all: (string | null)[]) => all.filter((l) => l !== null).join('\n');
  /** The heading of the form, unless it only repeats what has come in */
  const named = (what: string, colon: string) =>
    heading.toLowerCase() === what.toLowerCase() ? '' : `${colon}${heading}`;
  switch (locale) {
    case 'en': {
      const what = {
        inquiry: 'inquiry',
        document_request: 'document request',
        reservation: 'reservation request',
      }[m.purpose];
      return {
        subject: `[${site}] New ${what}${named(what, ': ')}`,
        text: lines(
          `A new ${what} came in through ${site}.`,
          '',
          `Form: ${heading} (${m.page})`,
          `Received: ${received}`,
          `Reference: ${m.number}`,
          language && `Language of the page: ${language}`,
          '',
          '--- Message ---',
          ...content('(left empty)', ': '),
          '',
          m.replyTo && `Reply to this email to answer ${m.replyTo}.`,
          m.inbox && `All messages: ${m.inbox}`,
          `Stop these emails: ${m.stop}`,
        ),
      };
    }
    case 'ko': {
      const what = {
        inquiry: '문의',
        document_request: '자료 요청',
        reservation: '예약·방문 신청',
      }[m.purpose];
      const came = `${what}${m.purpose === 'inquiry' ? '가' : '이'} 들어왔습니다`;
      return {
        subject: `[${site}] ${came}${named(what, ': ')}`,
        text: lines(
          `${site}의 공개 페이지에서 ${came}.`,
          '',
          `폼: ${heading}(${m.page})`,
          `접수 일시: ${received}`,
          `접수 번호: ${m.number}`,
          language && `페이지 언어: ${language}`,
          '',
          '--- 내용 ---',
          ...content('(미입력)', ': '),
          '',
          m.replyTo && `이 메일에 답장하면 ${m.replyTo} 주소로 전달됩니다.`,
          m.inbox && `받은 내용 모두 보기: ${m.inbox}`,
          `알림 그만 받기: ${m.stop}`,
        ),
      };
    }
    default: {
      const what = {
        inquiry: 'お問い合わせ',
        document_request: '資料請求',
        reservation: '予約・来場の申し込み',
      }[m.purpose];
      return {
        subject: `【${site}】${what}がありました${named(what, '：')}`,
        text: lines(
          `${site} の公開ページから${what}がありました。`,
          '',
          `フォーム：${heading}（${m.page}）`,
          `受付日時：${received}`,
          `受付番号：${m.number}`,
          language && `ページの言語：${language}`,
          '',
          '--- 送信内容 ---',
          ...content('（未入力）', '：'),
          '',
          m.replyTo && `このメールに返信すると、${m.replyTo} に届きます。`,
          m.inbox && `受信一覧：${m.inbox}`,
          `通知の受け取りをやめる：${m.stop}`,
        ),
      };
    }
  }
}

/** Sends a visitor the document that was asked for, in the language of the page */
export function formDocumentMail(
  locale: UiLocale,
  siteName: string,
  url: string,
  days: number,
): MailText {
  const site = oneLine(siteName);
  switch (locale) {
    case 'en':
      return {
        subject: `Your document from ${site}`,
        text: `Thank you for requesting a document from ${site}.\n\nDownload it here (the link works for ${days} days):\n${url}\n\nIf you did not request it, you can ignore this email.`,
      };
    case 'ko':
      return {
        subject: `[${site}] 요청하신 자료를 보내 드립니다`,
        text: `${site}에 자료를 요청해 주셔서 감사합니다.\n\n아래 링크에서 자료를 내려받을 수 있습니다(${days}일간 유효).\n${url}\n\n요청하신 적이 없다면 이 메일은 무시하셔도 됩니다.`,
      };
    default:
      return {
        subject: `【${site}】資料をお送りします`,
        text: `${site} の資料請求を受け付けました。ありがとうございます。\n\n下記のリンクから資料をダウンロードできます（${days}日間有効）。\n${url}\n\nこのメールに心当たりがない場合は、お手数ですが破棄してください。`,
      };
  }
}
