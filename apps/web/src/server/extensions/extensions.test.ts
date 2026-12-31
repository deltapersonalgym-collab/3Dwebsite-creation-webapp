/**
 * 拡張（M07）の結合試験：登録・審査・導入の同意・更新と戻し・無効化・停止・掲載の取り下げ・
 * 権限付き API（SDK のクライアントから実際のルートを呼ぶ）・イベントの署名つき配送と再試行・公式の連携。
 */
import { randomUUID } from 'node:crypto';
import {
  EXTENSION_API_VERSION,
  ExtensionApiError,
  ExtensionClient,
  PERMISSION_KEYS,
  verifyWebhook,
  type ExtensionManifestInput,
} from '@voxigon/extension-sdk';
import { and, eq, sql } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as analyticsRoute from '@/app/api/ext/v1/analytics/route';
import * as factRoute from '@/app/api/ext/v1/facts/[key]/route';
import * as factsRoute from '@/app/api/ext/v1/facts/route';
import * as submissionsRoute from '@/app/api/ext/v1/form-submissions/route';
import * as installationRoute from '@/app/api/ext/v1/installation/route';
import * as siteRoute from '@/app/api/ext/v1/site/route';
import * as tokenRoute from '@/app/api/ext/v1/token/route';
import { UI_LOCALES } from '@/i18n/locales';
import { OFFICIAL_TEXTS, type OfficialId } from '@/i18n/official-extensions';
import { FakeCrm } from '../../../test/fake-crm';
import { createOwner, lastEmailTo } from '../../../test/factories';
import { testDb } from '../../../test/db';
import { runAdminCommand } from '../admin';
import { resetConfigForTests } from '../config';
import { signToken } from '../crypto/secrets';
import { closeDb } from '../db/client';
import {
  auditEvents,
  businessFacts,
  extensionDeliveries,
  extensionInstallations,
  siteAnalyticsDaily,
  siteRevisions,
  formSubmissions,
  sites,
  users,
  rateLimits,
} from '../db/schema';
import { withOrg, withSystem } from '../db/tenant';
import { AppError } from '../errors';
import { editFixtureDoc } from '../ai/fixtures';
import { JobWorker } from '../jobs/worker';
import { checkSubmittedManifest, OFFICIAL_EXTENSIONS, type ManifestRefusal } from './platform';
import { resetServeCacheForTests, serveSite } from '../publish/serve';
import { getStorage } from '../storage';
import { createFact, reviewFact } from '../services/facts';
import { updateFormSettings } from '../services/forms';
import { updateAnalyticsSettings } from '../services/insights';
import { requestPublish } from '../services/publications';
import { createPublishHandler } from '../services/publish-build';
import { createSite, getDraft } from '../services/sites';
import {
  changeInstallationVersion,
  installExtension,
  listCatalog,
  listDeveloperExtensions,
  listInstallations,
  registerExtension,
  resetOfficialExtensionsForTests,
  retryExtensionDelivery,
  rotateExtensionSecret,
  setInstallationStatus,
  submitExtensionVersion,
  uninstallExtension,
  updateInstallationSettings,
} from '../services/extensions';
import {
  listExtensionsForReview,
  requireOperator,
  reviewExtensionVersion,
  setExtensionListing,
  suspendExtensionVersion,
  unsuspendExtensionVersion,
} from '../services/extension-review';
import { ACCESS_TOKEN_TTL_MS } from './api';
import { WebhookNetworkError, type WebhookSender } from '../forms/webhook';
import { createExtensionDeliverHandler } from './deliver';

const { db, close } = testDb();
const BASE = 'sites.localhost';
const FORM = 'sec_form000001';
const API_BASE = 'http://app.localhost:3000';

type Owner = Awaited<ReturnType<typeof createOwner>>;
let dev: Owner; // 拡張を開発する組織
let cust: Owner; // 導入する組織
let other: Owner; // 関係のない組織
let op: ReturnType<typeof requireOperator>;
let hooks: FakeCrm; // 拡張のサーバー・HubSpot・Slack の代わり
let siteId: string;
let host: string;
let seq = 0;
let ipSeq = 0;

beforeAll(async () => {
  hooks = new FakeCrm();
  await hooks.start();
  process.env.HUBSPOT_FORMS_API_URL = hooks.url;
  resetConfigForTests();
  resetOfficialExtensionsForTests();
  dev = await createOwner(db, { orgName: '拡張の開発元（試験）' });
  cust = await createOwner(db, { orgName: '拡張を使う会社（試験）' });
  other = await createOwner(db, { orgName: '関係のない会社（試験）' });
  const opOwner = await createOwner(db, { orgName: '運営（試験）' });
  const granted = await runAdminCommand(db, [
    'operator',
    'grant',
    opOwner.user.email.toUpperCase(),
  ]);
  expect(granted.code).toBe(0);
  const [u] = await withSystem(db, (tx) =>
    tx.select().from(users).where(eq(users.id, opOwner.user.id)),
  );
  op = requireOperator(db, u!);
});

afterAll(async () => {
  delete process.env.HUBSPOT_FORMS_API_URL;
  resetConfigForTests();
  await hooks.close();
  await closeDb();
  await close();
});

beforeEach(async () => {
  // 前の試験で積まれた配送を流しきり、応答の指定が混ざらないようにする
  await runDeliveries();
  hooks.reset();
  const s = await createSite(cust.ctx, { name: '拡張を使うサイト' });
  siteId = s.site.id;
  host = `${s.site.subdomain}.${BASE}`;
});

// ---------------------------------------------------------------------------
// 補助
// ---------------------------------------------------------------------------
function manifest(over: Partial<ExtensionManifestInput> = {}): ExtensionManifestInput {
  return {
    manifestVersion: 1,
    id: `acme.calendar${++seq}`,
    name: '営業カレンダー',
    version: '1.0.0',
    description: '営業日と休業日を表示します',
    publisher: { name: 'Acme 株式会社', url: 'https://acme.example' },
    engine: '^1.0.0',
    permissions: ['site.read', 'facts.read', 'forms.read'],
    webhook: { url: `${hooks.url}/hooks/ext`, events: ['site.published', 'form.submitted'] },
    settings: [
      { key: 'color', label: '色', type: 'text', default: '#123456' },
      { key: 'apiKey', label: '外部サービスの鍵', type: 'secret' },
    ],
    ...over,
  };
}

async function expectAppError(p: Promise<unknown>, status: number, code: string) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err, `${code} を期待`).toBeInstanceOf(AppError);
  expect((err as AppError).status).toBe(status);
  expect((err as AppError).code).toBe(code);
  return err as AppError;
}

/** 登録して承認された拡張（slug・秘密鍵・版の id） */
async function approvedExtension(over: Partial<ExtensionManifestInput> = {}) {
  const m = manifest(over);
  const r = await registerExtension(dev.ctx, { manifest: m });
  await reviewExtensionVersion(op, r.version.id, { decision: 'approve' });
  return { ...r, manifest: m, versionId: r.version.id };
}

async function install(
  extensionId: string,
  permissions: string[],
  settings: Record<string, unknown> = {},
) {
  const r = await installExtension(cust.ctx, siteId, {
    extensionId,
    acceptedPermissions: permissions,
    settings,
  });
  return r.installationId;
}

async function deliveries(installationId?: string) {
  return withOrg(db, cust.ctx.orgId, (tx) =>
    tx
      .select()
      .from(extensionDeliveries)
      .where(
        installationId
          ? eq(extensionDeliveries.installationId, installationId)
          : eq(extensionDeliveries.siteId, siteId),
      )
      .orderBy(extensionDeliveries.createdAt),
  );
}

async function runJobs(types: string[], send?: WebhookSender) {
  await db.execute(
    sql`update jobs set run_at = now() where status = 'queued' and org_id = ${cust.ctx.orgId}::uuid and type = any(${`{${types.join(',')}}`}::text[])`,
  );
  const w = new JobWorker({
    db,
    handlers: [createPublishHandler(), createExtensionDeliverHandler({ send })].filter((h) =>
      types.includes(h.type),
    ),
    leaseMs: 5000,
    orgIds: [cust.ctx.orgId],
  });
  while (await w.runOnce()) {
    // 積まれたジョブを順に実行する
  }
}

/** 再試行の待ちを飛ばして配送のジョブを流す */
async function runDeliveries(send?: WebhookSender) {
  await db.execute(
    sql`update jobs set run_at = now() where status = 'queued' and org_id = ${cust.ctx.orgId}::uuid and type = 'extension.deliver'`,
  );
  await runJobs(['extension.deliver'], send);
}

async function seedDocAndPublish() {
  const doc = editFixtureDoc();
  await withOrg(db, cust.ctx.orgId, async (tx) => {
    const [site] = await tx.select().from(sites).where(eq(sites.id, siteId));
    const number = site!.draftRevisionNumber + 1;
    const [rev] = await tx
      .insert(siteRevisions)
      .values({
        siteId,
        orgId: cust.ctx.orgId,
        number,
        parentRevisionId: site!.draftRevisionId,
        schemaVersion: doc.schemaVersion,
        document: doc,
        source: 'import',
        summary: '試験用のサイト',
      })
      .returning();
    await tx
      .update(sites)
      .set({ draftRevisionId: rev!.id, draftRevisionNumber: number })
      .where(eq(sites.id, siteId));
  });
  const draft = await getDraft(cust.ctx, siteId);
  await requestPublish(cust.ctx, siteId, {
    requestId: `req_${randomUUID()}`,
    revisionId: draft.revision.id,
  });
  await runJobs(['site.publish']);
}

async function submitForm(values: Record<string, string>) {
  resetServeCacheForTests();
  const path = `/_m/f/${FORM}`;
  const req = new Request(`http://${host}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'x-forwarded-for': `198.51.100.${(ipSeq++ % 250) + 1}`,
    },
    body: new URLSearchParams(values).toString(),
  });
  const res = await serveSite(req, host, path, {
    db,
    storage: getStorage(),
    cacheMs: 0,
    sitesBaseDomain: BASE,
    httpsOnly: false,
    now: Date.now,
  });
  expect(res.status).toBeLessThan(400);
}

/** SDK のクライアントの fetch を、このアプリの拡張 API のルートに直接つなぐ */
const routeFetch: typeof fetch = async (input, init) => {
  const url = new URL(String(input));
  const req = new NextRequest(url, init as ConstructorParameters<typeof NextRequest>[1]);
  const path = url.pathname.replace(/^\/api\/ext\/v1/, '');
  const none = { params: Promise.resolve({}) };
  const m = /^\/facts\/([^/]+)$/.exec(path);
  if (m && req.method === 'PUT')
    return factRoute.PUT(req, { params: Promise.resolve({ key: decodeURIComponent(m[1]!) }) });
  const table: Record<
    string,
    Record<string, (r: NextRequest, c: typeof none) => Promise<Response>>
  > = {
    '/token': { POST: tokenRoute.POST },
    '/installation': { GET: installationRoute.GET },
    '/site': { GET: siteRoute.GET },
    '/facts': { GET: factsRoute.GET },
    '/form-submissions': { GET: submissionsRoute.GET },
    '/analytics': { GET: analyticsRoute.GET },
  };
  const h = table[path]?.[req.method];
  if (!h) return new Response('not found', { status: 404 });
  return h(req, none);
};

const client = (extensionId: string, secret: string, installationId: string) =>
  new ExtensionClient({
    baseUrl: API_BASE,
    extensionId,
    secret,
    installationId,
    fetch: routeFetch,
  });

async function apiError(p: Promise<unknown>) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ExtensionApiError);
  return err as ExtensionApiError;
}

async function audits(action: string) {
  return withSystem(db, (tx) =>
    tx.select().from(auditEvents).where(eq(auditEvents.action, action)),
  );
}

// ---------------------------------------------------------------------------
// 登録と審査
// ---------------------------------------------------------------------------
describe('拡張の登録と審査', () => {
  it('manifest を検証して登録し、秘密鍵は登録の応答でだけ返す。審査で承認されるまでカタログに出ない', async () => {
    const m = manifest();
    const r = await registerExtension(dev.ctx, { manifest: JSON.stringify(m) });
    expect(r.secret).toMatch(/^vxs_[A-Za-z0-9_-]{40,}$/);
    expect(r.version.status).toBe('submitted');
    expect(r.version.compatible).toBe(true);

    let catalog = await listCatalog(cust.ctx, siteId);
    expect(catalog.find((c) => c.slug === m.id)).toBeUndefined();
    const mine = await listDeveloperExtensions(dev.ctx);
    expect(mine.find((e) => e.slug === m.id)?.versions[0]?.status).toBe('submitted');
    expect(JSON.stringify(mine)).not.toContain(r.secret);

    const review = await listExtensionsForReview(op);
    const entry = review.find((e) => e.slug === m.id)!;
    expect(entry.developer.orgName).toBe('拡張の開発元（試験）');
    expect(entry.versions[0]!.comparedWith).toBeNull();
    expect(entry.versions[0]!.addedPermissions.map((p) => p.key)).toEqual([
      'site.read',
      'facts.read',
      'forms.read',
    ]);
    // 公式の拡張も運営の一覧にある
    expect(
      review
        .filter((e) => e.official)
        .map((e) => e.slug)
        .sort(),
    ).toEqual(['voxigon.ga4', 'voxigon.hubspot-forms', 'voxigon.slack-notify']);

    await reviewExtensionVersion(op, r.version.id, { decision: 'approve', note: '確認しました' });
    catalog = await listCatalog(cust.ctx, siteId);
    const listed = catalog.find((c) => c.slug === m.id)!;
    expect(listed.latest.version).toBe('1.0.0');
    expect(listed.permissions.map((p) => p.label)).toEqual([
      'サイトの基本情報を読む',
      '事業情報を読む',
      'フォームの受信内容を読む',
    ]);
    // 公式が先頭
    expect(catalog.slice(0, 3).every((c) => c.official)).toBe(true);
    const mail = await lastEmailTo(db, dev.user.email);
    expect(mail?.subject).toContain('承認されました');
    expect((await audits('extension.approve')).some((a) => a.targetId === r.version.id)).toBe(true);
  });

  it('不正な manifest・互換でない engine・公式だけの権限・使用済みの id・古い版を断る', async () => {
    const bad = await expectAppError(
      registerExtension(dev.ctx, {
        manifest: { ...manifest(), id: 'NoDot', permissions: ['root'] },
      }),
      422,
      'manifest_invalid',
    );
    // The page words them in the language of the reader, so the answer has codes instead of sentences
    expect((bad.details as { issues: ManifestRefusal[] }).issues).toEqual([
      { path: 'id', code: 'extension_id' },
      { path: 'permissions.0', code: 'choice', params: { values: PERMISSION_KEYS.join(', ') } },
    ]);
    const inc = await expectAppError(
      registerExtension(dev.ctx, { manifest: manifest({ engine: '^2.0.0' }) }),
      422,
      'incompatible_engine',
    );
    expect(inc.details).toMatchObject({ engine: '^2.0.0', apiVersion: EXTENSION_API_VERSION });
    await expectAppError(
      registerExtension(dev.ctx, { manifest: manifest({ permissions: ['pages.measure'] }) }),
      422,
      'manifest_invalid',
    );
    await expectAppError(
      registerExtension(dev.ctx, {
        manifest: manifest({ webhook: { url: `http://${host}/hook`, events: [] } }),
      }),
      422,
      'manifest_invalid',
    );
    // プラットフォーム自身（管理画面のオリジン・公開サイトのホスト名）は拡張の URL に使えない
    for (const url of ['http://localhost:3000/blocks/x', 'http://shop.sites.localhost/blocks/x']) {
      const own = await expectAppError(
        registerExtension(dev.ctx, {
          manifest: manifest({
            blocks: [{ id: 'cal', name: '枠', url }],
            permissions: ['site.read', 'facts.read', 'forms.read', 'pages.embed'],
          }),
        }),
        422,
        'manifest_invalid',
      );
      expect((own.details as { issues: { path: string }[] }).issues[0]!.path).toBe('blocks.0.url');
    }
    // 開発・試験では、同じ手元のホストでも別のポート（別のオリジン）の拡張のサーバーは使える
    expect(
      checkSubmittedManifest(
        manifest({
          blocks: [{ id: 'cal', name: '枠', url: 'http://localhost:4020/blocks/x' }],
          permissions: ['site.read', 'facts.read', 'forms.read', 'pages.embed'],
        }),
      ).blocks[0]!.url,
    ).toBe('http://localhost:4020/blocks/x');
    const broken = await expectAppError(
      registerExtension(dev.ctx, { manifest: '{"broken":' }),
      422,
      'manifest_invalid',
    );
    expect(broken.details).toEqual({ issues: [{ path: '', code: 'json' }] });

    const m = manifest();
    const r = await registerExtension(dev.ctx, { manifest: m });
    await expectAppError(registerExtension(dev.ctx, { manifest: m }), 409, 'extension_id_taken');
    await expectAppError(
      submitExtensionVersion(dev.ctx, r.extension.id, { manifest: { ...m, version: '1.0.0' } }),
      409,
      'version_not_newer',
    );
    await expectAppError(
      submitExtensionVersion(dev.ctx, r.extension.id, {
        manifest: { ...m, id: 'acme.other', version: '1.1.0' },
      }),
      422,
      'manifest_id_mismatch',
    );
    // 他の組織からは版を出せない
    await expectAppError(
      submitExtensionVersion(other.ctx, r.extension.id, { manifest: { ...m, version: '1.1.0' } }),
      404,
      'not_found',
    );
  });

  it('却下には理由が必要で、開発者に理由を知らせる。運営者でなければ審査できない', async () => {
    const m = manifest();
    const r = await registerExtension(dev.ctx, { manifest: m });
    await expectAppError(
      reviewExtensionVersion(op, r.version.id, { decision: 'reject' }),
      400,
      'bad_request',
    );
    await reviewExtensionVersion(op, r.version.id, {
      decision: 'reject',
      note: 'プライバシーポリシーの URL を書いてください',
    });
    const mail = await lastEmailTo(db, dev.user.email);
    expect(mail?.subject).toContain('「営業カレンダー」1.0.0は承認されませんでした');
    expect(mail?.bodyText ?? '').toContain('プライバシーポリシーの URL を書いてください');
    expect((await listCatalog(cust.ctx, siteId)).find((c) => c.slug === m.id)).toBeUndefined();
    await expectAppError(
      reviewExtensionVersion(op, r.version.id, { decision: 'approve' }),
      409,
      'not_submitted',
    );
    expect(() => requireOperator(db, dev.user)).toThrow(AppError);
    expect(() => requireOperator(db, null)).toThrow(AppError);
  });

  it('運営者の付与・解除は管理コマンドで行い、監査に残す', async () => {
    const someone = await createOwner(db, { orgName: '運営の候補（試験）' });
    expect(
      (await runAdminCommand(db, ['operator', 'grant', someone.user.email])).message,
    ).toContain('運営者にしました');
    expect((await runAdminCommand(db, ['operator', 'list'])).message).toContain(someone.user.email);
    expect(
      (await runAdminCommand(db, ['operator', 'revoke', someone.user.email])).message,
    ).toContain('外しました');
    expect((await runAdminCommand(db, ['operator', 'list'])).message).not.toContain(
      someone.user.email,
    );
    expect((await runAdminCommand(db, ['operator', 'grant', 'nobody@example.test'])).code).toBe(1);
    expect((await runAdminCommand(db, ['unknown'])).code).toBe(2);
    const a = await audits('platform.operator_grant');
    expect(a.some((x) => x.targetId === someone.user.id)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 導入・同意・更新・戻し・無効化
// ---------------------------------------------------------------------------
describe('サイトへの導入', () => {
  it('権限への同意と設定の検証を求め、秘密の設定は暗号化して画面に返さない。導入を拡張に知らせる', async () => {
    const e = await approvedExtension();
    await expectAppError(
      installExtension(cust.ctx, siteId, {
        extensionId: e.extension.id,
        acceptedPermissions: ['site.read'],
      }),
      409,
      'permissions_not_accepted',
    );
    const instId = await install(e.extension.id, ['forms.read', 'site.read', 'facts.read'], {
      apiKey: 'sk-live-secret-value',
    });
    await expectAppError(
      installExtension(cust.ctx, siteId, {
        extensionId: e.extension.id,
        acceptedPermissions: ['site.read', 'facts.read', 'forms.read'],
      }),
      409,
      'already_installed',
    );
    const [view] = await listInstallations(cust.ctx, siteId);
    expect(view!.id).toBe(instId);
    expect(view!.effective).toBe('active');
    expect(view!.settings).toEqual({ color: '#123456' });
    expect(view!.settingFields.find((f) => f.key === 'apiKey')?.configured).toBe(true);
    expect(JSON.stringify(view)).not.toContain('sk-live-secret-value');
    const [stored] = await withOrg(db, cust.ctx.orgId, (tx) =>
      tx.select().from(extensionInstallations).where(eq(extensionInstallations.id, instId)),
    );
    expect(stored!.secretSettingsEnc).not.toContain('sk-live');
    // 監査にも秘密の値は残さない
    const a = (await audits('extension.install')).find((x) => x.targetId === instId)!;
    expect(JSON.stringify(a.data)).not.toContain('sk-live');

    // 他の組織からは見えず、操作できない
    await expectAppError(listInstallations(other.ctx, siteId), 404, 'not_found');
    await expectAppError(
      setInstallationStatus(other.ctx, siteId, instId, { status: 'disabled' }),
      404,
      'not_found',
    );

    // 導入の通知は署名つきで拡張のサーバーに届く
    await runDeliveries();
    const req = hooks.requests.find(
      (r) => r.headers['x-voxigon-event'] === 'installation.created',
    )!;
    expect(req.path).toBe('/hooks/ext');
    const ev = verifyWebhook(e.secret, req.body, req.headers);
    expect(ev).toMatchObject({
      type: 'installation.created',
      apiVersion: EXTENSION_API_VERSION,
      extensionId: e.manifest.id,
      installationId: instId,
      siteId,
      data: { version: '1.0.0', permissions: ['site.read', 'facts.read', 'forms.read'] },
    });
    expect(req.headers['idempotency-key']).toBe(ev.id);
    expect(req.body).not.toContain('sk-live');
    expect(() => verifyWebhook('vxs_wrong', req.body, req.headers)).toThrow(/一致しません/);

    // 秘密の設定は空で送れば保ち、値を送れば替わる
    await updateInstallationSettings(cust.ctx, siteId, instId, {
      settings: { color: '#ff0000', apiKey: '' },
    });
    const c = client(e.manifest.id, e.secret, instId);
    expect((await c.getInstallation()).settings).toEqual({
      color: '#ff0000',
      apiKey: 'sk-live-secret-value',
    });
    await expectAppError(
      updateInstallationSettings(cust.ctx, siteId, instId, {
        settings: { color: 'x'.repeat(2000) },
      }),
      422,
      'settings_invalid',
    );
  });

  it('新しい版への更新は増えた権限への同意を求め、前の版へ戻せる。どちらも監査に残る', async () => {
    const e = await approvedExtension();
    const instId = await install(e.extension.id, ['site.read', 'facts.read', 'forms.read']);
    const v2 = await submitExtensionVersion(dev.ctx, e.extension.id, {
      manifest: {
        ...e.manifest,
        version: '1.1.0',
        permissions: ['site.read', 'facts.read', 'forms.read', 'facts.write'],
      },
    });
    // 審査待ちの版は更新に出ない
    expect((await listInstallations(cust.ctx, siteId))[0]!.update).toBeNull();
    await expectAppError(
      changeInstallationVersion(cust.ctx, siteId, instId, {
        versionId: v2.id,
        acceptedPermissions: ['site.read', 'facts.read', 'forms.read', 'facts.write'],
      }),
      409,
      'version_not_approved',
    );
    await reviewExtensionVersion(op, v2.id, { decision: 'approve' });
    const review = await listExtensionsForReview(op);
    expect(
      review.find((x) => x.slug === e.manifest.id)!.versions.find((v) => v.id === v2.id)!,
    ).toMatchObject({
      comparedWith: '1.0.0',
      addedPermissions: [{ key: 'facts.write', label: '事業情報を登録・更新する' }],
    });

    let [view] = await listInstallations(cust.ctx, siteId);
    expect(view!.update).toMatchObject({ version: '1.1.0', added: ['facts.write'] });
    await expectAppError(
      changeInstallationVersion(cust.ctx, siteId, instId, {
        versionId: v2.id,
        acceptedPermissions: ['site.read', 'facts.read', 'forms.read'],
      }),
      409,
      'permissions_not_accepted',
    );
    const up = await changeInstallationVersion(cust.ctx, siteId, instId, {
      versionId: v2.id,
      acceptedPermissions: ['site.read', 'facts.read', 'forms.read', 'facts.write'],
    });
    expect(up).toEqual({ version: '1.1.0', previousVersion: '1.0.0', direction: 'update' });
    [view] = await listInstallations(cust.ctx, siteId);
    expect(view!.version.version).toBe('1.1.0');
    expect(view!.previousVersionId).toBe(e.versionId);
    expect(view!.update).toBeNull();

    const back = await changeInstallationVersion(cust.ctx, siteId, instId, {
      versionId: e.versionId,
      acceptedPermissions: ['site.read', 'facts.read', 'forms.read'],
    });
    expect(back.direction).toBe('rollback');
    [view] = await listInstallations(cust.ctx, siteId);
    expect(view!.permissions.map((p) => p.key)).not.toContain('facts.write');
    expect((await audits('extension.update')).some((a) => a.targetId === instId)).toBe(true);
    expect((await audits('extension.rollback')).some((a) => a.targetId === instId)).toBe(true);

    await runDeliveries();
    const updated = hooks.requests
      .filter((r) => r.headers['x-voxigon-event'] === 'installation.updated')
      .map((r) => verifyWebhook(e.secret, r.body, r.headers));
    expect(
      updated.map((u) => (u.data as { version: string; previousVersion: string }).version),
    ).toEqual(expect.arrayContaining(['1.1.0', '1.0.0']));
  });

  it('無効にするとイベントと API が止まり、有効に戻すと再開する', async () => {
    const e = await approvedExtension();
    const instId = await install(e.extension.id, ['site.read', 'facts.read', 'forms.read']);
    const c = client(e.manifest.id, e.secret, instId);
    await c.getSite();
    await setInstallationStatus(cust.ctx, siteId, instId, { status: 'disabled' });
    const err = await apiError(c.getSite());
    expect(err.status).toBe(403);
    expect(err.code).toBe('installation_disabled');
    await seedDocAndPublish();
    expect((await deliveries(instId)).filter((d) => d.eventType === 'site.published')).toHaveLength(
      0,
    );
    await runDeliveries();
    // 無効化の通知だけは届く
    expect(hooks.requests.map((r) => r.headers['x-voxigon-event'])).toEqual(
      expect.arrayContaining(['installation.created', 'installation.disabled']),
    );
    await setInstallationStatus(cust.ctx, siteId, instId, { status: 'active' });
    expect((await c.getSite()).name).toBe('拡張を使うサイト');
    expect((await audits('extension.disable')).some((a) => a.targetId === instId)).toBe(true);
  });

  it('削除すると拡張に知らせ、そのあとの鍵の発行・API は使えない', async () => {
    const e = await approvedExtension();
    const instId = await install(e.extension.id, ['site.read', 'facts.read', 'forms.read']);
    const c = client(e.manifest.id, e.secret, instId);
    await c.getSite();
    await uninstallExtension(cust.ctx, siteId, instId);
    expect(await listInstallations(cust.ctx, siteId)).toEqual([]);
    const err = await apiError(c.getSite());
    expect(err.status).toBe(404);
    await runDeliveries();
    const del = hooks.requests.find(
      (r) => r.headers['x-voxigon-event'] === 'installation.deleted',
    )!;
    expect(verifyWebhook(e.secret, del.body, del.headers)).toMatchObject({
      type: 'installation.deleted',
      installationId: instId,
    });
    const [d] = (await deliveries()).filter((x) => x.eventType === 'installation.deleted');
    expect(d!.status).toBe('sent');
    expect(d!.installationId).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 拡張 API（SDK のクライアント → ルート）
// ---------------------------------------------------------------------------
describe('拡張 API', () => {
  it('鍵の交換は拡張の秘密鍵が必要で、導入した拡張の導入にだけ発行する', async () => {
    const e = await approvedExtension();
    const f = await approvedExtension();
    const instId = await install(e.extension.id, ['site.read', 'facts.read', 'forms.read']);
    const instF = await install(f.extension.id, ['site.read', 'facts.read', 'forms.read']);

    let err = await apiError(client(e.manifest.id, 'vxs_wrong', instId).getSite());
    expect([err.status, err.code]).toEqual([401, 'invalid_client']);
    // 間違った鍵は、拡張の回数に数えない（id は公開なので、数えると他人が拡張を止められる）
    const counted = () =>
      db
        .select()
        .from(rateLimits)
        .where(eq(rateLimits.key, `ext-token:${e.manifest.id}`));
    expect(await counted()).toHaveLength(0);
    // 他の拡張の導入の鍵は発行しない
    err = await apiError(client(e.manifest.id, e.secret, instF).getSite());
    expect(err.status).toBe(404);
    // 秘密鍵を作り直すと古い鍵は使えない
    const rotated = await rotateExtensionSecret(dev.ctx, e.extension.id);
    err = await apiError(client(e.manifest.id, e.secret, instId).getSite());
    expect(err.code).toBe('invalid_client');
    expect((await client(e.manifest.id, rotated.secret, instId).getSite()).id).toBe(siteId);
    expect((await counted())[0]?.count).toBe(2);

    // Bearer なし・偽の鍵・期限切れ
    const call = (auth?: string) =>
      siteRoute.GET(
        new NextRequest(`${API_BASE}/api/ext/v1/site`, {
          headers: auth ? { authorization: auth } : {},
        }),
        { params: Promise.resolve({}) },
      );
    expect((await call()).status).toBe(401);
    expect((await call('Bearer vxa_forged.value')).status).toBe(401);
    const expired = `vxa_${signToken('ext-access', { i: instId, e: e.extension.id, x: Date.now() - 1 })}`;
    const res = await call(`Bearer ${expired}`);
    expect(res.status).toBe(401);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('token_expired');
    // 他の拡張 id と組み合わせた鍵は使えない
    const mixed = `vxa_${signToken('ext-access', { i: instId, e: f.extension.id, x: Date.now() + ACCESS_TOKEN_TTL_MS })}`;
    expect((await call(`Bearer ${mixed}`)).status).toBe(401);
  });

  it('許可された権限の範囲で、導入したサイトのデータだけを返す', async () => {
    await seedDocAndPublish();
    const e = await approvedExtension({
      permissions: ['site.read', 'facts.read', 'forms.read', 'analytics.read'],
    });
    const instId = await install(e.extension.id, [
      'site.read',
      'facts.read',
      'forms.read',
      'analytics.read',
    ]);
    const c = client(e.manifest.id, e.secret, instId);

    const site = await c.getSite();
    expect(site.id).toBe(siteId);
    expect(site.url).toMatch(/^http:\/\/.+\.sites\.localhost.*\/$/);
    expect(site.pages.map((p) => p.path)).toContain('/contact');

    // 確認済みの事業情報だけ（未確認は返さない）
    const verified = await createFact(cust.ctx, siteId, {
      key: 'company.hours',
      category: 'company',
      label: '営業時間',
      value: '平日 9:00〜18:00',
    });
    await reviewFact(cust.ctx, siteId, verified.id, { status: 'verified' });
    await createFact(cust.ctx, siteId, {
      key: 'company.draft',
      category: 'company',
      label: '下書き',
      value: '未確認',
    });
    const facts = await c.listFacts();
    expect(facts.map((x) => x.key)).toEqual(['company.hours']);

    // 他の組織のサイトの事業情報は混ざらない
    const otherSite = await createSite(other.ctx, { name: '別の会社のサイト' });
    const of = await createFact(other.ctx, otherSite.site.id, {
      key: 'company.hours',
      category: 'company',
      label: '営業時間',
      value: '他社の値',
    });
    await reviewFact(other.ctx, otherSite.site.id, of.id, { status: 'verified' });
    expect(JSON.stringify(await c.listFacts())).not.toContain('他社の値');

    await updateFormSettings(cust.ctx, siteId, {
      notifyEmails: [],
      webhookUrl: null,
      documents: {},
    });
    await submitForm({ name: '山田 花子', email: 'hanako@example.com' });
    const subs = await c.listFormSubmissions({ limit: 10 });
    expect(subs).toHaveLength(1);
    expect(subs[0]).toMatchObject({ formId: FORM, pagePath: '/contact' });
    expect(subs[0]!.fields.find((x) => x.name === 'email')?.value).toBe('hanako@example.com');
    const later = await c.listFormSubmissions({
      since: new Date(Date.now() + 60_000).toISOString(),
    });
    expect(later).toHaveLength(0);

    const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
    await withOrg(db, cust.ctx.orgId, (tx) =>
      tx.insert(siteAnalyticsDaily).values([
        {
          orgId: cust.ctx.orgId,
          siteId,
          day: today,
          path: '/',
          source: 'search',
          refHost: 'google.com',
          device: 'mobile',
          pageviews: 3,
          entrances: 2,
        },
        {
          orgId: cust.ctx.orgId,
          siteId,
          day: today,
          path: '/',
          source: 'search',
          refHost: 'bing.com',
          device: 'desktop',
          pageviews: 2,
          entrances: 1,
        },
      ]),
    );
    const a = await c.getAnalytics(7);
    expect(a).toEqual([{ date: today, path: '/', source: 'search', pageviews: 5, entrances: 3 }]);
    expect((await apiError(c.getAnalytics(365))).status).toBe(400);
  });

  it('許可されていない権限の API は 403 で、権限の名前を示す。facts.write は未確認として登録する', async () => {
    const e = await approvedExtension({
      permissions: ['site.read', 'facts.write'],
      webhook: undefined,
    });
    const instId = await install(e.extension.id, ['site.read', 'facts.write']);
    const c = client(e.manifest.id, e.secret, instId);
    for (const call of [
      () => c.listFacts(),
      () => c.listFormSubmissions(),
      () => c.getAnalytics(),
    ]) {
      const err = await apiError(call());
      expect([err.status, err.code]).toEqual([403, 'permission_denied']);
    }
    expect((await apiError(c.listFacts())).message).toContain('事業情報を読む');

    const created = await c.putFact('company.holidays', { label: '定休日', value: '日曜・祝日' });
    expect(created).toMatchObject({
      key: 'company.holidays',
      status: 'unverified',
      value: '日曜・祝日',
    });
    const [row] = await withOrg(db, cust.ctx.orgId, (tx) =>
      tx
        .select()
        .from(businessFacts)
        .where(and(eq(businessFacts.siteId, siteId), eq(businessFacts.key, 'company.holidays'))),
    );
    expect(row).toMatchObject({
      source: 'extension',
      sourceDetail: e.manifest.id,
      status: 'unverified',
    });
    // 確認済みの値を変えると未確認に戻る
    await reviewFact(cust.ctx, siteId, row!.id, { status: 'verified' });
    const changed = await c.putFact('company.holidays', { label: '定休日', value: '日曜' });
    expect(changed.status).toBe('unverified');
    const err = await apiError(c.putFact('Bad Key', { label: 'x', value: 'y' }));
    expect(err.status).toBe(400);
    expect(
      (await audits('fact.update')).some(
        (a) => (a.data as { extension?: string }).extension === e.manifest.id,
      ),
    ).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// イベントの配送
// ---------------------------------------------------------------------------
describe('イベントの配送', () => {
  it('公開とフォームの受信を、受け取りを選んだ拡張に署名つきで送る。5xx は送り直し、4xx は失敗として手動で送り直せる', async () => {
    const e = await approvedExtension();
    const quiet = await approvedExtension({
      permissions: ['site.read'],
      webhook: { url: `${hooks.url}/hooks/quiet`, events: [] },
    });
    const instId = await install(e.extension.id, ['site.read', 'facts.read', 'forms.read']);
    await install(quiet.extension.id, ['site.read']);
    await runDeliveries();
    hooks.reset();

    await seedDocAndPublish();
    hooks.respondWith(503, 1);
    await runDeliveries();
    let pub = (await deliveries(instId)).find((d) => d.eventType === 'site.published')!;
    expect(pub.status).toBe('retrying');
    expect(pub.lastError).toMatchObject({ code: 'http_error', httpStatus: 503 });
    await runDeliveries();
    pub = (await deliveries(instId)).find((d) => d.eventType === 'site.published')!;
    expect(pub.status).toBe('sent');
    expect(pub.attempts).toBe(2);
    const sent = hooks.requests.filter((r) => r.headers['x-voxigon-event'] === 'site.published');
    expect(sent).toHaveLength(2);
    // 送り直しても同じイベントの id
    expect(new Set(sent.map((r) => r.headers['idempotency-key'])).size).toBe(1);
    const ev = verifyWebhook(e.secret, sent[1]!.body, sent[1]!.headers);
    expect(ev.type).toBe('site.published');
    const data = ev.data as { url: string; pages: { path: string }[]; number: number };
    expect(data.pages.map((p) => p.path)).toContain('/contact');
    expect(data.url).toContain('.sites.localhost');
    // 受け取りを選んでいない拡張には送らない
    expect(hooks.requests.some((r) => r.path === '/hooks/quiet')).toBe(false);

    // フォームの受信：4xx は送り直さない
    await updateFormSettings(cust.ctx, siteId, {
      notifyEmails: [],
      webhookUrl: null,
      documents: {},
    });
    hooks.respondWith(410, 1);
    await submitForm({ name: '佐藤 一郎', email: 'ichiro@example.com' });
    await runDeliveries();
    let form = (await deliveries(instId)).find((d) => d.eventType === 'form.submitted')!;
    expect(form.status).toBe('failed');
    expect(form.data).toBeNull(); // 個人情報は配送の記録に保存しない
    const view = (await listInstallations(cust.ctx, siteId)).find((v) => v.id === instId)!;
    expect(view.deliveries.find((d) => d.id === form.id)?.canRetry).toBe(true);
    await expectAppError(retryExtensionDelivery(other.ctx, siteId, form.id), 404, 'not_found');
    await retryExtensionDelivery(cust.ctx, siteId, form.id);
    await runDeliveries();
    form = (await deliveries(instId)).find((d) => d.eventType === 'form.submitted')!;
    expect(form.status).toBe('sent');
    const fr = hooks.requests
      .filter((r) => r.headers['x-voxigon-event'] === 'form.submitted')
      .at(-1)!;
    const fe = verifyWebhook(e.secret, fr.body, fr.headers);
    expect((fe.data as { fields: { name: string; value: string }[] }).fields).toContainEqual(
      expect.objectContaining({ name: 'email', value: 'ichiro@example.com' }),
    );
    await expectAppError(retryExtensionDelivery(cust.ctx, siteId, form.id), 400, 'bad_request');
  });

  it('送る前に権限・状態を確かめ直す（停止・無効になった後の配送は送らない）', async () => {
    const e = await approvedExtension();
    const instId = await install(e.extension.id, ['site.read', 'facts.read', 'forms.read']);
    await runDeliveries();
    hooks.reset();
    await seedDocAndPublish(); // site.published を積む
    await setInstallationStatus(cust.ctx, siteId, instId, { status: 'disabled' });
    await runDeliveries();
    const pub = (await deliveries(instId)).find((d) => d.eventType === 'site.published')!;
    expect(pub.status).toBe('skipped');
    expect(pub.lastError).toMatchObject({ code: 'disabled' });
    expect(hooks.requests.some((r) => r.headers['x-voxigon-event'] === 'site.published')).toBe(
      false,
    );
  });
});

// ---------------------------------------------------------------------------
// 運営者の停止・掲載の取り下げ
// ---------------------------------------------------------------------------
describe('運営者の停止と掲載の取り下げ', () => {
  it('版を停止すると導入先の API・イベントが止まり、導入した組織と開発者に知らせる。動く版へ戻せる', async () => {
    const e = await approvedExtension();
    const instId = await install(e.extension.id, ['site.read', 'facts.read', 'forms.read']);
    const v2 = await submitExtensionVersion(dev.ctx, e.extension.id, {
      manifest: { ...e.manifest, version: '1.0.1' },
    });
    await reviewExtensionVersion(op, v2.id, { decision: 'approve' });
    await changeInstallationVersion(cust.ctx, siteId, instId, {
      versionId: v2.id,
      acceptedPermissions: ['site.read', 'facts.read', 'forms.read'],
    });
    const c = client(e.manifest.id, e.secret, instId);
    await c.getSite();

    await expect(suspendExtensionVersion(op, v2.id, { reason: '' })).rejects.toThrow(
      '停止する理由を書いてください',
    );
    const s = await suspendExtensionVersion(op, v2.id, {
      reason: '外部への不審な送信が見つかったため',
    });
    expect(s.installations).toBe(1);
    const err = await apiError(c.getSite());
    expect([err.status, err.code]).toEqual([403, 'version_suspended']);
    let [view] = await listInstallations(cust.ctx, siteId);
    expect(view!.effective).toBe('suspended');
    expect(view!.versions.map((v) => v.version)).toEqual(['1.0.0']);
    const mail = await lastEmailTo(db, cust.user.email);
    expect(mail?.subject).toContain('「営業カレンダー」を停止しました');
    expect(mail?.bodyText ?? '').toContain('外部への不審な送信が見つかったため');
    expect((await lastEmailTo(db, dev.user.email))?.subject).toContain('停止しました');

    // 停止中の版は導入・切り替えの対象にならず、イベントも送らない
    await seedDocAndPublish();
    expect((await deliveries(instId)).filter((d) => d.eventType === 'site.published')).toHaveLength(
      0,
    );
    await expectAppError(
      changeInstallationVersion(cust.ctx, siteId, instId, {
        versionId: v2.id,
        acceptedPermissions: ['site.read', 'facts.read', 'forms.read'],
      }),
      409,
      'same_version',
    );
    // 動く版へ戻す
    await changeInstallationVersion(cust.ctx, siteId, instId, {
      versionId: e.versionId,
      acceptedPermissions: ['site.read', 'facts.read', 'forms.read'],
    });
    [view] = await listInstallations(cust.ctx, siteId);
    expect(view!.effective).toBe('active');
    expect((await c.getSite()).id).toBe(siteId);
    await expectAppError(
      changeInstallationVersion(cust.ctx, siteId, instId, {
        versionId: v2.id,
        acceptedPermissions: ['site.read', 'facts.read', 'forms.read'],
      }),
      409,
      'version_suspended',
    );
    await unsuspendExtensionVersion(op, v2.id);
    expect((await listInstallations(cust.ctx, siteId))[0]!.update?.version).toBe('1.0.1');
    expect((await audits('extension.suspend')).some((a) => a.targetId === v2.id)).toBe(true);
  });

  it('掲載を取り下げると新しい導入はできないが、導入済みのサイトは動き続ける', async () => {
    const e = await approvedExtension();
    const instId = await install(e.extension.id, ['site.read', 'facts.read', 'forms.read']);
    await expectAppError(
      setExtensionListing(op, e.extension.id, { listed: false }),
      400,
      'bad_request',
    );
    await setExtensionListing(op, e.extension.id, {
      listed: false,
      reason: '開発元の連絡先が確認できないため',
    });
    expect(
      (await listCatalog(cust.ctx, siteId)).find((c) => c.slug === e.manifest.id),
    ).toBeUndefined();
    const s2 = await createSite(cust.ctx, { name: '二つ目のサイト' });
    await expectAppError(
      installExtension(cust.ctx, s2.site.id, {
        extensionId: e.extension.id,
        acceptedPermissions: ['site.read', 'facts.read', 'forms.read'],
      }),
      409,
      'extension_delisted',
    );
    const [view] = await listInstallations(cust.ctx, siteId);
    expect(view!.extension.delisted).toBe(true);
    expect((await client(e.manifest.id, e.secret, instId).getSite()).id).toBe(siteId);
    await setExtensionListing(op, e.extension.id, { listed: true });
    expect(
      (await listCatalog(cust.ctx, siteId)).find((c) => c.slug === e.manifest.id),
    ).toBeDefined();
  });

  it('互換でない engine の版は承認できない', async () => {
    const m = manifest();
    const r = await registerExtension(dev.ctx, { manifest: m });
    // 提出後に互換範囲が変わった場合を、保存済みの manifest を書き換えて再現する
    await withSystem(db, (tx) =>
      tx.execute(
        sql`update extension_versions set manifest = jsonb_set(manifest, '{engine}', '"^9.0.0"') where id = ${r.version.id}::uuid`,
      ),
    );
    await expectAppError(
      reviewExtensionVersion(op, r.version.id, { decision: 'approve' }),
      422,
      'incompatible_engine',
    );
  });
});

// ---------------------------------------------------------------------------
// 公式の拡張
// ---------------------------------------------------------------------------
describe('公式の拡張（GA4・HubSpot・Slack）', () => {
  it('have texts for each of their settings in every language', () => {
    for (const { manifest } of OFFICIAL_EXTENSIONS)
      for (const locale of UI_LOCALES) {
        const text = OFFICIAL_TEXTS[locale][manifest.id as OfficialId];
        expect(Object.keys(text.fields).sort()).toEqual(
          manifest.settings!.map((s) => s.key).sort(),
        );
      }
  });

  const official = async (slug: string) =>
    (await listCatalog(cust.ctx, siteId)).find((c) => c.slug === slug)!;

  it('GA4 は計測の方式が「同意した訪問者だけ」のサイトでだけ導入でき、測定 ID を検証する', async () => {
    const ga = await official('voxigon.ga4');
    expect(ga.official).toBe(true);
    expect(ga.permissions.map((p) => p.key)).toEqual(['pages.measure']);
    await expectAppError(
      install(ga.extensionId, ['pages.measure'], { measurementId: 'G-ABC123DEF4' }),
      409,
      'consent_mode_required',
    );
    await updateAnalyticsSettings(cust.ctx, siteId, { mode: 'consent_required' });
    const bad = await expectAppError(
      install(ga.extensionId, ['pages.measure'], { measurementId: 'UA-1' }),
      422,
      'settings_invalid',
    );
    expect(bad.details).toEqual({ fields: { measurementId: { code: 'ga4_id' } } });
    const instId = await install(ga.extensionId, ['pages.measure'], {
      measurementId: 'G-ABC123DEF4',
    });
    expect((await listInstallations(cust.ctx, siteId))[0]).toMatchObject({
      id: instId,
      effective: 'active',
    });
    // 公式の拡張には Webhook がないので導入の通知は積まない
    expect(await deliveries(instId)).toEqual([]);
  });

  it('does not try again when the address leads into the internal network', async () => {
    await seedDocAndPublish();
    await updateFormSettings(cust.ctx, siteId, {
      notifyEmails: [],
      webhookUrl: null,
      documents: {},
    });
    const hs = await official('voxigon.hubspot-forms');
    const instId = await install(hs.extensionId, ['forms.read'], {
      portalId: '123456',
      formGuid: '1a2b3c4d-1a2b-1a2b-1a2b-1a2b3c4d5e6f',
    });
    await submitForm({ name: '鈴木 次郎', email: 'jiro@example.com' });
    let calls = 0;
    const refused: WebhookSender = async () => {
      calls++;
      throw new WebhookNetworkError('internal address', 'webhook_private');
    };
    await runDeliveries(refused);
    await runDeliveries(refused);
    expect(calls).toBe(1);
    expect((await deliveries(instId))[0]).toMatchObject({ status: 'failed', attempts: 1 });
  });

  it('HubSpot にはフォームの送信を項目の対応に従って送り、5xx は送り直す', async () => {
    await seedDocAndPublish();
    await updateFormSettings(cust.ctx, siteId, {
      notifyEmails: [],
      webhookUrl: null,
      documents: {},
    });
    const hs = await official('voxigon.hubspot-forms');
    const bad = await expectAppError(
      install(hs.extensionId, ['forms.read'], { portalId: 'abc', fieldMap: 'name' }),
      422,
      'settings_invalid',
    );
    expect(bad.details).toEqual({
      fields: {
        portalId: { code: 'hubspot_portal' },
        formGuid: { code: 'required' },
        fieldMap: { code: 'hubspot_map' },
      },
    });
    const guid = '1a2b3c4d-1a2b-1a2b-1a2b-1a2b3c4d5e6f';
    const instId = await install(hs.extensionId, ['forms.read'], {
      portalId: '123456',
      formGuid: guid,
      fieldMap: 'name=firstname',
    });
    hooks.respondWith(500, 1);
    await submitForm({ name: '鈴木 次郎', email: 'jiro@example.com' });
    await runDeliveries();
    expect((await deliveries(instId))[0]!.status).toBe('retrying');
    await runDeliveries();
    const [d] = await deliveries(instId);
    expect(d!.status).toBe('sent');
    const req = hooks.requests.at(-1)!;
    expect(req.path).toBe(`/submissions/v3/integration/submit/123456/${guid}`);
    expect(req.headers['x-voxigon-signature']).toBeUndefined();
    const body = JSON.parse(req.body) as {
      fields: { name: string; value: string }[];
      context: { pageName: string };
    };
    expect(body.fields).toEqual(
      expect.arrayContaining([
        { objectTypeId: '0-1', name: 'firstname', value: '鈴木 次郎' },
        { objectTypeId: '0-1', name: 'email', value: 'jiro@example.com' },
      ]),
    );
    expect(body.context.pageName).toContain('資料請求');
  });

  it('Slack には既定で受付の通知だけを送り（個人情報なし）、選んだときだけ送信内容を含める', async () => {
    await seedDocAndPublish();
    await updateFormSettings(cust.ctx, siteId, {
      notifyEmails: [],
      webhookUrl: null,
      documents: {},
    });
    const sl = await official('voxigon.slack-notify');
    await expectAppError(install(sl.extensionId, ['forms.read'], {}), 422, 'settings_invalid');
    const instId = await install(sl.extensionId, ['forms.read'], {
      webhookUrl: `${hooks.url}/slack/T000/B000/xyz`,
    });
    const [view] = await listInstallations(cust.ctx, siteId);
    expect(JSON.stringify(view)).not.toContain('/slack/T000');
    await submitForm({ name: '高橋 三郎', email: 'saburo@example.com' });
    await runDeliveries();
    let req = hooks.requests.at(-1)!;
    expect(req.path).toBe('/slack/T000/B000/xyz');
    let text = (JSON.parse(req.body) as { text: string }).text;
    expect(text).toContain('資料請求');
    expect(text).not.toContain('saburo@example.com');

    await updateInstallationSettings(cust.ctx, siteId, instId, {
      settings: { includeFields: true },
    });
    await submitForm({ name: '高橋 三郎', email: 'saburo2@example.com' });
    await runDeliveries();
    req = hooks.requests.at(-1)!;
    text = (JSON.parse(req.body) as { text: string }).text;
    expect(text).toContain('saburo2@example.com');
    expect((await deliveries(instId)).every((d) => d.status === 'sent')).toBe(true);
  });

  it('shows in Slack what others wrote as text: nobody is called and no link is hidden', async () => {
    await seedDocAndPublish();
    const sl = await official('voxigon.slack-notify');
    await install(sl.extensionId, ['forms.read'], {
      webhookUrl: `${hooks.url}/slack/T000/B000/xyz`,
      includeFields: true,
    });
    const hs = await official('voxigon.hubspot-forms');
    await install(hs.extensionId, ['forms.read'], {
      portalId: '123456',
      formGuid: '1a2b3c4d-1a2b-1a2b-1a2b-1a2b3c4d5e6f',
    });
    const value = '<!channel> <https://evil.example|請求書> R&D &lt;';
    await submitForm({ name: value, email: 'shiro@example.com' });
    await withOrg(db, cust.ctx.orgId, async (tx) => {
      await tx.update(sites).set({ name: 'A&B <!here>' }).where(eq(sites.id, siteId));
      const [sub] = await tx
        .select()
        .from(formSubmissions)
        .where(eq(formSubmissions.siteId, siteId));
      await tx
        .update(formSubmissions)
        .set({
          formHeading: '<@U0001>',
          pageSlug: '<x>',
          fields: sub!.fields.map((f) => ({ ...f, label: `<${f.label}>` })),
        })
        .where(eq(formSubmissions.id, sub!.id));
    });
    hooks.requests.length = 0;
    await runDeliveries();
    const bodyFor = (path: string) =>
      hooks.requests.find((r) => r.path.startsWith(path))!.body as string;
    const { text } = JSON.parse(bodyFor('/slack/')) as { text: string };
    expect(text).toContain('*A&amp;B &lt;!here&gt;* のフォーム「&lt;@U0001&gt;」（/&lt;x&gt;）');
    expect(text).toContain(
      '&gt;：&lt;!channel&gt; &lt;https://evil.example|請求書&gt; R&amp;D &amp;lt;',
    );
    expect(text).not.toMatch(/[<>]/);
    // HubSpot takes the fields as they are
    const sent = JSON.parse(bodyFor('/submissions/')) as {
      fields: { value: string }[];
      context: { pageName: string };
    };
    expect(sent.fields.map((f) => f.value)).toContain(value);
    expect(sent.context.pageName).toBe('A&B <!here>：<@U0001>');
  });
});

// ---------------------------------------------------------------------------
// 組織の分離（RLS）
// ---------------------------------------------------------------------------
describe('組織の分離', () => {
  it('導入・配送の行は導入した組織の中でだけ読め、拡張の表は開発した組織の中でだけ読める', async () => {
    const e = await approvedExtension();
    const instId = await install(e.extension.id, ['site.read', 'facts.read', 'forms.read']);
    const seen = (orgId: string) =>
      withOrg(db, orgId, async (tx) => ({
        inst: (
          await tx
            .select()
            .from(extensionInstallations)
            .where(eq(extensionInstallations.id, instId))
        ).length,
        deliveries: (
          await tx
            .select()
            .from(extensionDeliveries)
            .where(eq(extensionDeliveries.installationId, instId))
        ).length,
        ext: (await tx.execute(sql`select id from extensions where id = ${e.extension.id}::uuid`))
          .rows.length,
      }));
    expect(await seen(cust.ctx.orgId)).toEqual({ inst: 1, deliveries: 1, ext: 0 });
    expect(await seen(other.ctx.orgId)).toEqual({ inst: 0, deliveries: 0, ext: 0 });
    expect(await seen(dev.ctx.orgId)).toEqual({ inst: 0, deliveries: 0, ext: 1 });
  });
});
