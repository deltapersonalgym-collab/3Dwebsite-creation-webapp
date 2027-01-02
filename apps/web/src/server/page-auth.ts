import { notFound, redirect } from 'next/navigation';
import { getConfig, operatorsNeedTwoFactor } from './config';
import { getDb } from './db/client';
import { AppError } from './errors';
import { currentLogin, type CurrentLogin } from './http';
import {
  findMyOrgBySlug,
  resolveOrgContext,
  type MyOrg,
  type OrgContext,
} from './services/context';
import type { LoggedInUser } from './services/sessions';

/** 画面用：未ログインならログインへ。 */
export async function pageLogin(nextPath: string): Promise<CurrentLogin> {
  const login = await currentLogin();
  if (!login) redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  return login;
}

export async function pageUser(nextPath: string): Promise<LoggedInUser> {
  return (await pageLogin(nextPath)).user;
}

/** Where people set up two-factor login; afterwards they go on to `nextPath` */
export const twoFactorPage = (nextPath: string) =>
  `/app/account/two-factor?next=${encodeURIComponent(nextPath)}`;

/** 画面用：組織URLから所属を確認する。所属していなければ 404。2段階認証が必要な組織なら、先に設定の画面へ。 */
export async function pageOrg(
  orgSlug: string,
  nextPath: string,
): Promise<{ user: LoggedInUser; my: MyOrg; ctx: OrgContext }> {
  const user = await pageUser(nextPath);
  const my = await findMyOrgBySlug(getDb(), user.id, orgSlug);
  if (!my) notFound();
  const ctx = await resolveOrgContext(getDb(), user.id, my.org.id, 'org.view');
  if (ctx.twoFactorMissing) redirect(twoFactorPage(nextPath));
  return { user, my, ctx };
}

/**
 * 画面用：運営者だけが開ける画面。運営者でなければ 404（画面があることを明かさない）。
 * The way to two-factor login needs nothing but the own password, so the first operator can always get in.
 */
export async function pageOperator(nextPath: string): Promise<LoggedInUser> {
  const user = await pageUser(nextPath);
  if (user.platformRole !== 'operator' || user.disabledAt) notFound();
  if (operatorsNeedTwoFactor(getConfig()) && !user.twoFactorEnabled)
    redirect(twoFactorPage(nextPath));
  return user;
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

/** For pages: what the contract or a scheduled deletion refuses comes back as the reason, and the page says it. */
export async function orReason<T>(p: Promise<T>): Promise<T | AppError> {
  try {
    return await p;
  } catch (err) {
    if (err instanceof AppError && (err.status === 402 || err.status === 409)) return err;
    throw err;
  }
}
