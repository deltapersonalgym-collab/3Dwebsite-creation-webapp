import type { EditOp, SiteDocument } from '@mirai/site-schema';

/**
 * 編集の対象範囲。要素の参照で表す：
 *   site（全体）／ theme ／ navigation ／ meta ／ pages（ページの追加・削除・並べ替え）／
 *   page:<pageId>（そのページ・セクション・3D演出を含む）／ section:<sectionId> ／ scene:<pageId>
 */
export type ScopeRef = string;

export const SCOPE_REF =
  /^(site|theme|navigation|meta|pages|(page|section|scene):[A-Za-z0-9_-]{1,64})$/;

function sectionPages(...docs: SiteDocument[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const d of docs) for (const p of d.pages) for (const s of p.sections) m.set(s.id, p.id);
  return m;
}

/** 操作で新しく作られた要素（作成した要素への変更は範囲内とする） */
function createdIds(ops: EditOp[]): Set<string> {
  const ids = new Set<string>();
  for (const op of ops) {
    if (op.op === 'add_page') {
      ids.add(`page:${op.page.id}`);
      ids.add(`scene:${op.page.id}`);
      for (const s of op.page.sections) ids.add(`section:${s.id}`);
    }
    if (op.op === 'add_section') ids.add(`section:${op.section.id}`);
  }
  return ids;
}

/** 編集で実際に変わった対象（applyOps の targets）が、宣言した範囲に収まっているか。収まらない対象を返す */
export function outOfScope(
  actualTargets: string[],
  declared: ScopeRef[],
  ops: EditOp[],
  before: SiteDocument,
  after: SiteDocument,
): string[] {
  if (declared.includes('site')) return [];
  const created = createdIds(ops);
  const secPage = sectionPages(before, after);
  const pageOps = ops.filter(
    (o): o is Extract<EditOp, { op: 'add_page' | 'remove_page' | 'move_page' }> =>
      o.op === 'add_page' || o.op === 'remove_page' || o.op === 'move_page',
  );
  const covered = (t: string): boolean => {
    const [el, path] = t.split('#') as [string, string | undefined];
    if (created.has(el)) return true;
    if (declared.includes(el)) return true;
    if (el === 'pages') {
      if (declared.includes('pages')) return true;
      // ページの追加は、その新しいページを作るための変更として範囲内。削除・並べ替えは宣言が必要
      return pageOps.every((o) => {
        const id = o.op === 'add_page' ? o.page.id : o.pageId;
        return o.op === 'add_page' || declared.includes(`page:${id}`);
      });
    }
    const [kind, id] = el.split(':') as [string, string];
    if (kind === 'section') {
      const pageId = secPage.get(id);
      return !!pageId && declared.includes(`page:${pageId}`);
    }
    if (kind === 'scene') return declared.includes(`page:${id}`);
    if (kind === 'page' && path === 'sections') {
      // 宣言したセクションの追加・削除・移動に伴うページの並び
      return declared.some((d) => d.startsWith('section:') && secPage.get(d.slice(8)) === id);
    }
    return false;
  };
  return actualTargets.filter((t) => !covered(t));
}

/** 利用者が選んだ編集対象（スタジオの「対象」）の中に、モデルが宣言した範囲が入っているか */
export function withinUserScope(
  declared: ScopeRef[],
  userScope: ScopeRef[] | null,
  doc: SiteDocument,
): boolean {
  if (!userScope || userScope.length === 0 || userScope.includes('site')) return true;
  const secPage = sectionPages(doc);
  return declared.every((d) => {
    if (userScope.includes(d)) return true;
    const [kind, id] = d.split(':') as [string, string | undefined];
    if ((kind === 'section' || kind === 'scene') && id) {
      const pageId = kind === 'section' ? secPage.get(id) : id;
      return !!pageId && userScope.includes(`page:${pageId}`);
    }
    return false;
  });
}
