import { MessagePage } from '@/components/MessagePage';
import { getT } from '@/i18n/server';

/**
 * A link that ended, was stopped, or never existed. All of them look the same, so that nobody can find out which links
 * there are. Whoever opens it is often from outside and has no account, so it says whom to ask instead of leading to ours.
 */
export default async function ShareEnded() {
  const { t } = await getT();
  return (
    <MessagePage title={t('publish.share.ended.title')} text={t('publish.share.ended.body')} />
  );
}
