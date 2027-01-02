/**
 * 模擬の翻訳（開発・試験用）。決まった文だけを訳し、知らない文は訳さない（訳のない項目として残す）。
 * 実推論の翻訳の品質の証跡にはしない。訳は架空の照明メーカーの試験サイトの文。
 */
export const SIM_TRANSLATIONS: Record<string, { en: string; ko: string }> = {
  ヒカリ照明: { en: 'Hikari Lighting', ko: '히카리 조명' },
  トップ: { en: 'Home', ko: '홈' },
  ホーム: { en: 'Home', ko: '홈' },
  製品紹介: { en: 'Products', ko: '제품 소개' },
  資料請求: { en: 'Request a brochure', ko: '자료 요청' },
  '店舗・オフィス向けのLED照明メーカー「ヒカリ照明」です': {
    en: 'Hikari Lighting makes LED lighting for shops and offices.',
    ko: '히카리 조명은 매장과 사무실을 위한 LED 조명을 만듭니다.',
  },
  '店舗・オフィス向け': { en: 'For shops and offices', ko: '매장·사무실용' },
  資料を請求する: { en: 'Request a brochure', ko: '자료 요청하기' },
  製品紹介を見る: { en: 'See products', ko: '제품 보기' },
  ヒカリ照明が選ばれる理由: { en: 'Why Hikari Lighting', ko: '히카리 조명을 선택하는 이유' },
  特長: { en: 'Features', ko: '특징' },
  使いやすさ: { en: 'Ease of use', ko: '사용 편의성' },
  '主力製品のリングライト R1（直径45cm、調光・調色対応）を紹介し、設備担当者からの資料請求につなげたい':
    {
      en: 'Our flagship Ring Light R1 (45cm in diameter, dimmable and color-adjustable).',
      ko: '주력 제품 링라이트 R1(지름 45cm, 밝기·색온도 조절 지원).',
    },
  導入後のサポート: { en: 'Support after installation', ko: '도입 후 지원' },
  '内容はお問い合わせ時にご案内します。': {
    en: 'We will explain the details when you contact us.',
    ko: '자세한 내용은 문의 시 안내해 드립니다.',
  },
  まずはお気軽にご相談ください: { en: 'Talk to us first', ko: '먼저 편하게 상담해 보세요' },
  ヒカリ照明の3D表示: { en: '3D view of Hikari Lighting', ko: '히카리 조명 3D 보기' },
  よくある質問: { en: 'Frequently asked questions', ko: '자주 묻는 질문' },
  '導入までの流れを教えてください。': {
    en: 'What are the steps to get started?',
    ko: '도입까지의 과정을 알려 주세요.',
  },
  'お問い合わせいただいた後、担当者がご要望を伺い、内容に合わせてご案内します。': {
    en: 'After you contact us, our team will listen to your needs and guide you accordingly.',
    ko: '문의해 주시면 담당자가 요청 사항을 듣고 내용에 맞게 안내해 드립니다.',
  },
  '資料はありますか？': { en: 'Do you have brochures?', ko: '자료가 있나요?' },
  '資料請求フォームからご依頼ください。': {
    en: 'Please use the brochure request form.',
    ko: '자료 요청 양식으로 요청해 주세요.',
  },
  '必要事項をご入力ください。': {
    en: 'Please fill in the required fields.',
    ko: '필요한 항목을 입력해 주세요.',
  },
  お名前: { en: 'Name', ko: '이름' },
  会社名: { en: 'Company', ko: '회사명' },
  メールアドレス: { en: 'Email', ko: '이메일' },
  'ご質問・ご要望（任意）': {
    en: 'Questions or requests (optional)',
    ko: '질문·요청 사항(선택)',
  },
  '資料請求を受け付けました。担当者よりご連絡します。': {
    en: 'We have received your request. Our team will contact you.',
    ko: '자료 요청을 접수했습니다. 담당자가 연락드리겠습니다.',
  },
  'ヒカリ照明 製品サイト': { en: 'Hikari Lighting product site', ko: '히카리 조명 제품 사이트' },
};
