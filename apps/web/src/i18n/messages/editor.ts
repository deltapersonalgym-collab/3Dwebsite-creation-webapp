import { defineMessages } from './define';

/** 名前空間 editor（画面ごとの文言。3言語とも同じキーを持つ） */
export const editor = defineMessages({
  ja: {
    scene: {
      lightingPreset: {
        studio: 'スタジオ',
        warm: '暖かい',
        cool: '涼しい',
        dramatic: '強い陰影',
        daylight: '昼光',
        noir: '暗室',
      },
      budget: {
        size: 'ファイル容量 {size} が目安（{max}）を超えています。表示までの時間が長くなります',
        desktopTriangles: '三角形 {triangles} がPCの目安（{max}）を超えています',
        mobileTriangles:
          '三角形 {triangles} がスマホの目安（{max}）を超えています。スマホでは代替画像の表示も検討してください',
      },
    },
    theme: {
      brand: 'ブランド（色・書体・ロゴ）',
      colors: '色',
      color: {
        primary: '主色',
        secondary: '補助色',
        background: '背景色',
        surface: '面の色',
        text: '文字色',
        mutedText: '補足文字色',
      },
      warn: {
        textContrast: '文字色と背景色のコントラストが不足しています（4.5:1 未満）',
        mutedContrast: '補足文字色が読みにくくなります（4.5:1 未満）',
      },
      typography: '文字',
      headingFont: '見出しの書体',
      bodyFont: '本文の書体',
      font: {
        gothic: 'ゴシック',
        mincho: '明朝',
        rounded: '丸ゴシック',
      },
      shape: '形と余白',
      sectionSpacing: 'セクションの余白',
      spacing: {
        compact: '詰める',
        regular: '標準',
        airy: 'ゆったり',
      },
      logo: 'ロゴ',
    },
    ai: {
      ask: 'AIに依頼',
      usage: '今月 {used} / 上限 {budget}',
      usageHint: '今月のAI利用（推論の原価）と組織の上限',
      nextMonth: '来月1日',
      freeUsage:
        '無料の枠 {used} / {allowance}（1回の依頼に最大 {reserve} を確保・全組織で共通・{date}に戻ります）',
      freeUsageHint:
        '有料の契約のない組織でのAIの利用は、あなたの無料の枠（参加しているすべての組織で1人1つ）から引きます',
      admission: {
        emailUnverified:
          'AIを使うには、メールアドレスの確認が必要です。登録時に届いた確認メールのリンクを開いてください。手動の編集・保存はこのまま続けられます。',
        resend: '確認メールを再送する',
        resent: '確認メールを送りました。リンクを開いた後、この画面を読み込み直してください。',
        alreadyVerified: '確認済みです。画面を読み込み直してください。',
        freeExhausted:
          '今月の無料のAIの枠（{allowance}。参加しているすべての組織で1人1つ）の残り（{remaining}）が、1回の依頼に確保する {reserve} に足りません。{date}に戻ります（実行中の依頼が終わると、使わなかった分は戻ります）。手動の編集・保存は続けられます。有料の契約のある組織では、その組織の枠でAIを使えます。',
        freeUnavailable:
          '有料の契約のない組織では、いまAIの無料の枠を提供していません。手動の編集・保存は続けられます。',
        orgExceeded:
          'この組織の今月のAI利用の上限（{budget}）に達しました。{date}に戻ります。手動の編集・保存・公開中のサイトはそのまま続けられます。上限の変更は組織の管理者へ依頼してください。',
      },
      kind: '依頼の種類',
      target: '対象',
      draftLabel: '誰に、何を伝え、どんな行動をしてほしいか',
      instruction: '依頼内容',
      sending: '送信中…',
      retrying: '一時的なエラーのため再試行します（{attempts}回目まで実行）：{message}',
      cancel: '中止',
      changedFallback: 'AIが変更しました',
      changes: 'AIによる変更',
      moreChanges: 'ほか {count} 件',
      noChanges: '変更はありませんでした',
      undo: 'このAIの変更を取り消す',
      questions: 'AIから確認があります',
      answer: '回答',
      answerSubmit: '回答して再依頼',
      failed: 'AIの処理に失敗しました',
      draftUnchanged: '下書きは変更していません。',
      retry: 'もう一度試す',
      cancelled: '中止しました。下書きは変更していません。',
      recent: '最近の依頼',
      recentList: '最近のAIへの依頼',
      error: {
        send: '依頼できませんでした',
        cancel: '中止できませんでした',
        instructionRequired: '依頼内容を入力してください',
        answerRequired: '回答を入力してください',
      },
    },
  },
  en: {
    scene: {
      lightingPreset: {
        studio: 'Studio',
        warm: 'Warm',
        cool: 'Cool',
        dramatic: 'Dramatic',
        daylight: 'Daylight',
        noir: 'Dark room',
      },
      budget: {
        size: 'File size {size} exceeds the guideline ({max}). The scene will take longer to appear.',
        desktopTriangles: 'Triangle count {triangles} exceeds the desktop guideline ({max}).',
        mobileTriangles:
          'Triangle count {triangles} exceeds the mobile guideline ({max}). Consider showing a fallback image on mobile.',
      },
    },
    theme: {
      brand: 'Brand (colors, fonts, logo)',
      colors: 'Colors',
      color: {
        primary: 'Primary',
        secondary: 'Secondary',
        background: 'Background',
        surface: 'Surface',
        text: 'Text',
        mutedText: 'Muted text',
      },
      warn: {
        textContrast: 'Text and background colors do not have enough contrast (below 4.5:1).',
        mutedContrast: 'Muted text will be hard to read (below 4.5:1).',
      },
      typography: 'Typography',
      headingFont: 'Heading font',
      bodyFont: 'Body font',
      font: {
        gothic: 'Sans-serif (Gothic)',
        mincho: 'Serif (Mincho)',
        rounded: 'Rounded sans-serif',
      },
      shape: 'Shape and spacing',
      sectionSpacing: 'Section spacing',
      spacing: {
        compact: 'Compact',
        regular: 'Regular',
        airy: 'Airy',
      },
      logo: 'Logo',
    },
    ai: {
      ask: 'Ask AI',
      usage: 'This month {used} / limit {budget}',
      usageHint: 'AI usage this month (inference cost) and your organization’s limit',
      nextMonth: 'the 1st of next month',
      freeUsage:
        'Free allowance {used} / {allowance} (up to {reserve} reserved per request; shared across all organizations; resets on {date})',
      freeUsageHint:
        'AI use in organizations without a paid plan comes out of your free allowance (one per person across all your organizations)',
      admission: {
        emailUnverified:
          'Verify your email address to use AI. Open the link in the confirmation email we sent when you signed up. You can keep editing and saving manually.',
        resend: 'Resend confirmation email',
        resent: 'Confirmation email sent. After opening the link, reload this page.',
        alreadyVerified: 'Your email is already verified. Reload this page.',
        freeExhausted:
          'The remaining free AI allowance this month ({remaining} of {allowance}; one per person across all your organizations) is less than the {reserve} reserved for each request. It resets on {date} (unused amounts return when running requests finish). You can keep editing and saving manually. Organizations with a paid plan can still use AI from their own allowance.',
        freeUnavailable:
          'A free AI allowance is not currently offered for organizations without a paid plan. You can keep editing and saving manually.',
        orgExceeded:
          'This organization has reached this month’s AI limit ({budget}). It resets on {date}. You can keep editing and saving manually, and published sites stay online. Ask an administrator to change the limit.',
      },
      kind: 'Request type',
      target: 'Target',
      draftLabel: 'Who is it for, what should it say, and what should visitors do?',
      instruction: 'Request',
      sending: 'Sending…',
      retrying:
        'Retrying after a temporary error ({attempts, plural, one {# attempt} other {# attempts}} so far): {message}',
      cancel: 'Cancel',
      changedFallback: 'AI made changes',
      changes: 'Changes by AI',
      moreChanges: '{count} more',
      noChanges: 'Nothing changed',
      undo: 'Undo this AI change',
      questions: 'AI has questions for you',
      answer: 'Answer',
      answerSubmit: 'Answer and resend',
      failed: 'AI processing failed',
      draftUnchanged: 'Your draft was not changed.',
      retry: 'Try again',
      cancelled: 'Cancelled. Your draft was not changed.',
      recent: 'Recent requests',
      recentList: 'Recent AI requests',
      error: {
        send: 'Could not send the request',
        cancel: 'Could not cancel the request',
        instructionRequired: 'Enter a request',
        answerRequired: 'Enter an answer',
      },
    },
  },
  ko: {
    scene: {
      lightingPreset: {
        studio: '스튜디오',
        warm: '따뜻하게',
        cool: '시원하게',
        dramatic: '강한 음영',
        daylight: '주광',
        noir: '암실',
      },
      budget: {
        size: '파일 용량 {size}이(가) 기준({max})을 초과합니다. 표시될 때까지 시간이 오래 걸립니다',
        desktopTriangles: '삼각형 {triangles}개가 PC 기준({max})을 초과합니다',
        mobileTriangles:
          '삼각형 {triangles}개가 모바일 기준({max})을 초과합니다. 모바일에서는 대체 이미지 표시도 검토하세요',
      },
    },
    theme: {
      brand: '브랜드(색상·글꼴·로고)',
      colors: '색상',
      color: {
        primary: '주 색상',
        secondary: '보조 색상',
        background: '배경색',
        surface: '면 색상',
        text: '글자색',
        mutedText: '보조 글자색',
      },
      warn: {
        textContrast: '글자색과 배경색의 대비가 부족합니다(4.5:1 미만)',
        mutedContrast: '보조 글자색이 읽기 어려워집니다(4.5:1 미만)',
      },
      typography: '글자',
      headingFont: '제목 글꼴',
      bodyFont: '본문 글꼴',
      font: {
        gothic: '고딕',
        mincho: '명조',
        rounded: '둥근 고딕',
      },
      shape: '모양과 여백',
      sectionSpacing: '섹션 여백',
      spacing: {
        compact: '좁게',
        regular: '표준',
        airy: '넉넉하게',
      },
      logo: '로고',
    },
    ai: {
      ask: 'AI에 요청',
      usage: '이번 달 {used} / 한도 {budget}',
      usageHint: '이번 달 AI 이용액(추론 원가)과 조직의 한도',
      nextMonth: '다음 달 1일',
      freeUsage:
        '무료 한도 {used} / {allowance}(요청 1건에 최대 {reserve} 확보 · 모든 조직 공통 · {date}에 초기화)',
      freeUsageHint:
        '유료 계약이 없는 조직에서의 AI 이용은 회원님의 무료 한도(참여한 모든 조직에서 1인 1개)에서 차감됩니다',
      admission: {
        emailUnverified:
          'AI를 사용하려면 이메일 주소 확인이 필요합니다. 가입할 때 받은 확인 메일의 링크를 열어 주세요. 수동 편집·저장은 계속할 수 있습니다.',
        resend: '확인 메일 다시 보내기',
        resent: '확인 메일을 보냈습니다. 링크를 연 뒤 이 화면을 새로 고쳐 주세요.',
        alreadyVerified: '이미 확인되었습니다. 화면을 새로 고쳐 주세요.',
        freeExhausted:
          '이번 달 무료 AI 한도({allowance}, 참여한 모든 조직에서 1인 1개)의 남은 금액({remaining})이 요청 1건에 확보하는 {reserve}보다 적습니다. {date}에 다시 사용할 수 있습니다(진행 중인 요청이 끝나면 쓰지 않은 금액은 돌아옵니다). 수동 편집·저장은 계속할 수 있습니다. 유료 계약이 있는 조직에서는 그 조직의 한도로 AI를 사용할 수 있습니다.',
        freeUnavailable:
          '유료 계약이 없는 조직에는 현재 무료 AI 한도를 제공하지 않습니다. 수동 편집·저장은 계속할 수 있습니다.',
        orgExceeded:
          '이 조직의 이번 달 AI 이용 한도({budget})에 도달했습니다. {date}에 다시 사용할 수 있습니다. 수동 편집·저장은 계속할 수 있고 공개 중인 사이트는 그대로 유지됩니다. 한도 변경은 조직 관리자에게 요청하세요.',
      },
      kind: '요청 종류',
      target: '대상',
      draftLabel: '누구에게 무엇을 전하고 어떤 행동을 기대하는지',
      instruction: '요청 내용',
      sending: '보내는 중…',
      retrying: '일시적인 오류로 다시 시도합니다({attempts}회차까지 실행): {message}',
      cancel: '중지',
      changedFallback: 'AI가 변경했습니다',
      changes: 'AI에 의한 변경',
      moreChanges: '외 {count}건',
      noChanges: '변경된 내용이 없습니다',
      undo: '이 AI 변경 취소',
      questions: 'AI의 확인 요청이 있습니다',
      answer: '답변',
      answerSubmit: '답변하고 다시 요청',
      failed: 'AI 처리에 실패했습니다',
      draftUnchanged: '초안은 변경하지 않았습니다.',
      retry: '다시 시도',
      cancelled: '중지했습니다. 초안은 변경하지 않았습니다.',
      recent: '최근 요청',
      recentList: '최근 AI 요청',
      error: {
        send: '요청하지 못했습니다',
        cancel: '중지하지 못했습니다',
        instructionRequired: '요청 내용을 입력하세요',
        answerRequired: '답변을 입력하세요',
      },
    },
  },
});
