import { withParticles } from '@/i18n/format';
import { INTL_LOCALE, type UiLocale } from '@/i18n/locales';
import { hasAi } from '../config';
import type { MailText } from './templates';

/**
 * Mails about the contract, sent to every owner of the organization in the language of that owner (Japanese while no
 * language is chosen). Amounts and dates come from Stripe and the database, never from here.
 */

/** What every mail can use */
interface Common {
  org: string;
  /** The "Plan & billing" page of the organization. For a stopped owner: the page with our address */
  url: string;
  /** The operator has stopped the account of this owner, who cannot open anything behind the login */
  stopped: boolean;
  date: (d: Date | null) => string;
  yen: (n: number) => string;
  /** The product has AI here. Without it nothing speaks of it */
  ai: boolean;
}
type Lines = (string | false | null | undefined)[];
type Draft = { subject: string; lines: Lines };
type Write<P> = Record<UiLocale, (m: Common & P) => Draft>;

const define = <P>(w: Write<P>) => w;

/** What a stopped owner can do about a payment, and about the data. Both end with the page that has our address */
const ASK_PAYMENT: Record<UiLocale, string> = {
  ja: 'アカウントを停止しているため、支払い方法は画面から更新できません。契約を続けるときも終えるときも、次のページにある連絡先へ知らせてください：',
  en: 'Your account is suspended, so you cannot update the payment method yourself. To continue or end the contract, write to us at the address on this page: ',
  ko: '계정이 정지되어 결제 수단을 직접 업데이트할 수 없습니다. 계약을 계속하거나 끝내려면 다음 페이지에 있는 연락처로 알려 주세요: ',
};
const ASK_DATA: Record<UiLocale, string> = {
  ja: 'アカウントを停止しているため、データの書き出しと申し込みは画面からできません。必要なデータがあるときは、それまでに次のページにある連絡先へ知らせてください：',
  en: 'Your account is suspended, so you cannot export the data or subscribe again yourself. If you need any of the data, write to us before then at the address on this page: ',
  ko: '계정이 정지되어 데이터를 직접 내보내거나 다시 신청할 수 없습니다. 필요한 데이터가 있으면 그 전에 다음 페이지에 있는 연락처로 알려 주세요: ',
};

export const BILLING_MAILS = {
  'billing.subscribed': define<{ plan: string; restarted: boolean; renewsAt: Date | null }>({
    ja: (m) => ({
      subject: 'お申し込みを受け付けました',
      lines: [
        `「${m.org}」の${m.plan}のお申し込みを受け付けました。`,
        m.restarted && '契約の終了で止めていた公開サイトの表示を再開しました。',
        `次回の更新日：${m.date(m.renewsAt)}`,
        `契約・請求：${m.url}`,
      ],
    }),
    en: (m) => ({
      subject: 'Your subscription has started',
      lines: [
        `“${m.org}” is now on ${m.plan}.`,
        m.restarted && 'Published sites that went offline when the last contract ended are back.',
        `Next renewal: ${m.date(m.renewsAt)}`,
        `Plan & billing: ${m.url}`,
      ],
    }),
    ko: (m) => ({
      subject: '요금제 신청을 접수했습니다',
      lines: [
        `“${m.org}”의 ${m.plan} 신청을 접수했습니다.`,
        m.restarted && '계약 종료로 중지했던 공개 사이트를 다시 표시합니다.',
        `다음 갱신일: ${m.date(m.renewsAt)}`,
        `요금제·결제: ${m.url}`,
      ],
    }),
  }),

  'billing.plan_changed': define<{ from: string; to: string; prorated: boolean }>({
    ja: (m) => ({
      subject: 'プランを変更しました',
      lines: [
        `「${m.org}」のプランを${m.from}から${m.to}に変更しました。`,
        m.prorated && '差額は日割りで精算しました。',
        `契約・請求：${m.url}`,
      ],
    }),
    en: (m) => ({
      subject: 'Your plan has changed',
      lines: [
        `The plan of “${m.org}” changed from ${m.from} to ${m.to}.`,
        m.prorated && 'The difference was prorated for the rest of the period.',
        `Plan & billing: ${m.url}`,
      ],
    }),
    ko: (m) => ({
      subject: '요금제를 변경했습니다',
      lines: [
        withParticles(`“${m.org}”의 요금제를 ${m.from}에서 ${m.to}(으)로 변경했습니다.`),
        m.prorated && '차액은 남은 기간에 맞춰 일할 계산했습니다.',
        `요금제·결제: ${m.url}`,
      ],
    }),
  }),

  'billing.plan_change_scheduled': define<{ from: string; to: string; at: Date | null }>({
    ja: (m) => ({
      subject: 'プランの変更を予約しました',
      lines: [
        `「${m.org}」のプランは、${m.date(m.at)}に${m.from}から${m.to}に変わります。`,
        `それまでは${m.from}のまま使えます。予約による今回のお支払いはありません。`,
        `予約は「契約・請求」から取り消せます：${m.url}`,
      ],
    }),
    en: (m) => ({
      subject: 'Your plan change is scheduled',
      lines: [
        `The plan of “${m.org}” will change from ${m.from} to ${m.to} on ${m.date(m.at)}.`,
        `You keep ${m.from} until then, and nothing is charged for scheduling the change.`,
        `You can withdraw the change in Plan & billing: ${m.url}`,
      ],
    }),
    ko: (m) => ({
      subject: '요금제 변경을 예약했습니다',
      lines: [
        withParticles(
          `“${m.org}”의 요금제는 ${m.date(m.at)}에 ${m.from}에서 ${m.to}(으)로 바뀝니다.`,
        ),
        `그때까지는 ${m.from} 그대로 사용할 수 있고, 예약만으로 청구되는 금액은 없습니다.`,
        `예약은 “요금제·결제”에서 취소할 수 있습니다: ${m.url}`,
      ],
    }),
  }),

  'billing.plan_change_withdrawn': define<{ plan: string }>({
    ja: (m) => ({
      subject: 'プランの変更の予約を取り消しました',
      lines: [
        `「${m.org}」のプランの変更の予約を取り消しました。${m.plan}のまま続きます。`,
        `契約・請求：${m.url}`,
      ],
    }),
    en: (m) => ({
      subject: 'The scheduled plan change was withdrawn',
      lines: [
        `The scheduled plan change of “${m.org}” was withdrawn. It stays on ${m.plan}.`,
        `Plan & billing: ${m.url}`,
      ],
    }),
    ko: (m) => ({
      subject: '요금제 변경 예약을 취소했습니다',
      lines: [
        withParticles(
          `“${m.org}”의 요금제 변경 예약을 취소했습니다. ${m.plan}이(가) 그대로 이어집니다.`,
        ),
        `요금제·결제: ${m.url}`,
      ],
    }),
  }),

  'billing.cancel_scheduled': define<{
    endsAt: Date | null;
    /** A payment is open, so the plan may be paused before that date */
    unpaid: boolean;
    days: number;
    free: boolean;
  }>({
    ja: (m) => ({
      subject: '解約を受け付けました',
      lines: [
        `「${m.org}」の解約を受け付けました。${m.date(m.endsAt)}${m.unpaid ? 'に契約が終わります。' : 'まで今のプランで利用できます。'}`,
        ...(m.free
          ? [
              '契約が終わるとFreeプランに移ります。サイトは公開したままで、ページに「Made with voxigon」と表示します。',
              'その時点の利用量がFreeの上限を超えているときは移れません。公開サイトの表示を止めます。',
            ]
          : [
              `契約が終わると公開サイトの表示を止め、管理画面は閲覧のみになります。データは${m.days}日間保持し、その後に削除します。`,
            ]),
        m.unpaid && '解約しても、お支払いの済んでいない請求は残ります。',
        `期間内なら「契約・請求」から解約を取り消せます：${m.url}`,
      ],
    }),
    en: (m) => ({
      subject: 'Your cancellation is scheduled',
      lines: [
        `“${m.org}” is set to end on ${m.date(m.endsAt)}.${m.unpaid ? '' : ' Until then you can use the current plan.'}`,
        ...(m.free
          ? [
              'After that it moves to the Free plan. Your site stays online and its pages show “Made with voxigon”.',
              'If your usage exceeds the Free limits on that date, the move is not possible and published sites go offline.',
            ]
          : [
              `After that, published sites go offline and the dashboard becomes read-only. Your data is kept for ${m.days} days and then deleted.`,
            ]),
        m.unpaid && 'The unpaid invoice remains due after the cancellation.',
        `You can withdraw the cancellation until then in Plan & billing: ${m.url}`,
      ],
    }),
    ko: (m) => ({
      subject: '해지를 접수했습니다',
      lines: [
        `“${m.org}”의 해지를 접수했습니다. ${m.date(m.endsAt)}${m.unpaid ? '에 계약이 종료됩니다.' : '까지 현재 요금제를 사용할 수 있습니다.'}`,
        ...(m.free
          ? [
              '계약이 끝나면 Free 요금제로 바뀝니다. 사이트는 계속 공개되며 페이지에 “Made with voxigon”이 표시됩니다.',
              '그 시점의 이용량이 Free 한도를 넘으면 옮길 수 없고, 공개 사이트의 표시를 중지합니다.',
            ]
          : [
              `계약이 끝나면 공개 사이트의 표시를 중지하고 관리 화면은 보기만 가능해집니다. 데이터는 ${m.days}일간 보관한 뒤 삭제합니다.`,
            ]),
        m.unpaid && '해지해도 결제되지 않은 청구 금액은 남습니다.',
        `그 전까지 “요금제·결제”에서 해지를 취소할 수 있습니다: ${m.url}`,
      ],
    }),
  }),

  'billing.cancel_withdrawn': define<object>({
    ja: (m) => ({
      subject: '解約の予約を取り消しました',
      lines: [`「${m.org}」の解約の予約を取り消しました。契約は続きます。`, `契約・請求：${m.url}`],
    }),
    en: (m) => ({
      subject: 'Your cancellation was withdrawn',
      lines: [
        `The cancellation of “${m.org}” was withdrawn. The contract continues.`,
        `Plan & billing: ${m.url}`,
      ],
    }),
    ko: (m) => ({
      subject: '해지 예약을 취소했습니다',
      lines: [`“${m.org}”의 해지 예약을 취소했습니다. 계약은 계속됩니다.`, `요금제·결제: ${m.url}`],
    }),
  }),

  'billing.payment_failed': define<{ until: Date | null }>({
    ja: (m) => ({
      subject: 'お支払いができませんでした',
      lines: [
        `「${m.org}」のご請求のお支払いができませんでした。`,
        !m.stopped &&
          `${m.date(m.until)}までに支払い方法を更新してください。それまでは今まで通り利用できます。`,
        !m.stopped && '更新すると、最新のご請求を新しい支払い方法ですぐに支払います。',
        `${m.stopped ? `${m.date(m.until)}の` : ''}期限を過ぎると、公開中のサイトの表示は続けたまま、公開・${m.ai ? 'AI・' : ''}サイト等の追加を止めます。`,
        `${m.stopped ? ASK_PAYMENT.ja : '支払い方法の更新：'}${m.url}`,
      ],
    }),
    en: (m) => ({
      subject: 'Your payment did not go through',
      lines: [
        `The payment for “${m.org}” did not go through.`,
        !m.stopped &&
          `Update your payment method by ${m.date(m.until)}. Until then everything keeps working.`,
        !m.stopped && 'The latest invoice is then charged to the new payment method right away.',
        `After ${m.stopped ? m.date(m.until) : 'that date'} ${m.ai ? 'publishing, AI' : 'publishing'} and adding sites or members are paused. Published sites stay online.`,
        `${m.stopped ? ASK_PAYMENT.en : 'Update the payment method: '}${m.url}`,
      ],
    }),
    ko: (m) => ({
      subject: '결제가 되지 않았습니다',
      lines: [
        `“${m.org}”의 청구 금액이 결제되지 않았습니다.`,
        !m.stopped &&
          `${m.date(m.until)}까지 결제 수단을 업데이트해 주세요. 그때까지는 지금처럼 사용할 수 있습니다.`,
        !m.stopped && '업데이트하면 최신 청구 금액이 새 결제 수단으로 바로 결제됩니다.',
        `${m.stopped ? `${m.date(m.until)} ` : ''}기한이 지나면 공개 중인 사이트의 표시는 유지하고 공개·${m.ai ? 'AI·' : ''}사이트 등의 추가를 중지합니다.`,
        `${m.stopped ? ASK_PAYMENT.ko : '결제 수단 업데이트: '}${m.url}`,
      ],
    }),
  }),

  'billing.payment_recovered': define<{
    restarted: boolean;
    /** Set if the contract was canceled while the payment was open */
    endsAt: Date | null;
  }>({
    ja: (m) => ({
      subject: 'お支払いを確認しました',
      lines: [
        `「${m.org}」のお支払いを確認しました。`,
        m.restarted && `止めていた公開・${m.ai ? 'AI・' : ''}追加を再開しました。`,
        m.endsAt && `解約の予約はそのままです。${m.date(m.endsAt)}に契約が終わります。`,
        `契約・請求：${m.url}`,
      ],
    }),
    en: (m) => ({
      subject: 'Your payment is confirmed',
      lines: [
        `The payment for “${m.org}” is confirmed.`,
        m.restarted &&
          `${m.ai ? 'Publishing, AI' : 'Publishing'} and additions are available again.`,
        m.endsAt && `Your cancellation stays in place. The contract ends on ${m.date(m.endsAt)}.`,
        `Plan & billing: ${m.url}`,
      ],
    }),
    ko: (m) => ({
      subject: '결제를 확인했습니다',
      lines: [
        `“${m.org}”의 결제를 확인했습니다.`,
        m.restarted && `중지했던 공개·${m.ai ? 'AI·' : ''}추가를 다시 사용할 수 있습니다.`,
        m.endsAt && `해지 예약은 그대로입니다. ${m.date(m.endsAt)}에 계약이 종료됩니다.`,
        `요금제·결제: ${m.url}`,
      ],
    }),
  }),

  /** inquiry: where to ask for an individual contract, if no plan on sale holds the usage */
  'billing.contract_ended': define<{
    purgeAfter: Date | null;
    over: string | null;
    inquiry: string | null;
  }>({
    ja: (m) => ({
      subject: '契約が終了しました',
      lines: [
        m.stopped
          ? `「${m.org}」の契約が終了し、公開サイトの表示を止めました。`
          : `「${m.org}」の契約が終了しました。公開サイトの表示を止め、管理画面は閲覧のみになりました。`,
        m.over && `利用量がFreeの上限を超えていたため、Freeプランに移れませんでした：${m.over}`,
        `データ（サイト・フォームの受信・素材）は${m.date(m.purgeAfter)}まで保持し、その後に削除します。`,
        m.stopped
          ? `${ASK_DATA.ja}${m.url}`
          : m.inquiry
            ? `今の利用量は、申し込めるプランの上限を超えています。続けて使うには、Enterpriseについてご相談ください：${m.inquiry}`
            : `それまでに、今の利用量が収まるプランを申し込むと、そのまま再開できます：${m.url}`,
      ],
    }),
    en: (m) => ({
      subject: 'Your contract has ended',
      lines: [
        m.stopped
          ? `The contract of “${m.org}” has ended, and its published sites are offline.`
          : `The contract of “${m.org}” has ended. Published sites are offline and the dashboard is read-only.`,
        m.over && `The move to the Free plan was not possible because of your usage: ${m.over}`,
        `Your data (sites, form submissions, assets) is kept until ${m.date(m.purgeAfter)} and then deleted.`,
        m.stopped
          ? `${ASK_DATA.en}${m.url}`
          : m.inquiry
            ? `Your current usage exceeds every plan you can subscribe to. To continue, ask us about Enterprise: ${m.inquiry}`
            : `Subscribe before then to a plan that covers your current usage, and everything continues as it was: ${m.url}`,
      ],
    }),
    ko: (m) => ({
      subject: '계약이 종료되었습니다',
      lines: [
        m.stopped
          ? `“${m.org}”의 계약이 종료되어 공개 사이트의 표시를 중지했습니다.`
          : `“${m.org}”의 계약이 종료되었습니다. 공개 사이트의 표시를 중지했고 관리 화면은 보기만 가능합니다.`,
        m.over && `이용량이 Free 한도를 넘어 Free 요금제로 옮기지 못했습니다: ${m.over}`,
        `데이터(사이트·폼 접수 내용·소재)는 ${m.date(m.purgeAfter)}까지 보관한 뒤 삭제합니다.`,
        m.stopped
          ? `${ASK_DATA.ko}${m.url}`
          : m.inquiry
            ? `현재 이용량이 신청할 수 있는 요금제의 한도를 모두 넘습니다. 계속 사용하려면 Enterprise에 대해 상담해 주세요: ${m.inquiry}`
            : `그 전에 현재 이용량에 맞는 요금제를 신청하면 그대로 이어서 사용할 수 있습니다: ${m.url}`,
      ],
    }),
  }),

  'billing.continued_free': define<object>({
    ja: (m) => ({
      subject: 'Freeプランに移りました',
      lines: [
        `「${m.org}」の有料の契約が終わり、Freeプランに移りました。`,
        'サイトは公開したままで、ページに「Made with voxigon」と表示します。今後のご請求はありません。',
        `契約・請求：${m.url}`,
      ],
    }),
    en: (m) => ({
      subject: 'You are now on the Free plan',
      lines: [
        `The paid contract of “${m.org}” has ended and it is now on the Free plan.`,
        'Your site stays online and its pages show “Made with voxigon”. There are no further charges.',
        `Plan & billing: ${m.url}`,
      ],
    }),
    ko: (m) => ({
      subject: 'Free 요금제로 바뀌었습니다',
      lines: [
        `“${m.org}”의 유료 계약이 끝나 Free 요금제로 바뀌었습니다.`,
        '사이트는 계속 공개되며 페이지에 “Made with voxigon”이 표시됩니다. 앞으로 청구되는 금액은 없습니다.',
        `요금제·결제: ${m.url}`,
      ],
    }),
  }),

  'billing.duplicate_canceled': define<{ refunded: number }>({
    ja: (m) => ({
      subject: '重複したお申し込みを取り消しました',
      lines: [
        `「${m.org}」で同じ契約のお申し込みが重複していたため、後から届いたお申し込みを取り消しました。`,
        m.refunded > 0 &&
          `お支払い済みの${m.yen(m.refunded)}は返金の手続きをしました（カード会社により反映に日数がかかります）。`,
        '今の契約はそのまま続きます。',
      ],
    }),
    en: (m) => ({
      subject: 'A duplicate subscription was canceled',
      lines: [
        `“${m.org}” was subscribed twice, so the later subscription was canceled.`,
        m.refunded > 0 &&
          `The ${m.yen(m.refunded)} you paid for it is being refunded. Your card issuer may take some days to show it.`,
        'Your current contract continues as it is.',
      ],
    }),
    ko: (m) => ({
      subject: '중복된 신청을 취소했습니다',
      lines: [
        `“${m.org}”에서 같은 계약이 중복 신청되어 나중에 접수된 신청을 취소했습니다.`,
        m.refunded > 0 &&
          `결제하신 금액(${m.yen(m.refunded)})은 환불 처리했습니다(카드사에 따라 반영까지 며칠이 걸릴 수 있습니다).`,
        '현재 계약은 그대로 이어집니다.',
      ],
    }),
  }),

  'billing.restricted': define<object>({
    ja: (m) => ({
      subject: `公開・${m.ai ? 'AI・' : ''}追加を停止しました`,
      lines: [
        `「${m.org}」のお支払いが確認できないため、公開・${m.ai ? 'AI・' : ''}サイト等の追加を停止しました。`,
        m.stopped
          ? '公開中のサイトの表示は続けます。'
          : '公開中のサイトの表示と、下書きの編集は続けられます。',
        !m.stopped &&
          '支払い方法を更新すると、最新のご請求を新しい支払い方法で支払い、確認でき次第すぐに再開します。',
        `${m.stopped ? ASK_PAYMENT.ja : '支払い方法の更新：'}${m.url}`,
      ],
    }),
    en: (m) => ({
      subject: `${m.ai ? 'Publishing, AI' : 'Publishing'} and additions are paused`,
      lines: [
        `The payment for “${m.org}” is still open, so ${m.ai ? 'publishing, AI' : 'publishing'} and additions are paused.`,
        m.stopped
          ? 'Published sites stay online.'
          : 'Published sites stay online and you can keep editing drafts.',
        !m.stopped &&
          'When you update your payment method, the latest invoice is charged to it, and everything resumes as soon as the payment goes through.',
        `${m.stopped ? ASK_PAYMENT.en : 'Update the payment method: '}${m.url}`,
      ],
    }),
    ko: (m) => ({
      subject: `공개·${m.ai ? 'AI·' : ''}추가를 중지했습니다`,
      lines: [
        `“${m.org}”의 결제를 확인하지 못해 공개·${m.ai ? 'AI·' : ''}사이트 등의 추가를 중지했습니다.`,
        m.stopped
          ? '공개 중인 사이트는 계속 표시됩니다.'
          : '공개 중인 사이트의 표시와 초안 편집은 계속할 수 있습니다.',
        !m.stopped &&
          '결제 수단을 업데이트하면 최신 청구 금액이 새 결제 수단으로 결제되고, 결제가 확인되면 바로 다시 사용할 수 있습니다.',
        `${m.stopped ? ASK_PAYMENT.ko : '결제 수단 업데이트: '}${m.url}`,
      ],
    }),
  }),

  'billing.purge_reminder': define<{ purgeAfter: Date | null; inquiry: string | null }>({
    ja: (m) => ({
      subject: 'データの削除まであと7日です',
      lines: [
        `「${m.org}」は契約が終了しています。${m.date(m.purgeAfter)}にサイト・フォームの受信・素材を削除します。`,
        m.stopped
          ? `${ASK_DATA.ja}${m.url}`
          : m.inquiry
            ? `必要なデータは期限までに書き出してください。続けて使うには、Enterpriseについてご相談ください：${m.inquiry}`
            : `必要なデータは期限までに書き出すか、今の利用量が収まるプランを申し込んでください：${m.url}`,
      ],
    }),
    en: (m) => ({
      subject: 'Your data will be deleted in 7 days',
      lines: [
        `The contract of “${m.org}” has ended. Its sites, form submissions and assets will be deleted on ${m.date(m.purgeAfter)}.`,
        m.stopped
          ? `${ASK_DATA.en}${m.url}`
          : m.inquiry
            ? `Export what you need before then. To continue, ask us about Enterprise: ${m.inquiry}`
            : `Export what you need before then, or subscribe to a plan that covers your current usage: ${m.url}`,
      ],
    }),
    ko: (m) => ({
      subject: '7일 후 데이터가 삭제됩니다',
      lines: [
        `“${m.org}”의 계약은 종료되었습니다. ${m.date(m.purgeAfter)}에 사이트·폼 접수 내용·소재를 삭제합니다.`,
        m.stopped
          ? `${ASK_DATA.ko}${m.url}`
          : m.inquiry
            ? `필요한 데이터는 그 전에 내보내 주세요. 계속 사용하려면 Enterprise에 대해 상담해 주세요: ${m.inquiry}`
            : `필요한 데이터는 그 전에 내보내거나 현재 이용량에 맞는 요금제를 신청해 주세요: ${m.url}`,
      ],
    }),
  }),

  'billing.purged': define<{ days: number; sites: number; assets: number; at: Date }>({
    ja: (m) => ({
      subject: 'データを削除しました',
      lines: [
        `「${m.org}」は契約の終了から保持期間（${m.days}日）が過ぎたため、${m.date(m.at)}にサイト・フォームの受信・素材を削除しました。`,
        `削除したもの：サイト${m.sites}件、素材${m.assets}件`,
        m.stopped
          ? `請求書や契約の記録が必要なときは、次のページにある連絡先へ知らせてください：${m.url}`
          : '請求書と契約の記録は「契約・請求」から引き続き確認できます。',
      ],
    }),
    en: (m) => ({
      subject: 'Your data was deleted',
      lines: [
        `The contract of “${m.org}” ended and the retention period of ${m.days} days has passed. Its sites, form submissions and assets were deleted on ${m.date(m.at)}.`,
        `Deleted: sites ${m.sites}, assets ${m.assets}`,
        m.stopped
          ? `If you need an invoice or a record of the contract, write to us at the address on this page: ${m.url}`
          : 'Invoices and contract records stay available in Plan & billing.',
      ],
    }),
    ko: (m) => ({
      subject: '데이터를 삭제했습니다',
      lines: [
        `“${m.org}”의 계약이 종료된 뒤 보관 기간(${m.days}일)이 지나 ${m.date(m.at)}에 사이트·폼 접수 내용·소재를 삭제했습니다.`,
        `삭제한 항목: 사이트 ${m.sites}개, 소재 ${m.assets}개`,
        m.stopped
          ? `청구서나 계약 기록이 필요하면 다음 페이지에 있는 연락처로 알려 주세요: ${m.url}`
          : '청구서와 계약 기록은 “요금제·결제”에서 계속 확인할 수 있습니다.',
      ],
    }),
  }),
};

export type BillingMailKind = keyof typeof BILLING_MAILS;

/**
 * Money that is asked for, and data that is going to be deleted: owners hear of this even if the operator has stopped
 * their account. The other mails are about what they did themselves.
 */
export const EVEN_IF_STOPPED: ReadonlySet<BillingMailKind> = new Set<BillingMailKind>([
  'billing.payment_failed',
  'billing.restricted',
  'billing.contract_ended',
  'billing.purge_reminder',
  'billing.purged',
]);
export type BillingMailFacts<K extends BillingMailKind> = Omit<
  Parameters<(typeof BILLING_MAILS)[K]['ja']>[0],
  keyof Common
>;

/** A mail for one owner. Facts that differ by language (plan names with their interval) come from `facts(locale)` */
export function billingMail<K extends BillingMailKind>(
  kind: K,
  locale: UiLocale,
  to: { name: string; org: string; url: string; stopped?: boolean },
  facts: BillingMailFacts<K>,
): MailText {
  const intl = INTL_LOCALE[locale];
  const write = BILLING_MAILS[kind][locale] as unknown as (
    m: Common & BillingMailFacts<K>,
  ) => Draft;
  const { subject, lines } = write({
    ...facts,
    org: to.org,
    url: to.url,
    stopped: to.stopped ?? false,
    date: (d) => (d ? longDate(d, intl) : '—'),
    yen: (n) => (locale === 'ja' ? `${n.toLocaleString(intl)}円` : `¥${n.toLocaleString(intl)}`),
    ai: hasAi(),
  });
  const greeting =
    locale === 'ja' ? `${to.name}様` : locale === 'ko' ? `${to.name} 님` : `Hello ${to.name},`;
  return {
    subject: locale === 'ja' ? `【${to.org}】${subject}` : `[${to.org}] ${subject}`,
    text: `${greeting}\n\n${lines.filter(Boolean).join('\n')}\n`,
  };
}

const longDate = (d: Date, intl: string) =>
  new Intl.DateTimeFormat(intl, { dateStyle: 'long', timeZone: 'Asia/Tokyo' }).format(d);
