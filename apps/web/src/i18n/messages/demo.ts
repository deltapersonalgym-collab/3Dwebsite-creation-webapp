import { defineMessages } from './define';

/** The studio without an account (`/try`, the landing page), and its way into an account. */
export const demo = defineMessages({
  ja: {
    title: '制作スタジオを試す',
    /** Stands in the site until the visitor gives it a name */
    siteName: 'サイト名',
    home: 'voxigonのトップページ',
    terms: '利用規約',
    privacy: 'プライバシーポリシー',
    save: {
      idle: 'このブラウザに保存されます',
      kept: 'このブラウザに保存済み',
      failed: 'このブラウザには保存できません',
      lost: 'このブラウザには変更を保存できません。ページを閉じると失われます。',
    },
    starts: {
      label: 'テンプレート',
      again: '最初からやり直す',
      begun: '最初の状態に戻しました',
      undo: '取り消す',
      continued: '前回の続きを開きました',
    },
    revision: {
      created: 'はじめの状態',
      undo: '版{number}の変更を取り消し',
      restore: '版{number}に戻しました',
      /** Between two changes in one line */
      and: '、',
      notUndoable: 'この版は取り消せません。戻したい版を選んでください。',
    },
    account: {
      /** Two sentences in a row */
      text: '{why}{goesAlong}',
      goesAlong: '今のサイトは、画像も含めて引き継がれます。',
      staysBehind: 'ただし、このブラウザには保存できないため、今のサイトは引き継げません。',
      signUp: '新規登録',
      logIn: 'ログイン',
      /** Somebody who is logged in already */
      goOn: 'アカウントで続ける',
      close: '編集に戻る',
      publish: {
        title: '公開にはアカウントが必要です',
        why: '公開したサイトを更新したり、止めたりできる人を、持ち主に限るためです。',
      },
      preview: {
        title: '全画面プレビューにはアカウントが必要です',
        why: 'プレビューはサーバーに置くページで、ほかの人にも見せられます。今のサイトは、このブラウザの中だけにあります。',
      },
      ai: {
        title: 'AIへの依頼にはアカウントが必要です',
        why: 'AIの処理には費用がかかるため、使った量をアカウントごとに数えています。',
      },
      draft: {
        title: '続きはアカウントを作ってから',
        why: 'AIの処理には費用がかかるため、使った量をアカウントごとに数えています。書いた依頼はそのまま残り、登録の後にサイトを作り始めます。',
      },
      translate: {
        title: '自動翻訳にはアカウントが必要です',
        why: '翻訳はAIが行うため、使った量をアカウントごとに数えています。',
      },
      forms: {
        title: 'フォームの受信にはアカウントが必要です',
        why: '届いた内容を保存する場所と、お知らせを送る宛先が要るためです。',
      },
      extensions: {
        title: '拡張にはアカウントが必要です',
        why: '拡張は、組織ごとに導入して管理します。',
      },
      members: {
        title: 'ブランドの固定にはアカウントが必要です',
        why: '色・書体・ロゴ・アイコンを変えられる人を、メンバーの役割で決める機能です。',
      },
      facts: {
        title: '事業情報にはアカウントが必要です',
        why: '住所や営業時間を組織でまとめて管理し、複数のサイトに使う機能です。',
      },
      insights: {
        title: '成果を見るにはアカウントが必要です',
        why: '公開したサイトの訪問を集計する画面です。',
      },
      assets: {
        title: '素材の管理にはアカウントが必要です',
        why: 'ここで加えた画像は、このブラウザの中だけにあり、このサイトだけで使えます。',
      },
    },
  },
  en: {
    title: 'Try the studio',
    siteName: 'Your site',
    home: 'voxigon home page',
    terms: 'Terms of service',
    privacy: 'Privacy policy',
    save: {
      idle: 'Saves in this browser',
      kept: 'Saved in this browser',
      failed: 'This browser cannot save it',
      lost: 'This browser cannot store your changes. They are lost when you close the page.',
    },
    starts: {
      label: 'Templates',
      again: 'Start over',
      begun: 'Back to how it started',
      undo: 'Undo',
      continued: 'Opened where you left off',
    },
    revision: {
      created: 'As it started',
      undo: 'Undid version {number}',
      restore: 'Went back to version {number}',
      and: ', ',
      notUndoable: 'This version cannot be undone. Restore an earlier one instead.',
    },
    account: {
      text: '{why} {goesAlong}',
      goesAlong: 'Your site comes with you, pictures included.',
      staysBehind: 'This browser cannot store your site, though, so it will not come with you.',
      signUp: 'Create an account',
      logIn: 'Log in',
      goOn: 'Continue in your account',
      close: 'Keep editing',
      publish: {
        title: 'Publishing needs an account',
        why: 'A published site belongs to somebody, and only they can update it or take it offline.',
      },
      preview: {
        title: 'The full-screen preview needs an account',
        why: 'It is a page on our server that you can show to others. So far your site is only in this browser.',
      },
      ai: {
        title: 'Asking the AI needs an account',
        why: 'Each request costs money to run, so usage is counted per account.',
      },
      draft: {
        title: 'Create an account to go on',
        why: 'Running the AI costs money, so its use is counted for each account. Your request is kept, and the site is made from it once you have signed up.',
      },
      translate: {
        title: 'Automatic translation needs an account',
        why: 'The AI translates, and its usage is counted per account.',
      },
      forms: {
        title: 'Receiving messages needs an account',
        why: 'They need a place to be stored and an address to notify.',
      },
      extensions: {
        title: 'Extensions need an account',
        why: 'They are installed and managed for each organization.',
      },
      members: {
        title: 'Locking the brand needs an account',
        why: 'The lock lets you decide by role which members may change colors, fonts, the logo and the icon.',
      },
      facts: {
        title: 'Business info needs an account',
        why: 'It keeps an address or opening hours in one place for all sites of an organization.',
      },
      insights: {
        title: 'Insights need an account',
        why: 'They count the visits to a published site.',
      },
      assets: {
        title: 'The asset library needs an account',
        why: 'Pictures you add here stay in this browser and belong to this one site.',
      },
    },
  },
  ko: {
    title: '스튜디오 사용해 보기',
    siteName: '사이트 이름',
    home: 'voxigon 홈페이지',
    terms: '이용약관',
    privacy: '개인정보 처리방침',
    save: {
      idle: '이 브라우저에 저장됩니다',
      kept: '이 브라우저에 저장됨',
      failed: '이 브라우저에는 저장할 수 없습니다',
      lost: '이 브라우저에는 변경 사항을 저장할 수 없습니다. 페이지를 닫으면 사라집니다.',
    },
    starts: {
      label: '템플릿',
      again: '처음부터 다시 시작',
      begun: '처음 상태로 되돌렸습니다',
      undo: '취소',
      continued: '지난번에 하던 작업을 열었습니다',
    },
    revision: {
      created: '처음 상태',
      undo: '버전 {number} 변경 취소',
      restore: '버전 {number}(으)로 되돌림',
      and: ', ',
      notUndoable: '이 버전은 취소할 수 없습니다. 되돌릴 버전을 선택하세요.',
    },
    account: {
      text: '{why} {goesAlong}',
      goesAlong: '지금 만든 사이트는 이미지까지 그대로 이어집니다.',
      staysBehind: '다만 이 브라우저에는 저장할 수 없어서 지금 만든 사이트는 이어지지 않습니다.',
      signUp: '회원가입',
      logIn: '로그인',
      goOn: '내 계정에서 계속하기',
      close: '편집으로 돌아가기',
      publish: {
        title: '공개하려면 계정이 필요합니다',
        why: '공개한 사이트를 고치거나 내릴 수 있는 사람을 소유자로 한정합니다.',
      },
      preview: {
        title: '전체 화면 미리보기에는 계정이 필요합니다',
        why: '미리보기는 서버에 두는 페이지라서 다른 사람에게도 보여 줄 수 있습니다. 지금 사이트는 이 브라우저 안에만 있습니다.',
      },
      ai: {
        title: 'AI에게 맡기려면 계정이 필요합니다',
        why: 'AI 처리에는 비용이 들기 때문에 사용량을 계정별로 셉니다.',
      },
      draft: {
        title: '계정을 만든 뒤 이어집니다',
        why: 'AI 처리에는 비용이 들기 때문에 사용량을 계정별로 셉니다. 적은 요청은 그대로 남아 있으며, 가입한 뒤에 사이트를 만들기 시작합니다.',
      },
      translate: {
        title: '자동 번역에는 계정이 필요합니다',
        why: '번역은 AI가 하며, 사용량을 계정별로 셉니다.',
      },
      forms: {
        title: '폼으로 문의를 받으려면 계정이 필요합니다',
        why: '받은 내용을 저장할 곳과 알림을 보낼 주소가 있어야 합니다.',
      },
      extensions: {
        title: '확장을 쓰려면 계정이 필요합니다',
        why: '확장은 조직마다 설치하고 관리합니다.',
      },
      members: {
        title: '브랜드를 고정하려면 계정이 필요합니다',
        why: '색상, 글꼴, 로고, 아이콘을 바꿀 수 있는 멤버를 역할로 정하는 기능입니다.',
      },
      facts: {
        title: '사업 정보를 쓰려면 계정이 필요합니다',
        why: '주소나 영업시간을 한곳에서 관리하고 조직의 여러 사이트에 쓰는 기능입니다.',
      },
      insights: {
        title: '성과를 보려면 계정이 필요합니다',
        why: '공개한 사이트의 방문을 집계하는 화면입니다.',
      },
      assets: {
        title: '소재를 관리하려면 계정이 필요합니다',
        why: '여기에 추가한 이미지는 이 브라우저 안에만 있고 이 사이트에서만 쓸 수 있습니다.',
      },
    },
  },
});
