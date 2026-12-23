import type { UiLocale } from '../locales';
import type { MessageKey } from '../t';

/**
 * What these texts say where the product has no AI (`AI_DRIVER=none`). All other texts that speak of AI belong to
 * things that are only shown with it. without-ai.test.ts keeps this complete.
 */
export const WITHOUT_AI = {
  'nav.pastDue': {
    ja: 'お支払いを確認できませんでした。{date}までに支払い方法を更新してください。期限を過ぎると公開・追加を止めます。',
    en: 'We could not confirm your payment. Please update your payment method by {date}. After that, publishing and adding new items will be paused.',
    ko: '결제를 확인하지 못했습니다. {date}까지 결제 수단을 업데이트해 주세요. 기한이 지나면 공개·추가 기능이 중지됩니다.',
  },
  'nav.restricted': {
    ja: 'お支払いが確認できないため、公開・追加を止めています（公開中のサイトの表示と編集は続けられます）。',
    en: 'Publishing and adding new items are paused because payment could not be confirmed. Published sites stay online and you can keep editing.',
    ko: '결제를 확인할 수 없어 공개·추가 기능을 중지했습니다(공개 중인 사이트 표시와 편집은 계속할 수 있습니다).',
  },
  'errors.payment_required': {
    ja: 'お支払いを確認できないため、公開・追加を止めています。「契約・請求」で支払い方法を更新してください',
    en: 'We could not confirm your payment, so publishing and additions are paused. Update the payment method in “Plan & billing”.',
    ko: '결제를 확인하지 못해 공개·추가를 중지했습니다. “요금제·결제”에서 결제 수단을 업데이트하세요.',
  },
  // Drafts can come from another place than the AI here, such as an earlier time with it
  'studio.lang.state.draft': { ja: '未確認の訳', en: 'Not reviewed', ko: '미확인 번역' },
  'panels.languages.draft': {
    ja: '未確認の訳{count}件',
    en: 'Not reviewed {count}',
    ko: '미확인 번역 {count}',
  },
  'org.billing.usage.note': {
    ja: '上限に達すると、その項目を追加できません。すでにあるサイトの表示・編集は続けられます。',
    en: 'When a limit is reached, you cannot add more of that item. Existing sites stay online and you can keep editing them.',
    ko: '한도에 도달하면 해당 항목을 추가할 수 없습니다. 기존 사이트의 표시와 편집은 계속할 수 있습니다.',
  },
  'org.billing.explain.pastDue': {
    ja: 'お支払いを確認できませんでした。{date}までに支払い方法を更新してください。更新すると、最新の請求を新しい支払い方法ですぐに支払います。期限を過ぎると、公開・追加を止めます（公開中のサイトはそのまま表示されます）。',
    en: 'We could not confirm your payment. Please update your payment method by {date}: the latest invoice is then charged to it right away. After that date, publishing and adding new items will be paused (published sites stay online).',
    ko: '결제를 확인하지 못했습니다. {date}까지 결제 수단을 업데이트해 주세요. 업데이트하면 최신 청구 금액이 새 결제 수단으로 바로 결제됩니다. 기한이 지나면 공개·추가 기능이 중지됩니다(공개 중인 사이트는 그대로 표시됩니다).',
  },
  'org.billing.explain.restricted': {
    ja: 'お支払いが確認できないため、公開と、サイトやメンバーの追加を止めています。公開中のサイトの表示と編集は続けられます。支払い方法を更新すると、最新の請求を新しい支払い方法で支払い、確認でき次第すぐに元に戻ります。',
    en: 'Publishing and adding sites or members are paused because payment could not be confirmed. Published sites stay online and you can keep editing. When you update your payment method, the latest invoice is charged to it, and everything is restored as soon as the payment goes through.',
    ko: '결제를 확인할 수 없어 공개와 사이트·멤버 추가를 중지했습니다. 공개 중인 사이트의 표시와 편집은 계속할 수 있습니다. 결제 수단을 업데이트하면 최신 청구 금액이 새 결제 수단으로 결제되고, 결제가 확인되면 바로 원래대로 돌아갑니다.',
  },
  'org.billing.paymentNote': {
    ja: 'お支払いはクレジットカードで、決済サービスの画面で行います。カード番号はこのサービスに保存しません。お支払いができなかったときは{grace}日の猶予の後、公開・追加を止めます。',
    en: 'You pay by credit card on the page of the payment service. Card numbers are not stored in this service. If a payment fails, publishing and adding new items are paused after a {grace}-day grace period.',
    ko: '결제는 신용카드로 결제 서비스 화면에서 진행합니다. 카드 번호는 이 서비스에 저장하지 않습니다. 결제가 되지 않은 경우 {grace}일의 유예 기간 후 공개·추가 기능을 중지합니다.',
  },
  'org.billing.invoicesRestricted': {
    ja: '請求書（一覧・金額・ダウンロード）は所有者・管理者だけが見られます。',
    en: 'Only owners and admins can see invoices (list, amounts and downloads).',
    ko: '청구서(목록·금액·다운로드)는 소유자와 관리자만 볼 수 있습니다.',
  },
  'content.facts.lead': {
    ja: '会社・製品・連絡先などの事実を、出典と一緒に登録します。未確認の価格と実績は、公開ページに使いません。',
    en: 'Keep the facts about your company, products and contacts here, each with its source. Unverified prices and track records are never used on published pages.',
    ko: '회사, 제품, 연락처 등의 사실을 출처와 함께 등록합니다. 확인되지 않은 가격과 실적은 공개 페이지에 사용하지 않습니다.',
  },
} satisfies Partial<Record<MessageKey, Record<UiLocale, string>>>;
