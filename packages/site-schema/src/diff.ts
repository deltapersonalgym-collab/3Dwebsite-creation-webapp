import type { Page, Section, SiteDocument } from './document';
import { oneLine } from './one-line';
import { deepEqual, isPlainObject } from './paths';

export type ChangeKind = 'added' | 'removed' | 'modified' | 'moved';

export interface Change {
  kind: ChangeKind;
  scope:
    | 'meta'
    | 'theme'
    | 'navigation'
    | 'page'
    | 'section'
    | 'scene'
    | 'translation'
    | 'glossary';
  /** 訳の変更（scope=translation）の言語と項目数 */
  lang?: string;
  count?: number;
  pageId?: string;
  sectionId?: string;
  /** 変更されたプロパティのパス（modified のとき） */
  path?: string;
  before?: unknown;
  after?: unknown;
  /** 日本語の説明（差分表示用）。英語・韓国語は changeLabel() で下の項目から作る */
  label: string;
  /** 説明を言語ごとに作るための情報（2026-12 以降の差分に付く。古い記録にはない） */
  pageTitle?: string;
  section?: { type: Section['type']; heading?: string };
  /** 追加・移動の後の位置（1始まり） */
  position?: number;
}

export const SECTION_LABELS: Record<Section['type'], string> = {
  hero: 'メインビジュアル',
  text: '本文',
  features: '特長',
  specs: '仕様',
  gallery: 'ギャラリー',
  cases: '事例',
  cta: '行動の呼びかけ',
  contact_form: 'フォーム',
  faq: 'よくある質問',
  extension_block: '拡張のブロック',
};

export const PATH_LABELS: Record<string, string> = {
  'props.eyebrow': '上部の小見出し',
  'props.heading': '見出し',
  'props.subheading': 'サブ見出し',
  'props.body': '本文',
  'props.items': '項目',
  'props.rows': '行',
  'props.images': '画像',
  'props.fields': '入力項目',
  'props.note': '注記',
  'props.primaryCta': '主ボタン',
  'props.secondaryCta': '副ボタン',
  'props.overlays': '重ね要素',
  'props.primary': '主ボタン',
  'props.secondary': '副ボタン',
  'props.submitLabel': '送信ボタンの文言',
  'props.successMessage': '送信後のメッセージ',
  'props.media': '画像',
  factKeys: '参照する事業情報',
  'layout.mobile.order': 'スマホでの並び順',
  'layout.mobile.hidden': 'スマホでの表示',
  'layout.desktop.order': 'PCでの並び順',
  'layout.desktop.hidden': 'PCでの表示',
  'layout.mobile': 'スマホ表示',
  'layout.desktop': 'PC表示',
  'colors.primary': '主色',
  'colors.secondary': '補助色',
  'colors.background': '背景色',
  'colors.surface': '面の色',
  'colors.text': '文字色',
  'colors.mutedText': '補足文字色',
  'typography.headingFont': '見出しの書体',
  'typography.bodyFont': '本文の書体',
  'typography.baseSize': '基本の文字サイズ',
  'typography.headingWeight': '見出しの太さ',
  'typography.headingScale': '見出しの大きさ',
  'typography.headingTracking': '見出しの字間',
  logo: 'ロゴ',
  icon: 'サイトのアイコン',
  radius: '角丸',
  spacing: '余白',
  'motion.rotateSpeed': '回転速度',
  'motion.scrollLinked': 'スクロール連動',
  'model.asset': '3Dモデル',
  'model.animation': 'アニメーション',
  model: '3Dモデル',
  'display.desktop': 'PCでの配置',
  'display.mobile': 'スマホでの表示',
  'background.color': '背景色',
  'background.transparent': '背景の透過',
  'lighting.intensity': '明るさ',
  'camera.fov': '画角',
  'camera.height': 'カメラの高さ',
  'mobile.quality': 'スマホの画質',
  'mobile.disableMotion': 'スマホで動きを止める',
  'mobile.distance': 'スマホのカメラ距離',
  fallbackImage: '代替画像',
  alt: '代替テキスト',
  preset: '演出の種類',
  steps: '解説の段階',
  hotspots: '注目点',
  objects: '3Dの物',
  'model.transform': '3Dモデルの位置と向き',
  'model.material': '3Dモデルの質感',
  'camera.azimuth': 'カメラの向き',
  'camera.target': 'カメラの注視点',
  'camera.shift': '画面の中の位置',
  'lighting.angle': '光の向き',
  'lighting.follow': '光の追従',
  'stage.shadow': '影',
  'stage.floor': '床',
  'stage.backdrop': '背景の見せ方',
  'stage.glow': '背景の光の色',
  stage: '舞台',
  'display.height': '3Dの高さ',
  'mobile.azimuth': 'スマホのカメラの向き',
  'mobile.shift': 'スマホの画面の中の位置',
  'style.padTop': '上の余白',
  'style.padBottom': '下の余白',
  'style.width': '内容の幅',
  'style.align': '内容の位置',
  'style.valign': '縦の位置',
  'style.textAlign': '文字の揃え',
  'style.minHeight': '高さ',
  'style.gap': '間隔',
  'style.columns': '列の数',
  'style.variant': '並べ方',
  'style.headingScale': '見出しの大きさ',
  'style.background': '背景',
  'style.color': '文字色',
  'style.mobile': 'スマホの余白と並べ方',
  style: 'レイアウト',
  'motion.autoRotate': '自動回転',
  'camera.distance': 'カメラ距離',
  'lighting.preset': '照明',
  name: 'サイト名',
  locale: '既定の言語',
  languages: '追加の言語',
  timezone: 'タイムゾーン',
  currency: '通貨',
  title: 'タイトル',
  slug: 'URL',
  description: '説明文',
};

export function sectionLabel(s: Pick<Section, 'type' | 'props'>): string {
  const heading = (s.props as { heading?: string }).heading;
  return heading ? `${SECTION_LABELS[s.type]}「${oneLine(heading)}」` : SECTION_LABELS[s.type];
}

/** 変更箇所の日本語名。最も長く一致する既知のパスを使い、未知の項目は props. を除いて示す。 */
function pathLabel(path: string): string {
  for (let p = path; p; p = p.includes('.') ? p.slice(0, p.lastIndexOf('.')) : '') {
    const label = PATH_LABELS[p];
    if (label) return label;
  }
  return path.replace(/^props\./, '');
}

/** 2つの値の差を葉のパス単位で列挙する（配列は値として比較）。 */
function diffValues(
  a: unknown,
  b: unknown,
  prefix = '',
): { path: string; before: unknown; after: unknown }[] {
  if (deepEqual(a, b)) return [];
  // 片方が未設定のオブジェクトも葉の単位で比べる（例: layout 未設定 → layout.mobile.order）
  const objA = isPlainObject(a) ? a : a === undefined ? {} : null;
  const objB = isPlainObject(b) ? b : b === undefined ? {} : null;
  if (objA && objB && (isPlainObject(a) || isPlainObject(b))) {
    const keys = new Set([...Object.keys(objA), ...Object.keys(objB)]);
    return [...keys].flatMap((k) => diffValues(objA[k], objB[k], prefix ? `${prefix}.${k}` : k));
  }
  return [{ path: prefix, before: a, after: b }];
}

function secInfo(s: Section): Change['section'] {
  const heading = (s.props as { heading?: string }).heading;
  return heading ? { type: s.type, heading: oneLine(heading) } : { type: s.type };
}

function diffSections(page: Page, before: Section[], after: Section[]): Change[] {
  const changes: Change[] = [];
  const beforeMap = new Map(before.map((s, i) => [s.id, { s, i }]));
  const afterMap = new Map(after.map((s, i) => [s.id, { s, i }]));
  for (const { s } of beforeMap.values()) {
    if (!afterMap.has(s.id))
      changes.push({
        kind: 'removed',
        scope: 'section',
        pageId: page.id,
        sectionId: s.id,
        before: s,
        pageTitle: page.title,
        section: secInfo(s),
        label: `「${page.title}」から${sectionLabel(s)}を削除`,
      });
  }
  const commonBefore = before.filter((s) => afterMap.has(s.id)).map((s) => s.id);
  const commonAfter = after.filter((s) => beforeMap.has(s.id)).map((s) => s.id);
  for (const { s, i } of afterMap.values()) {
    const prev = beforeMap.get(s.id);
    if (!prev) {
      changes.push({
        kind: 'added',
        scope: 'section',
        pageId: page.id,
        sectionId: s.id,
        after: s,
        pageTitle: page.title,
        section: secInfo(s),
        position: i + 1,
        label: `「${page.title}」に${sectionLabel(s)}を追加（${i + 1}番目）`,
      });
      continue;
    }
    if (commonBefore.indexOf(s.id) !== commonAfter.indexOf(s.id)) {
      changes.push({
        kind: 'moved',
        scope: 'section',
        pageId: page.id,
        sectionId: s.id,
        before: prev.i,
        after: i,
        pageTitle: page.title,
        section: secInfo(s),
        position: i + 1,
        label: `${sectionLabel(s)}を${i + 1}番目へ移動`,
      });
    }
    for (const d of diffValues(prev.s, s)) {
      changes.push({
        kind: 'modified',
        scope: 'section',
        pageId: page.id,
        sectionId: s.id,
        path: d.path,
        before: d.before,
        after: d.after,
        pageTitle: page.title,
        section: secInfo(s),
        label: `${sectionLabel(s)}の${pathLabel(d.path)}を変更`,
      });
    }
  }
  return changes;
}

/** 版の間の差分を、利用者が確認できる単位（ページ・セクション・シーン・テーマ）で返す。 */
export function diffDocuments(before: SiteDocument, after: SiteDocument): Change[] {
  const changes: Change[] = [];
  for (const d of diffValues(before.meta, after.meta)) {
    changes.push({
      kind: 'modified',
      scope: 'meta',
      path: d.path,
      before: d.before,
      after: d.after,
      label: `サイト設定の${pathLabel(d.path)}を変更`,
    });
  }
  for (const d of diffValues(before.theme, after.theme)) {
    changes.push({
      kind: 'modified',
      scope: 'theme',
      path: d.path,
      before: d.before,
      after: d.after,
      label: `デザインの${pathLabel(d.path)}を変更`,
    });
  }
  if (!deepEqual(before.navigation, after.navigation)) {
    changes.push({
      kind: 'modified',
      scope: 'navigation',
      before: before.navigation.items,
      after: after.navigation.items,
      label: 'ナビゲーションを変更',
    });
  }
  // 言語別の訳（言語ごとに1件にまとめる）と用語の扱い
  const LANG_NAMES: Record<string, string> = { ja: '日本語', en: '英語', ko: '韓国語' };
  for (const lang of new Set([
    ...Object.keys(before.translations ?? {}),
    ...Object.keys(after.translations ?? {}),
  ])) {
    const a =
      (before.translations as Record<string, Record<string, unknown>> | undefined)?.[lang] ?? {};
    const b =
      (after.translations as Record<string, Record<string, unknown>> | undefined)?.[lang] ?? {};
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(
      (k) => !deepEqual(a[k], b[k]),
    );
    if (keys.length)
      changes.push({
        kind: 'modified',
        scope: 'translation',
        lang,
        count: keys.length,
        before: Object.fromEntries(keys.map((k) => [k, a[k]])),
        after: Object.fromEntries(keys.map((k) => [k, b[k]])),
        label: `${LANG_NAMES[lang] ?? lang}の訳を変更（${keys.length}項目）`,
      });
  }
  if (!deepEqual(before.glossary ?? [], after.glossary ?? []))
    changes.push({
      kind: 'modified',
      scope: 'glossary',
      before: before.glossary,
      after: after.glossary,
      label: '用語の扱いを変更',
    });
  const beforePages = new Map(before.pages.map((p, i) => [p.id, { p, i }]));
  const afterPages = new Map(after.pages.map((p, i) => [p.id, { p, i }]));
  for (const { p } of beforePages.values()) {
    if (!afterPages.has(p.id))
      changes.push({
        kind: 'removed',
        scope: 'page',
        pageId: p.id,
        before: p,
        pageTitle: p.title,
        label: `ページ「${p.title}」を削除`,
      });
  }
  const commonBefore = before.pages.filter((p) => afterPages.has(p.id)).map((p) => p.id);
  const commonAfter = after.pages.filter((p) => beforePages.has(p.id)).map((p) => p.id);
  for (const { p, i } of afterPages.values()) {
    const prev = beforePages.get(p.id);
    if (!prev) {
      changes.push({
        kind: 'added',
        scope: 'page',
        pageId: p.id,
        after: p,
        pageTitle: p.title,
        label: `ページ「${p.title}」を追加`,
      });
      continue;
    }
    if (commonBefore.indexOf(p.id) !== commonAfter.indexOf(p.id)) {
      changes.push({
        kind: 'moved',
        scope: 'page',
        pageId: p.id,
        before: prev.i,
        after: i,
        pageTitle: p.title,
        position: i + 1,
        label: `ページ「${p.title}」を${i + 1}番目へ移動`,
      });
    }
    const { sections: sb, scene: scb, ...restBefore } = prev.p;
    const { sections: sa, scene: sca, ...restAfter } = p;
    for (const d of diffValues(restBefore, restAfter)) {
      changes.push({
        kind: 'modified',
        scope: 'page',
        pageId: p.id,
        path: d.path,
        before: d.before,
        after: d.after,
        pageTitle: p.title,
        label: `ページ「${p.title}」の${pathLabel(d.path)}を変更`,
      });
    }
    if (!scb && sca)
      changes.push({
        kind: 'added',
        scope: 'scene',
        pageId: p.id,
        after: sca,
        pageTitle: p.title,
        label: `「${p.title}」に3D演出を追加`,
      });
    else if (scb && !sca)
      changes.push({
        kind: 'removed',
        scope: 'scene',
        pageId: p.id,
        before: scb,
        pageTitle: p.title,
        label: `「${p.title}」の3D演出を削除`,
      });
    else if (scb && sca) {
      for (const d of diffValues(scb, sca)) {
        changes.push({
          kind: 'modified',
          scope: 'scene',
          pageId: p.id,
          path: d.path,
          before: d.before,
          after: d.after,
          pageTitle: p.title,
          label: `「${p.title}」の3D演出の${pathLabel(d.path)}を変更`,
        });
      }
    }
    changes.push(...diffSections(p, sb, sa));
  }
  return changes;
}
