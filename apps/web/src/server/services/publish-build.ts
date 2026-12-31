/**
 * 公開ビルドのジョブ（ワーカーで実行）。公開ファイルを作り、完了後に配信中の公開版を切り替える。
 * react-dom/server を使うため、Next のルートからは読み込まない（受付・履歴・復元は publications.ts）。
 */
import { queueSiteEvent } from '../extensions/events';
import { createHash } from 'node:crypto';
import { setImmediate as nextTurn, setTimeout as sleep } from 'node:timers/promises';
import {
  collectAssetRefs,
  langPath,
  localizeDocument,
  siteLangs,
  type AssetRef,
  type SiteDocument,
  type SiteLang,
} from '@mirai/site-schema';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { webFontsOf } from '@/site-renderer/fonts';
import type { Still, Stills } from '@/site-renderer/scene/stills';
import { getConfig } from '../config';
import type { Database } from '../db/client';
import {
  sitePublications,
  siteReviews,
  sites,
  type AssetVersion,
  type PublicationError,
  type PublicationFile,
  type PublicationManifest,
  type SceneStill,
  type SitePublication,
} from '../db/schema';
import { withOrg, type Tx } from '../db/tenant';
import { siteFonts } from '../fonts';
import type { FontLibrary } from '../fonts/library';
import { JobError, type JobHandler } from '../jobs/worker';
import { log } from '../log';
import {
  hasErrors,
  iconChecks,
  resolveVersion,
  runPublishChecks,
  type AssetLookupEntry,
} from '../publish/checks';
import { publishFonts, type PageFonts, type SaveFont } from '../publish/fonts';
import { siteIcon } from '../publish/icon';
import {
  notFoundPage,
  pageHtml,
  pagePath,
  pageTitle,
  RENDERER_VERSION,
  renderPageBody,
  type PageRenderInput,
  type PublishedAssets,
} from '../publish/render';
import { loadRuntimeBundle, runtimeUrls, type RuntimeBundle } from '../publish/runtime';
import { publishedForms } from '../forms/definition';
import { loadFormCheckSettings } from '../forms/settings';
import { loadExtensionCheckState, publishedExtensionBlocks } from '../extensions/blocks';
import { loadRedirectEvidence } from '../publish/redirect-evidence';
import {
  computeRedirects,
  indexable,
  manifestPages,
  REDIRECTS_VERSION,
  type RedirectEvidence,
} from '../publish/seo';
import {
  canClean,
  cleanKey,
  ensureImageVariants,
  srcSetFor,
  type ImageVariantFile,
} from '../publish/images';
import { getStorage, type ObjectStorage } from '../storage';
import { recordAudit } from './audit';
import { resolveOrgContext } from './context';
import { approvalOutdatedError, approvalProblem } from './reviews';
import {
  ACTIVE,
  assetLookup,
  isUuid,
  liveManifest,
  loadCheckFacts,
  loadDocument,
  PUBLISH_JOB,
  SITE_STOPPED,
  TERMINAL,
} from './publications';
import { findStills, sceneCard, stillsOf, type FoundStills } from './stills';

const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

const EXT_BY_TYPE: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
  'model/gltf-binary': 'glb',
};

function extensionFor(v: AssetVersion): string {
  const byType = EXT_BY_TYPE[v.contentType];
  if (byType) return byType;
  const m = /\.([a-z0-9]{1,8})$/i.exec(v.originalFilename);
  return m ? m[1]!.toLowerCase() : 'bin';
}

export interface PublishHandlerOptions {
  /** 試験で保存先を差し替える（書き込み失敗の再現など） */
  storage?: () => ObjectStorage;
  runtime?: () => Promise<RuntimeBundle>;
  fonts?: () => Promise<FontLibrary>;
  /** 試験用：各ページを書いた後に呼ぶ */
  afterPage?: (index: number) => Promise<void>;
}

class Cancelled extends Error {}

function throwIfAborted(signal: AbortSignal) {
  if (signal.aborted) {
    throw signal.reason instanceof Error
      ? signal.reason
      : new JobError('中断されました', 'aborted');
  }
}

interface BuildInput {
  orgId: string;
  siteId: string;
  publicationId: string;
  revisionNumber: number;
  document: SiteDocument;
  lookup: Map<string, AssetLookupEntry>;
  /** Pictures of the 3D in each published language. Without them a page waits for the 3D itself */
  stills: Map<SiteLang, FoundStills>;
  storage: ObjectStorage;
  runtime: RuntimeBundle;
  /** Not there if the site shows the typefaces of the device only */
  fonts?: FontLibrary;
  /** The typefaces for the letter of the icon, which every site has */
  iconFonts: () => Promise<FontLibrary>;
  signal: AbortSignal;
  delayMs: number;
  afterPage?: (index: number) => Promise<void>;
  /** 配信中の公開版（旧URLの転送と、内容が変わっていないページの更新日時を引き継ぐ） */
  previous: PublicationManifest | null;
  /** 以前の書き手の転送表の値の言語の証拠（過去の公開版の記録） */
  redirectEvidence?: RedirectEvidence;
}

/**
 * 公開版のファイルを作る。素材と実行ファイルは内容のハッシュで、ページは公開版IDの下に書く。
 * 途中で止まっても配信中の公開版には触れない（参照の切り替えは呼び出し側が最後に行う）。
 */
async function buildFiles(input: BuildInput): Promise<{
  manifest: PublicationManifest;
  pageCount: number;
  byteSize: number;
}> {
  const { storage, runtime, signal, document: doc } = input;
  const files: Record<string, PublicationFile> = {};
  let byteSize = 0;

  // 実行ファイル（3D演出を動かす部分・スタイル・デコーダー）
  for (const f of runtime.manifest.files) {
    throwIfAborted(signal);
    const key = `runtime/${f.path}`;
    const head = await storage.head(key);
    if (!head || head.size !== f.size) {
      const body = await runtime.read(f.path);
      if (sha256(body) !== f.sha256) throw new Error(`実行ファイルが一覧と一致しません: ${f.path}`);
      await storage.put(key, body, f.contentType);
    }
    files[`r/${f.path}`] = { key, contentType: f.contentType, size: f.size, etag: f.sha256 };
  }

  // 素材（参照された版を固定して写す。画像はメタデータを除いた写し）
  const assetPaths = new Map<string, string>();
  const srcSets = new Map<string, string>();
  const textures = new Map<string, string>();
  const illustrative = new Set<string>();
  // The picture of the icon is not among them: visitors get it in the two sizes that are used
  const { icon: iconRef, ...theme } = doc.theme;
  for (const use of collectAssetRefs({ ...doc, theme })) {
    const entry = input.lookup.get(use.assetId);
    const v = resolveVersion(entry, use.version);
    if (!entry || !v) throw new JobError('素材が見つかりません', 'publish_check_failed');
    const refKey = `${use.assetId}@${use.version ?? 'latest'}`;
    if (assetPaths.has(refKey)) continue;
    throwIfAborted(signal);
    const ext = extensionFor(v);
    const original = async () => {
      const obj = await storage.get(v.storageKey);
      if (!obj) throw new Error(`素材のファイルが見つかりません: ${entry.asset.name}`);
      return obj.body;
    };
    const include = (name: string, size: number, etag: string) => {
      const key = `public/${input.orgId}/${name}`;
      if (!files[`a/${name}`]) byteSize += size;
      files[`a/${name}`] = { key, contentType: v.contentType, size, etag };
      return `/_m/a/${name}`;
    };
    if (canClean(v.contentType)) {
      // Visitors get a clean copy, because the original can tell where a photo was taken. On a small screen they get
      // one that fits
      const picture = await ensureImageVariants({
        storage,
        orgId: input.orgId,
        sha256: v.sha256,
        ext,
        contentType: v.contentType,
        size: v.size,
        original,
        clean: async () => (await storage.get(cleanKey(v.storageKey)))?.body,
      });
      if (!picture) {
        log.warn('picture left out', { assetId: use.assetId });
        continue;
      }
      const { full, texture } = picture;
      const path = include(full.name, full.size, full.sha256);
      assetPaths.set(refKey, path);
      const smaller = (f: ImageVariantFile) => include(f.name, f.size, `${v.sha256}-w${f.width}`);
      for (const f of picture.files) smaller(f);
      if (texture) textures.set(refKey, smaller(texture));
      const srcSet = srcSetFor(picture, path);
      if (srcSet) srcSets.set(refKey, srcSet);
    } else {
      const name = `${v.sha256}.${ext}`;
      const key = `public/${input.orgId}/${name}`;
      const head = await storage.head(key);
      if (!head || head.size !== v.size) await storage.put(key, await original(), v.contentType);
      assetPaths.set(refKey, include(name, v.size, v.sha256));
    }
    if (entry.asset.rights === 'generic') illustrative.add(use.assetId);
  }
  const add = async (name: string, body: Buffer, contentType: string, etag: string) => {
    const key = `public/${input.orgId}/${name}`;
    const head = await storage.head(key);
    if (head?.size !== body.length) await storage.put(key, body, contentType);
    if (!files[`a/${name}`]) byteSize += body.length;
    files[`a/${name}`] = { key, contentType, size: body.length, etag };
    return `/_m/a/${name}`;
  };
  /** A picture of the 3D for the page, and the one that is cut from it for shared links */
  const makeStill = async (row: SceneStill): Promise<{ still?: Still; card?: string }> => {
    throwIfAborted(signal);
    const body = (await storage.get(row.storageKey))?.body;
    // A picture is a nicety: a damaged one is left out, and the page is published all the same
    if (!body || sha256(body) !== row.sha256) {
      log.warn('still left out', { stillId: row.id, found: !!body });
      return {};
    }
    const url = await add(`${row.sha256}.webp`, body, 'image/webp', row.sha256);
    const still = { url, width: row.width, height: row.height };
    if (row.kind !== 'wide') return { still };
    const card = await sceneCard(body, doc.theme.colors.background);
    const hash = sha256(card);
    return { still, card: await add(`${hash}.jpg`, card, 'image/jpeg', hash) };
  };
  // Languages share the pictures of a 3D that looks the same in them
  const madeStills = new Map<string, { still?: Still; card?: string }>();
  const stillsIn = async (lang: SiteLang) => {
    const stills = new Map<string, Stills>();
    const cards = new Map<string, string>();
    for (const [sceneId, rows] of input.stills.get(lang) ?? [])
      for (const row of Object.values(rows)) {
        const { still, card } = madeStills.get(row.id) ?? (await makeStill(row));
        madeStills.set(row.id, { still, card });
        if (still) stills.set(sceneId, { ...stills.get(sceneId), [row.kind]: still });
        if (card) cards.set(sceneId, card);
      }
    return {
      stills: (id: string) => stills.get(id) ?? null,
      sceneCard: (id: string) => cards.get(id) ?? null,
    };
  };
  throwIfAborted(signal);
  const icon = await siteIcon({
    doc,
    picture: async () => {
      const v = iconRef && resolveVersion(input.lookup.get(iconRef.assetId), iconRef.version);
      return v && (await storage.get(v.storageKey))?.body;
    },
    fonts: input.iconFonts,
  });
  const addIcon = async (png: Buffer) => {
    const hash = sha256(png);
    return add(`${hash}.png`, png, 'image/png', hash);
  };
  const icons = icon && { tab: await addIcon(icon.tab), touch: await addIcon(icon.touch) };
  const assetsCtx: PublishedAssets = {
    icon: icons ?? undefined,
    url: (ref: AssetRef) => assetPaths.get(`${ref.assetId}@${ref.version ?? 'latest'}`) ?? null,
    srcSet: (ref: AssetRef) => srcSets.get(`${ref.assetId}@${ref.version ?? 'latest'}`) ?? null,
    texture: (ref: AssetRef) => textures.get(`${ref.assetId}@${ref.version ?? 'latest'}`) ?? null,
    illustrative: (ref: AssetRef) => illustrative.has(ref.assetId),
  };
  const rt = runtimeUrls(runtime.manifest);

  // ページ
  const builtAt = new Date().toISOString();
  const previousByPage = new Map(
    Object.values(input.previous?.pages ?? {}).map((f) => [f.pageId, f] as const),
  );
  const prefix = `published/${input.siteId}/${input.publicationId}`;
  const pages: PublicationManifest['pages'] = {};
  let index = 0;
  // 公開する言語（既定の言語＋公開に設定した追加の言語）。未公開の言語のページは作らない（URL も 404）
  const langs = siteLangs(doc, true);
  const multi = langs.length > 1;
  const localized = langs.map((lang) => ({ lang, doc: localizeDocument(doc, lang) }));
  const previousByKey = new Map(
    Object.values(input.previous?.pages ?? {}).map(
      (f) => [`${f.lang ?? ''}:${f.pageId}`, f] as const,
    ),
  );
  const drafts: (PageRenderInput & { lang: SiteLang; body: string })[] = [];
  for (const { lang, doc: ldoc } of localized) {
    const assets = { ...assetsCtx, ...(await stillsIn(lang)) };
    for (const page of ldoc.pages) {
      throwIfAborted(signal);
      const draft = {
        doc: ldoc,
        page,
        assets,
        runtime: rt,
        lang,
        publishedLangs: langs,
      };
      drafts.push({ ...draft, body: renderPageBody(draft) });
      await nextTurn();
    }
  }
  // What a visitor gets for an address that leads nowhere, in the language that the address begins with
  const lost = localized.map(({ lang, doc: ldoc }) => {
    const page = notFoundPage(ldoc, lang);
    const draft = { doc: ldoc, page, assets: assetsCtx, runtime: rt, lang };
    return { ...draft, body: renderPageBody(draft) };
  });

  // The text of the pages is known now, and with it the letters of their typefaces
  const saveFont: SaveFont = async (name, make) => {
    throwIfAborted(signal);
    // The name says what is in the file. One that is on the site already is not made again
    const before = input.previous?.files[`a/${name}`];
    if (before && (await storage.head(before.key))?.size === before.size) {
      if (!files[`a/${name}`]) byteSize += before.size;
      files[`a/${name}`] = before;
      return `/_m/a/${name}`;
    }
    const body = await make();
    return add(name, body, 'font/woff2', sha256(body));
  };
  const fontsFor = async (pages: { doc: SiteDocument; lang: SiteLang; body: string }[]) =>
    input.fonts ? await publishFonts(pages, input.fonts, saveFont) : [];
  const fonts: (PageFonts | undefined)[] = await fontsFor(drafts);
  // Nobody should load the letters of the other pages to read that there is no such page
  const lostFonts: (PageFonts | undefined)[] = [];
  for (const page of lost) lostFonts.push((await fontsFor([page]))[0]);

  for (const [i, draft] of drafts.entries()) {
    const { doc: ldoc, page, lang } = draft;
    throwIfAborted(signal);
    const html = Buffer.from(pageHtml(draft, draft.body, fonts[i]));
    const path = langPath(doc, lang, page.slug);
    const key = `${prefix}/pages/${path || 'index'}.html`;
    await storage.put(key, html, 'text/html; charset=utf-8');
    const etag = sha256(html);
    const before =
      previousByKey.get(`${multi ? lang : ''}:${page.id}`) ??
      (lang === langs[0] ? previousByPage.get(page.id) : undefined);
    pages[path] = {
      key,
      contentType: 'text/html; charset=utf-8',
      size: html.length,
      etag,
      pageId: page.id,
      title: pageTitle(ldoc, page),
      noindex: !indexable(page),
      lastmod: before && before.etag === etag && before.lastmod ? before.lastmod : builtAt,
      ...(multi
        ? {
            lang,
            baseSlug: page.slug,
            alternates: Object.fromEntries(langs.map((l) => [l, langPath(doc, l, page.slug)])),
          }
        : {}),
    };
    byteSize += html.length;
    index += 1;
    await input.afterPage?.(index);
    if (input.delayMs > 0) await sleep(input.delayMs, undefined, { signal }).catch(() => {});
  }
  throwIfAborted(signal);
  const lostFiles: [SiteLang, PublicationFile][] = [];
  for (const [i, draft] of lost.entries()) {
    const html = Buffer.from(pageHtml(draft, draft.body, lostFonts[i]));
    const key = `${prefix}/404${i ? `.${draft.lang}` : ''}.html`;
    await storage.put(key, html, 'text/html; charset=utf-8');
    const contentType = 'text/html; charset=utf-8';
    lostFiles.push([draft.lang, { key, contentType, size: html.length, etag: sha256(html) }]);
  }
  const [[, notFound], ...notFoundIn] = lostFiles as [
    [SiteLang, PublicationFile],
    ...[SiteLang, PublicationFile][],
  ];

  return {
    manifest: {
      version: 1,
      pages,
      notFound,
      ...(notFoundIn.length ? { notFoundIn: Object.fromEntries(notFoundIn) } : {}),
      files,
      ...(icons ? { icon: icons.tab.slice('/_m/'.length) } : {}),
      redirects: computeRedirects(
        [input.previous],
        manifestPages({ pages }),
        input.redirectEvidence,
      ),
      redirectsVersion: REDIRECTS_VERSION,
      forms: publishedForms(doc, localized.slice(1)),
      extensionBlocks: publishedExtensionBlocks(doc),
      revisionNumber: input.revisionNumber,
      builtAt,
      rendererVersion: RENDERER_VERSION,
    },
    pageCount: index,
    byteSize,
  };
}

/** 配信中の公開版と、その転送表の以前の書き手の値の言語の証拠 */
async function previousWithEvidence(tx: Tx, orgId: string, siteId: string) {
  const previous = await liveManifest(tx, orgId, siteId);
  return { previous, redirectEvidence: await loadRedirectEvidence(tx, siteId, [previous]) };
}

async function markFailed(
  db: Database,
  pub: SitePublication,
  error: PublicationError,
  willRetry: boolean,
) {
  await withOrg(db, pub.orgId, (tx) =>
    tx
      .update(sitePublications)
      .set(
        willRetry
          ? { status: 'queued', error, updatedAt: new Date() }
          : { status: 'failed', error, finishedAt: new Date(), updatedAt: new Date() },
      )
      .where(and(eq(sitePublications.id, pub.id), inArray(sitePublications.status, ACTIVE))),
  );
}

export function createPublishHandler(options: PublishHandlerOptions = {}): JobHandler {
  return {
    type: PUBLISH_JOB,
    async run({ job, db, signal }) {
      const publicationId = String(job.payload.publicationId ?? '');
      const orgId = job.orgId;
      if (!orgId || !isUuid(publicationId))
        throw new JobError('ジョブの内容が不正です', 'bad_payload');
      const config = getConfig();

      const pub = await withOrg(db, orgId, async (tx) => {
        const [p] = await tx
          .select()
          .from(sitePublications)
          .where(eq(sitePublications.id, publicationId));
        return p ?? null;
      });
      if (!pub) return { skipped: 'publication_not_found' };
      // 少なくとも1回実行のため、確定済みの公開版は何もしない（再送で参照を動かさない）
      if (TERMINAL.has(pub.status)) return { status: pub.status };

      const fail = async (error: PublicationError): Promise<never> => {
        const willRetry = error.retryable && job.attempts < job.maxAttempts;
        await markFailed(db, pub, error, willRetry);
        throw new JobError(error.message, error.code, willRetry);
      };

      // 依頼者の権限で公開する。権限を失っていれば公開しない
      try {
        if (!pub.createdBy) throw new Error('no user');
        await resolveOrgContext(db, pub.createdBy, orgId, 'site.publish');
      } catch {
        return fail({
          code: 'publish_forbidden',
          message: '依頼者がこのサイトを公開できなくなったため、公開しませんでした',
          retryable: false,
        });
      }

      const started = await withOrg(db, orgId, (tx) =>
        tx
          .update(sitePublications)
          .set({
            status: 'building',
            startedAt: pub.startedAt ?? new Date(),
            attempts: sql`${sitePublications.attempts} + 1`,
            updatedAt: new Date(),
          })
          .where(and(eq(sitePublications.id, pub.id), inArray(sitePublications.status, ACTIVE)))
          .returning(),
      );
      if (started.length === 0) return { status: 'cancelled' };

      const loaded = await withOrg(db, orgId, async (tx) => {
        const l = await loadDocument(tx, orgId, pub.siteId, pub.revisionId);
        if (!l) return null;
        // 承認つきの公開：受け付けた後（ビルドの前）に、承認の基準の配信中の公開版が変わった・素材が差し替えられた
        // なら、承認した内容と違うため公開しない（D-14）
        const approvalIssue = await approvalIssueOf(tx, pub, l.document);
        const lookup = await assetLookup(tx, orgId, l.document);
        const stills = new Map<SiteLang, FoundStills>();
        for (const lang of siteLangs(l.document, true)) {
          const orders = stillsOf(localizeDocument(l.document, lang), lookup);
          stills.set(lang, await findStills(tx, pub.siteId, orders, { trusted: true }));
        }
        return {
          ...l,
          approvalProblem: approvalIssue,
          lookup,
          stills,
          facts: await loadCheckFacts(tx, orgId, pub.siteId),
          forms: await loadFormCheckSettings(tx, orgId, pub.siteId),
          extensions: await loadExtensionCheckState(tx, orgId, pub.siteId),
          ...(await previousWithEvidence(tx, orgId, pub.siteId)),
        };
      });
      if (!loaded) {
        return fail({
          code: 'revision_missing',
          message: '元の版が見つかりません',
          retryable: false,
        });
      }
      if (loaded.approvalProblem) {
        return fail({
          code: 'approval_outdated',
          message: loaded.approvalProblem,
          retryable: false,
        });
      }
      const checks = runPublishChecks(
        loaded.document,
        (id) => loaded.lookup.get(id),
        loaded.facts,
        loaded.forms,
        loaded.extensions,
      );
      const icon = await iconChecks(
        loaded.document,
        (id) => loaded.lookup.get(id),
        async (key) => (options.storage ?? getStorage)().get(key),
      );
      checks.push(...icon);
      await withOrg(db, orgId, (tx) =>
        tx.update(sitePublications).set({ checks }).where(eq(sitePublications.id, pub.id)),
      );
      if (hasErrors(checks)) {
        return fail({
          code: 'publish_check_failed',
          message: '公開前の確認で問題が見つかりました。修正してから公開してください',
          retryable: false,
          details: { checks },
        });
      }

      let runtime: RuntimeBundle;
      let fonts: FontLibrary | undefined;
      try {
        runtime = await (options.runtime ?? (() => loadRuntimeBundle(config.SITE_RUNTIME_DIR)))();
        if (webFontsOf(loaded.document).length) fonts = await (options.fonts ?? siteFonts)();
      } catch (err) {
        log.error('publish.runtime_missing', { error: String(err) });
        return fail({
          code: 'runtime_missing',
          message: '公開用の実行ファイルが配置されていません。運営者に連絡してください',
          retryable: false,
        });
      }

      let built: Awaited<ReturnType<typeof buildFiles>>;
      try {
        built = await buildFiles({
          orgId,
          siteId: pub.siteId,
          publicationId: pub.id,
          revisionNumber: pub.revisionNumber,
          document: loaded.document,
          lookup: loaded.lookup,
          stills: loaded.stills,
          storage: (options.storage ?? getStorage)(),
          runtime,
          fonts,
          iconFonts: options.fonts ?? siteFonts,
          signal,
          delayMs: config.PUBLISH_STEP_DELAY_MS,
          afterPage: options.afterPage,
          previous: loaded.previous,
          redirectEvidence: loaded.redirectEvidence,
        });
      } catch (err) {
        const reason = signal.aborted ? signal.reason : err;
        if (reason instanceof JobError) {
          if (reason.code === 'cancelled') {
            // 中止は cancelPublication が記録済み
            throw reason;
          }
          if (reason.code === 'timeout' || reason.code === 'lock_lost') {
            return fail({
              code: 'publish_timeout',
              message: '公開ビルドが時間内に終わりませんでした。配信中の公開版は変わっていません',
              retryable: true,
            });
          }
          return fail({ code: reason.code, message: reason.message, retryable: reason.retryable });
        }
        // 原因（保存先のアドレスやパスを含む）はログだけに残す。公開の記録は組織の利用者が読める
        log.warn('publish.build_failed', { publicationId: pub.id, error: String(reason) });
        return fail({
          code: 'publish_build_failed',
          message: '公開ファイルの作成に失敗しました。配信中の公開版は変わっていません',
          retryable: true,
        });
      }

      // ビルドが終わってから、配信先の参照を切り替える（中止されていれば切り替えない）
      try {
        await withOrg(db, orgId, async (tx) => {
          const [site] = await tx
            .select()
            .from(sites)
            .where(eq(sites.id, pub.siteId))
            .for('update');
          const [current] = await tx
            .select()
            .from(sitePublications)
            .where(eq(sitePublications.id, pub.id))
            .for('update');
          if (!site || !current || current.status !== 'building' || signal.aborted)
            throw new Cancelled();
          // The operator may have stopped the site while it was being built
          if (site.suspendedAt) throw new SiteStopped();
          // 切り替えの直前（サイトの行をロックした後）にも承認を確かめる。ビルドの間に配信中の公開版が変わっていれば
          // 切り替えない（承認の差分の基準と違うため。D-14）
          const issue = await approvalIssueOf(tx, pub, loaded.document);
          if (issue) throw new ApprovalOutdated(issue);
          const now = new Date();
          await tx
            .update(sitePublications)
            .set({
              status: 'succeeded',
              manifest: built.manifest,
              pageCount: built.pageCount,
              byteSize: built.byteSize,
              error: null,
              finishedAt: now,
              updatedAt: now,
            })
            .where(eq(sitePublications.id, pub.id));
          await tx
            .update(sites)
            .set({ publishedPublicationId: pub.id, publishedAt: now, updatedAt: now })
            .where(eq(sites.id, pub.siteId));
          await recordAudit(tx, {
            orgId,
            actorUserId: pub.createdBy,
            action: 'site.publish',
            targetType: 'site',
            targetId: pub.siteId,
            data: {
              publicationId: pub.id,
              number: pub.number,
              revisionNumber: pub.revisionNumber,
              previousPublicationId: site.publishedPublicationId,
              pages: built.pageCount,
            },
          });
          // 導入した拡張に知らせる（切り替えと同じトランザクション）
          await queueSiteEvent(tx, {
            orgId,
            siteId: pub.siteId,
            type: 'site.published',
            subjectId: pub.id,
          });
        });
      } catch (err) {
        if (err instanceof Cancelled) return { status: 'cancelled' };
        if (err instanceof SiteStopped) return fail(SITE_STOPPED);
        if (err instanceof ApprovalOutdated)
          return fail({ code: 'approval_outdated', message: err.message, retryable: false });
        throw err;
      }
      return { publicationId: pub.id, number: pub.number, pages: built.pageCount };
    },
  };
}

export const publishHandler = createPublishHandler();

class ApprovalOutdated extends Error {}
class SiteStopped extends Error {}

/**
 * 承認つきの公開版の承認が、今も使えるか（承認が取り消された・基準の配信中の公開版が変わった・素材が差し替えられた）。
 * 使えなければ理由の文言。サイトの行は呼び出し側で読み直す（切り替えの直前はロックの後）
 */
async function approvalIssueOf(
  tx: Tx,
  pub: SitePublication,
  doc: SiteDocument,
): Promise<string | null> {
  if (!pub.reviewId) return null;
  const [review] = await tx.select().from(siteReviews).where(eq(siteReviews.id, pub.reviewId));
  if (!review || review.status !== 'approved') return '承認が取り消されました';
  const [site] = await tx
    .select({ publishedPublicationId: sites.publishedPublicationId })
    .from(sites)
    .where(eq(sites.id, pub.siteId));
  const problem = await approvalProblem(tx, review, site ?? { publishedPublicationId: null }, doc);
  return problem ? approvalOutdatedError(review, problem).message : null;
}

/** 公開URL（パス）の一覧。管理画面の表示用 */
export function publishedPaths(manifest: PublicationManifest | null): string[] {
  if (!manifest) return [];
  return Object.keys(manifest.pages).map(pagePath);
}
