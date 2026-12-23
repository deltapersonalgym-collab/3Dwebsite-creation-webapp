/**
 * 拡張のブロック（公開ページの枠）と公式の計測（GA4）の配信。
 *
 * - 公開版の HTML には代わりの表示だけを入れる（JavaScript なしでも読める・拡張が止まっても出る）
 * - 配信のときに、導入済み・有効・承認済みの版で pages.embed を許可された拡張のブロックだけ、
 *   署名した文脈（?vx=）つきの枠（iframe・sandbox）を差し込み、代わりの表示を隠す
 * - 枠は読み込み後に SDK の notifyBlockReady() で知らせる。知らせがなければ代わりの表示に戻す
 */
import {
  BLOCK_CONTEXT_PARAM,
  EXTENSION_PERMISSIONS,
  signBlockContext,
  validateSettings,
  type SettingField,
  type SettingValues,
} from '@voxigon/extension-sdk';
import type { SiteDocument } from '@mirai/site-schema';
import { createHash } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { openSecret } from '../crypto/secrets';
import type { PublishCheck, PublishedExtensionBlock } from '../db/schema';
import { extensionInstallations, extensions, extensionVersions } from '../db/schema';
import { asSystemWithin, type Tx } from '../db/tenant';
import { log } from '../log';
import { readableManifest, storedManifest } from './platform';

// ---------------------------------------------------------------------------
// 公開版の一覧（manifest）
// ---------------------------------------------------------------------------
export function publishedExtensionBlocks(
  doc: SiteDocument,
): Record<string, PublishedExtensionBlock> {
  const out: Record<string, PublishedExtensionBlock> = {};
  for (const page of doc.pages) {
    for (const s of page.sections) {
      if (s.type !== 'extension_block') continue;
      out[s.id] = {
        pageSlug: page.slug,
        extensionId: s.props.extensionId,
        blockId: s.props.blockId,
        settings: s.props.settings ?? {},
      };
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 配信：サイトの有効な拡張
// ---------------------------------------------------------------------------
export interface ServeBlock {
  id: string;
  name: string;
  url: string;
  height: number;
}

export interface ServeExtension {
  installationId: string;
  versionId: string;
  /** 拡張の id（manifest の id） */
  slug: string;
  builtin: string | null;
  permissions: string[];
  /** 導入の設定（secret の項目は含まない） */
  settings: SettingValues;
  blocks: ServeBlock[];
  secretEnc: string | null;
}

/** 公開ページで動かす拡張（有効な導入・承認済みの版だけ。停止・無効は含めない） */
export async function loadServeExtensions(tx: Tx, siteId: string): Promise<ServeExtension[]> {
  const rows = await asSystemWithin(tx, () =>
    tx
      .select({
        installationId: extensionInstallations.id,
        versionId: extensionVersions.id,
        permissions: extensionInstallations.permissions,
        settings: extensionInstallations.settings,
        slug: extensions.slug,
        builtin: extensions.builtin,
        secretEnc: extensions.secretEnc,
        manifest: extensionVersions.manifest,
      })
      .from(extensionInstallations)
      .innerJoin(extensions, eq(extensions.id, extensionInstallations.extensionId))
      .innerJoin(extensionVersions, eq(extensionVersions.id, extensionInstallations.versionId))
      .where(
        and(
          eq(extensionInstallations.siteId, siteId),
          eq(extensionInstallations.status, 'active'),
          eq(extensionVersions.status, 'approved'),
        ),
      )
      .orderBy(sql`${extensions.slug}`),
  );
  return rows.flatMap((r) => {
    const m = readableManifest(r.manifest);
    if (!m) {
      // 1つの拡張の不具合で公開ページを止めない（その拡張だけ使わない）
      log.error('extension.manifest_unreadable', { slug: r.slug, versionId: r.versionId });
      return [];
    }
    return {
      installationId: r.installationId,
      versionId: r.versionId,
      slug: r.slug,
      builtin: r.builtin,
      permissions: r.permissions,
      settings: r.settings,
      secretEnc: r.secretEnc,
      blocks: m.blocks.map((b) => ({ id: b.id, name: b.name, url: b.url, height: b.height })),
    };
  });
}

/** GA4 の測定 ID（同意してから読み込む方式のサイトで、有効な導入があるときだけ） */
export function ga4MeasurementId(exts: ServeExtension[], analyticsMode: string): string | null {
  if (analyticsMode !== 'consent_required') return null;
  const ga = exts.find((e) => e.builtin === 'ga4' && e.permissions.includes('pages.measure'));
  const id = ga ? String(ga.settings.measurementId ?? '') : '';
  return /^G-[A-Z0-9]{4,16}$/.test(id) ? id : null;
}

/** 配信の状態の要約（ETag に含め、導入・停止・設定の変更で取り直してもらう） */
export function extensionStateKey(exts: ServeExtension[], day: number, ga4: string | null): string {
  if (exts.length === 0) return '';
  const parts = exts.map((e) => `${e.installationId}:${e.versionId}:${JSON.stringify(e.settings)}`);
  return createHash('sha256')
    .update(`${day}|${ga4 ?? ''}|${parts.join('|')}`)
    .digest('hex')
    .slice(0, 12);
}

/** ブロックの文脈の署名の時刻（日ごとにそろえ、同じ日の配信は同じ HTML・ETag になる） */
export const signingDay = (nowMs: number) => Math.floor(nowMs / 86_400_000);

const escapeAttr = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface PlannedBlock {
  sectionId: string;
  ext: ServeExtension;
  def: ServeBlock;
  settings: SettingValues;
  /** 枠の読み込み先のオリジン（CSP の frame-src に加える） */
  origin: string;
}

/**
 * ページの拡張のブロックのうち、枠を出せるもの（導入済み・有効・承認済み・pages.embed・版にブロックがある・
 * 秘密鍵がある）。HTML を読まずに決まるので、304 の応答にも同じ CSP を付けられる。
 */
export function planExtensionBlocks(input: {
  blocks: Record<string, PublishedExtensionBlock> | undefined;
  pageSlug: string;
  extensions: ServeExtension[];
  secretOf: (e: ServeExtension) => string | null;
}): PlannedBlock[] {
  const out: PlannedBlock[] = [];
  for (const [sectionId, b] of Object.entries(input.blocks ?? {})) {
    if (b.pageSlug !== input.pageSlug) continue;
    const ext = input.extensions.find((e) => e.slug === b.extensionId);
    if (!ext || !ext.permissions.includes('pages.embed')) continue;
    const def = ext.blocks.find((x) => x.id === b.blockId);
    if (!def || !input.secretOf(ext)) continue;
    out.push({
      sectionId,
      ext,
      def,
      settings: { ...ext.settings, ...b.settings },
      origin: new URL(def.url).origin,
    });
  }
  return out;
}

export const frameOrigins = (plan: PlannedBlock[]) =>
  [...new Set(plan.map((p) => p.origin))].sort();

/**
 * 公開ページの HTML に、計画したブロックの枠を差し込み、代わりの表示を隠す。
 * @returns 差し込んだ HTML と、差し込んだブロックの数
 */
export function injectExtensionBlocks(
  html: string,
  plan: PlannedBlock[],
  input: { siteId: string; nowMs: number; secretOf: (e: ServeExtension) => string | null },
): { html: string; live: number } {
  let live = 0;
  for (const { sectionId, ext, def, settings } of plan) {
    const secret = input.secretOf(ext);
    const open = `<div class="site-ext" data-voxigon-ext="${sectionId}">`;
    const fallback = `<div class="site-ext-fallback" data-voxigon-fallback="${sectionId}">`;
    if (!secret || !html.includes(open) || !html.includes(fallback)) continue;
    const token = signBlockContext(secret, {
      installationId: ext.installationId,
      siteId: input.siteId,
      blockId: def.id,
      sectionId,
      settings,
      issuedAt: signingDay(input.nowMs) * 86_400,
    });
    const url = new URL(def.url);
    url.searchParams.set(BLOCK_CONTEXT_PARAM, token);
    const frame =
      `<iframe class="site-ext-frame" src="${escapeAttr(url.toString())}" title="${escapeAttr(def.name)}"` +
      ` loading="lazy" referrerpolicy="no-referrer"` +
      ` sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"` +
      ` style="display:block;width:100%;height:${def.height}px;border:0"></iframe>`;
    html = html
      .replace(
        open,
        `<div class="site-ext site-ext--live" data-voxigon-ext="${sectionId}">${frame}`,
      )
      .replace(fallback, `${fallback.slice(0, -1)} hidden>`);
    live++;
  }
  return { html, live };
}

/**
 * 公開ページで拡張の枠を見守る小さなスクリプト。枠が notifyBlockReady() で知らせなければ
 * （拡張のサーバーの障害・読み込みの失敗）、見えるようになってから10秒で代わりの表示に戻す。
 * 高さの変更（80〜2000px）も受け付ける。合図の取りこぼしを防ぐため、枠に voxigon:block-hello を送って ready を送り直してもらう。
 */
export const EXT_SCRIPT = `(function () {
  'use strict';
  var WAIT = 10000;
  var blocks = Array.prototype.slice.call(document.querySelectorAll('.site-ext--live[data-voxigon-ext]'));
  var items = blocks.map(function (el) {
    return { el: el, frame: el.querySelector('iframe.site-ext-frame'), fallback: el.querySelector('[data-voxigon-fallback]'), ready: false, timer: 0 };
  }).filter(function (it) { return it.frame && it.fallback; });
  function fail(it) {
    if (it.ready) return;
    it.frame.remove();
    it.fallback.hidden = false;
    it.el.classList.remove('site-ext--live');
    it.el.classList.add('site-ext--failed');
  }
  function watch(it) {
    if (it.timer || it.ready) return;
    it.timer = setTimeout(function () { fail(it); }, WAIT);
  }
  function hello(it) {
    // 枠の合図がこのスクリプトより先に送られていた場合に備え、表示できているか問い合わせる
    try { it.frame.contentWindow.postMessage({ type: 'voxigon:block-hello' }, new URL(it.frame.src).origin); } catch (e) { /* 読み込み前 */ }
  }
  items.forEach(function (it) {
    it.frame.addEventListener('load', function () { hello(it); watch(it); });
    hello(it);
    it.frame.addEventListener('error', function () { fail(it); });
    if ('IntersectionObserver' in window) {
      var io = new IntersectionObserver(function (es) {
        if (es.some(function (e) { return e.isIntersecting; })) { io.disconnect(); watch(it); }
      });
      io.observe(it.el);
    } else {
      watch(it);
    }
  });
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || typeof d !== 'object' || typeof d.type !== 'string') return;
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!it.frame.isConnected || e.source !== it.frame.contentWindow) continue;
      if (d.type === 'voxigon:block-ready') { it.ready = true; clearTimeout(it.timer); }
      if ((d.type === 'voxigon:block-ready' || d.type === 'voxigon:block-resize') && typeof d.height === 'number' && isFinite(d.height)) {
        it.frame.style.height = Math.max(80, Math.min(2000, Math.round(d.height))) + 'px';
      }
    }
  });
})();
`;

export const EXT_SCRIPT_PATH = `/_m/x-${createHash('sha256').update(EXT_SCRIPT).digest('hex').slice(0, 12)}.js`;

/** 拡張の枠を差し込んだページの body の終わりに入れるタグ */
export const extScriptTag = () => `<script src="${EXT_SCRIPT_PATH}" defer></script>`;

/** 秘密鍵を復号する（配信の対応表と同じ期間だけ覚える） */
export function secretReader() {
  const cache = new Map<string, string | null>();
  return (e: ServeExtension) => {
    if (!e.secretEnc) return null;
    if (!cache.has(e.installationId)) {
      try {
        cache.set(e.installationId, openSecret(e.secretEnc));
      } catch {
        cache.set(e.installationId, null);
      }
    }
    return cache.get(e.installationId) ?? null;
  };
}

// ---------------------------------------------------------------------------
// 公開前の確認
// ---------------------------------------------------------------------------
export interface ExtensionCheckEntry {
  name: string;
  /** effective：有効・無効・停止された版 */
  state: 'active' | 'disabled' | 'suspended';
  permissions: string[];
  blocks: Map<string, { name: string; settings: SettingField[] }>;
}
/** 拡張の id（manifest の id） → サイトへの導入の状態 */
export type ExtensionCheckState = Map<string, ExtensionCheckEntry>;

export async function loadExtensionCheckState(
  tx: Tx,
  orgId: string,
  siteId: string,
): Promise<ExtensionCheckState> {
  const rows = await asSystemWithin(tx, () =>
    tx
      .select({
        status: extensionInstallations.status,
        permissions: extensionInstallations.permissions,
        slug: extensions.slug,
        versionStatus: extensionVersions.status,
        manifest: extensionVersions.manifest,
      })
      .from(extensionInstallations)
      .innerJoin(extensions, eq(extensions.id, extensionInstallations.extensionId))
      .innerJoin(extensionVersions, eq(extensionVersions.id, extensionInstallations.versionId))
      .where(
        and(eq(extensionInstallations.siteId, siteId), eq(extensionInstallations.orgId, orgId)),
      ),
  );
  const out: ExtensionCheckState = new Map();
  for (const r of rows) {
    const m = storedManifest(r.manifest);
    out.set(r.slug, {
      name: m.name,
      state: r.versionStatus === 'suspended' ? 'suspended' : r.status,
      permissions: r.permissions,
      blocks: new Map(m.blocks.map((b) => [b.id, { name: b.name, settings: b.settings }])),
    });
  }
  return out;
}

/** 拡張のブロックの確認（使えない拡張は代わりの表示になる。公開は止めない） */
export function extensionChecks(doc: SiteDocument, state: ExtensionCheckState): PublishCheck[] {
  const checks: PublishCheck[] = [];
  for (const page of doc.pages) {
    for (const s of page.sections) {
      if (s.type !== 'extension_block') continue;
      const at = { pageId: page.id, sectionId: s.id };
      const names = { page: page.title, block: s.props.name };
      const where = `「${page.title}」の拡張のブロック「${s.props.name}」`;
      const fb = s.props.fallback;
      if (!fb.heading?.trim() && !fb.text.trim()) {
        checks.push({
          level: 'warning',
          code: 'extension_fallback_empty',
          message: `${where}に、拡張が使えないときの代わりの表示がありません。拡張が止まると何も表示されません`,
          ...at,
          data: names,
        });
      }
      const ext = state.get(s.props.extensionId);
      if (!ext) {
        checks.push({
          level: 'warning',
          code: 'extension_not_installed',
          message: `${where}の拡張（${s.props.extensionId}）はこのサイトに導入されていません。代わりの表示になります`,
          ...at,
          data: { ...names, extension: s.props.extensionId },
        });
        continue;
      }
      if (ext.state !== 'active') {
        checks.push({
          level: 'warning',
          code: 'extension_inactive',
          message: `${where}の拡張「${ext.name}」は${ext.state === 'suspended' ? '運営者により停止されています' : '無効になっています'}。代わりの表示になります`,
          ...at,
          data: { ...names, extension: ext.name },
        });
        continue;
      }
      if (!ext.permissions.includes('pages.embed')) {
        checks.push({
          level: 'warning',
          code: 'extension_permission_missing',
          message: `${where}を表示するには「${EXTENSION_PERMISSIONS['pages.embed'].label}」の権限が必要です。代わりの表示になります`,
          ...at,
          data: names,
        });
        continue;
      }
      const block = ext.blocks.get(s.props.blockId);
      if (!block) {
        checks.push({
          level: 'warning',
          code: 'extension_block_missing',
          message: `${where}は、導入中の版の拡張「${ext.name}」にありません。代わりの表示になります`,
          ...at,
          data: { ...names, extension: ext.name },
        });
        continue;
      }
      const { errors } = validateSettings(block.settings, s.props.settings ?? {});
      const keys = Object.keys(errors);
      if (keys.length > 0) {
        checks.push({
          level: 'warning',
          code: 'extension_block_settings',
          message: `${where}の設定を確認してください（${keys.map((k) => `${k}：${errors[k]}`).join('、')}）`,
          ...at,
          data: names,
        });
      }
    }
  }
  return checks;
}
