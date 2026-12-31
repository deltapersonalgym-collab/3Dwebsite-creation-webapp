/**
 * Who form messages may be sent to by mail (T-124). Whoever sets up a site can type any address, and a message holds
 * personal data. So an address gets messages only after its owner agreed, on a page that is reached from a mail.
 * Members with a confirmed address are not asked. Everybody, members too, can stop the mails with the link in them.
 */
import { and, desc, eq, inArray, isNotNull, isNull, notInArray, sql, type SQL } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { isUiLocale, type UiLocale } from '@/i18n/locales';
import { sha256 } from '../auth/crypto';
import { consumeRateLimit } from '../auth/rate-limit';
import { getConfig } from '../config';
import { signToken, verifyToken } from '../crypto/secrets';
import type { Database } from '../db/client';
import {
  formDeliveries,
  memberships,
  notificationAddresses,
  organizations,
  siteFormSettings,
  sites,
  users,
  type NotificationAddress,
} from '../db/schema';
import { withOrg, type Tx } from '../db/tenant';
import { queueEmail } from '../mail';
import { notificationAddressMail } from '../mail/forms';
import { recordAudit } from '../services/audit';
import { enqueueDelivery } from './queue';

/** member and accepted get messages. For waiting they are kept, for declined they stay in the inbox of the site only */
export type AddressState = 'member' | 'accepted' | 'waiting' | 'declined';

export interface Address {
  id: string;
  email: string;
  state: AddressState;
  /** It belongs to a member, who can open the inbox of the site */
  member: boolean;
  /** The last time its owner was asked. Null: not yet */
  askedAt: Date | null;
  /** Language of the mails to it */
  locale: UiLocale;
}

/** Why a message was not sent, or not yet. The texts are for the API; the screens have their own */
export const HELD = {
  address_waiting: 'このアドレスの持ち主が承諾すると送ります',
  address_declined: 'このアドレスの持ち主が、受け取らないと答えています',
  address_late: '承諾の前に届いた分は、新しいものから50件だけを送りました',
  address_removed: '通知先から外されたため、送りませんでした',
} as const;
export type HeldCode = keyof typeof HELD;
export const heldBecause = (code: HeldCode) => ({ code, message: HELD[code] });

const TOKEN = 'notification-address';
interface AddressToken {
  /** Organization and address */
  o: string;
  i: string;
}
/** Leads to the page where the owner of an address agrees, or stops the mails. It keeps working */
export const addressLink = (orgId: string, id: string): string =>
  `${getConfig().APP_BASE_URL}/notifications?token=${signToken(TOKEN, { o: orgId, i: id } satisfies AddressToken)}`;

function stateOf(row: NotificationAddress, member: boolean): AddressState {
  return row.answer === 'waiting' && member ? 'member' : row.answer;
}

/** Every address that a site uses has a row, which remembers the answer and gives its mails their link */
export async function addAddresses(
  tx: Tx,
  orgId: string,
  emails: string[],
  locale: UiLocale,
): Promise<void> {
  if (emails.length === 0) return;
  await tx
    .insert(notificationAddresses)
    .values(emails.map((email) => ({ orgId, email, locale })))
    .onConflictDoNothing();
}

/** @param lock Lets the owners answer only after this transaction */
export async function readAddresses(
  tx: Tx,
  orgId: string,
  emails: string[],
  { lock = false }: { lock?: boolean } = {},
): Promise<Address[]> {
  if (emails.length === 0) return [];
  const query = tx
    .select()
    .from(notificationAddresses)
    .where(
      and(eq(notificationAddresses.orgId, orgId), inArray(notificationAddresses.email, emails)),
    )
    .orderBy(notificationAddresses.email);
  const rows = await (lock ? query.for('update') : query);
  const members = await tx
    .select({ email: users.email, locale: users.uiLocale })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        eq(memberships.orgId, orgId),
        inArray(users.email, emails),
        isNotNull(users.emailVerifiedAt),
        isNull(users.disabledAt),
      ),
    );
  return rows.map((row) => {
    const member = members.find((m) => m.email === row.email);
    const locale = member?.locale ?? row.locale;
    return {
      id: row.id,
      email: row.email,
      state: stateOf(row, member !== undefined),
      member: member !== undefined,
      askedAt: row.askedAt,
      locale: isUiLocale(locale) ? locale : 'ja',
    };
  });
}

/** These mails reach people who did not ask for them, so there are not many: per organization, and per address */
export const ASKS_PER_DAY = 20;
export const ASKS_PER_ADDRESS = 3;

/**
 * Asks the owner of an address by mail.
 * @returns null, or the seconds until it may be tried again if there were too many of these mails
 */
export async function askOwner(
  tx: Tx,
  by: { orgId: string; userId: string },
  address: Pick<Address, 'id' | 'email'>,
  locale: UiLocale,
): Promise<number | null> {
  for (const [key, limit] of [
    [`notify-ask:${by.orgId}`, ASKS_PER_DAY],
    [`notify-ask-to:${sha256(address.email)}`, ASKS_PER_ADDRESS],
  ] as const) {
    const r = await consumeRateLimit(tx, key, limit, 86_400);
    if (!r.allowed) return r.retryAfterSeconds;
  }
  const [org] = await tx
    .select({ name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, by.orgId));
  await queueEmail(tx, {
    kind: 'notify_address',
    to: address.email,
    ...notificationAddressMail(locale, org!.name, addressLink(by.orgId, address.id)),
  });
  await tx
    .update(notificationAddresses)
    .set({ askedAt: new Date(), askedBy: by.userId, locale, updatedAt: new Date() })
    .where(eq(notificationAddresses.id, address.id));
  return null;
}

/** Forgets addresses that no site of the organization uses any more. A refusal is kept, so that nobody asks again */
async function forgetUnused(tx: Tx, orgId: string): Promise<void> {
  const settings = await tx
    .select({ emails: siteFormSettings.notifyEmails })
    .from(siteFormSettings)
    .where(eq(siteFormSettings.orgId, orgId));
  const used = settings.flatMap((s) => s.emails);
  await tx
    .delete(notificationAddresses)
    .where(
      and(
        eq(notificationAddresses.orgId, orgId),
        inArray(notificationAddresses.answer, ['waiting', 'accepted']),
        used.length ? notInArray(notificationAddresses.email, used) : undefined,
      ),
    );
}

/** The messages kept back at these sites (by site, because that is what the index covers) */
const heldAt = (siteIds: string[]) =>
  and(
    inArray(formDeliveries.siteId, siteIds),
    eq(formDeliveries.status, 'paused'),
    eq(formDeliveries.channel, 'notify_email'),
  );

/** Messages that are not going to be sent. They stay in the inbox of the site */
async function drop(tx: Tx, which: SQL | undefined, code: HeldCode): Promise<void> {
  await tx
    .update(formDeliveries)
    .set({ status: 'skipped', lastError: heldBecause(code), updatedAt: new Date() })
    .where(which);
}

/**
 * A site has new recipients (call it once they are saved). Owners who have never been asked get their mail now. Those
 * who have not answered yet are not reminded: that takes a person who presses the button.
 */
export async function recipientsChanged(
  tx: Tx,
  by: { orgId: string; userId: string; siteId: string },
  emails: string[],
  locale: UiLocale,
): Promise<void> {
  // One site must not forget an address that another one is adding at the same time
  const lock = `notification-addresses:${by.orgId}`;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lock}, 0))`);
  // Addresses are always locked before messages. After this, whatever is being kept back for them has been written
  await tx
    .select({ id: notificationAddresses.id })
    .from(notificationAddresses)
    .where(eq(notificationAddresses.orgId, by.orgId))
    .orderBy(notificationAddresses.email)
    .for('update');
  await drop(
    tx,
    and(heldAt([by.siteId]), emails.length ? notInArray(formDeliveries.target, emails) : undefined),
    'address_removed',
  );
  await addAddresses(tx, by.orgId, emails, locale);
  await forgetUnused(tx, by.orgId);
  for (const address of await readAddresses(tx, by.orgId, emails))
    if (address.state === 'waiting' && !address.askedAt) await askOwner(tx, by, address, locale);
}

const RELEASED_AT_MOST = 50;

/**
 * Sends what was kept back until an address could be used. After a long wait there may be hundreds of messages. The
 * newest go out, and the others are left to the inbox of the site.
 */
export async function releaseHeld(tx: Tx, email: string, orgIds: string[]): Promise<void> {
  if (orgIds.length === 0) return;
  const own = await tx.select({ id: sites.id }).from(sites).where(inArray(sites.orgId, orgIds));
  if (own.length === 0) return;
  const which = and(heldAt(own.map((s) => s.id)), eq(formDeliveries.target, email));
  const newest = await tx
    .select()
    .from(formDeliveries)
    .where(which)
    .orderBy(desc(formDeliveries.createdAt))
    .limit(RELEASED_AT_MOST);
  const key = `agreed:${randomUUID()}`;
  for (const d of newest.reverse()) await enqueueDelivery(tx, d, null, key);
  if (newest.length === RELEASED_AT_MOST) await drop(tx, which, 'address_late');
}

/** Somebody counts as a member from now on (joined, address confirmed, account open again): send what was kept back */
export async function releaseForMember(tx: Tx, userId: string): Promise<void> {
  const [user] = await tx.select().from(users).where(eq(users.id, userId));
  if (!user?.emailVerifiedAt) return;
  // Locked: a message that is being kept back at this moment is seen here, or it sees the new member
  const orgs = await tx
    .select({ id: memberships.orgId, answer: notificationAddresses.answer })
    .from(memberships)
    .innerJoin(
      notificationAddresses,
      and(
        eq(notificationAddresses.orgId, memberships.orgId),
        eq(notificationAddresses.email, user.email),
      ),
    )
    .where(eq(memberships.userId, userId))
    .orderBy(notificationAddresses.orgId)
    .for('update', { of: notificationAddresses });
  await releaseHeld(
    tx,
    user.email,
    orgs.filter((o) => o.answer !== 'declined').map((o) => o.id),
  );
}

/**
 * Somebody leaves the organization. Their address may only go on getting messages if they agree to that now. Call it
 * while the account still exists.
 */
export async function memberLeaves(tx: Tx, orgId: string, userId: string): Promise<void> {
  const [user] = await tx.select({ email: users.email }).from(users).where(eq(users.id, userId));
  if (!user) return;
  await tx
    .update(notificationAddresses)
    .set({ answer: 'waiting', askedAt: null, answeredAt: null, updatedAt: new Date() })
    .where(
      and(
        eq(notificationAddresses.orgId, orgId),
        eq(notificationAddresses.email, user.email),
        eq(notificationAddresses.answer, 'accepted'),
      ),
    );
}

export interface OpenAddress {
  email: string;
  orgName: string;
  /** Whether messages are sent to it */
  receives: boolean;
  /** Its owner has never answered and is being asked */
  asked: boolean;
}

function readToken(token: string): AddressToken | null {
  const t = verifyToken<AddressToken>(TOKEN, token);
  return t && typeof t.o === 'string' && typeof t.i === 'string' ? t : null;
}

async function find(tx: Tx, ref: AddressToken, lock: boolean): Promise<NotificationAddress | null> {
  const query = tx
    .select()
    .from(notificationAddresses)
    .where(and(eq(notificationAddresses.id, ref.i), eq(notificationAddresses.orgId, ref.o)));
  const [row] = await (lock ? query.for('update') : query);
  return row ?? null;
}

async function describe(tx: Tx, row: NotificationAddress): Promise<OpenAddress> {
  const [org] = await tx
    .select({ name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, row.orgId));
  const [address] = await readAddresses(tx, row.orgId, [row.email]);
  const state = address?.state ?? row.answer;
  return {
    email: row.email,
    orgName: org!.name,
    receives: state === 'member' || state === 'accepted',
    asked: state === 'waiting',
  };
}

/** For the page behind the link. Null: the link is damaged, or no site uses the address any more */
export async function openAddress(db: Database, token: string): Promise<OpenAddress | null> {
  const ref = readToken(token);
  if (!ref) return null;
  return withOrg(db, ref.o, async (tx) => {
    const row = await find(tx, ref, false);
    return row && describe(tx, row);
  });
}

/** What the owner of an address answers. The link in the mail is the proof that it is the owner */
export async function answerAddress(
  db: Database,
  token: string,
  receive: boolean,
  locale: UiLocale,
): Promise<OpenAddress | null> {
  const ref = readToken(token);
  if (!ref) return null;
  return withOrg(db, ref.o, async (tx) => {
    const row = await find(tx, ref, true);
    if (!row) return null;
    const answer = receive ? 'accepted' : 'declined';
    if (row.answer !== answer) {
      await tx
        .update(notificationAddresses)
        .set({ answer, locale, answeredAt: new Date(), updatedAt: new Date() })
        .where(eq(notificationAddresses.id, row.id));
      await recordAudit(tx, {
        orgId: row.orgId,
        actorUserId: null,
        action: receive ? 'forms.address_accepted' : 'forms.address_declined',
        targetType: 'notification_address',
        targetId: row.id,
      });
      if (receive) await releaseHeld(tx, row.email, [row.orgId]);
      else {
        const own = await tx.select({ id: sites.id }).from(sites).where(eq(sites.orgId, row.orgId));
        if (own.length)
          await drop(
            tx,
            and(heldAt(own.map((s) => s.id)), eq(formDeliveries.target, row.email)),
            'address_declined',
          );
      }
    }
    return describe(tx, { ...row, answer });
  });
}
