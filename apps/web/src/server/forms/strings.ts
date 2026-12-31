import type { SiteLang } from '@mirai/site-schema';

/** 公開サイトのフォームの応答（送信後・誤りの案内、資料のリンク）の文言。訪問者が見ていたページの言語で出す */
export const FORM_STRINGS: Record<
  SiteLang,
  {
    notFoundTitle: string;
    notFoundBody: string;
    noDocumentTitle: string;
    noDocumentBody: string;
    goneTitle: string;
    expiredTitle: string;
    requestAgain: string;
    toTop: string;
    back: string;
    sentTitle: string;
    thanks: string;
    failedTitle: string;
    busy: string;
    unreadable: string;
    checkTitle: string;
    backHint: string;
    unavailable: string;
    required: (label: string) => string;
    tooLong: (label: string, max: number) => string;
    email: (label: string) => string;
    tel: (label: string) => string;
    choose: (label: string) => string;
    checked: string;
  }
> = {
  ja: {
    notFoundTitle: 'フォームが見つかりません',
    notFoundBody: 'ページを読み込み直してください。',
    noDocumentTitle: '資料が見つかりません',
    noDocumentBody: 'リンクが正しいかご確認ください。',
    goneTitle: 'この資料はご覧いただけなくなりました',
    expiredTitle: 'リンクの有効期限が切れました',
    requestAgain: 'お手数ですが、もう一度資料請求のフォームからお申し込みください。',
    toTop: 'トップページへ',
    back: 'ページに戻る',
    sentTitle: '送信しました',
    thanks: 'ありがとうございました。',
    failedTitle: '送信できませんでした',
    busy: '送信が集中しています。しばらくしてから、もう一度お試しください。',
    unreadable: '送信内容を読み取れませんでした。',
    checkTitle: '入力内容を確認してください',
    backHint: 'ブラウザの「戻る」で入力内容に戻れます。',
    unavailable: '一時的に送信できません。しばらくしてから、もう一度お試しください。',
    required: (l) => `「${l}」を入力してください`,
    tooLong: (l, max) => `「${l}」は${max}文字以内で入力してください`,
    email: (l) => `「${l}」のメールアドレスの形式が正しくありません`,
    tel: (l) => `「${l}」の電話番号の形式が正しくありません`,
    choose: (l) => `「${l}」は選択肢から選んでください`,
    checked: 'はい',
  },
  en: {
    notFoundTitle: 'Form not found',
    notFoundBody: 'Please reload the page.',
    noDocumentTitle: 'Document not found',
    noDocumentBody: 'Please check that the link is correct.',
    goneTitle: 'This document is no longer available',
    expiredTitle: 'This link has expired',
    requestAgain: 'Please request the document again with the form.',
    toTop: 'Go to the home page',
    back: 'Back to the page',
    sentTitle: 'Sent',
    thanks: 'Thank you.',
    failedTitle: 'Could not send',
    busy: 'Too many submissions right now. Please try again in a little while.',
    unreadable: 'The submitted content could not be read.',
    checkTitle: 'Please check your entries',
    backHint: 'Use your browser’s Back button to return to the form.',
    unavailable: 'Sending is temporarily unavailable. Please try again in a little while.',
    required: (l) => `Please fill in “${l}”.`,
    tooLong: (l, max) => `“${l}” must be ${max} characters or fewer.`,
    email: (l) => `“${l}” is not a valid email address.`,
    tel: (l) => `“${l}” is not a valid phone number.`,
    choose: (l) => `Please choose “${l}” from the options.`,
    checked: 'Yes',
  },
  ko: {
    notFoundTitle: '양식을 찾을 수 없습니다',
    notFoundBody: '페이지를 다시 불러와 주세요.',
    noDocumentTitle: '자료를 찾을 수 없습니다',
    noDocumentBody: '링크가 맞는지 확인해 주세요.',
    goneTitle: '이 자료는 더 이상 제공되지 않습니다',
    expiredTitle: '링크의 유효 기간이 지났습니다',
    requestAgain: '양식에서 자료를 다시 요청해 주세요.',
    toTop: '홈페이지로',
    back: '페이지로 돌아가기',
    sentTitle: '전송했습니다',
    thanks: '감사합니다.',
    failedTitle: '전송하지 못했습니다',
    busy: '전송이 몰려 있습니다. 잠시 후 다시 시도해 주세요.',
    unreadable: '전송 내용을 읽지 못했습니다.',
    checkTitle: '입력 내용을 확인해 주세요',
    backHint: '브라우저의 “뒤로” 버튼으로 입력 내용으로 돌아갈 수 있습니다.',
    unavailable: '일시적으로 전송할 수 없습니다. 잠시 후 다시 시도해 주세요.',
    required: (l) => `“${l}”을(를) 입력해 주세요.`,
    tooLong: (l, max) => `“${l}”은(는) ${max}자 이내로 입력해 주세요.`,
    email: (l) => `“${l}”의 이메일 형식이 올바르지 않습니다.`,
    tel: (l) => `“${l}”의 전화번호 형식이 올바르지 않습니다.`,
    choose: (l) => `“${l}”은(는) 선택지에서 골라 주세요.`,
    checked: '예',
  },
};
