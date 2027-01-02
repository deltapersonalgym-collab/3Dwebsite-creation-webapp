import { eq } from 'drizzle-orm';
import { totpCode, totpStep } from '../src/server/auth/totp';
import { openOwned } from '../src/server/crypto/secrets';
import type { Database } from '../src/server/db/client';
import { userTwoFactor, type User } from '../src/server/db/schema';
import { createSession, getSessionUser } from '../src/server/services/sessions';
import { beginSetup, finishSetup, type Actor } from '../src/server/services/two-factor';

export const actor = (user: User): Actor => ({ user, locale: 'ja' });

/** What the authenticator app of this user shows. `offset`: 30-second steps from now */
export async function appCode(db: Database, userId: string, offset = 0): Promise<string> {
  const [row] = await db.select().from(userTwoFactor).where(eq(userTwoFactor.userId, userId));
  return totpCode(openOwned('two-factor', userId, row!.secretEnc).plain, totpStep() + offset);
}

/** Waits if the 30-second step is about to end, for tests in which it must not change half-way */
export async function earlyInStep(): Promise<void> {
  const left = 30_000 - (Date.now() % 30_000);
  if (left < 5_000) await new Promise((r) => setTimeout(r, left + 50));
}

/** As if the last code had been used long ago, so that a test does not have to wait for the next one */
export async function forgetUsedCode(db: Database, userId: string): Promise<void> {
  await db
    .update(userTwoFactor)
    .set({ lastUsedStep: null })
    .where(eq(userTwoFactor.userId, userId));
}

/** Turns two-factor login on in the way the account page does. Returns the recovery codes and the login */
export async function enableTwoFactor(db: Database, user: User) {
  const { token } = await createSession(db, user.id, 'vitest');
  const { sessionId } = (await getSessionUser(db, token))!;
  await beginSetup(db, user);
  const r = await finishSetup(db, actor(user), sessionId, await appCode(db, user.id));
  await forgetUsedCode(db, user.id);
  return { ...r, sessionId };
}
