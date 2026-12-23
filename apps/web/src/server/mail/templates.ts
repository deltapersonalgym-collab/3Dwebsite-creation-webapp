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

/** Who sent it. The last lines of every mail */
export const mailSign = `\n—\n${PRODUCT_NAME}\n`;

/** Goes to an address that somebody typed in, so it contains nothing else that person typed */
export function emailVerifyMail(locale: UiLocale, url: string): MailText {
  switch (locale) {
    case 'en':
      return {
        subject: `Confirm your email address (${PRODUCT_NAME})`,
        text: `Open the link below to confirm the email address you signed up to ${PRODUCT_NAME} with (valid for 7 days). If you did not sign up, you can ignore this email.\n${url}\n${mailSign}`,
      };
    case 'ko':
      return {
        subject: `이메일 주소 확인(${PRODUCT_NAME})`,
        text: `아래 링크를 열어 ${PRODUCT_NAME}에 가입한 이메일 주소를 확인해 주세요(7일간 유효). 가입한 적이 없다면 이 메일은 무시하셔도 됩니다.\n${url}\n${mailSign}`,
      };
    default:
      return {
        subject: 'メールアドレスの確認',
        text: `次のURLを開いて、${PRODUCT_NAME} に登録したメールアドレスを確認してください（7日間有効）。登録した覚えがない場合は、このメールを破棄してください。\n${url}\n${mailSign}`,
      };
  }
}

const hello = (name: string | null, greeting: string) => (name ? `${greeting}\n\n` : '');

/** `name` is null while nobody has shown that the address belongs to that person */
export function passwordResetMail(locale: UiLocale, name: string | null, url: string): MailText {
  switch (locale) {
    case 'en':
      return {
        subject: `Reset your password (${PRODUCT_NAME})`,
        text: `${hello(name, `Hello ${name},`)}Use the link below to reset your password (valid for 1 hour). If you did not request this, you can ignore this email.\n${url}\n${mailSign}`,
      };
    case 'ko':
      return {
        subject: `비밀번호 재설정(${PRODUCT_NAME})`,
        text: `${hello(name, `${name} 님`)}아래 링크에서 비밀번호를 재설정해 주세요(1시간 유효). 요청하지 않으셨다면 이 메일은 무시하셔도 됩니다.\n${url}\n${mailSign}`,
      };
    default:
      return {
        subject: 'パスワードの再設定',
        text: `${hello(name, `${name} 様`)}次のURLからパスワードを再設定してください（1時間有効）。心当たりがない場合はこのメールを破棄してください。\n${url}\n${mailSign}`,
      };
  }
}

export function invitationMail(locale: UiLocale, orgName: string, url: string): MailText {
  switch (locale) {
    case 'en':
      return {
        subject: `You are invited to “${orgName}” on ${PRODUCT_NAME}`,
        text: `You have been invited to “${orgName}”. Open the link below to join (valid for 7 days).\n${url}\n${mailSign}`,
      };
    case 'ko':
      return {
        subject: `“${orgName}”에 초대되었습니다(${PRODUCT_NAME})`,
        text: `“${orgName}”에 초대되었습니다. 아래 링크에서 참여해 주세요(7일간 유효).\n${url}\n${mailSign}`,
      };
    default:
      return {
        subject: `「${orgName}」への招待`,
        text: `「${orgName}」に招待されました。次のURLから参加してください（7日間有効）。\n${url}\n${mailSign}`,
      };
  }
}

/** Something changed in how an account is protected. The owner is told, because it may not have been the owner */
export type SecurityEvent =
  | 'two_factor_enabled'
  | 'two_factor_disabled'
  | 'two_factor_reset'
  | 'recovery_code_used'
  | 'recovery_codes_replaced'
  | 'two_factor_locked'
  | 'password_changed';

const SECURITY_MAILS: Record<UiLocale, Record<SecurityEvent, [subject: string, text: string]>> = {
  ja: {
    two_factor_enabled: [
      '2段階認証を有効にしました',
      '2段階認証を有効にしました。次のログインから、パスワードに加えて認証アプリの6桁のコードを入力します。ほかの端末はログアウトしました。',
    ],
    two_factor_disabled: [
      '2段階認証を無効にしました',
      '2段階認証を無効にしました。次のログインから、パスワードだけでログインできます。ほかの端末はログアウトしました。',
    ],
    two_factor_reset: [
      '運営者が2段階認証を解除しました',
      'ご依頼により、運営者が2段階認証を解除しました。すべての端末はログアウトしました。パスワードでログインし、アカウントの画面で2段階認証を設定し直してください。',
    ],
    recovery_code_used: [
      'リカバリーコードが使われました',
      'リカバリーコードが1つ使われました。残りは{left}個です。認証アプリを使えなくなった場合は、アカウントの画面で2段階認証をいったん無効にし、新しい端末で設定し直してください。',
    ],
    recovery_codes_replaced: [
      'リカバリーコードを作り直しました',
      'リカバリーコードを作り直しました。以前のリカバリーコードは使えません。',
    ],
    two_factor_locked: [
      '2段階認証のコードの間違いが続いています',
      '正しいパスワードが入力された後、2段階認証のコードの間違いが続いたため、認証アプリのコードの受け付けをしばらく止めました。ご自身の場合は、リカバリーコードならすぐに使えます。',
    ],
    password_changed: [
      'パスワードを変更しました',
      'アカウントのパスワードを変更しました。ほかの端末はログアウトしました。',
    ],
  },
  en: {
    two_factor_enabled: [
      `Two-factor authentication is on (${PRODUCT_NAME})`,
      'Two-factor authentication is now on. From your next login, you enter the six-digit code from your authenticator app after your password. Your other devices have been logged out.',
    ],
    two_factor_disabled: [
      `Two-factor authentication is off (${PRODUCT_NAME})`,
      'Two-factor authentication is now off. From your next login, your password is enough. Your other devices have been logged out.',
    ],
    two_factor_reset: [
      `Our team removed two-factor authentication (${PRODUCT_NAME})`,
      'As requested, our team removed two-factor authentication from your account. All your devices have been logged out. Log in with your password and set it up again on the account page.',
    ],
    recovery_code_used: [
      `A recovery code was used (${PRODUCT_NAME})`,
      'One of your recovery codes was used. Codes left: {left}. If you can no longer use your authenticator app, turn two-factor authentication off on the account page and set it up again on your new device.',
    ],
    recovery_codes_replaced: [
      `New recovery codes were created (${PRODUCT_NAME})`,
      'New recovery codes were created. The previous ones no longer work.',
    ],
    two_factor_locked: [
      `Repeated wrong two-factor codes (${PRODUCT_NAME})`,
      'Someone entered your correct password and then several wrong two-factor codes, so codes from the authenticator app are not accepted for a while. If this was you, you can use a recovery code right away.',
    ],
    password_changed: [
      `Your password was changed (${PRODUCT_NAME})`,
      'The password of your account was changed. Your other devices have been logged out.',
    ],
  },
  ko: {
    two_factor_enabled: [
      `2단계 인증을 켰습니다(${PRODUCT_NAME})`,
      '2단계 인증을 켰습니다. 다음 로그인부터 비밀번호를 입력한 뒤 인증 앱의 6자리 코드를 입력합니다. 다른 기기는 로그아웃되었습니다.',
    ],
    two_factor_disabled: [
      `2단계 인증을 껐습니다(${PRODUCT_NAME})`,
      '2단계 인증을 껐습니다. 다음 로그인부터 비밀번호만으로 로그인할 수 있습니다. 다른 기기는 로그아웃되었습니다.',
    ],
    two_factor_reset: [
      `운영자가 2단계 인증을 해제했습니다(${PRODUCT_NAME})`,
      '요청에 따라 운영자가 2단계 인증을 해제했습니다. 모든 기기에서 로그아웃되었습니다. 비밀번호로 로그인한 뒤 계정 화면에서 2단계 인증을 다시 설정해 주세요.',
    ],
    recovery_code_used: [
      `복구 코드가 사용되었습니다(${PRODUCT_NAME})`,
      '복구 코드 1개가 사용되었습니다. 남은 코드는 {left}개입니다. 인증 앱을 더 이상 사용할 수 없다면 계정 화면에서 2단계 인증을 끈 뒤 새 기기에서 다시 설정해 주세요.',
    ],
    recovery_codes_replaced: [
      `복구 코드를 새로 만들었습니다(${PRODUCT_NAME})`,
      '복구 코드를 새로 만들었습니다. 이전 복구 코드는 사용할 수 없습니다.',
    ],
    two_factor_locked: [
      `2단계 인증 코드가 여러 번 틀렸습니다(${PRODUCT_NAME})`,
      '올바른 비밀번호가 입력된 뒤 2단계 인증 코드가 여러 번 틀려서, 인증 앱 코드를 잠시 받지 않습니다. 본인이라면 복구 코드는 바로 사용할 수 있습니다.',
    ],
    password_changed: [
      `비밀번호를 변경했습니다(${PRODUCT_NAME})`,
      '계정의 비밀번호를 변경했습니다. 다른 기기는 로그아웃되었습니다.',
    ],
  },
};

const NOT_YOU: Record<UiLocale, string> = {
  ja: '心当たりがない場合は、次の画面からパスワードを再設定してください。再設定すると、すべての端末がログアウトします。',
  en: 'If this was not you, reset your password on the page below. This logs out all devices.',
  ko: '본인이 아니라면 아래 화면에서 비밀번호를 재설정해 주세요. 재설정하면 모든 기기에서 로그아웃됩니다.',
};

/** `resetUrl`: the page that starts a password reset (no token: it is public) */
export function securityMail(
  locale: UiLocale,
  event: SecurityEvent,
  name: string,
  resetUrl: string,
  params: { left?: number } = {},
): MailText {
  const [subject, text] = SECURITY_MAILS[locale][event];
  const hello = { ja: `${name} 様`, en: `Hello ${name},`, ko: `${name} 님` }[locale];
  return {
    subject,
    text: `${hello}\n\n${text.replace('{left}', String(params.left ?? 0))}\n\n${NOT_YOU[locale]}\n${resetUrl}\n${mailSign}`,
  };
}
