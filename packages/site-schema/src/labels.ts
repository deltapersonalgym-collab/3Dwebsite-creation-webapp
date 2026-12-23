import { PATH_LABELS, SECTION_LABELS, type Change } from './diff';
import type { Section } from './document';
import { oneLine } from './one-line';

/** 管理画面の言語（差分の説明・部品の名前に使う） */
export type LabelLocale = 'ja' | 'en' | 'ko';

const SECTION: Record<Exclude<LabelLocale, 'ja'>, Record<Section['type'], string>> = {
  en: {
    hero: 'Hero',
    text: 'Text',
    features: 'Features',
    specs: 'Specifications',
    gallery: 'Gallery',
    cases: 'Case studies',
    cta: 'Call to action',
    contact_form: 'Form',
    faq: 'FAQ',
    extension_block: 'Extension block',
  },
  ko: {
    hero: '메인 비주얼',
    text: '본문',
    features: '특징',
    specs: '사양',
    gallery: '갤러리',
    cases: '사례',
    cta: '행동 유도',
    contact_form: '폼',
    faq: '자주 묻는 질문',
    extension_block: '확장 블록',
  },
};

/** 変更箇所の名前（PATH_LABELS の英語・韓国語） */
const PATH: Record<Exclude<LabelLocale, 'ja'>, Record<string, string>> = {
  en: {
    'props.eyebrow': 'eyebrow',
    'props.heading': 'heading',
    'props.subheading': 'subheading',
    'props.body': 'body text',
    'props.items': 'items',
    'props.rows': 'rows',
    'props.images': 'images',
    'props.fields': 'form fields',
    'props.note': 'note',
    'props.primaryCta': 'main button',
    'props.secondaryCta': 'secondary button',
    'props.overlays': 'overlays',
    'props.primary': 'main button',
    'props.secondary': 'secondary button',
    'props.submitLabel': 'submit button label',
    'props.successMessage': 'message after sending',
    'props.media': 'image',
    factKeys: 'referenced business info',
    'layout.mobile.order': 'mobile order',
    'layout.mobile.hidden': 'mobile visibility',
    'layout.desktop.order': 'desktop order',
    'layout.desktop.hidden': 'desktop visibility',
    'layout.mobile': 'mobile layout',
    'layout.desktop': 'desktop layout',
    'colors.primary': 'primary color',
    'colors.secondary': 'secondary color',
    'colors.background': 'background color',
    'colors.surface': 'surface color',
    'colors.text': 'text color',
    'colors.mutedText': 'muted text color',
    'typography.headingFont': 'heading font',
    'typography.bodyFont': 'body font',
    'typography.baseSize': 'base font size',
    'typography.headingWeight': 'heading weight',
    'typography.headingScale': 'heading size',
    'typography.headingTracking': 'heading letter spacing',
    logo: 'logo',
    icon: 'site icon',
    radius: 'corner radius',
    spacing: 'spacing',
    'motion.rotateSpeed': 'rotation speed',
    'motion.scrollLinked': 'scroll linking',
    'model.asset': '3D model',
    'model.animation': 'animation',
    model: '3D model',
    'display.desktop': 'desktop placement',
    'display.mobile': 'mobile display',
    'background.color': 'background color',
    'background.transparent': 'transparent background',
    'lighting.intensity': 'brightness',
    'camera.fov': 'field of view',
    'camera.height': 'camera height',
    'mobile.quality': 'mobile quality',
    'mobile.disableMotion': 'stop motion on mobile',
    'mobile.distance': 'mobile camera distance',
    fallbackImage: 'fallback image',
    alt: 'alternative text',
    preset: 'scene type',
    steps: 'explainer steps',
    hotspots: 'hotspots',
    objects: 'objects',
    'model.transform': 'model position and rotation',
    'model.material': 'model finish',
    'camera.azimuth': 'camera direction',
    'camera.target': 'camera focus point',
    'camera.shift': 'position in the frame',
    'lighting.angle': 'light direction',
    'lighting.follow': 'light following the pointer',
    'stage.shadow': 'shadow',
    'stage.floor': 'floor',
    'stage.backdrop': 'backdrop',
    'stage.glow': 'backdrop light color',
    stage: 'stage',
    'display.height': 'height',
    'mobile.azimuth': 'mobile camera direction',
    'mobile.shift': 'mobile position in the frame',
    'style.padTop': 'top padding',
    'style.padBottom': 'bottom padding',
    'style.width': 'content width',
    'style.align': 'content position',
    'style.valign': 'vertical position',
    'style.textAlign': 'text alignment',
    'style.minHeight': 'height',
    'style.gap': 'gap',
    'style.columns': 'columns',
    'style.variant': 'arrangement',
    'style.headingScale': 'heading size',
    'style.background': 'background',
    'style.color': 'text color',
    'style.mobile': 'mobile layout',
    style: 'layout',
    'motion.autoRotate': 'auto-rotation',
    'camera.distance': 'camera distance',
    'lighting.preset': 'lighting',
    name: 'site name',
    locale: 'default language',
    languages: 'additional languages',
    timezone: 'time zone',
    currency: 'currency',
    title: 'title',
    slug: 'URL',
    description: 'description',
  },
  ko: {
    'props.eyebrow': '상단 소제목',
    'props.heading': '제목',
    'props.subheading': '부제목',
    'props.body': '본문',
    'props.items': '항목',
    'props.rows': '행',
    'props.images': '이미지',
    'props.fields': '입력 항목',
    'props.note': '주석',
    'props.primaryCta': '메인 버튼',
    'props.secondaryCta': '보조 버튼',
    'props.overlays': '겹침 요소',
    'props.primary': '메인 버튼',
    'props.secondary': '보조 버튼',
    'props.submitLabel': '전송 버튼 문구',
    'props.successMessage': '전송 후 메시지',
    'props.media': '이미지',
    factKeys: '참조하는 사업 정보',
    'layout.mobile.order': '모바일 순서',
    'layout.mobile.hidden': '모바일 표시',
    'layout.desktop.order': 'PC 순서',
    'layout.desktop.hidden': 'PC 표시',
    'layout.mobile': '모바일 레이아웃',
    'layout.desktop': 'PC 레이아웃',
    'colors.primary': '주 색상',
    'colors.secondary': '보조 색상',
    'colors.background': '배경색',
    'colors.surface': '면 색상',
    'colors.text': '글자색',
    'colors.mutedText': '보조 글자색',
    'typography.headingFont': '제목 글꼴',
    'typography.bodyFont': '본문 글꼴',
    'typography.baseSize': '기본 글자 크기',
    'typography.headingWeight': '제목 굵기',
    'typography.headingScale': '제목 크기',
    'typography.headingTracking': '제목 자간',
    logo: '로고',
    icon: '사이트 아이콘',
    radius: '모서리 둥글기',
    spacing: '여백',
    'motion.rotateSpeed': '회전 속도',
    'motion.scrollLinked': '스크롤 연동',
    'model.asset': '3D 모델',
    'model.animation': '애니메이션',
    model: '3D 모델',
    'display.desktop': 'PC 배치',
    'display.mobile': '모바일 표시',
    'background.color': '배경색',
    'background.transparent': '배경 투명',
    'lighting.intensity': '밝기',
    'camera.fov': '화각',
    'camera.height': '카메라 높이',
    'mobile.quality': '모바일 화질',
    'mobile.disableMotion': '모바일에서 움직임 정지',
    'mobile.distance': '모바일 카메라 거리',
    fallbackImage: '대체 이미지',
    alt: '대체 텍스트',
    preset: '연출 종류',
    steps: '해설 단계',
    hotspots: '주목 포인트',
    objects: '오브젝트',
    'model.transform': '모델 위치와 방향',
    'model.material': '모델 질감',
    'camera.azimuth': '카메라 방향',
    'camera.target': '카메라 초점',
    'camera.shift': '화면 안 위치',
    'lighting.angle': '조명 방향',
    'lighting.follow': '조명의 커서 따라가기',
    'stage.shadow': '그림자',
    'stage.floor': '바닥',
    'stage.backdrop': '배경 표현',
    'stage.glow': '배경 조명 색',
    stage: '무대',
    'display.height': '높이',
    'mobile.azimuth': '모바일 카메라 방향',
    'mobile.shift': '모바일 화면 안 위치',
    'style.padTop': '위쪽 여백',
    'style.padBottom': '아래쪽 여백',
    'style.width': '내용 너비',
    'style.align': '내용 위치',
    'style.valign': '세로 위치',
    'style.textAlign': '글자 정렬',
    'style.minHeight': '높이',
    'style.gap': '간격',
    'style.columns': '열 수',
    'style.variant': '배치 방식',
    'style.headingScale': '제목 크기',
    'style.background': '배경',
    'style.color': '글자색',
    'style.mobile': '모바일 레이아웃',
    style: '레이아웃',
    'motion.autoRotate': '자동 회전',
    'camera.distance': '카메라 거리',
    'lighting.preset': '조명',
    name: '사이트 이름',
    locale: '기본 언어',
    languages: '추가 언어',
    timezone: '시간대',
    currency: '통화',
    title: '제목',
    slug: 'URL',
    description: '설명',
  },
};

export function sectionTypeLabel(type: Section['type'], locale: LabelLocale): string {
  return locale === 'ja' ? SECTION_LABELS[type] : SECTION[locale][type];
}

/** 部品の名前（種類＋見出し）。例：メインビジュアル「ひかりを、かたちに。」／Hero “…” */
export function sectionLabelIn(
  s: { type: Section['type']; heading?: string } | Pick<Section, 'type' | 'props'>,
  locale: LabelLocale,
): string {
  const heading =
    'heading' in s ? s.heading : (s as { props: { heading?: string } }).props?.heading;
  const type = sectionTypeLabel(s.type, locale);
  if (!heading) return type;
  const words = oneLine(heading);
  return locale === 'ja' ? `${type}「${words}」` : `${type} “${words}”`;
}

export function pathLabelIn(path: string, locale: LabelLocale): string {
  const table = locale === 'ja' ? PATH_LABELS : PATH[locale];
  for (let p = path; p; p = p.includes('.') ? p.slice(0, p.lastIndexOf('.')) : '') {
    if (table[p]) return table[p]!;
  }
  return path.replace(/^props\./, '');
}

const q = (s: string | undefined, locale: LabelLocale) =>
  locale === 'ja' ? `「${s ?? ''}」` : `“${s ?? ''}”`;

/**
 * 差分の説明を管理画面の言語で作る。日本語はサーバーの説明（label）のまま。
 * 古い記録（pageTitle などがない）は label を返す。
 */
export function changeLabel(c: Change, locale: LabelLocale): string {
  if (locale === 'ja') return c.label;
  const LANG = {
    en: { ja: 'Japanese', en: 'English', ko: 'Korean' },
    ko: { ja: '일본어', en: '영어', ko: '한국어' },
  } as const;
  if (c.scope === 'translation') {
    const name = LANG[locale][(c.lang ?? 'en') as 'ja'] ?? c.lang;
    return locale === 'en'
      ? `Changed the ${name} translation (${c.count} ${c.count === 1 ? 'item' : 'items'})`
      : `${name} 번역 변경(${c.count}개 항목)`;
  }
  if (c.scope === 'glossary') return locale === 'en' ? 'Changed the glossary' : '용어 설정 변경';
  if (c.scope !== 'meta' && c.scope !== 'theme' && c.scope !== 'navigation' && !c.pageTitle)
    return c.label;
  const en = locale === 'en';
  const path = c.path ? pathLabelIn(c.path, locale) : '';
  const sec = c.section ? sectionLabelIn(c.section, locale) : '';
  const page = q(c.pageTitle, locale);
  switch (c.scope) {
    case 'meta':
      // This one says by itself whose name it is
      if (c.path === 'name') return en ? `Changed the ${path}` : `${path} 변경`;
      return en ? `Changed the site ${path}` : `사이트 설정의 ${path} 변경`;
    case 'theme':
      return en ? `Changed the design ${path}` : `디자인의 ${path} 변경`;
    case 'navigation':
      return en ? 'Changed the navigation' : '내비게이션 변경';
    case 'page':
      if (c.kind === 'removed') return en ? `Deleted page ${page}` : `페이지 ${page} 삭제`;
      if (c.kind === 'added') return en ? `Added page ${page}` : `페이지 ${page} 추가`;
      if (c.kind === 'moved')
        return en
          ? `Moved page ${page} to position ${c.position}`
          : `페이지 ${page}을(를) ${c.position}번째로 이동`;
      return en ? `Changed the ${path} of page ${page}` : `페이지 ${page}의 ${path} 변경`;
    case 'scene':
      if (c.kind === 'added') return en ? `Added a 3D scene to ${page}` : `${page}에 3D 연출 추가`;
      if (c.kind === 'removed')
        return en ? `Removed the 3D scene from ${page}` : `${page}의 3D 연출 삭제`;
      return en ? `Changed the 3D scene ${path} on ${page}` : `${page} 3D 연출의 ${path} 변경`;
    case 'section':
      if (c.kind === 'removed')
        return en ? `Removed ${sec} from ${page}` : `${page}에서 ${sec} 삭제`;
      if (c.kind === 'added')
        return en
          ? `Added ${sec} to ${page} (position ${c.position})`
          : `${page}에 ${sec} 추가(${c.position}번째)`;
      if (c.kind === 'moved')
        return en
          ? `Moved ${sec} to position ${c.position}`
          : `${sec}을(를) ${c.position}번째로 이동`;
      return en ? `Changed the ${path} of ${sec}` : `${sec}의 ${path} 변경`;
  }
}
