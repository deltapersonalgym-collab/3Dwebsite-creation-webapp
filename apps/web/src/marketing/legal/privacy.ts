import { when, type LegalDocument } from './text';

type Row = [name: string, text: string];

export const PRIVACY: LegalDocument = {
  ja: ({ seller, representative, address, email, processors, days }) => ({
    lead: `${seller}（以下「当社」）は、voxigon（以下「本サービス」）で扱う個人情報を、この方針に従って取り扱います。`,
    sections: [
      {
        heading: '集める情報',
        blocks: [
          {
            rows: [
              [
                'アカウント',
                '名前、メールアドレス、パスワード、画面の言語、2段階認証の設定、ログインの日時とブラウザーの種類',
              ],
              [
                '組織と契約',
                '組織の名前、メンバーと役割、プラン、支払いと請求書の記録。カードの番号は決済の事業者が受け取り、当社は保存しません',
              ],
              ['サイト', 'お客様が入力し、またはアップロードした文章、画像、3Dモデル、事業の情報'],
              ...when<Row>(processors.ai, ['AIの利用', '依頼の文、作られた結果、利用した量']),
              [
                '操作の記録',
                'だれが、いつ、何をしたか。操作した人の名前とメールアドレスは、その時のものを残します',
              ],
              ['問い合わせと相談', '名前、会社名、メールアドレス、内容'],
              ['通信の記録', 'IPアドレス、日時、開いたページ'],
            ],
          },
        ],
      },
      {
        heading: '使う目的',
        blocks: [
          {
            points: [
              '本サービスを提供し、利用する方を確かめるため',
              '料金を請求し、契約について連絡するため',
              '問い合わせに答えるため',
              '不正な利用を防ぎ、障害を調べるため',
              '利用の状況を集計し、本サービスを改善するため',
              '規約の変更や障害など、重要なことを知らせるため',
            ],
          },
        ],
      },
      {
        heading: 'voxigonで作られたサイトを訪れる方の情報',
        blocks: [
          '問い合わせフォームに入力された内容は、そのサイトの運営者が取り扱います。当社は、運営者の委託を受けて保存し、運営者に届けます。内容の確認や削除は、サイトの運営者に求めてください。',
          'アクセスの集計では、Cookie、訪問者を見分ける番号、IPアドレスを保存しません。サイトの運営者が外部の計測サービスを加えた場合、そのサービスは、訪問者が同意した後にだけ動きます。',
        ],
      },
      {
        heading: '取り扱いの委託',
        blocks: [
          '当社は、本サービスの提供に必要な範囲で、次の事業者に個人情報の取り扱いを委託します。委託先とは、安全に管理する義務を含む契約を結び、取り扱いの状況を確かめます。',
          {
            rows: [
              ['サーバーの運用', processors.hosting],
              ['データベース', processors.database],
              ['ファイルの保存', processors.storage],
              ['メールの送信', processors.mail],
              ['決済', processors.payments],
              ...when<Row>(processors.ai, ['AIの応答の作成', processors.ai!]),
            ],
          },
          '国外の事業者が取り扱う場合、当社は、その国の個人情報の保護に関する制度を確かめたうえで、必要な措置をとります。',
          ...when(
            processors.ai,
            'AIの事業者に送るのは、依頼の文、対象のページの内容、お客様が登録した事業の情報です。アカウントの情報と、問い合わせフォームに届いた内容は送りません。お客様の同意なしに、AIの学習に使うことはありません。',
          ),
        ],
      },
      {
        heading: '第三者への提供',
        blocks: [
          '法令に基づく場合などを除き、本人の同意なしに、個人情報を第三者に提供しません。',
          'お客様が、顧客管理や検索データなどの外部のサービスをつないだ場合は、その設定に従ってデータを送ります。',
        ],
      },
      {
        heading: 'Cookieとブラウザーへの保存',
        blocks: [
          '本サービスが使うCookieは、どれも動作に必要なものです。広告のためのCookieや、ほかのサイトでの行動を追うCookieは使いません。',
          {
            rows: [
              ['__Host-mirai_session', `ログインの状態。最長${days.login}日`],
              ['__Host-mirai_login', '2段階認証のコードを待っている状態。10分'],
              ['__Host-mirai_device', '以前にログインしたブラウザーであること。365日'],
              ['mirai_share_…', '限定公開のページを開く確認が済んでいること。最長で共有の期限まで'],
              ['vx_ui_locale', '画面の言語。400日'],
              [
                'vx_kept',
                'アカウントなしで作ったサイトが、このブラウザーに保存されていること。400日',
              ],
            ],
          },
          'アカウントなしで作ったサイトと画像は、お使いのブラウザーの中だけに保存されます。アカウントに移すか、お客様が消すまで残ります。残るのは、最後に変更したものから6件までです。',
        ],
      },
      {
        heading: '保存する期間',
        blocks: [
          {
            rows: [
              ['アカウント', '退会するまで'],
              [
                'サイトと素材',
                `組織を削除するまで。契約を終えて利用をやめた場合は、終了から${days.retention}日後に削除します`,
              ],
              [
                '削除を申請した組織',
                `申請から${days.deletion}日後に削除します。それまでは取り消せます`,
              ],
              ['送信したメール', `${days.mail}日`],
              ['書き出したファイル', `${days.exports}日`],
              ['法人契約の相談', `${days.sales}日`],
              ['支払いと請求書の記録', '法令で定める期間'],
              ['バックアップ', '削除したデータは、30日以内にバックアップからも消えます'],
            ],
          },
        ],
      },
      {
        heading: '安全のための措置',
        blocks: [
          {
            points: [
              '通信を暗号化します。パスワードは元に戻せない形で、外部のサービスの鍵は暗号化して保存します。',
              'データを組織ごとに分け、役割に応じた権限だけを与えます。',
              '2段階認証を用意し、重要な操作を記録します。',
              '取り扱う人を限り、委託先の状況を定期的に確かめます。',
            ],
          },
        ],
      },
      {
        heading: '開示や削除の求め',
        blocks: [
          '自分の情報の開示、訂正、追加、削除、利用の停止、第三者への提供の停止を求めることができます。名前の変更、データの書き出し、退会は、管理画面から行えます。そのほかは、下の窓口に連絡してください。本人であることを確かめてから、遅れずに対応します。',
        ],
      },
      {
        heading: 'この方針の変更',
        blocks: [
          'この方針を変更したときは、このページに載せます。重要な変更は、メールまたは管理画面でも知らせます。',
        ],
      },
      {
        heading: '事業者と窓口',
        blocks: [
          {
            rows: [
              ['事業者', seller],
              ['代表者', representative],
              ['所在地', address],
              ['個人情報の窓口', email],
            ],
          },
        ],
      },
    ],
  }),

  en: ({ seller, representative, address, email, processors, days }) => ({
    lead: `This policy describes how ${seller} (“we”) handles personal data in voxigon (the “Service”).`,
    sections: [
      {
        heading: 'What we collect',
        blocks: [
          {
            rows: [
              [
                'Account',
                'Name, e-mail address, password, language of the screens, two-factor settings, time and browser type of each login',
              ],
              [
                'Organization and contract',
                'Name of the organization, members and roles, plan, records of payments and invoices. Card numbers go to the payment company, and we do not store them',
              ],
              [
                'Sites',
                'Texts, images, 3D models and business information that you enter or upload',
              ],
              ...when<Row>(processors.ai, [
                'Use of AI',
                'Your requests, the results, and how much you used',
              ]),
              [
                'Activity',
                'Who did what, and when. The name and e-mail address of that person are kept as they were at the time',
              ],
              ['Inquiries', 'Name, company, e-mail address and message'],
              ['Connections', 'IP address, time and page opened'],
            ],
          },
        ],
      },
      {
        heading: 'What we use it for',
        blocks: [
          {
            points: [
              'to provide the Service and to verify who is using it',
              'to charge fees and to contact you about your contract',
              'to answer inquiries',
              'to prevent misuse and to investigate failures',
              'to measure how the Service is used, and to improve it',
              'to tell you about important matters, such as changes to the terms or failures',
            ],
          },
        ],
      },
      {
        heading: 'Visitors of sites made with voxigon',
        blocks: [
          'What visitors enter in a contact form is handled by the operator of that site. We store it on the operator’s behalf and pass it on to them. Please ask the operator of the site if you want to see or delete it.',
          'Our count of page views stores no cookies, no visitor identifiers and no IP addresses. If the operator of a site adds an external analytics service, it runs only after the visitor has agreed.',
        ],
      },
      {
        heading: 'Companies that process data for us',
        blocks: [
          'As far as providing the Service requires, we have the following companies process personal data. Our contracts with them include the duty to keep it safe, and we check how they handle it.',
          {
            rows: [
              ['Servers', processors.hosting],
              ['Database', processors.database],
              ['File storage', processors.storage],
              ['Sending e-mail', processors.mail],
              ['Payments', processors.payments],
              ...when<Row>(processors.ai, ['AI responses', processors.ai!]),
            ],
          },
          'Where a company outside Japan processes data, we look into the data protection rules of that country and take the measures they call for.',
          ...when(
            processors.ai,
            'The AI company receives your request, the content of the page concerned, and the business information you have registered. It does not receive account data or what arrives through contact forms. Without your consent, nothing of it is used to train AI.',
          ),
        ],
      },
      {
        heading: 'Disclosure to others',
        blocks: [
          'We do not give personal data to others without the consent of the person concerned, except where the law provides for it.',
          'If you connect an external service, such as a CRM or search data, we send data as you have set it up.',
        ],
      },
      {
        heading: 'Cookies and storage in the browser',
        blocks: [
          'All cookies of the Service are needed for it to work. We use no cookies for advertising, and none that follow what you do on other sites.',
          {
            rows: [
              ['__Host-mirai_session', `That you are logged in. ${days.login} days at most`],
              ['__Host-mirai_login', 'That your two-factor code is still missing. 10 minutes'],
              ['__Host-mirai_device', 'That this browser has logged in before. 365 days'],
              [
                'mirai_share_…',
                'That you have confirmed access to a privately shared page. Until the share ends at most',
              ],
              ['vx_ui_locale', 'Language of the screens. 400 days'],
              ['vx_kept', 'That this browser keeps a site made without an account. 400 days'],
            ],
          },
          'A site made without an account, and its images, are stored only in your own browser. They stay there until you move them to an account or delete them. Only the six that were changed last are kept.',
        ],
      },
      {
        heading: 'How long we keep it',
        blocks: [
          {
            rows: [
              ['Account', 'Until you delete it'],
              [
                'Sites and assets',
                `Until the organization is deleted. If you end the contract and leave, they are deleted ${days.retention} days after the end`,
              ],
              [
                'Organizations to be deleted',
                `Deleted ${days.deletion} days after the request. Until then you can undo it`,
              ],
              ['E-mail we sent', `${days.mail} days`],
              ['Exported files', `${days.exports} days`],
              ['Enterprise inquiries', `${days.sales} days`],
              ['Records of payments and invoices', 'As long as the law requires'],
              ['Backups', 'Deleted data disappears from the backups within 30 days'],
            ],
          },
        ],
      },
      {
        heading: 'How we protect it',
        blocks: [
          {
            points: [
              'Connections are encrypted. Passwords are stored in a form that cannot be reversed, and keys of external services are encrypted.',
              'Data is separated by organization, and members only get the permissions of their role.',
              'Two-factor login is available, and important actions are recorded.',
              'Few people can access the data, and we check the companies that process it regularly.',
            ],
          },
        ],
      },
      {
        heading: 'Your rights',
        blocks: [
          'You can ask us to disclose, correct, complete or delete your data, to stop using it, or to stop giving it to others. You can change your name, export data and delete your account yourself in the workspace. For anything else, write to the contact below. We answer without delay once we have verified who you are.',
        ],
      },
      {
        heading: 'Changes to this policy',
        blocks: [
          'We publish changes to this policy on this page. We also announce important changes by e-mail or in the workspace.',
        ],
      },
      {
        heading: 'Who we are',
        blocks: [
          {
            rows: [
              ['Company', seller],
              ['Representative', representative],
              ['Address', address],
              ['Contact for personal data', email],
            ],
          },
        ],
      },
    ],
  }),

  ko: ({ seller, representative, address, email, processors, days }) => ({
    lead: `${seller}(이하 ‘당사’)는 voxigon(이하 ‘서비스’)에서 다루는 개인정보를 이 방침에 따라 취급합니다.`,
    sections: [
      {
        heading: '수집하는 정보',
        blocks: [
          {
            rows: [
              [
                '계정',
                '이름, 이메일 주소, 비밀번호, 화면 언어, 2단계 인증 설정, 로그인 일시와 브라우저 종류',
              ],
              [
                '조직과 계약',
                '조직 이름, 멤버와 역할, 요금제, 결제와 청구서 기록. 카드 번호는 결제 사업자가 받으며 당사는 저장하지 않습니다',
              ],
              ['사이트', '고객이 입력하거나 업로드한 글, 이미지, 3D 모델, 사업 정보'],
              ...when<Row>(processors.ai, ['AI 이용', '요청한 글, 만들어진 결과, 사용한 양']),
              [
                '활동 기록',
                '누가 언제 무엇을 했는지. 그 사람의 이름과 이메일 주소는 당시의 것을 남깁니다',
              ],
              ['문의와 상담', '이름, 회사명, 이메일 주소, 내용'],
              ['접속 기록', 'IP 주소, 일시, 연 페이지'],
            ],
          },
        ],
      },
      {
        heading: '이용 목적',
        blocks: [
          {
            points: [
              '서비스를 제공하고 이용하는 분을 확인하기 위해',
              '요금을 청구하고 계약에 대해 연락하기 위해',
              '문의에 답하기 위해',
              '부정한 이용을 막고 장애를 조사하기 위해',
              '이용 상황을 집계해 서비스를 개선하기 위해',
              '약관 변경이나 장애 등 중요한 일을 알리기 위해',
            ],
          },
        ],
      },
      {
        heading: 'voxigon으로 만든 사이트를 방문하는 분의 정보',
        blocks: [
          '문의 폼에 입력한 내용은 그 사이트의 운영자가 취급합니다. 당사는 운영자의 위탁을 받아 저장하고 운영자에게 전달합니다. 내용의 확인이나 삭제는 사이트 운영자에게 요청해 주세요.',
          '접속 집계에서는 쿠키, 방문자를 구분하는 번호, IP 주소를 저장하지 않습니다. 사이트 운영자가 외부 분석 서비스를 추가한 경우, 그 서비스는 방문자가 동의한 뒤에만 동작합니다.',
        ],
      },
      {
        heading: '처리 위탁',
        blocks: [
          '당사는 서비스 제공에 필요한 범위에서 다음 사업자에게 개인정보 처리를 위탁합니다. 위탁받는 사업자와는 안전하게 관리할 의무를 포함한 계약을 맺고, 취급 상황을 확인합니다.',
          {
            rows: [
              ['서버 운영', processors.hosting],
              ['데이터베이스', processors.database],
              ['파일 저장', processors.storage],
              ['이메일 발송', processors.mail],
              ['결제', processors.payments],
              ...when<Row>(processors.ai, ['AI 응답 생성', processors.ai!]),
            ],
          },
          '일본 밖의 사업자가 취급하는 경우, 당사는 그 나라의 개인정보 보호 제도를 확인하고 필요한 조치를 합니다.',
          ...when(
            processors.ai,
            'AI 사업자에게 보내는 것은 요청한 글, 대상 페이지의 내용, 고객이 등록한 사업 정보입니다. 계정 정보와 문의 폼으로 받은 내용은 보내지 않습니다. 고객의 동의 없이 AI 학습에 쓰지 않습니다.',
          ),
        ],
      },
      {
        heading: '제3자 제공',
        blocks: [
          '법령에 따른 경우 등을 제외하고, 본인의 동의 없이 개인정보를 제3자에게 제공하지 않습니다.',
          '고객이 고객 관리나 검색 데이터 등 외부 서비스를 연결한 경우에는 그 설정에 따라 데이터를 보냅니다.',
        ],
      },
      {
        heading: '쿠키와 브라우저 저장',
        blocks: [
          '서비스가 쓰는 쿠키는 모두 동작에 필요한 것입니다. 광고를 위한 쿠키나 다른 사이트에서의 행동을 추적하는 쿠키는 쓰지 않습니다.',
          {
            rows: [
              ['__Host-mirai_session', `로그인 상태. 최장 ${days.login}일`],
              ['__Host-mirai_login', '2단계 인증 코드를 기다리는 상태. 10분'],
              ['__Host-mirai_device', '전에 로그인한 브라우저라는 것. 365일'],
              ['mirai_share_…', '제한 공개 페이지를 여는 확인을 마쳤다는 것. 최장 공유 기한까지'],
              ['vx_ui_locale', '화면 언어. 400일'],
              ['vx_kept', '계정 없이 만든 사이트가 이 브라우저에 저장되어 있다는 것. 400일'],
            ],
          },
          '계정 없이 만든 사이트와 이미지는 사용하는 브라우저 안에만 저장됩니다. 계정으로 옮기거나 고객이 지울 때까지 남습니다. 마지막으로 변경한 순서로 6개까지만 남습니다.',
        ],
      },
      {
        heading: '보관 기간',
        blocks: [
          {
            rows: [
              ['계정', '탈퇴할 때까지'],
              [
                '사이트와 소재',
                `조직을 삭제할 때까지. 계약을 끝내고 이용을 그만둔 경우에는 종료 ${days.retention}일 뒤에 삭제합니다`,
              ],
              [
                '삭제를 신청한 조직',
                `신청 ${days.deletion}일 뒤에 삭제합니다. 그 전에는 취소할 수 있습니다`,
              ],
              ['보낸 이메일', `${days.mail}일`],
              ['내보낸 파일', `${days.exports}일`],
              ['기업 계약 상담', `${days.sales}일`],
              ['결제와 청구서 기록', '법령에서 정한 기간'],
              ['백업', '삭제한 데이터는 30일 안에 백업에서도 사라집니다'],
            ],
          },
        ],
      },
      {
        heading: '안전을 위한 조치',
        blocks: [
          {
            points: [
              '통신을 암호화합니다. 비밀번호는 되돌릴 수 없는 형태로, 외부 서비스의 키는 암호화해 저장합니다.',
              '데이터를 조직별로 나누고, 역할에 맞는 권한만 줍니다.',
              '2단계 인증을 제공하고, 중요한 조작을 기록합니다.',
              '취급하는 사람을 제한하고, 위탁한 사업자의 상황을 정기적으로 확인합니다.',
            ],
          },
        ],
      },
      {
        heading: '열람과 삭제 요청',
        blocks: [
          '자신의 정보에 대해 열람, 정정, 추가, 삭제, 이용 정지, 제3자 제공 정지를 요청할 수 있습니다. 이름 변경, 데이터 내보내기, 탈퇴는 관리 화면에서 할 수 있습니다. 그 밖의 요청은 아래 창구로 연락해 주세요. 본인임을 확인한 뒤 지체 없이 처리합니다.',
        ],
      },
      {
        heading: '이 방침의 변경',
        blocks: [
          '이 방침을 바꾼 때에는 이 페이지에 싣습니다. 중요한 변경은 이메일이나 관리 화면으로도 알립니다.',
        ],
      },
      {
        heading: '사업자와 창구',
        blocks: [
          {
            rows: [
              ['사업자', seller],
              ['대표자', representative],
              ['주소', address],
              ['개인정보 창구', email],
            ],
          },
        ],
      },
    ],
  }),
};
