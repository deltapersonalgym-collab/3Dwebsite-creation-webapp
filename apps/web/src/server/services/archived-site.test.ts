/**
 * An archived site rests (LA-C-107): it can be looked at, restored and emptied. Whatever changes it, adds something to it
 * or sends something out for it is refused the same way by every service, and no job goes on working for it.
 */
import { randomUUID } from 'node:crypto';
import type { ExtensionManifestInput } from '@voxigon/extension-sdk';
import { and, eq, inArray, like, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createOwner, PNG_1x1 } from '../../../test/factories';
import { testDb } from '../../../test/db';
import { runAdminCommand } from '../admin';
import { editFixtureDoc } from '../ai/fixtures';
import {
  emailOutbox,
  extensionDeliveries,
  formDeliveries,
  formSubmissions,
  jobs,
  notificationAddresses,
  siteDomains,
  sitePublications,
  sites,
  users,
} from '../db/schema';
import { withSystem } from '../db/tenant';
import type { CertProvider } from '../domains/certs';
import type { DnsLookup } from '../domains/dns';
import { authenticateExtension, issueAccessToken, putFactFromExtension } from '../extensions/api';
import { createExtensionDeliverHandler } from '../extensions/deliver';
import { queueSiteEvent } from '../extensions/events';
import { JobWorker, type JobHandler } from '../jobs/worker';
import { getAiRun, requestAiRun } from './ai';
import { updateAssetMeta, uploadAsset } from './assets';
import type { OrgContext } from './context';
import {
  addDomain,
  connectedDomains,
  createCertHandler,
  removeDomain,
  setPrimaryDomain,
  updateSubdomain,
  verifyDomain,
} from './domains';
import { requireOperator, reviewExtensionVersion } from './extension-review';
import {
  changeInstallationVersion,
  installExtension,
  listInstallations,
  registerExtension,
  retryExtensionDelivery,
  setInstallationStatus,
  submitExtensionVersion,
  uninstallExtension,
  updateInstallationSettings,
} from './extensions';
import {
  approveFactSync,
  dismissFactSync,
  listFactSyncs,
  revertFactSync,
  reviewFactAndSync,
  updateFactSyncSettings,
} from './fact-sync';
import { createFact, deleteFact, listFacts, updateFact } from './facts';
import {
  addRecipient,
  askRecipient,
  deleteSubmission,
  getFormSettings,
  listSubmissions,
  refreshFormDocument,
  removeRecipient,
  retryDelivery,
  rotateWebhookSecret,
  setWebhookPaused,
  updateFormSettings,
} from './forms';
import { getInsights, updateAnalyticsSettings } from './insights';
import {
  cancelPublication,
  checkDraftForPublish,
  listPublications,
  requestPublish,
  restorePublication,
} from './publications';
import { createPublishHandler } from './publish-build';
import { decideReview, listPendingReviews, requestReview, withdrawReview } from './reviews';
import {
  chooseSearchProperty,
  completeSearchConnect,
  disconnectSearch,
  searchSyncHandler,
  startSearchConnect,
} from './search-console';
import { createShare, listShares, revokeShare } from './shares';
import {
  applyEdit,
  createSite,
  getDraft,
  listRevisions,
  restoreRevision,
  setBrandLock,
  undoRevision,
  updateSite,
} from './sites';
import { missingStills, saveStill } from './stills';

const { db, close } = testDb();
afterAll(close);

const FORM = 'sec_form000001';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const rid = () => `req_${randomUUID()}`;
const REFUSED = { status: 409, code: 'site_archived' };

let developer: OrgContext;
let operator: ReturnType<typeof requireOperator>;
let extensions = 0;

beforeAll(async () => {
  developer = (await createOwner(db, { orgName: 'Maker of extensions' })).ctx;
  const { user } = await createOwner(db, { orgName: 'Operator' });
  await runAdminCommand(db, ['operator', 'grant', user.email]);
  const [row] = await withSystem(db, (tx) => tx.select().from(users).where(eq(users.id, user.id)));
  operator = requireOperator(db, row!);
});

const PERMISSIONS = ['site.read', 'facts.write'] as const;

/** An extension with two approved versions */
async function approvedExtension() {
  const manifest: ExtensionManifestInput = {
    manifestVersion: 1,
    id: `kiln.calendar${++extensions}`,
    name: 'Calendar',
    version: '1.0.0',
    description: 'Opening hours',
    publisher: { name: 'Kiln', url: 'https://kiln.example' },
    engine: '^1.0.0',
    permissions: [...PERMISSIONS],
    webhook: { url: 'https://extension.example/hook', events: ['site.published'] },
    settings: [{ key: 'color', label: 'Color', type: 'text', default: 'red' }],
  };
  const { extension, version, secret } = await registerExtension(developer, { manifest });
  const next = await submitExtensionVersion(developer, extension.id, {
    manifest: { ...manifest, version: '1.1.0' },
  });
  for (const v of [version, next])
    await reviewExtensionVersion(operator, v.id, { decision: 'approve' });
  return { ...extension, secret, first: version.id, next: next.id };
}

const install = (ctx: OrgContext, siteId: string, extensionId: string, versionId?: string) =>
  installExtension(ctx, siteId, {
    extensionId,
    versionId,
    acceptedPermissions: [...PERMISSIONS],
  });

async function run(ctx: OrgContext, ...handlers: JobHandler[]) {
  const types = handlers.map((h) => h.type);
  await db
    .update(jobs)
    .set({ runAt: new Date() })
    .where(and(eq(jobs.orgId, ctx.orgId), eq(jobs.status, 'queued'), inArray(jobs.type, types)));
  const worker = new JobWorker({ db, handlers, leaseMs: 5000, orgIds: [ctx.orgId] });
  let ran = 0;
  while (await worker.runOnce()) ran++;
  return ran;
}

const jobsOf = (ctx: OrgContext, type: string) =>
  db
    .select()
    .from(jobs)
    .where(and(eq(jobs.orgId, ctx.orgId), eq(jobs.type, type)));

/** A site on which every kind of change has something to work with */
async function arrange() {
  const { ctx } = await createOwner(db, { orgName: 'Kiln' });
  const mail = `${randomUUID().slice(0, 8)}.example.com`;
  const { site } = await createSite(ctx, { name: 'Kiln', document: editFixtureDoc() });
  const siteId = site.id;
  const head = async () => (await getDraft(ctx, siteId)).revision.id;

  const publish = async () => {
    const { publication } = await requestPublish(ctx, siteId, {
      requestId: rid(),
      revisionId: await head(),
    });
    await run(ctx, createPublishHandler());
    return publication.id;
  };
  const firstPublication = await publish();
  const edit = await applyEdit(ctx, siteId, {
    baseRevisionId: await head(),
    ops: [{ op: 'update_meta', changes: { name: 'Kiln Studio' } }],
  });
  await publish();

  // A fact that stands in the text: one change of it is applied, the next one waits for approval
  const fact = await createFact(ctx, siteId, {
    key: 'product.r1.power',
    category: 'offering',
    label: 'Power',
    value: '18W',
  });
  const applied = (await reviewFactAndSync(ctx, siteId, fact.id, { status: 'verified' })).sync!;
  await approveFactSync(ctx, siteId, applied.id, {});
  await updateFact(ctx, siteId, fact.id, { value: '20W' });
  const waiting = (await reviewFactAndSync(ctx, siteId, fact.id, { status: 'verified' })).sync!;

  const document = await uploadAsset(ctx, { bytes: PDF, filename: 'a.pdf' }, { rights: 'owned' });
  const picture = await uploadAsset(
    ctx,
    { bytes: PNG_1x1, filename: 'a.png' },
    { rights: 'owned' },
  );
  const { settings } = await updateFormSettings(ctx, siteId, {
    notifyEmails: [`first@${mail}`, `second@${mail}`],
    webhookUrl: 'https://crm.example/hook',
    documents: { [FORM]: document.asset.id },
  });
  const [submission] = await withSystem(db, async (tx) => {
    await tx
      .update(notificationAddresses)
      .set({ askedAt: new Date(Date.now() - 3600_000) })
      .where(eq(notificationAddresses.orgId, ctx.orgId));
    return tx
      .insert(formSubmissions)
      .values({
        orgId: ctx.orgId,
        siteId,
        sectionId: FORM,
        pageSlug: 'contact',
        formHeading: 'Contact',
        purpose: 'inquiry',
        fields: [],
        dedupeKey: randomUUID(),
      })
      .returning();
  });
  const [delivery] = await withSystem(db, (tx) =>
    tx
      .insert(formDeliveries)
      .values({
        orgId: ctx.orgId,
        siteId,
        submissionId: submission!.id,
        channel: 'webhook',
        target: 'crm.example',
        status: 'failed',
        lastError: { code: 'http_500', message: 'No' },
      })
      .returning(),
  );

  const extension = await approvedExtension();
  const { installationId } = await install(ctx, siteId, extension.id, extension.first);
  const { accessToken } = await issueAccessToken(
    db,
    `Basic ${Buffer.from(`${extension.slug}:${extension.secret}`).toString('base64')}`,
    { installationId },
  );
  const off = await approvedExtension();
  const switchedOff = (await install(ctx, siteId, off.id)).installationId;
  await setInstallationStatus(ctx, siteId, switchedOff, { status: 'disabled' });
  const [message] = await withSystem(db, (tx) =>
    tx
      .update(extensionDeliveries)
      .set({ status: 'failed' })
      .where(eq(extensionDeliveries.installationId, installationId))
      .returning(),
  );

  const start = async () =>
    new URL((await startSearchConnect(ctx, siteId)).authorizeUrl).searchParams;
  const connect = async (q: URLSearchParams) =>
    completeSearchConnect(db, ctx.userId, {
      code: q.get('code'),
      state: q.get('state'),
      error: null,
    });
  const property = `sc-domain:${site.subdomain}.sites.localhost`;
  await connect(await start());
  await chooseSearchProperty(ctx, siteId, property);
  const consent = await start();

  const { domain } = await addDomain(ctx, siteId, { hostname: `www.${mail}` });
  const share = await createShare(ctx, siteId, { label: 'Client', emails: [`client@${mail}`] });
  const { review } = await requestReview(ctx, siteId, { revisionId: await head() });
  const still = (await missingStills(ctx, siteId))[0]!;

  return {
    ctx,
    mail,
    siteId,
    head,
    firstPublication,
    edited: edit.revision.id,
    factId: fact.id,
    appliedSync: applied.id,
    waitingSync: waiting.id,
    documentId: document.asset.id,
    pictureId: picture.asset.id,
    recipient: settings.recipients[0]!.id,
    submissionId: submission!.id,
    deliveryId: delivery!.id,
    extension,
    another: await approvedExtension(),
    installationId,
    accessToken,
    switchedOff,
    messageId: message!.id,
    connect,
    consent,
    property,
    domainId: domain.id,
    hostname: domain.hostname,
    dnsToken: domain.dns.txt.value,
    shareId: share.id,
    reviewId: review.id,
    still,
    stillImage: await sharp({
      create: {
        width: still.frame.width,
        height: still.frame.height,
        channels: 3,
        background: '#c33',
        noise: { type: 'gaussian', mean: 120, sigma: 30 },
      },
    })
      .webp({ effort: 0 })
      .toBuffer(),
  };
}
type Arranged = Awaited<ReturnType<typeof arrange>>;

const dnsWith = (hostname: string, value: string): DnsLookup => ({
  txt: async (name) => (name.endsWith(hostname) ? [value] : []),
  cname: async () => [],
  a: async () => [],
  aaaa: async () => [],
});

/** Everything the database holds of an organization, and the mails to its outside addresses */
async function everything({ ctx, mail }: Arranged) {
  return withSystem(db, async (tx) => {
    const { rows: tables } = await tx.execute<{ name: string }>(sql`
      select c.table_name as name from information_schema.columns c
      join information_schema.tables t using (table_schema, table_name)
      where c.table_schema = 'public' and c.column_name = 'org_id' and t.table_type = 'BASE TABLE'
      order by 1`);
    const out: Record<string, unknown> = {
      mails: await tx.$count(emailOutbox, like(emailOutbox.toAddress, `%@${mail}`)),
    };
    for (const { name } of tables) {
      const { rows } = await tx.execute<{ hash: string }>(sql`
        select count(*) || ' ' || coalesce(md5(string_agg(md5(t::text), '' order by md5(t::text))), '') as hash
        from ${sql.identifier(name)} t where org_id = ${ctx.orgId}::uuid`);
      out[name] = rows[0]!.hash;
    }
    return out;
  });
}

type Row = [what: string, call: (a: Arranged) => Promise<unknown>];

const CHANGES: Row[] = [
  [
    'edit the draft',
    async (a) =>
      applyEdit(a.ctx, a.siteId, {
        baseRevisionId: await a.head(),
        ops: [{ op: 'update_meta', changes: { name: 'Another name' } }],
      }),
  ],
  [
    'undo a change',
    async (a) =>
      undoRevision(a.ctx, a.siteId, a.edited, { baseRevisionId: await a.head(), force: true }),
  ],
  [
    'go back to a version',
    async (a) => restoreRevision(a.ctx, a.siteId, a.edited, { baseRevisionId: await a.head() }),
  ],
  ['rename the site', (a) => updateSite(a.ctx, a.siteId, { name: 'Another name' })],
  ['lock the brand', (a) => setBrandLock(a.ctx, a.siteId, { locked: true })],
  [
    'connect another CRM',
    (a) => updateFormSettings(a.ctx, a.siteId, { webhookUrl: 'https://other.example/hook' }),
  ],
  [
    'add an address to the settings of the forms',
    (a) =>
      updateFormSettings(a.ctx, a.siteId, { notifyEmails: [`first@${a.mail}`, `third@${a.mail}`] }),
  ],
  ['add a recipient', (a) => addRecipient(a.ctx, a.siteId, { email: `fourth@${a.mail}` }, 'en')],
  [
    'ask a recipient again',
    async (a) => {
      const { recipients } = await getFormSettings(a.ctx, a.siteId);
      return askRecipient(a.ctx, a.siteId, recipients[0]!.id, 'en');
    },
  ],
  ['send the newest document', (a) => refreshFormDocument(a.ctx, a.siteId, FORM)],
  ['make a new signing secret', (a) => rotateWebhookSecret(a.ctx, a.siteId)],
  ['let the messages to the CRM go on', (a) => setWebhookPaused(a.ctx, a.siteId, false)],
  ['send a message to the CRM again', (a) => retryDelivery(a.ctx, a.siteId, a.deliveryId)],
  [
    'add a fact',
    (a) => createFact(a.ctx, a.siteId, { category: 'company', label: 'Name', value: 'Kiln' }),
  ],
  ['change a fact', (a) => updateFact(a.ctx, a.siteId, a.factId, { label: 'Watts' })],
  ['verify a fact', (a) => reviewFactAndSync(a.ctx, a.siteId, a.factId, { status: 'unverified' })],
  [
    'change a fact through the API for extensions',
    async (a) => {
      const by = await authenticateExtension(db, `Bearer ${a.accessToken}`);
      return putFactFromExtension(by, 'company.hours', { label: 'Hours', value: '9-17' });
    },
  ],
  [
    'choose which facts are published on their own',
    (a) => updateFactSyncSettings(a.ctx, a.siteId, { autoKeys: ['product.r1.power'] }),
  ],
  ['take a changed fact back', (a) => revertFactSync(a.ctx, a.siteId, a.appliedSync)],
  ['install an extension', (a) => install(a.ctx, a.siteId, a.another.id)],
  [
    'update an extension',
    (a) =>
      changeInstallationVersion(a.ctx, a.siteId, a.installationId, {
        versionId: a.extension.next,
        acceptedPermissions: [...PERMISSIONS],
      }),
  ],
  [
    'set up an extension',
    (a) =>
      updateInstallationSettings(a.ctx, a.siteId, a.installationId, {
        settings: { color: 'blue' },
      }),
  ],
  [
    'switch an extension on',
    (a) => setInstallationStatus(a.ctx, a.siteId, a.switchedOff, { status: 'active' }),
  ],
  [
    'send a message to an extension again',
    (a) => retryExtensionDelivery(a.ctx, a.siteId, a.messageId),
  ],
  ['count visits', (a) => updateAnalyticsSettings(a.ctx, a.siteId, { mode: 'anonymous' })],
  ['start to connect the search data', (a) => startSearchConnect(a.ctx, a.siteId)],
  [
    'choose where the search data comes from',
    (a) => chooseSearchProperty(a.ctx, a.siteId, a.property),
  ],
  ['connect the search data', (a) => a.connect(a.consent)],
  [
    'store a picture of the 3D',
    (a) => saveStill(a.ctx, a.siteId, { hash: a.still.hash, kind: a.still.kind }, a.stillImage),
  ],
  [
    'upload a file for the site',
    (a) =>
      uploadAsset(
        a.ctx,
        { bytes: PNG_1x1, filename: 'b.png' },
        { rights: 'owned', siteId: a.siteId },
      ),
  ],
  ['give a file to the site', (a) => updateAssetMeta(a.ctx, a.pictureId, { siteId: a.siteId })],
  [
    'publish',
    async (a) =>
      requestPublish(a.ctx, a.siteId, { requestId: rid(), revisionId: await a.head() }).then((r) =>
        cancelPublication(a.ctx, a.siteId, r.publication.id),
      ),
  ],
  [
    'publish an earlier version again',
    (a) =>
      restorePublication(a.ctx, a.siteId, {
        requestId: rid(),
        publicationId: a.firstPublication,
      }),
  ],
  ['ask for approval', async (a) => requestReview(a.ctx, a.siteId, { revisionId: await a.head() })],
  [
    'decide about an approval',
    async (a) => {
      const id = (await listPendingReviews(a.ctx)).reviews[0]?.id ?? a.reviewId;
      return decideReview(a.ctx, a.siteId, id, { decision: 'reject', note: 'Not yet' });
    },
  ],
  [
    'change the address',
    (a) => updateSubdomain(a.ctx, a.siteId, { subdomain: a.mail.slice(0, 8) }),
  ],
  ['add a domain', (a) => addDomain(a.ctx, a.siteId, { hostname: `shop.${a.mail}` })],
  [
    'verify a domain',
    (a) => verifyDomain(a.ctx, a.siteId, a.domainId, dnsWith(a.hostname, a.dnsToken)),
  ],
  [
    'choose the main domain',
    (a) => setPrimaryDomain(a.ctx, a.siteId, a.domainId, { primary: false }),
  ],
  [
    'share the draft',
    (a) => createShare(a.ctx, a.siteId, { label: 'Press', emails: [`press@${a.mail}`] }),
  ],
  [
    'ask the AI',
    async (a) =>
      requestAiRun(a.ctx, a.siteId, {
        requestId: rid(),
        baseRevisionId: await a.head(),
        kind: 'edit',
        instruction: 'Shorter headline',
      }),
  ],
];

/** Needs a state that another row of the table takes away, so it is only tried on the archived site */
const ONCE: Row[] = [
  ['approve the change of a fact', (a) => approveFactSync(a.ctx, a.siteId, a.waitingSync, {})],
];

/** What stays possible, in an order in which nothing takes away what a later row needs */
const STAYS: Row[] = [
  ['read the draft', (a) => getDraft(a.ctx, a.siteId)],
  ['read the history', (a) => listRevisions(a.ctx, a.siteId)],
  ['read the results', (a) => getInsights(a.ctx, a.siteId, 28)],
  ['read the settings of the forms', (a) => getFormSettings(a.ctx, a.siteId)],
  ['read the inquiries', (a) => listSubmissions(a.ctx, a.siteId, {})],
  ['read the facts', (a) => listFacts(a.ctx, a.siteId)],
  ['read the changes of facts', (a) => listFactSyncs(a.ctx, a.siteId)],
  ['read the extensions', (a) => listInstallations(a.ctx, a.siteId)],
  ['read the shares', (a) => listShares(a.ctx, a.siteId)],
  [
    'read the domains',
    async (a) =>
      expect(await connectedDomains(a.ctx, a.siteId)).toEqual([
        { id: a.domainId, hostname: a.hostname, isPrimary: false, successor: null },
      ]),
  ],
  ['read the publications', (a) => listPublications(a.ctx, a.siteId)],
  ['read the check before a publication', (a) => checkDraftForPublish(a.ctx, a.siteId)],
  [
    'be asked for no pictures',
    async (a) => expect(await missingStills(a.ctx, a.siteId)).toEqual([]),
  ],
  ['remove a recipient', (a) => removeRecipient(a.ctx, a.siteId, a.recipient)],
  ['hold back the messages to the CRM', (a) => setWebhookPaused(a.ctx, a.siteId, true)],
  [
    'disconnect the CRM and send no document',
    (a) => updateFormSettings(a.ctx, a.siteId, { webhookUrl: null, documents: {} }),
  ],
  ['delete an inquiry', (a) => deleteSubmission(a.ctx, a.siteId, a.submissionId)],
  ['turn down the change of a fact', (a) => dismissFactSync(a.ctx, a.siteId, a.waitingSync)],
  ['delete a fact', (a) => deleteFact(a.ctx, a.siteId, a.factId)],
  [
    'switch an extension off',
    (a) => setInstallationStatus(a.ctx, a.siteId, a.installationId, { status: 'disabled' }),
  ],
  ['uninstall an extension', (a) => uninstallExtension(a.ctx, a.siteId, a.installationId)],
  ['stop to count visits', (a) => updateAnalyticsSettings(a.ctx, a.siteId, { mode: 'off' })],
  ['disconnect the search data', (a) => disconnectSearch(a.ctx, a.siteId)],
  ['revoke a share', (a) => revokeShare(a.ctx, a.siteId, a.shareId)],
  ['withdraw a request for approval', (a) => withdrawReview(a.ctx, a.siteId, a.reviewId)],
  ['disconnect a domain', (a) => removeDomain(a.ctx, a.siteId, a.domainId)],
];

describe('an archived site refuses to be changed', () => {
  let a: Arranged;
  beforeAll(async () => {
    a = await arrange();
    await updateSite(a.ctx, a.siteId, { archived: true });
  });

  it.each([...CHANGES, ...ONCE])('%s', async (_, call) => {
    const before = await everything(a);
    await expect(call(a)).rejects.toMatchObject(REFUSED);
    expect(await everything(a)).toEqual(before);
  });

  it('and everything goes on once it is restored', async () => {
    await updateSite(a.ctx, a.siteId, { archived: false, name: 'Kiln again' });
    for (const [what, call] of CHANGES)
      await expect(
        call(a).then(() => 'done'),
        what,
      ).resolves.toBe('done');
  });
});

describe('an archived site can still be looked at and emptied', () => {
  let a: Arranged;
  beforeAll(async () => {
    a = await arrange();
    await updateSite(a.ctx, a.siteId, { archived: true });
  });

  it.each(STAYS)('%s', async (_, call) => {
    await call(a);
  });

  it('but keeps the day on which it was archived', async () => {
    const first = await updateSite(a.ctx, a.siteId, { archived: true });
    const again = await updateSite(a.ctx, a.siteId, { archived: true });
    expect(again.archivedAt).toEqual(first.archivedAt);
  });
});

describe('no job goes on working for an archived site', () => {
  let a: Arranged;
  beforeAll(async () => {
    a = await arrange();
    await run(
      a.ctx,
      createExtensionDeliverHandler({ send: async () => ({ status: 200, body: '' }) }),
    );
  });
  const archive = (archived: boolean) => updateSite(a.ctx, a.siteId, { archived });

  it('the search data is not fetched any more', async () => {
    await archive(true);
    const waiting = await jobsOf(a.ctx, 'search.sync');
    expect(waiting.map((j) => j.status)).toEqual(['queued']);
    await run(a.ctx, searchSyncHandler);
    expect((await jobsOf(a.ctx, 'search.sync'))[0]).toMatchObject({
      status: 'succeeded',
      result: { skipped: 'site_archived' },
    });
    await getInsights(a.ctx, a.siteId, 28);
    expect(await jobsOf(a.ctx, 'search.sync')).toHaveLength(1);

    await archive(false);
    await getInsights(a.ctx, a.siteId, 28);
    expect(await jobsOf(a.ctx, 'search.sync')).toHaveLength(2);
  });

  it('an extension hears nothing more about the site, but that it was uninstalled', async () => {
    const heard: string[] = [];
    const deliver = createExtensionDeliverHandler({
      send: async (_url, body) => {
        heard.push((JSON.parse(String(body)) as { type: string }).type);
        return { status: 200, body: '' };
      },
    });
    await withSystem(db, (tx) =>
      queueSiteEvent(tx, {
        orgId: a.ctx.orgId,
        siteId: a.siteId,
        type: 'site.published',
        subjectId: a.firstPublication,
      }),
    );
    await archive(true);
    await run(a.ctx, deliver);
    expect(heard).toEqual([]);
    const events = await withSystem(db, (tx) =>
      tx
        .select()
        .from(extensionDeliveries)
        .where(
          and(
            eq(extensionDeliveries.siteId, a.siteId),
            eq(extensionDeliveries.eventType, 'site.published'),
          ),
        ),
    );
    expect(events.at(-1)).toMatchObject({
      status: 'skipped',
      lastError: { code: 'site_archived' },
    });

    await uninstallExtension(a.ctx, a.siteId, a.installationId);
    await run(a.ctx, deliver);
    expect(heard).toEqual(['installation.deleted']);
    await archive(false);
  });

  it('a publication and a request to the AI end with the archiving', async () => {
    const live = async () =>
      (await withSystem(db, (tx) => tx.select().from(sites).where(eq(sites.id, a.siteId))))[0]!
        .publishedPublicationId;
    const before = await live();
    const { publication } = await requestPublish(a.ctx, a.siteId, {
      requestId: rid(),
      revisionId: await a.head(),
    });
    const { run: asked } = await requestAiRun(a.ctx, a.siteId, {
      requestId: rid(),
      baseRevisionId: await a.head(),
      kind: 'edit',
      instruction: 'Shorter headline',
    });
    await archive(true);

    expect(await run(a.ctx, createPublishHandler())).toBe(0);
    const [ended] = await withSystem(db, (tx) =>
      tx.select().from(sitePublications).where(eq(sitePublications.id, publication.id)),
    );
    expect(ended).toMatchObject({ status: 'cancelled', finishedAt: expect.any(Date) });
    expect(await live()).toBe(before);
    expect(await getAiRun(a.ctx, a.siteId, asked.id)).toMatchObject({ status: 'cancelled' });
    expect((await jobsOf(a.ctx, 'ai.run')).map((j) => j.status)).toEqual(['cancelled']);

    // Nothing is left behind that would stand in the way later
    await archive(false);
    await requestPublish(a.ctx, a.siteId, { requestId: rid(), revisionId: await a.head() });
    expect(await run(a.ctx, createPublishHandler())).toBe(1);
    expect(await live()).not.toBe(before);
  });

  it('a certificate waits until the site is back', async () => {
    const provider = {
      driver: 'simulated',
      simulated: true,
      probe: false,
      request: vi.fn(async () => ({ state: 'issued' as const })),
      check: vi.fn(async () => ({ state: 'issued' as const })),
      remove: vi.fn(async () => undefined),
    } satisfies CertProvider;
    const domain = async () =>
      (
        await withSystem(db, (tx) =>
          tx.select().from(siteDomains).where(eq(siteDomains.id, a.domainId)),
        )
      )[0]!;
    await verifyDomain(a.ctx, a.siteId, a.domainId, dnsWith(a.hostname, a.dnsToken));
    await archive(true);
    await run(a.ctx, createCertHandler({ provider: () => provider }));
    expect(provider.request).not.toHaveBeenCalled();
    expect(await domain()).toMatchObject({ status: 'verified', certStatus: 'pending' });

    await archive(false);
    await run(a.ctx, createCertHandler({ provider: () => provider }));
    expect(provider.request).toHaveBeenCalledOnce();
    expect(await domain()).toMatchObject({ status: 'active', certStatus: 'issued' });
  });

  it('its open requests for approval are off the list', async () => {
    const mine = async () => (await listPendingReviews(a.ctx)).reviews.map((r) => r.siteId);
    await requestReview(a.ctx, a.siteId, { revisionId: await a.head() });
    expect(await mine()).toEqual([a.siteId]);
    await archive(true);
    expect(await mine()).toEqual([]);
    await archive(false);
    expect(await mine()).toEqual([a.siteId]);
  });
});
