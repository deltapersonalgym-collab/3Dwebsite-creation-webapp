import type { Metadata } from 'next';
import { getT } from '@/i18n/server';
import { getDb } from '@/server/db/client';
import { openAddress } from '@/server/forms/addresses';
import { Answer } from './Answer';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t('auth.notify.title') };
}

/**
 * The owner of an address decides here whether form messages may be sent to it. The page is opened from a mail, also
 * by programs that check links, so only the buttons change something.
 */
export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const { token } = await searchParams;
  const link = typeof token === 'string' ? token : '';
  return <Answer token={link} opened={await openAddress(getDb(), link)} />;
}
