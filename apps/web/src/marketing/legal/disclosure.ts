import type { LegalDocument } from './text';

/** What the Japanese Act on Specified Commercial Transactions asks of a shop on the web. */
export const DISCLOSURE: LegalDocument = {
  ja: ({ seller, representative, address, phone, email }) => ({
    sections: [
      {
        blocks: [
          {
            rows: [
              ['販売業者', seller],
              ['代表者', representative],
              ['所在地', address],
              ['電話番号', phone],
              ['メールアドレス', email],
              [
                '販売価格',
                '各プランの料金は、[料金のページ](/pricing)に税込みで表示します。Enterpriseは、個別に見積もります。',
              ],
              [
                '料金のほかに必要な費用',
                'インターネットの通信料。独自ドメインを使う場合は、その取得と更新の費用。',
              ],
              ['支払い方法', 'クレジットカード。Enterpriseは、個別に決めます。'],
              ['支払いの時期', '申し込みの時に最初の期間の分を、その後は更新日ごとに支払います。'],
              ['提供の時期', '支払いの手続きが終わると、すぐに利用できます。'],
              [
                '契約の期間',
                '月払いは1か月、年払いは1年です。解約するまで、同じ期間で自動で更新します。',
              ],
              [
                '解約',
                '「契約・請求」の画面から、いつでも解約を予約できます。支払い済みの期間の終わりに契約が終了し、次の更新の請求はありません。',
              ],
              [
                '返金',
                'サービスの性質上、申し込みの後の取り消しと返金はできません。法令に定めがある場合と、当社の責任で利用できなかった場合を除きます。',
              ],
              [
                '必要な環境',
                '最新版のGoogle Chrome、Microsoft Edge、Safari、Firefox。編集には、WebGL 2に対応した端末が必要です。',
              ],
            ],
          },
        ],
      },
    ],
  }),
  en: ({ seller, representative, address, phone, email }) => ({
    sections: [
      {
        blocks: [
          {
            rows: [
              ['Seller', seller],
              ['Representative', representative],
              ['Address', address],
              ['Phone', phone],
              ['E-mail', email],
              [
                'Price',
                'The [pricing page](/pricing) shows the price of each plan, tax included. Enterprise is quoted individually.',
              ],
              [
                'Other costs',
                'Your internet connection. If you use your own domain, its registration and renewal.',
              ],
              ['Payment method', 'Credit card. For Enterprise, by agreement.'],
              [
                'When you pay',
                'The first period when you order, then each following period on its renewal date.',
              ],
              ['When it starts', 'You can use the plan as soon as the payment is complete.'],
              [
                'Contract period',
                'One month with monthly payment, one year with yearly payment. It renews for the same period until you cancel.',
              ],
              [
                'Cancellation',
                'You can cancel at any time under “Plan & billing”. The contract ends when the paid period ends, and you are not charged again.',
              ],
              [
                'Refunds',
                'Because of the nature of the service, orders cannot be withdrawn or refunded, except where the law requires it or where you could not use it through our fault.',
              ],
              [
                'Requirements',
                'A current version of Google Chrome, Microsoft Edge, Safari or Firefox. Editing needs a device with WebGL 2.',
              ],
            ],
          },
        ],
      },
    ],
  }),
  ko: ({ seller, representative, address, phone, email }) => ({
    sections: [
      {
        blocks: [
          {
            rows: [
              ['판매 사업자', seller],
              ['대표자', representative],
              ['주소', address],
              ['전화번호', phone],
              ['이메일', email],
              [
                '판매 가격',
                '각 요금제의 요금은 [요금 페이지](/pricing)에 세금을 포함해 표시합니다. Enterprise는 개별 견적으로 안내합니다.',
              ],
              [
                '요금 외에 드는 비용',
                '인터넷 통신료. 커스텀 도메인을 쓰는 경우에는 그 등록과 갱신 비용.',
              ],
              ['결제 수단', '신용카드. Enterprise는 개별로 정합니다.'],
              ['결제 시기', '신청할 때 첫 기간분을, 그 뒤로는 갱신일마다 결제합니다.'],
              ['제공 시기', '결제 절차가 끝나면 바로 이용할 수 있습니다.'],
              [
                '계약 기간',
                '월 결제는 1개월, 연 결제는 1년입니다. 해지할 때까지 같은 기간으로 자동 갱신합니다.',
              ],
              [
                '해지',
                '‘요금제·결제’ 화면에서 언제든지 해지를 예약할 수 있습니다. 결제한 기간이 끝날 때 계약이 종료되며, 다음 갱신 요금은 청구하지 않습니다.',
              ],
              [
                '환불',
                '서비스의 성격상 신청한 뒤에는 취소와 환불을 할 수 없습니다. 법령에 정함이 있는 경우와 당사의 책임으로 이용하지 못한 경우는 예외입니다.',
              ],
              [
                '필요한 환경',
                '최신 버전의 Google Chrome, Microsoft Edge, Safari, Firefox. 편집하려면 WebGL 2를 지원하는 기기가 필요합니다.',
              ],
            ],
          },
        ],
      },
    ],
  }),
};
