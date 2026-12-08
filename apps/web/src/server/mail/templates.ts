import type { UiLocale } from '@/i18n/locales';
import { PRODUCT_NAME } from '@/lib/brand';

/**
 * 利用者に送るメール（確認・パスワードの再設定・招待）。受け手の言語で書く。
 * 確認・再設定：利用者の表示言語（未選択なら依頼したときの画面の言語）。招待：招待した人が選んだ言語。
 */
export interface MailText {
  subject: string;
  text: string;
}

const sign = `\n—\n${PRODUCT_NAME}\n`;

export function emailVerifyMail(locale: UiLocale, name: string, url: string): MailText {
  switch (locale) {
    case 'en':
      return {
        subject: `Confirm your email address (${PRODUCT_NAME})`,
        text: `Hello ${name},\n\nOpen the link below to confirm your email address (valid for 7 days).\n${url}\n${sign}`,
      };
    case 'ko':
      return {
        subject: `이메일 주소 확인(${PRODUCT_NAME})`,
        text: `${name} 님\n\n아래 링크를 열어 이메일 주소를 확인해 주세요(7일간 유효).\n${url}\n${sign}`,
      };
    default:
      return {
        subject: 'メールアドレスの確認',
        text: `${name} 様\n\n次のURLを開いてメールアドレスを確認してください（7日間有効）。\n${url}\n${sign}`,
      };
  }
}

export function passwordResetMail(locale: UiLocale, name: string, url: string): MailText {
  switch (locale) {
    case 'en':
      return {
        subject: `Reset your password (${PRODUCT_NAME})`,
        text: `Hello ${name},\n\nUse the link below to reset your password (valid for 1 hour). If you did not request this, you can ignore this email.\n${url}\n${sign}`,
      };
    case 'ko':
      return {
        subject: `비밀번호 재설정(${PRODUCT_NAME})`,
        text: `${name} 님\n\n아래 링크에서 비밀번호를 재설정해 주세요(1시간 유효). 요청하지 않으셨다면 이 메일은 무시하셔도 됩니다.\n${url}\n${sign}`,
      };
    default:
      return {
        subject: 'パスワードの再設定',
        text: `${name} 様\n\n次のURLからパスワードを再設定してください（1時間有効）。心当たりがない場合はこのメールを破棄してください。\n${url}\n${sign}`,
      };
  }
}

export function invitationMail(locale: UiLocale, orgName: string, url: string): MailText {
  switch (locale) {
    case 'en':
      return {
        subject: `You are invited to “${orgName}” on ${PRODUCT_NAME}`,
        text: `You have been invited to “${orgName}”. Open the link below to join (valid for 7 days).\n${url}\n${sign}`,
      };
    case 'ko':
      return {
        subject: `“${orgName}”에 초대되었습니다(${PRODUCT_NAME})`,
        text: `“${orgName}”에 초대되었습니다. 아래 링크에서 참여해 주세요(7일간 유효).\n${url}\n${sign}`,
      };
    default:
      return {
        subject: `「${orgName}」への招待`,
        text: `「${orgName}」に招待されました。次のURLから参加してください（7日間有効）。\n${url}\n${sign}`,
      };
  }
}
