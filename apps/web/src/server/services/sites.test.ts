import {
  defaultLang,
  sourceHash,
  validateDocument,
  type EditOp,
  type SiteDocument,
} from '@mirai/site-schema';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createOwner } from '../../../test/factories';
import { testDb } from '../../../test/db';
import { auditEvents } from '../db/schema';
import { inOrg, type OrgContext } from './context';
import { inviteMember, acceptInvitation } from './members';
import { signUp } from './accounts';
import { resolveOrgContext } from './context';
import {
  applyEdit,
  compareRevisions,
  createSite,
  getDraft,
  getRevision,
  listRevisions,
  listSites,
  restoreRevision,
  undoRevision,
  updateSite,
} from './sites';

const { db, close } = testDb();
afterAll(close);

let ctx: OrgContext;
let siteId: string;
let doc: SiteDocument;
let head: string;

async function edit(ops: EditOp[], base = head, extra: Record<string, unknown> = {}) {
  const r = await applyEdit(ctx, siteId, { baseRevisionId: base, ops, ...extra });
  head = r.revision.id;
  doc = r.document;
  return r;
}

beforeEach(async () => {
  ({ ctx } = await createOwner(db));
  const created = await createSite(ctx, { name: 'ヒカリ照明' });
  siteId = created.site.id;
  const draft = await getDraft(ctx, siteId);
  doc = draft.document;
  head = draft.revision.id;
});

const homeId = () => doc.pages[0]!.id;
const heroId = () => doc.pages[0]!.sections[0]!.id;

describe('a site from a template', () => {
  it('has its pages and its 3D in the chosen language, under the given name', async () => {
    const { site, revision } = await createSite(ctx, { name: '빛', template: 'shop', lang: 'ko' });
    const { document } = await getDraft(ctx, site.id);
    expect(revision.number).toBe(1);
    expect(document.meta.name).toBe('빛');
    expect(defaultLang(document)).toBe('ko');
    expect(document.pages.length).toBeGreaterThan(1);
    expect(document.pages[0]!.scene).toBeDefined();
    expect(validateDocument(document)).toMatchObject({ ok: true });
    const [event] = await inOrg(ctx, (tx) =>
      tx
        .select({ data: auditEvents.data })
        .from(auditEvents)
        .where(and(eq(auditEvents.targetId, site.id), eq(auditEvents.action, 'site.create'))),
    );
    expect(event!.data).toEqual({ template: 'shop' });
  });

  it('is not made from a template that does not exist', async () => {
    const before = await listSites(ctx);
    await expect(createSite(ctx, { name: 'X', template: 'no-such' })).rejects.toThrow();
    expect(await listSites(ctx)).toHaveLength(before.length);
  });
});

describe('サイトの編集と版', () => {
  it('作成直後は版1の下書きがあり、保存・再読込で内容が保たれる', async () => {
    const draft = await getDraft(ctx, siteId);
    expect(draft.revision.number).toBe(1);
    expect(draft.document.meta.name).toBe('ヒカリ照明');
    await edit([
      {
        op: 'update_section',
        pageId: homeId(),
        sectionId: heroId(),
        changes: { props: { heading: '静かな光' } },
      },
    ]);
    const reloaded = await getDraft(ctx, siteId);
    expect(reloaded.revision.number).toBe(2);
    expect(reloaded.document.pages[0]!.sections[0]!.props).toMatchObject({ heading: '静かな光' });
  });

  it('変更のない編集は版を増やさない', async () => {
    const r = await edit([{ op: 'update_meta', changes: { name: 'ヒカリ照明' } }]);
    expect(r.changed).toBe(false);
    expect(r.revision.number).toBe(1);
  });

  it('同じ版を基準にした2つ目の編集は競合（409）になり、再適用を選ぶと最新版に反映される', async () => {
    const base = head;
    await edit(
      [
        {
          op: 'update_section',
          pageId: homeId(),
          sectionId: heroId(),
          changes: { props: { heading: 'タブ1の変更' } },
        },
      ],
      base,
    );
    const secondOps: EditOp[] = [
      { op: 'update_theme', changes: { colors: { primary: '#ff0000' } } },
    ];
    const conflict = await applyEdit(ctx, siteId, { baseRevisionId: base, ops: secondOps }).catch(
      (e) => e,
    );
    expect(conflict).toMatchObject({ status: 409, code: 'revision_conflict' });
    expect(conflict.details).toMatchObject({
      headNumber: 2,
      baseNumber: 1,
      overlappingTargets: [],
    });
    const rebased = await edit(secondOps, base, { rebase: true });
    expect(rebased.rebased).toBe(true);
    expect(rebased.revision.number).toBe(3);
    expect(rebased.document.theme.colors.primary).toBe('#ff0000');
    expect(rebased.document.pages[0]!.sections[0]!.props).toMatchObject({ heading: 'タブ1の変更' });
  });

  it('同じ箇所を変更した競合は重なりとして示す', async () => {
    const base = head;
    await edit(
      [
        {
          op: 'update_section',
          pageId: homeId(),
          sectionId: heroId(),
          changes: { props: { heading: 'A' } },
        },
      ],
      base,
    );
    const err = await applyEdit(ctx, siteId, {
      baseRevisionId: base,
      ops: [
        {
          op: 'update_section',
          pageId: homeId(),
          sectionId: heroId(),
          changes: { props: { heading: 'B' } },
        },
      ],
    }).catch((e) => e);
    expect(err.details.overlappingTargets).toEqual([`section:${heroId()}#props.heading`]);
  });

  it('再適用先で対象が消えていれば rebase_failed', async () => {
    const base = head;
    const pageOps: EditOp[] = [
      {
        op: 'add_page',
        page: { id: 'pg_case000001', slug: 'cases', title: '施工事例', kind: 'case', sections: [] },
      },
    ];
    await edit(pageOps);
    const afterAdd = head;
    await edit([{ op: 'remove_page', pageId: 'pg_case000001' }], afterAdd);
    const err = await applyEdit(ctx, siteId, {
      baseRevisionId: afterAdd,
      ops: [{ op: 'update_page', pageId: 'pg_case000001', changes: { title: '事例' } }],
      rebase: true,
    }).catch((e) => e);
    expect(err).toMatchObject({ status: 409, code: 'rebase_failed' });
    expect(base).toBeTruthy();
  });

  it('過去の版を復元すると新しい版として保存され、履歴は残る', async () => {
    const v1 = head;
    await edit([{ op: 'update_meta', changes: { name: '変更1' } }]);
    await edit([{ op: 'update_meta', changes: { name: '変更2' } }]);
    const restored = await restoreRevision(ctx, siteId, v1, { baseRevisionId: head });
    expect(restored.revision.number).toBe(4);
    expect(restored.document.meta.name).toBe('ヒカリ照明');
    const { revisions } = await listRevisions(ctx, siteId);
    expect(revisions.map((r) => r.number)).toEqual([4, 3, 2, 1]);
    expect(revisions[0]).toMatchObject({ source: 'restore', restoredFromRevisionId: v1 });
  });

  it('says what a restored version has changed, to edits and undos that come after it', async () => {
    const v1 = head;
    const heading = (value: string): EditOp[] => [
      {
        op: 'update_section',
        pageId: homeId(),
        sectionId: heroId(),
        changes: { props: { heading: value } },
      },
    ];
    const a = await edit(heading('A'));
    const radius = await edit([{ op: 'update_theme', changes: { radius: 2 } }]);
    const before = head;
    const restored = await restoreRevision(ctx, siteId, v1, { baseRevisionId: head });
    head = restored.revision.id;

    // Somebody who has not seen it yet changes the same place, or another one
    const late = (ops: EditOp[]) =>
      applyEdit(ctx, siteId, { baseRevisionId: before, ops }).catch((e) => e.details);
    expect(await late(heading('B'))).toMatchObject({
      overlappingTargets: [`section:${heroId()}#props.heading`],
    });
    expect(
      await late([{ op: 'update_theme', changes: { colors: { primary: '#ff0000' } } }]),
    ).toMatchObject({ overlappingTargets: [] });

    // What it has put back already can be taken back, there is nothing left to run over
    for (const { revision } of [a, radius]) {
      const undone = await undoRevision(ctx, siteId, revision.id, { baseRevisionId: head });
      head = undone.revision.id;
      expect(undone).toMatchObject({ changed: false, document: restored.document });
    }
  });

  it('does not take back unasked what a restored version or somebody after it has brought', async () => {
    const texts = (props: Record<string, string>): EditOp[] => [
      { op: 'update_section', pageId: homeId(), sectionId: heroId(), changes: { props } },
    ];
    const v1 = head;
    const a = await edit(texts({ heading: 'A', subheading: 'A' }));
    await edit(texts({ heading: 'B' }));
    const back = await restoreRevision(ctx, siteId, a.revision.id, { baseRevisionId: head });
    head = back.revision.id;
    const undoA = () =>
      undoRevision(ctx, siteId, a.revision.id, { baseRevisionId: head }).catch((e) => e);
    const place = (field: string) => `section:${heroId()}#props.${field}`;
    expect(await undoA()).toMatchObject({
      code: 'undo_conflict',
      details: { overlappingTargets: [place('heading')] },
    });

    // Both are back to what they were before A, and then one is written anew
    head = (await restoreRevision(ctx, siteId, v1, { baseRevisionId: head })).revision.id;
    await edit(texts({ subheading: 'C' }));
    expect(await undoA()).toMatchObject({
      code: 'undo_conflict',
      details: { overlappingTargets: [place('subheading')] },
    });
  });

  it('does not take back unasked an entry that somebody has translated since', async () => {
    const { items } = doc.navigation;
    const more = { id: 'nav_more000001', label: 'もっと', pageId: homeId() };
    await edit([{ op: 'update_meta', changes: { languages: [{ lang: 'en', publish: true }] } }]);
    const added = await edit([{ op: 'set_navigation', items: [...items, more] }]);
    const key = `nav:${more.id}.label`;
    const entry = { v: 'More', s: 'approved' as const, h: sourceHash(more.label) };
    await edit([{ op: 'set_translations', lang: 'en', entries: { [key]: entry } }]);
    const undo = (force?: boolean) =>
      undoRevision(ctx, siteId, added.revision.id, { baseRevisionId: head, force });
    await expect(undo()).rejects.toMatchObject({
      code: 'undo_conflict',
      details: { overlappingTargets: [`translation:en#${key}`] },
    });
    expect((await undo(true)).document.navigation.items).toEqual(items);
  });

  it('names the translation that would go with an entry, when an older version is edited', async () => {
    const { items } = doc.navigation;
    const more = { id: 'nav_more000001', label: 'もっと', pageId: homeId() };
    await edit([{ op: 'update_meta', changes: { languages: [{ lang: 'en', publish: true }] } }]);
    const old = (await edit([{ op: 'set_navigation', items: [...items, more] }])).revision.id;
    const key = `nav:${more.id}.label`;
    const entry = { v: 'More', s: 'approved' as const, h: sourceHash(more.label) };
    await edit([{ op: 'set_translations', lang: 'en', entries: { [key]: entry } }]);
    const refused = (ops: EditOp[]) =>
      applyEdit(ctx, siteId, { baseRevisionId: old, ops }).then(
        () => null,
        (e) => e.details.overlappingTargets,
      );
    expect(await refused([{ op: 'set_navigation', items }])).toEqual([`translation:en#${key}`]);
    // It stays with an entry that only moves
    expect(await refused([{ op: 'set_navigation', items: [more, ...items] }])).toEqual([]);
  });

  it('goes by its new name in the list once it is renamed, and by the old one after undo', async () => {
    const names = async () => (await listSites(ctx)).map((s) => s.name);
    const renamed = await edit([{ op: 'update_meta', changes: { name: '葉と缶' } }]);
    expect(await names()).toEqual(['葉と缶']);
    // A translation of the name is not the name the team calls it by
    await edit([
      { op: 'update_meta', changes: { languages: [{ lang: 'en', publish: false }] } },
      {
        op: 'set_translations',
        lang: 'en',
        entries: { 'meta.name': { v: 'Leaf & Tin', s: 'draft', h: sourceHash('葉と缶') } },
      },
    ]);
    expect(await names()).toEqual(['葉と缶']);
    const undone = await undoRevision(ctx, siteId, renamed.revision.id, { baseRevisionId: head });
    head = undone.revision.id;
    expect(await names()).toEqual(['ヒカリ照明']);
    // A name of its own, given through the API, stays until the site is renamed again
    await updateSite(ctx, siteId, { name: '社内での呼び名' });
    await edit([{ op: 'update_theme', changes: { radius: 2 } }]);
    expect(await names()).toEqual(['社内での呼び名']);
  });

  it('複数の編集のうち1件だけ取り消し、後の編集は残る（R02）', async () => {
    const page = {
      id: 'pg_case000002',
      slug: 'cases',
      title: '施工事例',
      kind: 'case' as const,
      sections: [],
    };
    const r1 = await edit([
      {
        op: 'update_section',
        pageId: homeId(),
        sectionId: heroId(),
        changes: { props: { heading: '見出し変更' } },
      },
    ]);
    await edit([
      {
        op: 'set_section_layout',
        pageId: homeId(),
        sectionId: heroId(),
        device: 'mobile',
        layout: { order: -1 },
      },
    ]);
    await edit([{ op: 'add_page', page }]);
    const undone = await undoRevision(ctx, siteId, r1.revision.id, { baseRevisionId: head });
    head = undone.revision.id;
    const hero = undone.document.pages[0]!.sections[0]!;
    expect(hero.props).toMatchObject({ heading: 'ヒカリ照明' });
    expect(hero.layout).toEqual({ mobile: { order: -1 } });
    expect(undone.document.pages.map((p) => p.slug)).toContain('cases');
    expect(undone.changes.map((c) => c.path)).toEqual(['props.heading']);
    await expect(
      undoRevision(ctx, siteId, r1.revision.id, { baseRevisionId: head }),
    ).rejects.toMatchObject({ code: 'already_undone' });
    const { revisions } = await listRevisions(ctx, siteId);
    expect(revisions.find((r) => r.id === r1.revision.id)?.undone).toBe(true);
  });

  it('後の版が同じ箇所を変えていれば取り消しを止める（force で上書き可）', async () => {
    const r1 = await edit([
      {
        op: 'update_section',
        pageId: homeId(),
        sectionId: heroId(),
        changes: { props: { heading: '1回目' } },
      },
    ]);
    await edit([
      {
        op: 'update_section',
        pageId: homeId(),
        sectionId: heroId(),
        changes: { props: { heading: '2回目' } },
      },
    ]);
    const err = await undoRevision(ctx, siteId, r1.revision.id, { baseRevisionId: head }).catch(
      (e) => e,
    );
    expect(err).toMatchObject({ status: 409, code: 'undo_conflict' });
    const forced = await undoRevision(ctx, siteId, r1.revision.id, {
      baseRevisionId: head,
      force: true,
    });
    expect(forced.document.pages[0]!.sections[0]!.props).toMatchObject({ heading: 'ヒカリ照明' });
  });

  it('版の差分と任意の2版の比較', async () => {
    const v1 = head;
    const r = await edit([
      {
        op: 'update_section',
        pageId: homeId(),
        sectionId: heroId(),
        changes: { props: { subheading: '店舗照明' } },
      },
    ]);
    const detail = await getRevision(ctx, siteId, r.revision.id);
    expect(detail.changes).toHaveLength(1);
    expect(detail.changes[0]).toMatchObject({
      scope: 'section',
      path: 'props.subheading',
      after: '店舗照明',
    });
    const cmp = await compareRevisions(ctx, siteId, v1, r.revision.id);
    expect(cmp.changes).toHaveLength(1);
  });

  it('検証に合わない編集は保存されない（400）', async () => {
    const err = await applyEdit(ctx, siteId, {
      baseRevisionId: head,
      ops: [{ op: 'update_page', pageId: homeId(), changes: { slug: 'Invalid Slug!' } }],
    }).catch((e) => e);
    expect(err).toMatchObject({ status: 400, code: 'edit_invalid' });
    expect((await getDraft(ctx, siteId)).revision.number).toBe(1);
  });

  it('閲覧のみのメンバーは編集できない（403）', async () => {
    const { token } = await inviteMember(ctx, {
      email: 'viewer-' + siteId.slice(0, 8) + '@example.test',
      role: 'viewer',
    });
    const { user } = await signUp(db, {
      email: 'viewer-' + siteId.slice(0, 8) + '@example.test',
      password: 'viewer-password-123',
      displayName: '閲覧者',
      orgName: '閲覧者の組織',
    });
    await acceptInvitation(db, user.id, token);
    const viewer = await resolveOrgContext(db, user.id, ctx.orgId, 'site.view');
    expect((await getDraft(viewer, siteId)).site.id).toBe(siteId);
    await expect(
      applyEdit(viewer, siteId, {
        baseRevisionId: head,
        ops: [{ op: 'update_meta', changes: { name: 'x' } }],
      }),
    ).rejects.toMatchObject({ status: 403 });
  });
});
