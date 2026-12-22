/**
 * What a plan includes, where the services apply it (T-97): switching a feature on and adding needs the plan, and
 * nothing that is in force is switched off by a downgrade.
 */
import { randomUUID } from 'node:crypto';
import type { ExtensionManifestInput } from '@mirai/extension-sdk';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { messagesFor } from '@/i18n/messages';
import { UI_LOCALES } from '@/i18n/locales';
import { createTranslator } from '@/i18n/t';
import type { MessageKey } from '@/i18n/t';
import { startBilling, type BillingFixture } from '../../../test/billing-fixture';
import { createOwner } from '../../../test/factories';
import { runAdminCommand } from '../admin';
import type { Database } from '../db/client';
import { auditEvents, extensionInstallations, organizations, users } from '../db/schema';
import { withSystem } from '../db/tenant';
import { AUDIT_ACTION_LABELS, auditEventsCsv, listAuditEvents } from '../services/audit-log';
import { grantManualPlan, revokeManualPlan } from '../services/billing';
import { requireOperator, reviewExtensionVersion } from '../services/extension-review';
import {
  changeInstallationVersion,
  installExtension,
  listInstallations,
  registerExtension,
  setInstallationStatus,
  submitExtensionVersion,
  uninstallExtension,
  updateInstallationSettings,
} from '../services/extensions';
import { updateOrg } from '../services/members';
import { requestPublish } from '../services/publications';
import { applyEdit, createSite, getDraft, restoreRevision, undoRevision } from '../services/sites';
import type { PlanKey } from './plans';

let b: BillingFixture;
let db: Database;
beforeAll(async () => {
  b = await startBilling();
  ({ db } = b);
});
afterAll(() => b.stop());

type Owner = Awaited<ReturnType<typeof createOwner>>;
/** Contracts without a purchase: this file is about the plan, not about how it was bought */
const plan = (o: Owner, key: PlanKey) => grantManualPlan(db, o.org.id, key, null);
const needs = (feature: string, current: PlanKey) => ({
  status: 402,
  code: 'plan_feature',
  details: { feature, plan: current, requiredPlan: 'team' },
});

describe('approval before publishing', () => {
  it('can be required from Team on, and stays required after a downgrade until it is switched off', async () => {
    const o = await createOwner(db, { orgName: '承認の必須' });
    const on = () => updateOrg(o.ctx, { requirePublishApproval: true });
    await expect(on()).rejects.toMatchObject(needs('approvals', 'free'));
    await plan(o, 'personal');
    await expect(on()).rejects.toMatchObject(needs('approvals', 'personal'));
    await plan(o, 'team');
    expect((await on()).requirePublishApproval).toBe(true);

    await plan(o, 'free');
    const { site } = await createSite(o.ctx, { name: '承認が要るサイト' });
    const { revision } = await getDraft(o.ctx, site.id);
    const publish = () =>
      requestPublish(o.ctx, site.id, {
        requestId: `req_${randomUUID()}`,
        revisionId: revision.id,
      });
    await expect(publish()).rejects.toMatchObject({ code: 'approval_required' });
    // Saving the settings with the switch as it is does not need the plan
    const saved = await updateOrg(o.ctx, { name: '新しい名前', requirePublishApproval: true });
    expect(saved).toMatchObject({ name: '新しい名前', requirePublishApproval: true });

    expect((await updateOrg(o.ctx, { requirePublishApproval: false })).requirePublishApproval).toBe(
      false,
    );
    await publish();
    await expect(on()).rejects.toMatchObject(needs('approvals', 'free'));
    // A refused switch leaves the rest of the request undone too
    await expect(
      updateOrg(o.ctx, { name: '変わらない', requirePublishApproval: true }),
    ).rejects.toMatchObject({ code: 'plan_feature' });
    const [org] = await withSystem(db, (tx) =>
      tx.select().from(organizations).where(eq(organizations.id, o.org.id)),
    );
    expect(org!.name).toBe('新しい名前');
  });
});

describe('extensions', () => {
  it('can be installed and updated from Team on, and keep running after a downgrade', async () => {
    const dev = await createOwner(db, { orgName: '拡張の開発元' });
    const [user] = await withSystem(db, (tx) =>
      tx
        .update(users)
        .set({ platformRole: 'operator' })
        .where(eq(users.id, dev.user.id))
        .returning(),
    );
    const op = requireOperator(db, user!);
    const manifest = (version: string): ExtensionManifestInput => ({
      manifestVersion: 1,
      id: 'acme.plans',
      name: '営業カレンダー',
      version,
      description: '営業日と休業日を表示します',
      publisher: { name: 'Acme 株式会社', url: 'https://acme.example' },
      engine: '^1.0.0',
      permissions: ['site.read'],
      settings: [{ key: 'color', label: '色', type: 'text', default: '#123456' }],
    });
    // Developing an extension is not part of a plan
    const v1 = await registerExtension(dev.ctx, { manifest: manifest('1.0.0') });
    const v2 = await submitExtensionVersion(dev.ctx, v1.extension.id, {
      manifest: manifest('1.1.0'),
    });
    for (const id of [v1.version.id, v2.id])
      await reviewExtensionVersion(op, id, { decision: 'approve' });

    const o = await createOwner(db, { orgName: '拡張を使う組織' });
    const { site } = await createSite(o.ctx, { name: '拡張のサイト' });
    const accepted = { acceptedPermissions: ['site.read'] };
    const install = (versionId: string) =>
      installExtension(o.ctx, site.id, {
        extensionId: v1.extension.id,
        versionId,
        ...accepted,
      });
    await expect(install(v1.version.id)).rejects.toMatchObject(needs('extensions', 'free'));
    await plan(o, 'personal');
    await expect(install(v1.version.id)).rejects.toMatchObject(needs('extensions', 'personal'));
    await plan(o, 'team');
    const { installationId } = await install(v1.version.id);

    await plan(o, 'free');
    const installed = async () =>
      (
        await withSystem(db, (tx) =>
          tx
            .select()
            .from(extensionInstallations)
            .where(eq(extensionInstallations.id, installationId)),
        )
      )[0];
    expect(await installed()).toMatchObject({ status: 'active', versionId: v1.version.id });
    expect(await listInstallations(o.ctx, site.id)).toHaveLength(1);
    const change = (versionId: string) =>
      changeInstallationVersion(o.ctx, site.id, installationId, { versionId, ...accepted });
    await expect(change(v2.id)).rejects.toMatchObject(needs('extensions', 'free'));
    // Settings, disabling and enabling belong to what is installed
    await updateInstallationSettings(o.ctx, site.id, installationId, {
      settings: { color: '#000000' },
    });
    await setInstallationStatus(o.ctx, site.id, installationId, { status: 'disabled' });
    await setInstallationStatus(o.ctx, site.id, installationId, { status: 'active' });

    await plan(o, 'team');
    expect(await change(v2.id)).toMatchObject({ direction: 'update' });
    await plan(o, 'free');
    // The way back to a version that works is never closed
    expect(await change(v1.version.id)).toMatchObject({ direction: 'rollback' });
    await uninstallExtension(o.ctx, site.id, installationId);
    await expect(install(v1.version.id)).rejects.toMatchObject(needs('extensions', 'free'));
  });
});

describe('languages of a site', () => {
  it('can be added up to the plan, and stay after a downgrade', async () => {
    const o = await createOwner(db, { orgName: '言語の数' });
    const { site } = await createSite(o.ctx, { name: '言語のサイト' });
    const edit = async (changes: Record<string, unknown>) => {
      const { revision } = await getDraft(o.ctx, site.id);
      return applyEdit(o.ctx, site.id, {
        baseRevisionId: revision.id,
        ops: [{ op: 'update_meta', changes }],
      });
    };
    const languages = (...langs: string[]) =>
      edit({ languages: langs.map((lang) => ({ lang, publish: false })) });
    const current = async () =>
      ((await getDraft(o.ctx, site.id)).document.meta.languages ?? []).map((l) => l.lang);

    await expect(languages('en')).rejects.toMatchObject({
      status: 402,
      code: 'plan_limit',
      message: expect.stringContaining('Free プランでは、1つのサイトで使える言語は1つまでです'),
      details: { limit: 'languages', current: 1, max: 1, plan: 'free', requiredPlan: 'personal' },
    });
    expect(await current()).toEqual([]);
    await plan(o, 'personal');
    await languages('en', 'ko');
    const three = (await getDraft(o.ctx, site.id)).revision;

    await plan(o, 'free');
    await edit({ name: '編集は続けられる' });
    await edit({
      languages: [
        { lang: 'en', publish: true },
        { lang: 'ko', publish: true },
      ],
    });
    expect(await current()).toEqual(['en', 'ko']);
    const removed = await languages('en');
    expect(await current()).toEqual(['en']);
    await expect(languages('en', 'ko')).rejects.toMatchObject({
      code: 'plan_limit',
      details: { current: 2, max: 1 },
    });
    // Going back is not adding: a language removed by mistake can be brought back
    await undoRevision(o.ctx, site.id, removed.revision.id, {
      baseRevisionId: removed.revision.id,
    });
    expect(await current()).toEqual(['en', 'ko']);
    const all = await edit({ languages: [] });
    await restoreRevision(o.ctx, site.id, three.id, { baseRevisionId: all.revision.id });
    expect(await current()).toEqual(['en', 'ko']);
  });
});

describe('audit log', () => {
  it('can be read from Team on, and what was readable stays readable after a downgrade', async () => {
    const o = await createOwner(db, { orgName: '監査ログの閲覧' });
    const names = async () => {
      const r = await listAuditEvents(o.ctx, { category: 'edit', limit: 100 });
      return { sites: r.events.filter((e) => e.action === 'site.create').length, r };
    };
    await createSite(o.ctx, { name: '1つ目' });
    await expect(listAuditEvents(o.ctx, {})).rejects.toMatchObject(needs('auditLog', 'free'));
    await expect(auditEventsCsv(o.ctx, {})).rejects.toMatchObject(needs('auditLog', 'free'));
    await plan(o, 'personal');
    await expect(listAuditEvents(o.ctx, {})).rejects.toMatchObject(needs('auditLog', 'personal'));

    // Entries of the time without the feature were recorded too
    await plan(o, 'team');
    const team = await names();
    expect(team).toMatchObject({ sites: 1, r: { readableUntil: null } });
    await createSite(o.ctx, { name: '2つ目' });

    await plan(o, 'personal');
    const until = (await names()).r.readableUntil!;
    expect(Date.now() - Date.parse(until)).toBeLessThan(60_000);
    await createSite(o.ctx, { name: '3つ目' });
    expect((await names()).sites).toBe(2);
    const rows = (await auditEventsCsv(o.ctx, { category: 'edit' })).trim().split('\r\n');
    expect(rows.filter((r) => r.includes('site.create'))).toHaveLength(2);
    // Another change below Team does not move the date
    await plan(o, 'free');
    expect((await names()).r.readableUntil).toBe(until);

    await plan(o, 'team');
    expect(await names()).toMatchObject({ sites: 3, r: { readableUntil: null } });
  });

  it('says that the contract ended instead of offering a higher plan', async () => {
    const o = await createOwner(db, { orgName: '終わった契約の監査ログ' });
    const { subscriptionId } = await b.subscribe(o, 'personal');
    await b.client().cancelSubscriptionNow(subscriptionId);
    await b.runJobs();
    await expect(listAuditEvents(o.ctx, {})).rejects.toMatchObject({
      status: 402,
      code: 'contract_ended',
    });
  });

  it('names every action in every language of the screen', () => {
    for (const locale of UI_LOCALES) {
      const t = createTranslator(messagesFor(locale), locale);
      for (const [action, ja] of Object.entries(AUDIT_ACTION_LABELS)) {
        const key = `org.audit.actions.${action.replace(/\./g, '_')}` as MessageKey;
        const text = t(key);
        expect(text, `${locale} ${action}`).not.toBe(key);
        if (locale === 'ja') expect(text, action).toBe(ja);
      }
    }
  });
});

describe('Enterprise', () => {
  const run = (...args: string[]) => runAdminCommand(db, args);

  it('gets limits of its own from the operator command, and loses them with the contract', async () => {
    const o = await createOwner(db, { orgName: '個別の契約' });
    const slug = o.org.slug;
    expect(await run('plan', 'limits', slug, 'sites=150')).toMatchObject({
      code: 1,
      message: expect.stringContaining('Enterprise の個別の契約の組織だけです'),
    });
    const granted = await run('plan', 'grant', slug, 'enterprise', '年契約', '2027-12', 'まで');
    expect(granted.message).toContain('個別の契約（Enterprise）にしました');
    expect((await b.state(o.org.id)).limits).toMatchObject({ sites: 100, members: 300 });

    const set = await run(
      'plan',
      'limits',
      slug,
      'sites=150',
      'storageMb=1000000',
      'aiMonthlyBudgetYen=60000',
    );
    expect(set).toMatchObject({ code: 0, message: expect.stringContaining('の上限を変えました') });
    expect(set.message).toContain('  sites=150\n');
    await run('plan', 'limits', slug, 'members=1000');
    expect((await b.state(o.org.id)).limits).toEqual({
      sites: 150,
      customDomains: 100,
      members: 1_000,
      storageMb: 1_000_000,
      languages: 3,
      aiMonthlyBudgetYen: 60_000,
    });
    // Without values it only shows them
    const shown = await run('plan', 'limits', slug);
    expect(shown.message).toContain('aiMonthlyBudgetYen=60000');
    const logged = await withSystem(db, (tx) =>
      tx
        .select()
        .from(auditEvents)
        .where(and(eq(auditEvents.orgId, o.org.id), eq(auditEvents.action, 'billing.limits_set'))),
    );
    expect(logged).toHaveLength(2);

    for (const bad of [
      ['sites=-1'],
      ['sites=many'],
      ['sites'],
      ['seats=5'],
      ['--clear', 'sites=1'],
    ])
      expect((await run('plan', 'limits', slug, ...bad)).code, bad.join(' ')).toBe(2);
    expect((await b.state(o.org.id)).limits.sites).toBe(150);

    expect((await run('plan', 'limits', slug, '--clear')).code).toBe(0);
    expect((await b.state(o.org.id)).limits).toMatchObject({
      sites: 100,
      aiMonthlyBudgetYen: 20_000,
    });

    // The agreed values end with the contract: no other plan inherits an AI budget above its revenue
    await run('plan', 'limits', slug, 'sites=150', 'aiMonthlyBudgetYen=60000');
    await revokeManualPlan(db, o.org.id);
    expect(await b.state(o.org.id)).toMatchObject({
      state: 'free',
      limits: { sites: 1, aiMonthlyBudgetYen: 100 },
    });
    await run('plan', 'grant', slug, 'enterprise');
    expect((await b.state(o.org.id)).limits).toMatchObject({
      sites: 100,
      aiMonthlyBudgetYen: 20_000,
    });
  });

  it('is granted under the new names only', async () => {
    const o = await createOwner(db, { orgName: '古い名前' });
    for (const old of ['starter', 'business', 'Enterprise'])
      expect(await run('plan', 'grant', o.org.slug, old)).toMatchObject({
        code: 2,
        message: expect.stringContaining('free / personal / team / enterprise'),
      });
    expect((await b.state(o.org.id)).plan).toBe('free');
  });
});
