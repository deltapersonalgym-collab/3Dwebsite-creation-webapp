import { defineMessages } from './define';

export const nav = defineMessages({
  ja: {
    workspace: '制作',
    admin: '組織の管理',
    sites: 'サイト',
    assets: '素材',
    reviews: '承認待ち',
    reviewsCount: '承認待ち（{count}）',
    members: 'メンバー',
    audit: '監査履歴',
    settings: '組織の設定',
    billing: '契約・請求',
    support: '問い合わせ',
    developers: '拡張の開発',
    org: '組織',
    switchOrg: '組織を切り替える',
    mainMenu: '管理メニュー',
    adminMenu: '組織の管理メニュー',
    userMenu: '{name} のメニュー',
    openMenu: 'メニューを開く',
    deletionBanner:
      'この組織は{at}に削除されます。それまで管理画面は閲覧のみで、公開サイトは停止中です。所有者は組織の設定から取り消せます。',
    deletionLink: '組織の設定を開く',
    pastDue:
      'お支払いを確認できませんでした。{date}までに支払い方法を更新してください。期限を過ぎると公開・AI・追加を止めます。',
    restricted:
      'お支払いが確認できないため、公開・AI・追加を止めています（公開中のサイトの表示と編集は続けられます）。',
    endedPurged: '契約が終了し、保持期間を過ぎたためサイト・素材を削除しました。',
    ended:
      '契約が終了しました。公開サイトは停止中で、管理画面は閲覧のみです。{date}にサイト・素材を削除します。',
    billingLink: '契約・請求を開く',
  },
  en: {
    workspace: 'Create',
    admin: 'Organization',
    sites: 'Sites',
    assets: 'Assets',
    reviews: 'Approvals',
    reviewsCount: 'Approvals ({count})',
    members: 'Members',
    audit: 'Audit log',
    settings: 'Settings',
    billing: 'Plan & billing',
    support: 'Support',
    developers: 'Extension development',
    org: 'Organization',
    switchOrg: 'Switch organization',
    mainMenu: 'Main menu',
    adminMenu: 'Organization menu',
    userMenu: 'Menu for {name}',
    openMenu: 'Open menu',
    deletionBanner:
      'This organization will be deleted on {at}. Until then the dashboard is read-only and published sites are offline. Owners can cancel the deletion in Settings.',
    deletionLink: 'Open settings',
    pastDue:
      'We could not confirm your payment. Please update your payment method by {date}. After that, publishing, AI and adding new items will be paused.',
    restricted:
      'Publishing, AI and adding new items are paused because payment could not be confirmed. Published sites stay online and you can keep editing.',
    endedPurged:
      'Your plan ended and the retention period has passed, so sites and assets were deleted.',
    ended:
      'Your plan has ended. Published sites are offline and the dashboard is read-only. Sites and assets will be deleted on {date}.',
    billingLink: 'Open plan & billing',
  },
  ko: {
    workspace: '제작',
    admin: '조직 관리',
    sites: '사이트',
    assets: '소재',
    reviews: '승인 대기',
    reviewsCount: '승인 대기({count})',
    members: '멤버',
    audit: '감사 기록',
    settings: '조직 설정',
    billing: '요금제·결제',
    support: '문의',
    developers: '확장 개발',
    org: '조직',
    switchOrg: '조직 전환',
    mainMenu: '관리 메뉴',
    adminMenu: '조직 관리 메뉴',
    userMenu: '{name} 메뉴',
    openMenu: '메뉴 열기',
    deletionBanner:
      '이 조직은 {at}에 삭제됩니다. 그때까지 관리 화면은 보기만 가능하며 공개 사이트는 중지됩니다. 소유자는 조직 설정에서 취소할 수 있습니다.',
    deletionLink: '조직 설정 열기',
    pastDue:
      '결제를 확인하지 못했습니다. {date}까지 결제 수단을 업데이트해 주세요. 기한이 지나면 공개·AI·추가 기능이 중지됩니다.',
    restricted:
      '결제를 확인할 수 없어 공개·AI·추가 기능을 중지했습니다(공개 중인 사이트 표시와 편집은 계속할 수 있습니다).',
    endedPurged: '계약이 종료되고 보관 기간이 지나 사이트와 소재를 삭제했습니다.',
    ended:
      '계약이 종료되었습니다. 공개 사이트는 중지되었고 관리 화면은 보기만 가능합니다. {date}에 사이트와 소재를 삭제합니다.',
    billingLink: '요금제·결제 열기',
  },
});
