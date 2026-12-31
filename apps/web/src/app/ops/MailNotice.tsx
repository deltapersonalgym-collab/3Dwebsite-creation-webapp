import { formatDateTime } from '@/i18n/format';
import { getDb } from '@/server/db/client';
import { withSystem } from '@/server/db/tenant';
import { currentUser } from '@/server/http';
import { stuckMail } from '@/server/mail/outbox';
import { requireOperator } from '@/server/services/extension-review';

/** Mail that does not go out cannot be announced by mail. So every page of the operators says it */
export async function MailNotice() {
  const user = await currentUser();
  try {
    requireOperator(getDb(), user);
  } catch {
    // The page itself decides what other people get to see
    return null;
  }
  const stuck = await withSystem(getDb(), stuckMail);
  if (!stuck) return null;
  const waiting = `${stuck.waiting}通が待っています（最も古いものは${formatDateTime(stuck.since, 'ja')}から）。`;
  return (
    <div
      role="alert"
      className={`adm-alert ${stuck.down ? 'adm-alert--error' : 'adm-alert--warn'} billing-banner`}
      data-testid="mail-notice"
    >
      <span>
        {stuck.down
          ? `メールを送れていません。${waiting}メールの事業者の障害と、1日の送信数の上限を確かめてください。直れば、自動で届きます。`
          : `一部のメールが受け付けられていません。${waiting}ほかのメールは送れています。どのメールかと理由は、管理コマンドの mail list で確かめてください。`}
      </span>
    </div>
  );
}
