import { PlainPage } from '@/components/PlainPage';
import { getT } from '@/i18n/server';
import '../../admin.css';

/**
 * A link that ended, was stopped, or never existed. All of them look the same, so that nobody can find out which links
 * there are. Whoever opens it is often from outside and has no account, so it says whom to ask instead of leading to ours.
 */
export default async function ShareEnded() {
  const { t } = await getT();
  return (
    <PlainPage>
      <h1 className="adm-h1">{t('publish.share.ended.title')}</h1>
      <p className="adm-muted">{t('publish.share.ended.body')}</p>
    </PlainPage>
  );
}
