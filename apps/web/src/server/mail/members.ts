import { formatBytes, formatDateTime, withParticles } from '@/i18n/format';
import { isUiLocale, type UiLocale } from '@/i18n/locales';
import { PRODUCT_NAME } from '@/lib/brand';
import { translatorFor } from '../texts';
import { mailSign, type MailText } from './templates';

/**
 * Mails to people about something that happened in their organization or to their account, each in the language of its
 * reader. What somebody typed (names, notes, an answer of our team) stays as it was typed.
 */

/** Who reads a mail. `uiLocale` is null as long as no language was chosen */
export interface Reader {
  name: string;
  uiLocale: string | null;
}

export const languageOf = (reader: Reader, otherwise: UiLocale = 'ja'): UiLocale =>
  isUiLocale(reader.uiLocale) ? reader.uiLocale : otherwise;

/** Paragraphs. What does not apply is left out */
type Paragraphs = (string | false | null | undefined)[];
interface Draft {
  subject: string;
  text: Paragraphs;
}
type Write<P> = Record<UiLocale, (m: P) => Draft>;
const define = <P>(w: Write<P>) => w;

/** A moment for readers who may live anywhere: only Japan and Korea share the time that we name */
const moment = (at: Date, locale: UiLocale) =>
  formatDateTime(at, locale, { style: 'long' }) + (locale === 'en' ? ' (Japan time)' : '');

const MAILS = {
  'review.requested': define<{
    site: string;
    revision: number;
    by: string;
    note: string | null;
    url: string;
  }>({
    ja: (m) => ({
      subject: `承認の依頼：${m.site}（版${m.revision}）`,
      text: [
        `${m.by}さんが「${m.site}」の公開の承認を依頼しました（下書きの版${m.revision}）。`,
        m.note && `依頼の内容：\n${m.note}`,
        `公開中の内容との違いを確かめて、承認するか差し戻してください。\n${m.url}`,
      ],
    }),
    en: (m) => ({
      subject: `Approval requested: ${m.site} (version ${m.revision})`,
      text: [
        `${m.by} asks you to approve version ${m.revision} of “${m.site}”, so that it can be published.`,
        m.note && `Note:\n${m.note}`,
        `Compare it with the live version, then approve it or request changes.\n${m.url}`,
      ],
    }),
    ko: (m) => ({
      subject: `승인 요청: ${m.site}(버전 ${m.revision})`,
      text: [
        `${m.by} 님이 “${m.site}”의 공개 승인을 요청했습니다(초안 버전 ${m.revision}).`,
        m.note && `요청 내용:\n${m.note}`,
        `공개 중인 내용과 달라진 점을 확인한 뒤 승인하거나 반려해 주세요.\n${m.url}`,
      ],
    }),
  }),

  'restore.requested': define<{
    site: string;
    /** The publication that somebody wants back */
    target: number;
    revision: number;
    publishedAt: Date;
    /** What is online now */
    live: number | null;
    by: string;
    note: string | null;
    url: string;
  }>({
    ja: (m) => ({
      subject: `復元の承認の依頼：${m.site}（公開 #${m.target}へ戻す）`,
      text: [
        `${m.by}さんが「${m.site}」を過去の公開版へ戻す承認を依頼しました。`,
        `配信中：${m.live === null ? 'なし' : `公開 #${m.live}`}\n戻す先：公開 #${m.target}（版${m.revision}、${moment(m.publishedAt, 'ja')}に公開）`,
        m.note && `依頼の内容：\n${m.note}`,
        `承認するまで、今の公開版を配信し続けます。\n${m.url}`,
      ],
    }),
    en: (m) => ({
      subject: `Approval requested: restore publish #${m.target} of ${m.site}`,
      text: [
        `${m.by} asks you to approve bringing back an earlier version of “${m.site}”.`,
        `Live now: ${m.live === null ? 'nothing' : `publish #${m.live}`}\nTo restore: publish #${m.target}, version ${m.revision}, from ${moment(m.publishedAt, 'en')}`,
        m.note && `Note:\n${m.note}`,
        `The live version stays online until you approve.\n${m.url}`,
      ],
    }),
    ko: (m) => ({
      subject: `복원 승인 요청: ${m.site}(공개 #${m.target})`,
      text: [
        withParticles(
          `${m.by} 님이 “${m.site}”을(를) 이전 공개 버전으로 되돌리는 승인을 요청했습니다.`,
        ),
        `공개 중: ${m.live === null ? '없음' : `공개 #${m.live}`}\n되돌릴 버전: 공개 #${m.target}(버전 ${m.revision}, ${moment(m.publishedAt, 'ko')} 공개)`,
        m.note && `요청 내용:\n${m.note}`,
        `승인할 때까지 현재 공개 버전을 계속 제공합니다.\n${m.url}`,
      ],
    }),
  }),

  'review.approved': define<{
    site: string;
    revision: number;
    by: string;
    note: string | null;
    url: string;
  }>({
    ja: (m) => ({
      subject: `承認されました：${m.site}（版${m.revision}）`,
      text: [
        `${m.by}さんが「${m.site}」の下書き（版${m.revision}）を承認しました。公開の権限がある人が公開できます。`,
        m.note && `コメント：\n${m.note}`,
        `この後に下書きを変更すると、もう一度承認が要ります。\n${m.url}`,
      ],
    }),
    en: (m) => ({
      subject: `Approved: ${m.site} (version ${m.revision})`,
      text: [
        `${m.by} approved version ${m.revision} of “${m.site}”. A publisher can now publish it.`,
        m.note && `Comment:\n${m.note}`,
        `If the draft changes after this, it needs approval again.\n${m.url}`,
      ],
    }),
    ko: (m) => ({
      subject: `승인되었습니다: ${m.site}(버전 ${m.revision})`,
      text: [
        `${m.by} 님이 “${m.site}”의 초안(버전 ${m.revision})을 승인했습니다. 공개 권한이 있는 사람이 공개할 수 있습니다.`,
        m.note && `의견:\n${m.note}`,
        `이후에 초안을 변경하면 다시 승인을 받아야 합니다.\n${m.url}`,
      ],
    }),
  }),

  'restore.approved': define<{
    site: string;
    target: number;
    by: string;
    note: string | null;
    url: string;
  }>({
    ja: (m) => ({
      subject: `承認されました：${m.site}（公開 #${m.target}へ戻す）`,
      text: [
        `${m.by}さんが「${m.site}」を公開 #${m.target}へ戻すことを承認しました。公開の権限がある人が戻せます。`,
        m.note && `コメント：\n${m.note}`,
        `配信中の公開版が変わると、もう一度承認が要ります。\n${m.url}`,
      ],
    }),
    en: (m) => ({
      subject: `Approved: restore publish #${m.target} of ${m.site}`,
      text: [
        `${m.by} approved the restore of publish #${m.target} of “${m.site}”. A publisher can now restore it.`,
        m.note && `Comment:\n${m.note}`,
        `If the live version changes after this, it needs approval again.\n${m.url}`,
      ],
    }),
    ko: (m) => ({
      subject: `승인되었습니다: ${m.site}(공개 #${m.target} 복원)`,
      text: [
        withParticles(
          `${m.by} 님이 “${m.site}”을(를) 공개 #${m.target}(으)로 되돌리는 것을 승인했습니다. 공개 권한이 있는 사람이 되돌릴 수 있습니다.`,
        ),
        m.note && `의견:\n${m.note}`,
        `공개 중인 버전이 바뀌면 다시 승인을 받아야 합니다.\n${m.url}`,
      ],
    }),
  }),

  'review.rejected': define<{
    site: string;
    /** The version, or the publication to restore */
    of: { revision: number } | { target: number };
    by: string;
    note: string | null;
    url: string;
  }>({
    ja: (m) => {
      const what = 'target' in m.of ? `公開 #${m.of.target}へ戻す` : `版${m.of.revision}`;
      return {
        subject: `差し戻されました：${m.site}（${what}）`,
        text: [
          `${m.by}さんが「${m.site}」の承認の依頼（${what}）を差し戻しました。`,
          m.note && `理由：\n${m.note}`,
          `${'target' in m.of ? '内容を確かめて' : '直してから'}、もう一度承認を依頼してください。\n${m.url}`,
        ],
      };
    },
    en: (m) =>
      'target' in m.of
        ? {
            subject: `Not approved: restore publish #${m.of.target} of ${m.site}`,
            text: [
              `${m.by} did not approve the restore of publish #${m.of.target} of “${m.site}”.`,
              m.note && `Reason:\n${m.note}`,
              `You can look at it again and make a new request.\n${m.url}`,
            ],
          }
        : {
            subject: `Changes requested: ${m.site} (version ${m.of.revision})`,
            text: [
              `${m.by} asks for changes before version ${m.of.revision} of “${m.site}” is published.`,
              m.note && `Reason:\n${m.note}`,
              `Make the changes, then request approval again.\n${m.url}`,
            ],
          },
    ko: (m) => {
      const what = 'target' in m.of ? `공개 #${m.of.target} 복원` : `버전 ${m.of.revision}`;
      return {
        subject: `반려되었습니다: ${m.site}(${what})`,
        text: [
          `${m.by} 님이 “${m.site}”의 승인 요청(${what})을 반려했습니다.`,
          m.note && `사유:\n${m.note}`,
          `${'target' in m.of ? '내용을 확인한 뒤' : '수정한 뒤'} 다시 승인을 요청해 주세요.\n${m.url}`,
        ],
      };
    },
  }),

  /** `url`: the page on which the reader can write to us. `stopped`: their account is stopped as well */
  'site.stopped': define<{
    site: string;
    address: string;
    reason: string;
    url: string;
    stopped: boolean;
  }>({
    ja: (m) => ({
      subject: `サイトの公開を停止しました：${m.site}`,
      text: [
        `「${m.site}」の公開を停止しました。公開ページも、下書きの共有リンクも開けません。\n${m.address}`,
        `理由：\n${m.reason}`,
        m.stopped
          ? `理由に心当たりがないとき、または伝えたいことがあるときは、次のページにある連絡先へ知らせてください。\n${m.url}`
          : `編集とデータの書き出しは、これまでどおりできます。内容を直したとき、または理由に心当たりがないときは、次の画面から知らせてください。内容を確かめて、問題がなければ停止を解除します。\n${m.url}`,
      ],
    }),
    en: (m) => ({
      subject: `We have taken “${m.site}” offline`,
      text: [
        `We have taken “${m.site}” offline. Its pages and the links to shared drafts no longer open.\n${m.address}`,
        `Reason:\n${m.reason}`,
        m.stopped
          ? `If you have a question, or think we made a mistake, write to us at the address on this page.\n${m.url}`
          : `You can still edit the site and export your data. Once the problem is fixed, or if you think we made a mistake, write to us on this page. We will check the site and make it available again if everything is in order.\n${m.url}`,
      ],
    }),
    ko: (m) => ({
      subject: `사이트 공개를 중지했습니다: ${m.site}`,
      text: [
        `“${m.site}” 사이트의 공개를 중지했습니다. 공개 페이지와 초안 공유 링크는 더 이상 열리지 않습니다.\n${m.address}`,
        `사유:\n${m.reason}`,
        m.stopped
          ? `궁금한 점이 있거나 착오라고 생각되면 아래 페이지에 있는 연락처로 알려 주세요.\n${m.url}`
          : `편집과 데이터 내보내기는 계속할 수 있습니다. 문제를 고쳤거나 착오라고 생각되면 아래 화면에서 알려 주세요. 확인한 뒤 문제가 없으면 공개 중지를 해제합니다.\n${m.url}`,
      ],
    }),
  }),

  /**
   * `now`: whether visitors see the site again, at `url`, or what else keeps it offline. Then `url` is where that can be
   * changed. offline: for a reader whose account is stopped and who cannot change anything
   */
  'site.resumed': define<{
    site: string;
    now: 'online' | 'unpublished' | 'archived' | 'ended' | 'deletion' | 'offline';
    url: string;
  }>({
    ja: (m) => ({
      subject: `サイトの停止を解除しました：${m.site}`,
      text: [
        `「${m.site}」の公開の停止を解除しました。`,
        {
          online: `公開ページは、停止する前の内容でまた表示されます。\n${m.url}`,
          unpublished: `このサイトは、いま公開していません。公開するには、サイト一覧から公開の画面を開いてください。\n${m.url}`,
          archived: `このサイトはアーカイブ中のため、まだ公開されません。次の画面の「元に戻す」で元に戻せます。\n${m.url}`,
          ended: `契約が終了しているため、まだ公開されません。もう一度申し込むと、公開できるようになります。\n${m.url}`,
          deletion: `組織の削除を予定しているため、まだ公開されません。削除は、所有者が次の画面で取り消せます。\n${m.url}`,
          offline: 'このサイトは、いま公開していません。',
        }[m.now],
      ],
    }),
    en: (m) => ({
      subject:
        m.now === 'online' ? `“${m.site}” is back online` : `“${m.site}” may be published again`,
      text: [
        m.now === 'online'
          ? `“${m.site}” is back online. Visitors see the same content as before.\n${m.url}`
          : `“${m.site}” may be published again. We no longer keep it offline.`,
        {
          online: null,
          unpublished: `The site is not published at the moment. To publish it, open its Publish page from your list of sites.\n${m.url}`,
          archived: `The site is archived, so it is not online yet. You can restore it on this page.\n${m.url}`,
          ended: `Your contract has ended, so the site is not online yet. Subscribe again to publish it.\n${m.url}`,
          deletion: `Your organization is scheduled for deletion, so the site is not online yet. An owner can cancel the deletion on this page.\n${m.url}`,
          offline: 'The site is not online at the moment.',
        }[m.now],
      ],
    }),
    ko: (m) => ({
      subject: `사이트 공개 중지를 해제했습니다: ${m.site}`,
      text: [
        `“${m.site}” 사이트의 공개 중지를 해제했습니다.`,
        {
          online: `공개 페이지가 중지 전의 내용으로 다시 표시됩니다.\n${m.url}`,
          unpublished: `이 사이트는 현재 공개되어 있지 않습니다. 공개하려면 사이트 목록에서 공개 화면을 열어 주세요.\n${m.url}`,
          archived: `보관 처리한 사이트라서 아직 공개되지 않습니다. 아래 화면의 “되돌리기”로 되돌릴 수 있습니다.\n${m.url}`,
          ended: `계약이 종료되어 아직 공개되지 않습니다. 다시 신청하면 공개할 수 있습니다.\n${m.url}`,
          deletion: `조직 삭제가 예정되어 있어 아직 공개되지 않습니다. 소유자는 아래 화면에서 삭제를 취소할 수 있습니다.\n${m.url}`,
          offline: '이 사이트는 현재 공개되어 있지 않습니다.',
        }[m.now],
      ],
    }),
  }),

  /** The person cannot log in, so `url` is a page that is open to everybody */
  'account.disabled': define<{ reason: string; url: string }>({
    ja: (m) => ({
      subject: `${PRODUCT_NAME}のアカウントを停止しました`,
      text: [
        'このメールアドレスのアカウントを停止しました。停止している間は、ログインできません。',
        `理由：\n${m.reason}`,
        '参加している組織とサイトのデータは残っています。',
        `理由に心当たりがないとき、または改めたときは、次のページにある連絡先へ知らせてください。内容を確かめて、問題がなければ停止を解除します。\n${m.url}`,
      ],
    }),
    en: (m) => ({
      subject: `Your ${PRODUCT_NAME} account is suspended`,
      text: [
        'We have suspended the account with this email address. You cannot log in until we reactivate it.',
        `Reason:\n${m.reason}`,
        'Your organizations and sites, and the data in them, are still there.',
        `Once the problem is fixed, or if you think we made a mistake, write to us at the address on this page. We will look into it and reactivate your account if everything is in order.\n${m.url}`,
      ],
    }),
    ko: (m) => ({
      subject: `${PRODUCT_NAME} 계정을 정지했습니다`,
      text: [
        '이 이메일 주소의 계정을 정지했습니다. 정지된 동안에는 로그인할 수 없습니다.',
        `사유:\n${m.reason}`,
        '참여 중인 조직과 사이트의 데이터는 그대로 남아 있습니다.',
        `문제를 바로잡았거나 착오라고 생각되면 아래 페이지에 있는 연락처로 알려 주세요. 확인한 뒤 문제가 없으면 정지를 해제합니다.\n${m.url}`,
      ],
    }),
  }),

  'account.enabled': define<{ url: string }>({
    ja: (m) => ({
      subject: `${PRODUCT_NAME}のアカウントをまた使えます`,
      text: [
        `アカウントの停止を解除しました。これまでのメールアドレスとパスワードでログインできます。\n${m.url}`,
      ],
    }),
    en: (m) => ({
      subject: `Your ${PRODUCT_NAME} account is active again`,
      text: [
        `We have reactivated your account. You can log in with the same email address and password as before.\n${m.url}`,
      ],
    }),
    ko: (m) => ({
      subject: `${PRODUCT_NAME} 계정을 다시 사용할 수 있습니다`,
      text: [
        `계정 정지를 해제했습니다. 기존 이메일 주소와 비밀번호로 로그인할 수 있습니다.\n${m.url}`,
      ],
    }),
  }),

  'support.replied': define<{ about: string; answer: string; url: string }>({
    ja: (m) => ({
      subject: `お問い合わせに返信しました：${m.about}`,
      text: [
        `お問い合わせ「${m.about}」への返信です。`,
        m.answer,
        `続きは、このメールではなく次の画面に書いてください。\n${m.url}`,
      ],
    }),
    en: (m) => ({
      subject: `Our answer to your request: ${m.about}`,
      text: [
        `This is our answer to your request “${m.about}”.`,
        m.answer,
        `To continue, write on the page below. Replies to this email do not reach us.\n${m.url}`,
      ],
    }),
    ko: (m) => ({
      subject: `문의에 답변했습니다: ${m.about}`,
      text: [
        `문의 “${m.about}”에 대한 답변입니다.`,
        m.answer,
        `이어지는 내용은 이 메일이 아니라 아래 화면에 적어 주세요.\n${m.url}`,
      ],
    }),
  }),

  'org.export.ready': define<{
    org: string;
    files: number;
    bytes: number;
    until: Date;
    url: string;
  }>({
    ja: (m) => ({
      subject: 'データの書き出しが完了しました',
      text: [
        `「${m.org}」のデータを書き出しました（ZIP ${m.files}つ、合計${formatBytes(m.bytes, 'ja')}）。`,
        `${moment(m.until, 'ja')}までに、組織の設定の画面からダウンロードしてください。期限を過ぎるとファイルを削除します。\n${m.url}`,
        'フォームの受信内容などの個人情報が入っています。取り扱いに注意してください。',
      ],
    }),
    en: (m) => ({
      subject: 'Your data export is ready',
      text: [
        `The data of “${m.org}” is ready: ${m.files === 1 ? 'one ZIP file' : `${m.files} ZIP files`}, ${formatBytes(m.bytes, 'en')} in total.`,
        `Download it in the organization settings before ${moment(m.until, 'en')}. We delete the files after that.\n${m.url}`,
        'It contains personal data, such as form submissions. Handle it with care.',
      ],
    }),
    ko: (m) => ({
      subject: '데이터 내보내기가 완료되었습니다',
      text: [
        `“${m.org}”의 데이터를 내보냈습니다(ZIP ${m.files}개, 총 ${formatBytes(m.bytes, 'ko')}).`,
        `${moment(m.until, 'ko')}까지 조직 설정 화면에서 다운로드해 주세요. 기한이 지나면 파일을 삭제합니다.\n${m.url}`,
        '폼 수신 내용 등 개인정보가 들어 있으니 취급에 주의해 주세요.',
      ],
    }),
  }),

  /** `stopped`: the account of this reader is stopped, and `url` is the page with our address */
  'org.deletion.requested': define<{
    org: string;
    by: string;
    at: Date;
    url: string;
    stopped: boolean;
  }>({
    ja: (m) => ({
      subject: '組織の削除が申請されました',
      text: [
        `${m.by}さんが「${m.org}」の削除を申請しました。`,
        `${moment(m.at, 'ja')}に、サイト・素材・フォームの受信内容・メンバー・監査履歴を含む、すべてのデータを削除します。それまでの間、管理画面は閲覧だけになり、公開サイトは止まります。`,
        ...(m.stopped
          ? [
              `アカウントを停止しているため、画面からの書き出しと取り消しはできません。必要なデータがあるときや、心当たりがないときは、それまでに次のページにある連絡先へ知らせてください。\n${m.url}`,
            ]
          : [
              `必要なデータは、削除の前に組織の設定の画面から書き出せます。削除は、所有者が同じ画面で取り消せます。\n${m.url}`,
              '心当たりがない場合は、すぐに取り消して、お問い合わせください。',
            ]),
      ],
    }),
    en: (m) => ({
      subject: 'Deletion of your organization was requested',
      text: [
        `${m.by} requested the deletion of “${m.org}”.`,
        `On ${moment(m.at, 'en')}, everything in it will be deleted: sites, assets, form submissions, members and the audit log. Until then you can only view the organization, and its published sites are offline.`,
        ...(m.stopped
          ? [
              `Your account is suspended, so you cannot export the data or cancel the deletion yourself. If you need any of the data, or did not expect this, write to us before then at the address on this page.\n${m.url}`,
            ]
          : [
              `You can export the data in the organization settings before that. An owner can cancel the deletion on the same page.\n${m.url}`,
              'If nobody on your team intended this, cancel it right away and contact us.',
            ]),
      ],
    }),
    ko: (m) => ({
      subject: '조직 삭제가 신청되었습니다',
      text: [
        `${m.by} 님이 “${m.org}” 조직의 삭제를 신청했습니다.`,
        `${moment(m.at, 'ko')}에 사이트, 소재, 폼 수신 내용, 멤버, 감사 기록을 포함한 모든 데이터를 삭제합니다. 그때까지 관리 화면은 보기만 가능하며 공개 사이트는 중지됩니다.`,
        ...(m.stopped
          ? [
              `계정이 정지되어 데이터를 직접 내보내거나 삭제를 취소할 수 없습니다. 필요한 데이터가 있거나 짐작 가는 일이 없다면 그 전에 다음 페이지에 있는 연락처로 알려 주세요.\n${m.url}`,
            ]
          : [
              `필요한 데이터는 삭제 전에 조직 설정 화면에서 내보낼 수 있습니다. 소유자는 같은 화면에서 삭제를 취소할 수 있습니다.\n${m.url}`,
              '짐작 가는 일이 없다면 바로 취소하고 문의해 주세요.',
            ]),
      ],
    }),
  }),

  'org.deletion.cancelled': define<{ org: string; by: string; url: string }>({
    ja: (m) => ({
      subject: '組織の削除を取り消しました',
      text: [
        `${m.by}さんが「${m.org}」の削除を取り消しました。`,
        `編集できる状態に戻り、公開サイトの表示を再開しました。\n${m.url}`,
      ],
    }),
    en: (m) => ({
      subject: 'The deletion of your organization was cancelled',
      text: [
        `${m.by} cancelled the deletion of “${m.org}”.`,
        `You can edit again, and the published sites are back online.\n${m.url}`,
      ],
    }),
    ko: (m) => ({
      subject: '조직 삭제가 취소되었습니다',
      text: [
        `${m.by} 님이 “${m.org}” 조직의 삭제를 취소했습니다.`,
        `다시 편집할 수 있으며 공개 사이트의 표시를 재개했습니다.\n${m.url}`,
      ],
    }),
  }),

  'org.deletion.blocked': define<{ org: string; reason: DeletionBlock; url: string }>({
    ja: (m) => ({
      subject: '組織の削除を中止しました',
      text: [
        `予定していた「${m.org}」の削除を中止しました。データは残っています。`,
        `${why(m.reason, m.org, 'ja')}\n${m.url}`,
      ],
    }),
    en: (m) => ({
      subject: 'Your organization was not deleted',
      text: [
        `We stopped the planned deletion of “${m.org}”. Its data is still there.`,
        `${why(m.reason, m.org, 'en')}\n${m.url}`,
      ],
    }),
    ko: (m) => ({
      subject: '조직 삭제를 중단했습니다',
      text: [
        `예정된 “${m.org}” 조직의 삭제를 중단했습니다. 데이터는 그대로 있습니다.`,
        `${why(m.reason, m.org, 'ko')}\n${m.url}`,
      ],
    }),
  }),

  'org.deleted': define<{ org: string; at: Date; sites: number; assets: number }>({
    ja: (m) => ({
      subject: '組織を削除しました',
      text: [
        `申請のとおり、${moment(m.at, 'ja')}に「${m.org}」のデータを削除しました。`,
        `削除したもの：サイト${m.sites}件、素材${m.assets}件、メンバー、招待、監査履歴、契約の記録`,
        'あなたのアカウントと、ほかの組織のデータはそのまま残ります。バックアップに残るデータは、保存期間の後に自動で消えます。',
      ],
    }),
    en: (m) => ({
      subject: 'Your organization was deleted',
      text: [
        `As requested, the data of “${m.org}” was deleted on ${moment(m.at, 'en')}.`,
        `Deleted: ${m.sites} ${m.sites === 1 ? 'site' : 'sites'}, ${m.assets} ${m.assets === 1 ? 'asset' : 'assets'}, members, invitations, the audit log and the contract records.`,
        'Your account and your other organizations are not affected. Copies in backups disappear on their own after the retention period.',
      ],
    }),
    ko: (m) => ({
      subject: '조직을 삭제했습니다',
      text: [
        `신청에 따라 ${moment(m.at, 'ko')}에 “${m.org}” 조직의 데이터를 삭제했습니다.`,
        `삭제한 항목: 사이트 ${m.sites}개, 소재 ${m.assets}개, 멤버, 초대, 감사 기록, 계약 기록`,
        '회원님의 계정과 다른 조직의 데이터는 그대로 유지됩니다. 백업에 남은 데이터는 보관 기간이 지나면 자동으로 삭제됩니다.',
      ],
    }),
  }),

  'extension.approved': define<{ name: string; version: string; note: string | null }>({
    ja: (m) => ({
      subject: `拡張「${m.name}」${m.version}が承認されました`,
      text: [
        `拡張「${m.name}」の版${m.version}を承認し、カタログに載せました。どの組織でも導入・更新できます。`,
        m.note && `審査の担当者から：\n${m.note}`,
      ],
    }),
    en: (m) => ({
      subject: `Extension “${m.name}” ${m.version} was approved`,
      text: [
        `Version ${m.version} of “${m.name}” was approved and is in the catalog. Any organization can install it or update to it.`,
        m.note && `From the reviewer:\n${m.note}`,
      ],
    }),
    ko: (m) => ({
      subject: `확장 “${m.name}” ${m.version} 버전이 승인되었습니다`,
      text: [
        `확장 “${m.name}”의 ${m.version} 버전을 승인하고 카탈로그에 올렸습니다. 모든 조직에서 설치하거나 업데이트할 수 있습니다.`,
        m.note && `심사 담당자의 메시지:\n${m.note}`,
      ],
    }),
  }),

  'extension.rejected': define<{ name: string; version: string; note: string | null }>({
    ja: (m) => ({
      subject: `拡張「${m.name}」${m.version}は承認されませんでした`,
      text: [
        `拡張「${m.name}」の版${m.version}を審査しました。このままではカタログに載せられません。`,
        m.note && `理由：\n${m.note}`,
        '直してから、新しい版として提出してください。',
      ],
    }),
    en: (m) => ({
      subject: `Extension “${m.name}” ${m.version} was not approved`,
      text: [
        `We reviewed version ${m.version} of “${m.name}” and cannot add it to the catalog as it is.`,
        m.note && `Reason:\n${m.note}`,
        'Fix it and submit it as a new version.',
      ],
    }),
    ko: (m) => ({
      subject: `확장 “${m.name}” ${m.version} 버전이 승인되지 않았습니다`,
      text: [
        `확장 “${m.name}”의 ${m.version} 버전을 심사했습니다. 현재 상태로는 카탈로그에 올릴 수 없습니다.`,
        m.note && `사유:\n${m.note}`,
        '수정한 뒤 새 버전으로 제출해 주세요.',
      ],
    }),
  }),

  'extension.stopped': define<{ name: string; version: string; reason: string; sites: string[] }>({
    ja: (m) => ({
      subject: `拡張「${m.name}」を停止しました`,
      text: [
        `拡張「${m.name}」の版${m.version}を停止しました。公開ページのこの拡張の部品は、代わりの表示になっています。`,
        `理由：\n${m.reason}`,
        `使っているサイト：${m.sites.join('、')}`,
        'サイトの「拡張」の画面で、動く版に変えてください。',
      ],
    }),
    en: (m) => ({
      subject: `Extension “${m.name}” was stopped`,
      text: [
        `We stopped version ${m.version} of “${m.name}”. On published pages, a stand-in is shown in place of its blocks.`,
        `Reason:\n${m.reason}`,
        `Sites that use it: ${m.sites.join(', ')}`,
        'Switch to a working version on the Extensions page of each site.',
      ],
    }),
    ko: (m) => ({
      subject: withParticles(`확장 “${m.name}”을(를) 중지했습니다`),
      text: [
        `확장 “${m.name}”의 ${m.version} 버전을 중지했습니다. 공개 페이지에서는 이 확장의 블록 대신 대체 화면이 표시됩니다.`,
        `사유:\n${m.reason}`,
        `사용 중인 사이트: ${m.sites.join(', ')}`,
        '사이트의 ‘확장’ 화면에서 작동하는 버전으로 바꿔 주세요.',
      ],
    }),
  }),

  'extension.stopped.developer': define<{ name: string; version: string; reason: string }>({
    ja: (m) => ({
      subject: `あなたの拡張「${m.name}」${m.version}を停止しました`,
      text: [
        `拡張「${m.name}」の版${m.version}を停止しました。使っているサイトでも動きません。`,
        `理由：\n${m.reason}`,
        '直してから、新しい版として提出してください。',
      ],
    }),
    en: (m) => ({
      subject: `Your extension “${m.name}” ${m.version} was stopped`,
      text: [
        `We stopped version ${m.version} of “${m.name}”. It no longer works on the sites that use it.`,
        `Reason:\n${m.reason}`,
        'Fix it and submit it as a new version.',
      ],
    }),
    ko: (m) => ({
      subject: `회원님의 확장 “${m.name}” ${m.version} 버전을 중지했습니다`,
      text: [
        `확장 “${m.name}”의 ${m.version} 버전을 중지했습니다. 사용 중인 사이트에서도 작동하지 않습니다.`,
        `사유:\n${m.reason}`,
        '수정한 뒤 새 버전으로 제출해 주세요.',
      ],
    }),
  }),
};

/** What keeps an organization from being deleted (services/lifecycle.ts) */
export type DeletionBlock = 'manual_contract' | 'subscription_active' | 'extensions_in_use';

const why = (reason: DeletionBlock, org: string, locale: UiLocale) =>
  translatorFor(locale)(`org.blockers.delete.${reason}`, { org });

type Kind = keyof typeof MAILS;
type Facts<K extends Kind> = Parameters<(typeof MAILS)[K]['ja']>[0];

/** @param org Name of the organization. Its members may belong to several, so the subject says which one it is about */
export function memberMail<K extends Kind>(
  kind: K,
  to: Reader,
  /** The organization that it is about. null: the account itself */
  org: string | null,
  facts: Facts<K>,
): MailText {
  const locale = languageOf(to);
  const { subject, text } = (MAILS[kind][locale] as unknown as (m: Facts<K>) => Draft)(facts);
  const about = org === null ? '' : locale === 'ja' ? `【${org}】` : `[${org}] `;
  return { subject: about + subject, text: frame(locale, to.name, text) };
}

const frame = (locale: UiLocale, name: string, text: Paragraphs) =>
  [{ ja: `${name}様`, en: `Hello ${name},`, ko: `${name} 님` }[locale], ...text]
    .filter(Boolean)
    .join('\n\n') + `\n${mailSign}`;

/** Says goodbye to somebody who has closed their account */
export function withdrawnMail(
  to: Reader,
  requestLocale: UiLocale,
  { deleted, left }: { deleted: string[]; left: string[] },
): MailText {
  const locale = languageOf(to, requestLocale);
  switch (locale) {
    case 'en':
      return {
        subject: `Your account was closed (${PRODUCT_NAME})`,
        text: frame(locale, to.name, [
          'Your account has been deleted.',
          deleted.length > 0 &&
            `Deleted with it, including sites, assets and form submissions: ${deleted.join(', ')}`,
          left.length > 0 && `You are no longer a member of: ${left.join(', ')}. Their data stays.`,
          'Copies in backups disappear on their own after the retention period.',
          'If you did not close your account, please contact us.',
        ]),
      };
    case 'ko':
      return {
        subject: `탈퇴가 완료되었습니다(${PRODUCT_NAME})`,
        text: frame(locale, to.name, [
          '계정을 삭제했습니다.',
          deleted.length > 0 &&
            `함께 삭제한 조직(사이트, 소재, 폼 수신 내용 포함): ${deleted.join(', ')}`,
          left.length > 0 && `소속이 해제된 조직: ${left.join(', ')}. 조직의 데이터는 유지됩니다.`,
          '백업에 남은 데이터는 보관 기간이 지나면 자동으로 삭제됩니다.',
          '직접 탈퇴하지 않으셨다면 문의해 주세요.',
        ]),
      };
    default:
      return {
        subject: '退会の手続きが完了しました',
        text: frame(locale, to.name, [
          'アカウントを削除しました。',
          deleted.length > 0 &&
            `いっしょに削除した組織（サイト・素材・フォームの受信内容を含む）：${deleted.join('、')}`,
          left.length > 0 &&
            `所属を外れた組織：${left.join('、')}。組織のデータは、ほかのメンバーが引き続き使います。`,
          'バックアップに残るデータは、保存期間の後に自動で消えます。',
          'ご自身で退会していない場合は、お問い合わせください。',
        ]),
      };
  }
}

/** For somebody outside who opens a draft that was shared with them */
export function shareCodeMail(locale: UiLocale, label: string, code: string): MailText {
  switch (locale) {
    case 'en':
      return {
        subject: `${code} is your code for “${label}”`,
        text: `Enter this code to open the shared preview “${label}”:\n\n${code}\n\nIt is valid for 10 minutes. If you did not ask for it, you can ignore this email.\n${mailSign}`,
      };
    case 'ko':
      return {
        subject: `확인 코드 ${code}: ${label}`,
        text: `공유된 “${label}” 미리보기를 열기 위한 확인 코드입니다.\n\n${code}\n\n10분간 유효합니다. 요청하지 않으셨다면 이 메일은 무시하셔도 됩니다.\n${mailSign}`,
      };
    default:
      return {
        subject: `確認コード ${code}：${label}`,
        text: `「${label}」の限定公開プレビューを開くための確認コードです。\n\n${code}\n\n10分間有効です。心当たりがない場合は、このメールを破棄してください。\n${mailSign}`,
      };
  }
}
