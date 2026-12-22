import { defineMessages } from './define';

/** Public pages about plans (app/enterprise). Limits, features and prices are in `org.billing` */
export const sales = defineMessages({
  ja: {
    enterprise: {
      title: 'Enterprise の相談',
      lead: 'サイトやメンバーの数などが Team プランの上限を超える場合や、契約の条件を個別に決めたい場合に、運営者へ相談できます。',
      contents: 'Enterprise に含まれるもの',
      contentsNote: 'ここに挙げた数は目安です。上限と料金は、相談のうえで契約ごとに決めます。',
      company: '会社名・団体名',
      name: 'お名前',
      email: 'メールアドレス',
      message: '相談の内容',
      messageHint: 'サイトやメンバーの数、使い始めたい時期など、分かっていることを書いてください。',
      submit: '相談を送る',
      privacy:
        '入力した内容は、この相談への返信と契約の準備に使います。送信から{days}日後に削除します。',
      sent: '相談を受け付けました',
      sentText:
        '返信は {email} に送ります。届かないときは、迷惑メールのフォルダーも確かめてください。',
    },
  },
  en: {
    enterprise: {
      title: 'Ask about Enterprise',
      lead: 'Contact us if you need more sites or members than the Team plan includes, or individual contract terms.',
      contents: 'What Enterprise includes',
      contentsNote: 'These numbers are a starting point. Limits and price are agreed individually.',
      company: 'Company or organization',
      name: 'Your name',
      email: 'Email',
      message: 'What you need',
      messageHint:
        'Tell us what you know so far, such as the number of sites and members and when you want to start.',
      submit: 'Send inquiry',
      privacy:
        'We use what you enter to answer this inquiry and prepare a contract. It is deleted {days} days after you send it.',
      sent: 'We received your inquiry',
      sentText:
        'We will reply to {email}. If you do not see the reply, check your spam folder too.',
    },
  },
  ko: {
    enterprise: {
      title: 'Enterprise 상담',
      lead: '사이트나 멤버 수 등이 Team 요금제의 한도를 넘거나 계약 조건을 따로 정하고 싶을 때 운영자에게 상담할 수 있습니다.',
      contents: 'Enterprise에 포함된 내용',
      contentsNote: '여기에 적힌 수치는 기준값입니다. 한도와 요금은 상담해 계약마다 정합니다.',
      company: '회사·단체 이름',
      name: '이름',
      email: '이메일',
      message: '상담 내용',
      messageHint: '사이트와 멤버 수, 시작하고 싶은 시기 등 알고 있는 내용을 적어 주세요.',
      submit: '상담 보내기',
      privacy:
        '입력한 내용은 이 상담에 답변하고 계약을 준비하는 데 사용합니다. 보낸 날부터 {days}일 후에 삭제합니다.',
      sent: '상담을 접수했습니다',
      sentText: '답변은 {email} 주소로 보냅니다. 오지 않으면 스팸 메일함도 확인해 주세요.',
    },
  },
});
