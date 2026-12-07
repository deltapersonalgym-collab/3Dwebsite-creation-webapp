import { notFound, redirect } from 'next/navigation';
import { getDb } from './db/client';
import type { User } from './db/schema';
import { AppError } from './errors';
import { currentUser } from './http';
import {
  findMyOrgBySlug,
  resolveOrgContext,
  type MyOrg,
  type OrgContext,
} from './services/context';

/** 画面用：未ログインならログインへ。 */
export async function pageUser(nextPath: string): Promise<User> {
  const user = await currentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  return user;
}

/** 画面用：組織URLから所属を確認する。所属していなければ 404。 */
export async function pageOrg(
  orgSlug: string,
  nextPath: string,
): Promise<{ user: User; my: MyOrg; ctx: OrgContext }> {
  const user = await pageUser(nextPath);
  const my = await findMyOrgBySlug(getDb(), user.id, orgSlug);
  if (!my) notFound();
  const ctx = await resolveOrgContext(getDb(), user.id, my.org.id, 'org.view');
  return { user, my, ctx };
}

/** 画面用：サービス層の 404（他組織の資源・存在しない資源）を Next の 404 画面にする。 */
export async function orNotFound<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (err) {
    if (err instanceof AppError && err.status === 404) notFound();
    throw err;
  }
}
