import type { SiteLang } from '@mirai/site-schema';

/**
 * 公開サイトの決まった文言（顧客のサイトの言語で出す。管理画面の表示言語とは別）。
 * 公開版の実行ファイルにも入るため、ここには公開ページに出る文言だけを置く。
 */
export interface SiteStrings {
  skip: string;
  siteNav: string;
  langNav: string;
  openMenu: string;
  closeMenu: string;
  illustrative: string;
  select: string;
  required: string;
  previewNoSubmit: string;
  formUnavailable: string;
  honeypot: string;
  extensionPreview: (name: string) => string;
  copyright: (name: string) => string;
  scene: SceneStrings;
}
export interface SceneStrings {
  /** Name of a scene that has no description of its own. */
  scene: string;
  badge: string;
  hotspots: string;
  /** Starts the 3D on devices that show its picture until then. */
  start: string;
  /** The same button after the 3D has failed. */
  again: string;
  /** Only a screen reader says these. */
  loading: string;
  failed: string;
  shown: string;
  pause: string;
  resume: string;
  prev: string;
  next: string;
  hintSteps: string;
  hintRotate: string;
  modelErrorPoster: string;
  modelErrorShape: string;
}

export const SITE_STRINGS: Record<SiteLang, SiteStrings> = {
  ja: {
    skip: '本文へ移動',
    siteNav: 'サイト内',
    langNav: '言語',
    openMenu: 'メニューを開く',
    closeMenu: 'メニューを閉じる',
    illustrative: '※画像はイメージです',
    select: '選択してください',
    required: '（必須）',
    previewNoSubmit: 'プレビューでは送信されません',
    formUnavailable:
      '現在、このフォームからは送信できません。お手数ですが、ほかの方法でお問い合わせください。',
    honeypot: 'この欄は空のままにしてください',
    extensionPreview: (name) =>
      `拡張のブロック「${name}」：公開ページでは拡張の表示になります。拡張が使えないとき（未導入・無効・停止・読み込めない）は次の内容を表示します。`,
    copyright: (name) => `© ${name}`,
    scene: {
      scene: '3D表示',
      badge: 'イメージ',
      hotspots: '注目点',
      start: '3Dで表示',
      again: 'もう一度3Dで表示',
      loading: '3Dを読み込んでいます。',
      failed: '3Dを表示できませんでした。',
      shown: '3Dを表示しています。',
      pause: '動きを止める',
      resume: '動きを再開',
      prev: '前へ',
      next: '次へ',
      hintSteps: '左右の矢印キーで解説の段階を切り替えられます',
      hintRotate: '矢印キーまたはドラッグで向きを変えられます',
      modelErrorPoster: '3Dモデルを読み込めませんでした。代替画像を表示しています。',
      modelErrorShape: '3Dモデルを読み込めませんでした。仮の形を表示しています。',
    },
  },
  en: {
    skip: 'Skip to content',
    siteNav: 'Site',
    langNav: 'Language',
    openMenu: 'Open menu',
    closeMenu: 'Close menu',
    illustrative: '*Image for illustration purposes',
    select: 'Please select',
    required: ' (required)',
    previewNoSubmit: 'Forms are not sent from the preview',
    formUnavailable:
      'This form is not accepting submissions right now. Please contact us another way.',
    honeypot: 'Leave this field empty',
    extensionPreview: (name) =>
      `Extension block “${name}”: the published page shows the extension. When the extension is unavailable (not installed, disabled, suspended or failed to load), the content below is shown.`,
    copyright: (name) => `© ${name}`,
    scene: {
      scene: '3D view',
      badge: 'Illustration',
      hotspots: 'Points of interest',
      start: 'Show in 3D',
      again: 'Show in 3D again',
      loading: 'Loading the 3D.',
      failed: 'The 3D could not be shown.',
      shown: 'The 3D is shown.',
      pause: 'Pause motion',
      resume: 'Resume motion',
      prev: 'Previous',
      next: 'Next',
      hintSteps: 'Use the left and right arrow keys to move between steps',
      hintRotate: 'Use the arrow keys or drag to turn the view',
      modelErrorPoster: 'The 3D model could not be loaded. Showing the fallback image.',
      modelErrorShape: 'The 3D model could not be loaded. Showing a placeholder shape.',
    },
  },
  ko: {
    skip: '본문으로 이동',
    siteNav: '사이트 메뉴',
    langNav: '언어',
    openMenu: '메뉴 열기',
    closeMenu: '메뉴 닫기',
    illustrative: '※이미지는 연출된 예시입니다',
    select: '선택해 주세요',
    required: '(필수)',
    previewNoSubmit: '미리보기에서는 전송되지 않습니다',
    formUnavailable:
      '현재 이 양식으로는 보낼 수 없습니다. 번거로우시겠지만 다른 방법으로 문의해 주세요.',
    honeypot: '이 칸은 비워 두세요',
    extensionPreview: (name) =>
      `확장 블록 “${name}”: 공개 페이지에서는 확장이 표시됩니다. 확장을 사용할 수 없을 때(미설치·사용 안 함·중지·불러오기 실패)는 아래 내용을 표시합니다.`,
    copyright: (name) => `© ${name}`,
    scene: {
      scene: '3D 보기',
      badge: '예시 이미지',
      hotspots: '주목 포인트',
      start: '3D로 보기',
      again: '3D로 다시 보기',
      loading: '3D를 불러오고 있습니다.',
      failed: '3D를 표시하지 못했습니다.',
      shown: '3D를 표시하고 있습니다.',
      pause: '움직임 멈추기',
      resume: '움직임 다시 시작',
      prev: '이전',
      next: '다음',
      hintSteps: '좌우 화살표 키로 해설 단계를 바꿀 수 있습니다',
      hintRotate: '화살표 키나 드래그로 방향을 바꿀 수 있습니다',
      modelErrorPoster: '3D 모델을 불러오지 못했습니다. 대체 이미지를 표시합니다.',
      modelErrorShape: '3D 모델을 불러오지 못했습니다. 임시 모양을 표시합니다.',
    },
  },
};

/** 言語の選択肢の名前（その言語自身の表記） */
export const LANG_NAMES: Record<SiteLang, string> = { ja: '日本語', en: 'English', ko: '한국어' };
