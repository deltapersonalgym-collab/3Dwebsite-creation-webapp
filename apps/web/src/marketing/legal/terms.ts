import { when, type LegalDocument } from './text';

export const TERMS: LegalDocument = {
  ja: ({ seller, email, processors, days }) => ({
    lead: `この規約は、${seller}（以下「当社」）が提供するvoxigon（以下「本サービス」）を利用する条件を定めます。`,
    sections: [
      {
        heading: '適用',
        blocks: [
          {
            steps: [
              'アカウントを作った時、またはアカウントを作らずにエディターを使い始めた時に、この規約に同意したものとします。',
              '会社などの団体のために利用する方は、その団体を代表して同意する権限を持つものとします。',
              '当社と個別の契約を結んだ場合、この規約と食い違う部分は、個別の契約が優先します。',
            ],
          },
        ],
      },
      {
        heading: 'アカウント',
        blocks: [
          {
            steps: [
              '登録する情報は正確なものにし、変わったときは更新してください。',
              'パスワードと2段階認証は、お客様の責任で管理してください。お客様のアカウントで行われた操作は、お客様が行ったものとします。当社の責任で不正に使われた場合は、この限りではありません。',
              '未成年の方は、親権者の同意を得てから利用してください。',
              '組織の所有者は、その組織に招いたメンバーの利用についても責任を負います。',
            ],
          },
        ],
      },
      {
        heading: '料金と支払い',
        blocks: [
          {
            steps: [
              '有料プランの料金と内容は、[料金のページ](/pricing)に表示します。',
              '有料プランは、申し込みの手続きが終わった時に始まります。月払いは1か月ごと、年払いは1年ごとに、解約するまで自動で更新します。',
              '料金は、最初の期間の分を申し込みの時に、次の期間からの分を更新日に、登録された支払い方法から受け取ります。',
              '期間の途中で上のプランに替えた場合は、残りの期間の差額をその時に受け取ります。下のプランには、支払い済みの期間が終わってから替わります。',
              `支払いを確認できないまま${days.grace}日が過ぎた場合、当社は、新しい公開、${processors.ai ? 'AIの利用、' : ''}サイトやメンバーの追加を止めることがあります。`,
              '料金を改定するときは、30日前までに知らせます。改定した料金は、その後に来る更新日から適用します。',
            ],
          },
        ],
      },
      {
        heading: '解約とデータの削除',
        blocks: [
          {
            steps: [
              '有料プランの解約は、「契約・請求」の画面からいつでも予約できます。契約は、支払い済みの期間の終わりに終了します。',
              '支払い済みの料金は、法令に定めがある場合と、当社の責任で本サービスを利用できなかった場合を除き、返金しません。',
              `契約が終わる時に、Freeプランで続けるか、利用をやめるかを選べます。利用をやめた場合は、サイトの公開を止め、契約の終了から${days.retention}日後に、サイトと素材を削除します。必要なデータは、それまでに書き出してください。`,
              '組織とアカウントは、お客様が管理画面から削除できます。',
            ],
          },
        ],
      },
      {
        heading: 'お客様のコンテンツ',
        blocks: [
          {
            steps: [
              'お客様が入力し、またはアップロードした文章、画像、3Dモデルなど（以下「コンテンツ」）の権利は、お客様に残ります。',
              '当社は、本サービスを提供し、保守するために必要な範囲で、コンテンツを複製し、変換し、配信します。お客様の同意なしに、コンテンツをAIの学習に使うことはありません。',
              'お客様は、コンテンツを使うために必要な権利を持ち、コンテンツが第三者の権利を侵害しないことを保証するものとします。',
              '本サービスに含まれるテンプレート、立体、材質は、本サービスで作るサイトの中で、商用を含めて利用できます。それだけを取り出して配布したり、販売したりすることはできません。書体には、それぞれのライセンスが適用されます。',
            ],
          },
        ],
      },
      {
        heading: '公開するサイト',
        blocks: [
          {
            steps: [
              '公開するサイトの内容と、訪問者への対応は、お客様の責任で行ってください。法令で必要な表示も、お客様が用意してください。',
              'お客様のサイトで集まる個人情報は、お客様が取り扱います。当社は、お客様の委託を受けて、本サービスの提供に必要な範囲で取り扱います。',
              '独自ドメインの取得、更新、設定は、お客様の負担と責任で行ってください。',
              'Freeプランで公開したサイトには、「Made with voxigon」の表示が付きます。',
            ],
          },
        ],
      },
      ...when(processors.ai, {
        heading: 'AIの機能',
        blocks: [
          {
            steps: [
              'AIが作る文章やデザインには、誤りや、第三者の権利に触れるものが含まれることがあります。公開する前に、お客様が内容を確かめてください。',
              'AIの機能は、プランごとに決めた月の上限まで使えます。',
              'AIへの依頼と、その対象の内容は、応答を作るために、[プライバシーポリシー](/privacy)に記載した事業者へ送ります。',
            ],
          },
        ],
      }),
      {
        heading: '外部のサービス',
        blocks: [
          '拡張機能や、お客様がつないだ外部のサービスには、それぞれの提供者の条件が適用されます。当社は、外部のサービスの内容と動作について責任を負いません。',
        ],
      },
      {
        heading: '禁止する行為',
        blocks: [
          '次の行為を禁止します。',
          {
            points: [
              '法令または公序良俗に反する内容を公開すること',
              '第三者の著作権、商標権、肖像権、プライバシーなどを侵害すること',
              '他人や他社になりすますこと、またはだまして情報や金銭を得ること',
              '有害なプログラムを配布すること、不正にアクセスすること、本サービスに過大な負荷をかけること',
              'プランの上限や課金を、本来の方法によらずに回避すること',
              '当社の許可なく、本サービスを第三者に再販売すること',
              'そのほか、本サービスの運営や、ほかのお客様の利用を妨げること',
            ],
          },
        ],
      },
      {
        heading: '利用の停止',
        blocks: [
          {
            steps: [
              'お客様がこの規約に反したとき、または第三者か本サービスに被害が及ぶおそれがあるときは、当社は、サイトの公開またはアカウントの利用を止めることがあります。',
              '急を要する場合を除き、当社は事前に理由を知らせ、改める機会を設けます。',
            ],
          },
        ],
      },
      {
        heading: '本サービスの変更と終了',
        blocks: [
          {
            steps: [
              '当社は、本サービスの機能を追加し、変更し、または廃止することがあります。主要な機能を廃止するときは、30日前までに知らせます。',
              '本サービスを終了するときは、90日前までに知らせ、その間はデータを書き出せるようにします。支払い済みの料金のうち、終了後の期間の分は返金します。',
              '保守、障害、天災などのために、本サービスの全部または一部を一時的に止めることがあります。',
            ],
          },
        ],
      },
      {
        heading: '保証と責任',
        blocks: [
          {
            steps: [
              '当社は、本サービスに中断や誤りがないこと、お客様の特定の目的に合うことを保証しません。',
              '当社の責任でお客様に損害が生じた場合、当社は、直接かつ通常の損害を賠償します。その額は、損害が生じた月までの12か月間にお客様が支払った料金の合計を上限とします。',
              '当社に故意または重大な過失がある場合は、前項の上限を適用しません。',
              '消費者契約法など、この規約と異なる定めを置く法令が適用される場合は、その法令に従います。',
            ],
          },
        ],
      },
      {
        heading: '個人情報',
        blocks: ['当社は、個人情報を[プライバシーポリシー](/privacy)に従って取り扱います。'],
      },
      {
        heading: '規約の変更',
        blocks: [
          {
            steps: [
              '当社は、法令の改正や本サービスの変更に合わせて、この規約を変更することがあります。',
              '変更するときは、内容と効力が生じる日を、メールまたは管理画面で知らせます。お客様に不利になる変更は、効力が生じる日の30日前までに知らせます。',
              '変更の効力が生じた後も本サービスを利用した場合は、変更に同意したものとします。',
            ],
          },
        ],
      },
      {
        heading: 'そのほか',
        blocks: [
          {
            steps: [
              'お客様と当社は、暴力団などの反社会的勢力に当たらず、関わりも持たないことを約束します。これに反したときは、相手方は直ちに契約を終えることができます。',
              'お客様は、当社の同意なしに、この規約に基づく地位や権利を第三者に譲ることはできません。',
              'この規約の一部が無効とされた場合も、残りの部分は有効です。',
              'この規約には日本法を適用します。当社の本店の所在地を管轄する地方裁判所を、第一審の専属的合意管轄裁判所とします。',
              'この規約は日本語を正文とし、ほかの言語の文は参考のための翻訳とします。',
            ],
          },
        ],
      },
      {
        heading: '問い合わせ',
        blocks: [`この規約についての問い合わせは、${email}へ送ってください。`],
      },
    ],
  }),

  en: ({ seller, email, processors, days }) => ({
    lead: `These terms set out the conditions for using voxigon (the “Service”), provided by ${seller} (“we”).`,
    sections: [
      {
        heading: 'Scope',
        blocks: [
          {
            steps: [
              'You accept these terms when you create an account, or when you start using the editor without one.',
              'If you use the Service for a company or another organization, you confirm that you may accept these terms on its behalf.',
              'If we have signed an individual contract with you, that contract takes precedence wherever it differs from these terms.',
            ],
          },
        ],
      },
      {
        heading: 'Accounts',
        blocks: [
          {
            steps: [
              'Give accurate information when you register, and update it when it changes.',
              'You are responsible for your password and your two-factor login. Whatever is done with your account counts as done by you, unless it was misused through our fault.',
              'If you are a minor, get the consent of your parent or guardian before you use the Service.',
              'The owners of an organization are also responsible for how the members they invite use the Service.',
            ],
          },
        ],
      },
      {
        heading: 'Fees and payment',
        blocks: [
          {
            steps: [
              'The [pricing page](/pricing) shows what the paid plans cost and contain.',
              'A paid plan starts when the order is complete. It renews automatically, every month or every year as you chose, until you cancel it.',
              'We charge the first period when you order, and each following period on its renewal date, to the payment method on file.',
              'If you move to a higher plan during a period, we charge the difference for the remaining time at once. A move to a lower plan takes effect when the paid period ends.',
              `If a payment is still missing after ${days.grace} days, we may stop new publications,${processors.ai ? ' the use of AI,' : ''} and the addition of sites and members.`,
              'We announce price changes at least 30 days in advance. New prices apply from the next renewal date after that.',
            ],
          },
        ],
      },
      {
        heading: 'Cancellation and deletion of data',
        blocks: [
          {
            steps: [
              'You can cancel a paid plan at any time under “Plan & billing”. The contract ends when the paid period ends.',
              'We do not refund fees already paid, except where the law requires it or where you could not use the Service through our fault.',
              `When the contract ends, you choose between the Free plan and leaving. If you leave, your sites go offline, and we delete sites and assets ${days.retention} days after the end of the contract. Export the data you need before then.`,
              'You can delete organizations and your account yourself in the workspace.',
            ],
          },
        ],
      },
      {
        heading: 'Your content',
        blocks: [
          {
            steps: [
              'You keep all rights in the texts, images, 3D models and other material that you enter or upload (“content”).',
              'We copy, convert and deliver your content only as far as providing and maintaining the Service requires. We do not use it to train AI without your consent.',
              'You warrant that you hold the rights needed to use your content, and that it does not infringe the rights of others.',
              'You may use the templates, shapes and materials included in the Service on the sites you make with it, also commercially. You may not extract them to distribute or sell them on their own. Typefaces are subject to their own licenses.',
            ],
          },
        ],
      },
      {
        heading: 'The sites you publish',
        blocks: [
          {
            steps: [
              'You are responsible for the content of your sites and for dealing with their visitors. Notices that the law requires on your sites are yours to provide.',
              'You are in charge of the personal data that your sites collect. We process it on your behalf, only as far as providing the Service requires.',
              'You register, renew and configure your own domains at your own cost and responsibility.',
              'Sites published on the Free plan show “Made with voxigon”.',
            ],
          },
        ],
      },
      ...when(processors.ai, {
        heading: 'AI features',
        blocks: [
          {
            steps: [
              'Texts and designs made by AI can contain mistakes, or touch the rights of others. Check them before you publish.',
              'You can use the AI features up to the monthly limit of your plan.',
              'To create a response, your request and the content it concerns are sent to the company named in the [privacy policy](/privacy).',
            ],
          },
        ],
      }),
      {
        heading: 'External services',
        blocks: [
          'Extensions, and external services that you connect, are subject to the terms of their providers. We are not responsible for what they contain or how they work.',
        ],
      },
      {
        heading: 'What is not allowed',
        blocks: [
          'You may not:',
          {
            points: [
              'publish content that is illegal or offends public order and morals',
              'infringe the copyright, trademarks, likeness, privacy or other rights of others',
              'pose as another person or company, or obtain information or money by deception',
              'distribute harmful programs, gain unauthorized access, or put an excessive load on the Service',
              'get around the limits or charges of a plan by improper means',
              'resell the Service without our permission',
              'otherwise disrupt the Service or its use by others',
            ],
          },
        ],
      },
      {
        heading: 'Suspension',
        blocks: [
          {
            steps: [
              'If you break these terms, or if others or the Service are at risk of harm, we may take a site offline or suspend an account.',
              'Unless it is urgent, we tell you the reason first and give you the chance to put it right.',
            ],
          },
        ],
      },
      {
        heading: 'Changes to and end of the Service',
        blocks: [
          {
            steps: [
              'We may add, change or remove features. We announce the removal of a major feature at least 30 days in advance.',
              'If we end the Service, we announce it at least 90 days in advance, and you can export your data during that time. We refund fees paid for the period after the end.',
              'We may interrupt all or part of the Service for a time because of maintenance, failures, natural disasters and the like.',
            ],
          },
        ],
      },
      {
        heading: 'Warranty and liability',
        blocks: [
          {
            steps: [
              'We do not warrant that the Service is free of interruptions or errors, or that it suits a particular purpose of yours.',
              'If you suffer damage through our fault, we compensate direct and ordinary damage, up to the total of the fees you paid in the 12 months up to the month in which the damage occurred.',
              'This limit does not apply in cases of intent or gross negligence on our part.',
              'Where a law such as the Japanese Consumer Contract Act provides otherwise, that law applies.',
            ],
          },
        ],
      },
      {
        heading: 'Personal data',
        blocks: ['We handle personal data as described in the [privacy policy](/privacy).'],
      },
      {
        heading: 'Changes to these terms',
        blocks: [
          {
            steps: [
              'We may change these terms to follow changes in the law or in the Service.',
              'We tell you what changes, and from when, by e-mail or in the workspace. We announce changes to your disadvantage at least 30 days before they take effect.',
              'If you use the Service after a change has taken effect, you accept the change.',
            ],
          },
        ],
      },
      {
        heading: 'Other provisions',
        blocks: [
          {
            steps: [
              'You and we each confirm that we neither are, nor have dealings with, organized crime or similar antisocial forces. If one side breaks this, the other may end the contract at once.',
              'You may not transfer your position or rights under these terms to others without our consent.',
              'If a part of these terms is held invalid, the rest remains in force.',
              'Japanese law applies. The district court at the location of our head office has exclusive jurisdiction in the first instance.',
              'The Japanese text of these terms is binding. Other languages are translations for reference.',
            ],
          },
        ],
      },
      {
        heading: 'Contact',
        blocks: [`Send questions about these terms to ${email}.`],
      },
    ],
  }),

  ko: ({ seller, email, processors, days }) => ({
    lead: `이 약관은 ${seller}(이하 ‘당사’)가 제공하는 voxigon(이하 ‘서비스’)의 이용 조건을 정합니다.`,
    sections: [
      {
        heading: '적용',
        blocks: [
          {
            steps: [
              '계정을 만든 때, 또는 계정 없이 에디터를 쓰기 시작한 때에 이 약관에 동의한 것으로 봅니다.',
              '회사 등 단체를 위해 이용하는 분은 그 단체를 대표해 동의할 권한이 있는 것으로 봅니다.',
              '당사와 개별 계약을 맺은 경우, 이 약관과 다른 부분은 개별 계약이 우선합니다.',
            ],
          },
        ],
      },
      {
        heading: '계정',
        blocks: [
          {
            steps: [
              '정확한 정보를 등록하고, 바뀌면 고쳐 주세요.',
              '비밀번호와 2단계 인증은 고객이 책임지고 관리해 주세요. 고객의 계정으로 한 조작은 고객이 한 것으로 봅니다. 당사의 책임으로 부정하게 사용된 경우는 예외입니다.',
              '미성년자는 법정대리인의 동의를 받은 뒤 이용해 주세요.',
              '조직의 소유자는 그 조직에 초대한 멤버의 이용에 대해서도 책임을 집니다.',
            ],
          },
        ],
      },
      {
        heading: '요금과 결제',
        blocks: [
          {
            steps: [
              '유료 요금제의 요금과 내용은 [요금 페이지](/pricing)에 표시합니다.',
              '유료 요금제는 신청 절차가 끝난 때에 시작합니다. 월 결제는 1개월마다, 연 결제는 1년마다 해지할 때까지 자동으로 갱신합니다.',
              '요금은 첫 기간분을 신청할 때, 다음 기간분부터는 갱신일에 등록된 결제 수단으로 받습니다.',
              '기간 중에 위 요금제로 바꾸면 남은 기간의 차액을 그때 받습니다. 아래 요금제로는 결제한 기간이 끝난 뒤에 바뀝니다.',
              `결제를 확인하지 못한 채 ${days.grace}일이 지나면, 당사는 새로운 공개, ${processors.ai ? 'AI 이용, ' : ''}사이트와 멤버 추가를 멈출 수 있습니다.`,
              '요금을 바꿀 때는 30일 전까지 알립니다. 바뀐 요금은 그 뒤에 오는 갱신일부터 적용합니다.',
            ],
          },
        ],
      },
      {
        heading: '해지와 데이터 삭제',
        blocks: [
          {
            steps: [
              '유료 요금제는 ‘요금제·결제’ 화면에서 언제든지 해지를 예약할 수 있습니다. 계약은 결제한 기간이 끝날 때 종료합니다.',
              '이미 결제한 요금은 법령에 정함이 있는 경우와 당사의 책임으로 서비스를 이용하지 못한 경우를 제외하고 환불하지 않습니다.',
              `계약이 끝날 때 Free 요금제로 계속할지, 이용을 그만둘지 고를 수 있습니다. 그만두면 사이트 공개를 멈추고, 계약 종료 ${days.retention}일 뒤에 사이트와 소재를 삭제합니다. 필요한 데이터는 그 전에 내보내 주세요.`,
              '조직과 계정은 고객이 관리 화면에서 삭제할 수 있습니다.',
            ],
          },
        ],
      },
      {
        heading: '고객의 콘텐츠',
        blocks: [
          {
            steps: [
              '고객이 입력하거나 업로드한 글, 이미지, 3D 모델 등(이하 ‘콘텐츠’)의 권리는 고객에게 남습니다.',
              '당사는 서비스를 제공하고 유지하는 데 필요한 범위에서 콘텐츠를 복제, 변환, 전송합니다. 고객의 동의 없이 콘텐츠를 AI 학습에 쓰지 않습니다.',
              '고객은 콘텐츠를 쓰는 데 필요한 권리를 가지고 있으며, 콘텐츠가 제3자의 권리를 침해하지 않음을 보증합니다.',
              '서비스에 포함된 템플릿, 3D 오브젝트, 재질은 서비스로 만드는 사이트 안에서 상업적 용도를 포함해 쓸 수 있습니다. 그것만 따로 꺼내 배포하거나 판매할 수 없습니다. 서체에는 각각의 라이선스가 적용됩니다.',
            ],
          },
        ],
      },
      {
        heading: '공개하는 사이트',
        blocks: [
          {
            steps: [
              '공개하는 사이트의 내용과 방문자 응대는 고객의 책임입니다. 법령에 따라 필요한 표시도 고객이 준비해 주세요.',
              '고객의 사이트에서 모인 개인정보는 고객이 취급합니다. 당사는 고객의 위탁을 받아 서비스 제공에 필요한 범위에서 처리합니다.',
              '커스텀 도메인의 등록, 갱신, 설정은 고객의 비용과 책임으로 해 주세요.',
              'Free 요금제로 공개한 사이트에는 ‘Made with voxigon’ 표시가 붙습니다.',
            ],
          },
        ],
      },
      ...when(processors.ai, {
        heading: 'AI 기능',
        blocks: [
          {
            steps: [
              'AI가 만드는 글과 디자인에는 오류나 제3자의 권리에 닿는 내용이 들어갈 수 있습니다. 공개하기 전에 고객이 확인해 주세요.',
              'AI 기능은 요금제마다 정한 월 한도까지 쓸 수 있습니다.',
              'AI에 보낸 요청과 그 대상의 내용은 응답을 만들기 위해 [개인정보 처리방침](/privacy)에 적은 사업자에게 보냅니다.',
            ],
          },
        ],
      }),
      {
        heading: '외부 서비스',
        blocks: [
          '확장 기능과 고객이 연결한 외부 서비스에는 각 제공자의 조건이 적용됩니다. 당사는 외부 서비스의 내용과 동작에 대해 책임을 지지 않습니다.',
        ],
      },
      {
        heading: '금지 행위',
        blocks: [
          '다음 행위를 금지합니다.',
          {
            points: [
              '법령이나 공서양속에 어긋나는 내용을 공개하는 행위',
              '제3자의 저작권, 상표권, 초상권, 사생활 등을 침해하는 행위',
              '다른 사람이나 회사를 사칭하거나, 속여서 정보나 금전을 얻는 행위',
              '유해한 프로그램의 배포, 무단 접근, 서비스에 지나친 부하를 주는 행위',
              '요금제의 한도나 과금을 정상적이지 않은 방법으로 피하는 행위',
              '당사의 허락 없이 서비스를 제3자에게 재판매하는 행위',
              '그 밖에 서비스 운영이나 다른 고객의 이용을 방해하는 행위',
            ],
          },
        ],
      },
      {
        heading: '이용 정지',
        blocks: [
          {
            steps: [
              '고객이 이 약관을 어긴 때, 또는 제3자나 서비스에 피해가 갈 우려가 있는 때에는 당사가 사이트 공개나 계정 이용을 멈출 수 있습니다.',
              '급한 경우를 제외하고, 당사는 먼저 이유를 알리고 바로잡을 기회를 드립니다.',
            ],
          },
        ],
      },
      {
        heading: '서비스의 변경과 종료',
        blocks: [
          {
            steps: [
              '당사는 서비스의 기능을 추가, 변경, 폐지할 수 있습니다. 주요 기능을 없앨 때는 30일 전까지 알립니다.',
              '서비스를 종료할 때는 90일 전까지 알리고, 그동안 데이터를 내보낼 수 있게 합니다. 이미 낸 요금 가운데 종료 이후 기간분은 환불합니다.',
              '점검, 장애, 천재지변 등으로 서비스의 전부 또는 일부를 일시적으로 멈출 수 있습니다.',
            ],
          },
        ],
      },
      {
        heading: '보증과 책임',
        blocks: [
          {
            steps: [
              '당사는 서비스에 중단이나 오류가 없다는 것, 고객의 특정한 목적에 맞는다는 것을 보증하지 않습니다.',
              '당사의 책임으로 고객에게 손해가 생긴 경우, 당사는 직접적이고 통상적인 손해를 배상합니다. 그 금액은 손해가 생긴 달까지 12개월 동안 고객이 낸 요금의 합계를 한도로 합니다.',
              '당사에 고의나 중대한 과실이 있는 경우에는 앞 항의 한도를 적용하지 않습니다.',
              '일본 소비자계약법 등 이 약관과 달리 정한 법령이 적용되는 경우에는 그 법령을 따릅니다.',
            ],
          },
        ],
      },
      {
        heading: '개인정보',
        blocks: ['당사는 [개인정보 처리방침](/privacy)에 따라 개인정보를 다룹니다.'],
      },
      {
        heading: '약관의 변경',
        blocks: [
          {
            steps: [
              '당사는 법령의 개정이나 서비스의 변경에 맞춰 이 약관을 바꿀 수 있습니다.',
              '바꿀 때는 내용과 효력이 생기는 날을 이메일이나 관리 화면으로 알립니다. 고객에게 불리한 변경은 효력이 생기는 날의 30일 전까지 알립니다.',
              '변경의 효력이 생긴 뒤에도 서비스를 이용하면 변경에 동의한 것으로 봅니다.',
            ],
          },
        ],
      },
      {
        heading: '그 밖의 사항',
        blocks: [
          {
            steps: [
              '고객과 당사는 폭력단 등 반사회적 세력에 해당하지 않으며 관계도 맺지 않을 것을 약속합니다. 이를 어긴 때에는 상대방이 바로 계약을 끝낼 수 있습니다.',
              '고객은 당사의 동의 없이 이 약관에 따른 지위나 권리를 제3자에게 넘길 수 없습니다.',
              '이 약관의 일부가 무효가 되어도 나머지는 유효합니다.',
              '이 약관에는 일본법을 적용합니다. 당사 본점 소재지를 관할하는 지방재판소를 제1심의 전속적 합의 관할 법원으로 합니다.',
              '이 약관은 일본어를 정본으로 하며, 다른 언어의 글은 참고를 위한 번역입니다.',
            ],
          },
        ],
      },
      {
        heading: '문의',
        blocks: [`이 약관에 대한 문의는 ${email} 로 보내 주세요.`],
      },
    ],
  }),
};
