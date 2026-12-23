import { defineMessages } from './define';

/** 404 と、画面を描けなかったときの表示。global-error.tsx はこのファイルだけを読む（辞書の全体を読み込まない） */
export const errorPage = defineMessages({
  ja: {
    notFound: {
      title: 'ページが見つかりません',
      body: 'URLが違うか、削除されたか、このアカウントでは開けないページです。',
      visitor: 'URLが違うか、ページが移ったか、削除されています。',
      toApp: '管理画面を開く',
      toFront: 'トップページを開く',
      toSites: 'サイト一覧を開く',
    },
    crash: {
      title: '表示できませんでした',
      body: '原因は特定できていません。もう一度開いても表示できないときは、時間をおいて開いてください。保存済みの内容は残っています。',
      reload: 'もう一度開く',
      reference: '問い合わせるときは、この番号を伝えてください：{code}',
    },
  },
  en: {
    notFound: {
      title: 'Page not found',
      body: 'The address is wrong, the page was deleted, or this account cannot open it.',
      visitor: 'The address is wrong, or the page was moved or deleted.',
      toApp: 'Open dashboard',
      toFront: 'Open the home page',
      toSites: 'Open sites',
    },
    crash: {
      title: 'This page could not be shown',
      body: 'We do not know the cause yet. If opening it again does not help, try later. Everything you saved is still there.',
      reload: 'Open again',
      reference: 'If you contact support, give them this number: {code}',
    },
  },
  ko: {
    notFound: {
      title: '페이지를 찾을 수 없습니다',
      body: '주소가 잘못되었거나, 삭제되었거나, 이 계정으로는 열 수 없는 페이지입니다.',
      visitor: '주소가 잘못되었거나, 페이지가 이동되었거나 삭제되었습니다.',
      toApp: '관리 화면 열기',
      toFront: '홈페이지 열기',
      toSites: '사이트 목록 열기',
    },
    crash: {
      title: '화면을 표시하지 못했습니다',
      body: '원인은 아직 확인되지 않았습니다. 다시 열어도 표시되지 않으면 잠시 후 열어 주세요. 저장한 내용은 그대로 남아 있습니다.',
      reload: '다시 열기',
      reference: '문의할 때 이 번호를 알려 주세요: {code}',
    },
  },
});
