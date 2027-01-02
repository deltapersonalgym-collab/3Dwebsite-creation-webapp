import { defineMessages } from './define';

/**
 * API のエラーコードごとの文言（英語・韓国語の画面用。日本語の画面ではサーバーの詳しい文言をそのまま出す）。
 * ここにないコードは generic・validation の文言にする（日本語の文言を他の言語の画面に混ぜない）。
 */
export const errors = defineMessages({
  ja: {
    generic: '処理できませんでした（{code}）',
    validation: '入力内容を確認してください',
    network: '通信できませんでした。接続を確認して再試行してください',
    internal: 'サーバーでエラーが発生しました。時間をおいて再試行してください',
    unavailable: 'ただいまサーバーに接続できません。少し待ってから、もう一度お試しください',
    unauthorized: 'ログインが必要です',
    forbidden: 'この操作を行う権限がありません',
    not_found: '見つかりません',
    rate_limited: '回数の上限に達しました。{wait}後にもう一度お試しください',
    too_large: 'リクエストが大きすぎます',
    invalid_credentials: 'メールアドレスまたはパスワードが正しくありません',
    wrong_password: 'パスワードが違います',
    login_locked:
      'パスワードの間違いが続いたため、ログインを受け付けていません（あと{minutes}分）。「パスワードを忘れた場合」から再設定すると、すぐにログインできます',
    login_expired:
      'ログインの手続きの期限が切れました。メールアドレスとパスワードの入力からやり直してください',
    two_factor_code_wrong:
      'コードが正しくありません。認証アプリにいま表示されている6桁のコードを入力してください',
    two_factor_code_used:
      'このコードは使用済みです。認証アプリに次のコードが表示されてから入力してください',
    recovery_code_wrong:
      'リカバリーコードが正しくないか、使用済みです。認証アプリを使う場合は、6桁のコードを入力してください',
    two_factor_locked:
      'コードの間違いが続いたため、認証アプリのコードを受け付けていません（あと{minutes}分）。リカバリーコードならすぐに使えます',
    two_factor_required:
      'この操作には、2段階認証の設定が必要です。アカウントの画面で設定してください',
    two_factor_enabled:
      '2段階認証はすでに有効です。認証アプリを替えるには、いったん無効にしてから設定し直してください',
    two_factor_not_enabled: '2段階認証は有効になっていません',
    two_factor_setup_expired:
      '設定の途中で1時間が過ぎたか、別の画面で設定が進みました。パスワードの入力からやり直してください',
    two_factor_owner_first: '必須にする前に、ご自身の2段階認証をアカウントの画面で設定してください',
    two_factor_email_first:
      '2段階認証を設定する前に、メールアドレスの確認が必要です。登録時に届いた確認メールのリンクを開いてください',
    email_taken: 'このメールアドレスは登録済みです',
    revision_conflict:
      '編集中に他の変更が保存されました。最新を読み込むか、変更を最新版に再適用してください',
    rebase_failed: '最新版に再適用できませんでした',
    undo_conflict: '後の版が同じ箇所を変更しているため、そのままでは取り消せません',
    already_undone: 'この版はすでに取り消されています',
    undo_failed: '取り消しを適用できませんでした',
    brand_locked:
      'このサイトのブランド（色・書体・ロゴ・アイコン）は固定されています。変更するには、管理者が固定を解除してください',
    edit_invalid: '編集後のデータが検証に合格しませんでした',
    edit_not_found: '編集する対象が見つかりません。最新を読み込んでください',
    edit_forbidden_field: 'この項目はこの操作では変更できません',
    ai_busy: 'このサイトではAIが作業中です。完了するか中止してから依頼してください',
    ai_disabled: '運営者がAIの受付を一時停止しています。手動の編集は続けられます',
    ai_pricing_unknown:
      'AIの原価の単価が設定されていないため、AIの処理を始めませんでした。下書きは変わっていません。運営者が設定を確かめるまでお待ちください。手動の編集・公開は続けられます',
    ai_budget_exceeded:
      'この組織の今月のAI利用の上限に達したため、AIへの依頼を止めました。{date}に戻ります。手動の編集・保存・公開中のサイトはそのまま続けられます',
    ai_platform_budget:
      'サービス全体の今月のAIの受付の上限に達したため、新しい依頼を受け付けていません。遅くとも{date}に再開します。手動の編集・保存・公開は続けられます',
    email_unverified:
      'AIを使うには、メールアドレスの確認が必要です。確認メールのリンクを開いてください（「AIに依頼」の欄から再送できます）。手動の編集・保存は続けられます',
    ai_free_allowance_exhausted:
      '今月の無料のAIの枠（参加しているすべての組織で1人1つ）の残りが、1回の依頼に確保する額に足りないため、AIへの依頼を止めました。{date}に戻ります（実行中の依頼が終わると、使わなかった分は戻ります）。有料の契約のある組織では、その組織の枠でAIを使えます。手動の編集・保存は続けられます',
    ai_run_budget:
      '無料の枠で1回の依頼に使える上限を超えるため、AIの処理を止めました。下書きは変わっていません。対象を絞った短い依頼にして、もう一度お試しください',
    ai_free_allowance_unavailable:
      '有料の契約のない組織では、いまAIの無料の枠を提供していません。AIは有料の契約のある組織で使えます。手動の編集・保存は続けられます',
    document_invalid: 'サイトのデータに読み取れない部分があるため、作成できませんでした',
    asset_missing:
      'サイトで使っている素材の一部が見つからないため、作成できませんでした。もう一度お試しください',
    ai_stale: 'この部品はAIへの依頼の後に変更されたため、AIの提案を適用しませんでした',
    ai_not_proposed: 'この提案は適用・破棄済みか、まだ準備ができていません',
    approval_required: '公開には承認が必要です',
    approval_outdated: '承認の後に素材が差し替えられました。もう一度承認を依頼してください',
    self_approval_forbidden:
      '自分が依頼した、または公開の差分に自分の変更が含まれる版は承認できません。ほかの承認者に依頼してください',
    approval_provenance_unknown:
      '誰が変えたか記録から確かめられない変更が残っているため、承認できません。編集の権限を持つ人が該当の項目を編集し直すか公開中の内容に戻してから、承認を依頼し直してください',
    review_outdated:
      '依頼の後に内容が変わったため、この依頼は無効になりました。もう一度依頼してください',
    restore_approval_outdated:
      '復元の承認の後に公開中の版が変わったため、この承認では戻せません。もう一度承認を依頼してください',
    org_deletion_scheduled: 'この組織は削除の予定があるため、変更できません',
    // Plan limits and features. One sentence for what happened (one entry per limit and feature) and one for the way on.
    // The server builds its Japanese message from these entries too (i18n-errors.ts)
    plan_limit_sites:
      '{plan}プランで使えるサイトは{max}件までです。使っていないサイトをアーカイブすると、空きができます。',
    plan_limit_customDomains:
      '{plan}プランで使える独自ドメインは{max}件までです。使っていないドメインを外すと、空きができます。',
    plan_limit_customDomains_none: '{plan}プランでは独自ドメインを使えません。',
    plan_limit_members:
      '{plan}プランのメンバーは、招待中を含めて{max}人までです。招待を取り消すか、メンバーを外すと、空きができます。',
    plan_limit_storageMb:
      'このファイルを加えると、{plan}プランの保存容量（{max}）を超えます。使っていない素材や以前の版を削除すると、空きができます。',
    plan_limit_languages: '{plan}プランでは、1つのサイトで使える言語は{max}つまでです。',
    plan_feature_removeBadge:
      '{plan}プランでは、公開サイトの「Made with voxigon」の表示を外せません。',
    plan_feature_approvals: '{plan}プランでは、公開の前の承認を必須にできません。',
    plan_feature_auditLog: '{plan}プランでは、監査履歴を見られません。',
    plan_feature_extensions: '{plan}プランでは、拡張を導入・更新できません。',
    plan_way_limit: '{required}プランで増やせます。',
    plan_way_feature: '{required}プランならできます。',
    plan_way_contact: 'これより多く必要なときは、お問い合わせください。',
    payment_required:
      'お支払いを確認できないため、公開・AI・追加を止めています。「契約・請求」で支払い方法を更新してください',
    contract_ended:
      '契約が終わっているため、この操作はできません。「契約・請求」から申し込むと、元に戻ります',
    manual_contract: 'この組織は個別の契約です。変更と解約は、お問い合わせください',
    already_subscribed: 'すでに有料の契約があります。プランは「契約・請求」で変更できます',
    contract_purged:
      'この組織のデータは、保持期間を過ぎたため削除しました。新しい組織を作成してください',
    checkout_completed: 'お申し込みは終わっています。反映まで少しお待ちください',
    not_subscribed: '有料の契約がありません。プランを申し込んでください',
    not_canceling: '解約の予約はありません',
    cancel_scheduled:
      '解約の予約があるため、プランを変更できません。先に解約の予約を取り消してください',
    over_plan_limits: '今の利用量が{plan}プランの上限を超えています。先に減らしてください：{items}',
    over_plan_limits_ended:
      '今の利用量が{plan}プランの上限を超えています：{items}。契約が終わっている間に減らせるのはメンバーだけです。今の利用量には{required}プランが必要です',
    plan_change_scheduled:
      'プランの変更を予約しているため、{plan}プランの上限を超える追加はできません。追加するには、先に「契約・請求」で変更の予約を取り消してください',
    change_not_scheduled: '予約した変更はありません',
    preview_expired: '金額を確かめてから時間がたちました。もう一度、金額を確かめてください',
    plan_change_payment_failed:
      '差額のお支払いが終わっていないため、プランは変わっていません。支払い方法を確かめてください',
    price_unavailable:
      'このプランの料金を確かめられないため、申し込みを始めませんでした。料金は請求していません。時間をおいて、もう一度お試しください',
    no_payment_account: 'お支払いの登録がまだありません。先にプランを申し込んでください',
    billing_unavailable: 'この環境では、プランの申し込みを受け付けていません',
    billing_provider_error:
      '決済サービスとの通信に失敗しました。時間をおいて、もう一度お試しください',
    not_ended: '契約は終わっていません',
    inquiry_html: 'HTMLのタグは送信できません。タグを取り除いて、もう一度送信してください',
    link_unusable: 'このリンクは使えません',
    too_many_recipients: '通知先は{max}件までです',
    ask_limit:
      '確認メールは、1つのアドレスに1日3通、組織全体で1日20通まで送れます。時間をおいて、もう一度送ってください',
    webhook_url_invalid:
      'WebhookのURLを確かめてください。https:// で始まり、インターネットから開けるアドレスを指定できます',
    // Files (lib/files). The server builds its Japanese message from these entries too (i18n-errors.ts)
    file_empty: '空のファイルです',
    file_too_large: 'ファイルが大きすぎます（上限{max} MB）',
    file_type:
      '対応していない、または安全でない形式のファイルです（PNG・JPEG・WebP・AVIF・GIF・SVG・GLB・MP4・PDF・WOFF2に対応）',
    file_glb_format: 'GLBファイルを読み込めません：GLB形式ではありません',
    file_glb_version: 'GLBファイルを読み込めません：glTF 2.0のみ対応しています',
    file_glb_cut: 'GLBファイルを読み込めません：ファイルが途中で切れています',
    file_glb_broken: 'GLBファイルを読み込めません：構造が壊れています',
    file_glb_external:
      'GLBファイルを読み込めません：外部ファイルを参照しています（すべてを1つのGLBに含めてください）',
    file_glb_image:
      'GLBファイルを読み込めません：外部の画像を参照しています（テクスチャをGLBに含めてください）',
    file_glb_extension: 'GLBファイルを読み込めません：対応していない拡張機能です（{names}）',
  },
  en: {
    generic: 'The request could not be completed ({code}).',
    validation: 'Please check what you entered.',
    network: 'Could not connect. Check your connection and try again.',
    internal: 'A server error occurred. Please try again in a moment.',
    unavailable: 'The server cannot be reached right now. Wait a moment and try again.',
    unauthorized: 'Please log in.',
    forbidden: 'You do not have permission to do this.',
    not_found: 'Not found.',
    rate_limited: 'You have reached the limit for now. Try again in {wait}.',
    too_large: 'The request is too large.',
    invalid_credentials: 'The email or password is incorrect.',
    wrong_password: 'The password is incorrect.',
    login_locked:
      'Too many wrong passwords, so logging in is paused for {minutes} more minutes. To log in right away, reset your password with “Forgot your password?”.',
    login_expired: 'This login has expired. Start again with your email and password.',
    two_factor_code_wrong:
      'The code is incorrect. Enter the six-digit code your authenticator app shows right now.',
    two_factor_code_used:
      'This code has already been used. Wait until your authenticator app shows the next one, then enter it.',
    recovery_code_wrong:
      'The recovery code is incorrect or has already been used. If you use an authenticator app, enter its six-digit code.',
    two_factor_locked:
      'Too many wrong codes, so codes from the authenticator app are not accepted for {minutes} more minutes. A recovery code works right away.',
    two_factor_required: 'This needs two-factor authentication. Set it up on your account page.',
    two_factor_enabled:
      'Two-factor authentication is already on. To switch to another authenticator app, turn it off first and then set it up again.',
    two_factor_not_enabled: 'Two-factor authentication is not on.',
    two_factor_setup_expired:
      'More than an hour passed during setup, or setup continued in another window. Start again by entering your password.',
    two_factor_owner_first:
      'Set up two-factor authentication for yourself on your account page before you require it.',
    two_factor_email_first:
      'Verify your email address before you set up two-factor authentication. Open the link in the confirmation email we sent when you signed up.',
    email_taken: 'This email address is already registered.',
    revision_conflict:
      'Someone saved other changes while you were editing. Load the latest version or reapply your change on top of it.',
    rebase_failed: 'Your change could not be reapplied to the latest version.',
    undo_conflict: 'A later version changed the same part, so this cannot be undone as is.',
    already_undone: 'This version has already been undone.',
    undo_failed: 'The undo could not be applied.',
    brand_locked:
      'The brand (colors, fonts, logo, icon) of this site is locked. Ask an administrator to unlock it.',
    edit_invalid: 'The edited content did not pass validation.',
    edit_not_found: 'The item to edit was not found. Please reload the latest version.',
    edit_forbidden_field: 'This field cannot be changed with this action.',
    ai_busy: 'AI is already working on this site. Wait for it to finish or cancel it first.',
    ai_disabled:
      'AI requests are temporarily paused by the operator. You can keep editing manually.',
    ai_pricing_unknown:
      'AI did not start because the AI cost rates are not configured. Your draft is unchanged. Please wait until the operator checks the settings. You can keep editing and publishing manually.',
    ai_budget_exceeded:
      'This organization has reached this month’s AI limit, so the AI request was stopped. It resets on {date}. You can keep editing and saving manually, and published sites stay online.',
    ai_platform_budget:
      'The service-wide AI limit for this month has been reached, so new AI requests are paused until {date} at the latest. You can keep editing, saving and publishing manually.',
    email_unverified:
      'Verify your email address to use AI. Open the link in the confirmation email (you can resend it from “Ask AI”). You can keep editing and saving manually.',
    ai_free_allowance_exhausted:
      'Not enough of this month’s free AI allowance (one per person across all your organizations) remains to reserve a new request, so the AI request was stopped. It resets on {date} (unused amounts return when running requests finish). Organizations with a paid plan can still use AI from their own allowance. You can keep editing and saving manually.',
    ai_run_budget:
      'The AI request was stopped because it would exceed the amount one free-allowance request may use. Your draft is unchanged. Try a shorter request with a narrower target.',
    ai_free_allowance_unavailable:
      'A free AI allowance is not currently offered for organizations without a paid plan. AI is available in organizations with a paid plan. You can keep editing and saving manually.',
    document_invalid: 'Part of the site data could not be read, so the site was not created.',
    asset_missing: 'Some files of the site could not be found, so it was not created. Try again.',
    ai_stale: 'This part changed after you asked the AI, so the suggestion was not applied.',
    ai_not_proposed: 'This suggestion was already applied or discarded, or is not ready yet.',
    approval_required: 'Publishing requires approval.',
    approval_outdated: 'An asset was replaced after approval. Request approval again.',
    self_approval_forbidden:
      'You cannot approve a request you made, or one whose changes include your own work. Ask another approver.',
    approval_provenance_unknown:
      'This version contains changes whose author cannot be confirmed, so it cannot be approved. Have someone with edit rights edit the affected items again or set them back to the live content, then request approval again.',
    review_outdated:
      'Things changed after the request, so it is no longer valid. Please request again.',
    restore_approval_outdated:
      'The live version changed after the restore was approved, so that approval cannot be used. Request approval again.',
    org_deletion_scheduled: 'This organization is scheduled for deletion and cannot be changed.',
    plan_limit_sites:
      'The {plan} plan includes {max, plural, one {# site} other {# sites}}. Archive a site you no longer use to make room.',
    plan_limit_customDomains:
      'The {plan} plan includes {max, plural, one {# custom domain} other {# custom domains}}. Remove a domain you no longer use to make room.',
    plan_limit_customDomains_none: 'The {plan} plan does not include custom domains.',
    plan_limit_members:
      'The {plan} plan includes {max, plural, one {# member} other {# members}}, open invitations included. Revoke an invitation or remove a member to make room.',
    plan_limit_storageMb:
      'This file would exceed the {max} of storage in the {plan} plan. Delete assets or earlier versions you no longer use to make room.',
    plan_limit_languages:
      'On the {plan} plan, a site can have {max, plural, one {# language} other {# languages}}.',
    plan_feature_removeBadge:
      'Removing the “Made with voxigon” badge is not included in the {plan} plan.',
    plan_feature_approvals:
      'Required approval before publishing is not included in the {plan} plan.',
    plan_feature_auditLog: 'The audit log is not included in the {plan} plan.',
    plan_feature_extensions:
      'Installing and updating extensions is not included in the {plan} plan.',
    plan_way_limit: 'The {required} plan has a higher limit.',
    plan_way_feature: 'It is included in the {required} plan.',
    plan_way_contact: 'Contact us if you need more.',
    payment_required:
      'We could not confirm your payment, so publishing, AI and additions are paused. Update the payment method in “Plan & billing”.',
    contract_ended:
      'The contract has ended, so this is not available. Subscribe again in “Plan & billing” to restore it.',
    manual_contract:
      'This organization has an individual contract. Contact us to change or cancel it.',
    already_subscribed:
      'This organization already has a paid plan. You can change it in “Plan & billing”.',
    contract_purged:
      'The data of this organization was deleted after the retention period. Create a new organization.',
    checkout_completed: 'Your subscription is already complete. It will show here in a moment.',
    not_subscribed: 'There is no paid plan. Subscribe to a plan first.',
    not_canceling: 'No cancellation is scheduled.',
    cancel_scheduled:
      'A cancellation is scheduled, so the plan cannot be changed. Withdraw the cancellation first.',
    over_plan_limits:
      'Your current usage exceeds the limits of the {plan} plan. Reduce it first: {items}',
    over_plan_limits_ended:
      'Your current usage exceeds the limits of the {plan} plan: {items}. Now that the contract has ended, you can only remove members. Your current usage needs the {required} plan.',
    plan_change_scheduled:
      'A change to the {plan} plan is scheduled, so you cannot add more than that plan allows. To add more, withdraw the scheduled change in Plan & billing first.',
    change_not_scheduled: 'No plan change is scheduled.',
    preview_expired: 'Some time has passed since you checked the amount. Please check it again.',
    plan_change_payment_failed:
      'The payment for the difference is not complete, so your plan has not changed. Check your payment method.',
    price_unavailable:
      'We could not confirm the price of this plan, so checkout was not started and nothing was charged. Try again later.',
    no_payment_account: 'There is no payment method on file yet. Subscribe to a plan first.',
    billing_unavailable: 'Plans cannot be purchased in this environment.',
    billing_provider_error: 'The payment service could not be reached. Try again later.',
    not_ended: 'The contract has not ended.',
    inquiry_html: 'HTML tags cannot be sent. Remove them and send the inquiry again.',
    link_unusable: 'This link can’t be used.',
    too_many_recipients: 'There can be up to {max} recipients.',
    ask_limit:
      'Confirmation emails are limited to 3 a day for each address and 20 a day for the organization. Try again later.',
    webhook_url_invalid:
      'Check the webhook URL. It has to start with https:// and be reachable from the internet.',
    file_empty: 'This file is empty.',
    file_too_large: 'This file is too large. The limit is {max} MB.',
    file_type:
      'This kind of file cannot be used, or it is not safe. PNG, JPEG, WebP, AVIF, GIF, SVG, GLB, MP4, PDF and WOFF2 work.',
    file_glb_format: 'This GLB file cannot be read. It is not in the GLB format.',
    file_glb_version: 'This GLB file cannot be read. Only glTF 2.0 works.',
    file_glb_cut: 'This GLB file cannot be read. It ends too early.',
    file_glb_broken: 'This GLB file cannot be read. It is damaged.',
    file_glb_external:
      'This GLB file cannot be read. It refers to other files. Export everything into one GLB.',
    file_glb_image:
      'This GLB file cannot be read. It refers to images outside of it. Export it with its textures inside.',
    file_glb_extension:
      'This GLB file cannot be read. It needs extensions that do not work here ({names}).',
  },
  ko: {
    generic: '요청을 처리하지 못했습니다({code}).',
    validation: '입력 내용을 확인해 주세요.',
    network: '연결하지 못했습니다. 네트워크를 확인한 뒤 다시 시도해 주세요.',
    internal: '서버에서 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.',
    unavailable: '지금은 서버에 연결할 수 없습니다. 잠시 기다린 뒤 다시 시도해 주세요.',
    unauthorized: '로그인이 필요합니다.',
    forbidden: '이 작업을 할 권한이 없습니다.',
    not_found: '찾을 수 없습니다.',
    rate_limited: '횟수 한도에 도달했습니다. {wait} 후에 다시 시도해 주세요.',
    too_large: '요청이 너무 큽니다.',
    invalid_credentials: '이메일 또는 비밀번호가 올바르지 않습니다.',
    wrong_password: '비밀번호가 올바르지 않습니다.',
    login_locked:
      '비밀번호가 여러 번 틀려서 로그인을 잠시 받지 않습니다(남은 시간 {minutes}분). “비밀번호를 잊으셨나요?”에서 비밀번호를 재설정하면 바로 로그인할 수 있습니다.',
    login_expired: '로그인 절차가 만료되었습니다. 이메일과 비밀번호부터 다시 입력해 주세요.',
    two_factor_code_wrong:
      '코드가 올바르지 않습니다. 인증 앱에 지금 표시된 6자리 코드를 입력해 주세요.',
    two_factor_code_used: '이미 사용한 코드입니다. 인증 앱에 다음 코드가 표시되면 입력해 주세요.',
    recovery_code_wrong:
      '복구 코드가 올바르지 않거나 이미 사용되었습니다. 인증 앱을 사용한다면 6자리 코드를 입력해 주세요.',
    two_factor_locked:
      '코드가 여러 번 틀려서 인증 앱 코드를 잠시 받지 않습니다(남은 시간 {minutes}분). 복구 코드는 바로 사용할 수 있습니다.',
    two_factor_required:
      '이 작업을 하려면 2단계 인증 설정이 필요합니다. 계정 화면에서 설정해 주세요.',
    two_factor_enabled:
      '2단계 인증이 이미 켜져 있습니다. 인증 앱을 바꾸려면 먼저 끈 다음 다시 설정해 주세요.',
    two_factor_not_enabled: '2단계 인증이 켜져 있지 않습니다.',
    two_factor_setup_expired:
      '설정 중에 1시간이 지났거나 다른 화면에서 설정이 진행되었습니다. 비밀번호 입력부터 다시 시작해 주세요.',
    two_factor_owner_first:
      '필수로 설정하기 전에 계정 화면에서 본인의 2단계 인증을 먼저 설정해 주세요.',
    two_factor_email_first:
      '2단계 인증을 설정하기 전에 이메일 주소를 확인해야 합니다. 가입할 때 받은 확인 메일의 링크를 열어 주세요.',
    email_taken: '이미 등록된 이메일 주소입니다.',
    revision_conflict:
      '편집하는 동안 다른 변경 사항이 저장되었습니다. 최신 버전을 불러오거나 변경 사항을 최신 버전에 다시 적용해 주세요.',
    rebase_failed: '최신 버전에 다시 적용하지 못했습니다.',
    undo_conflict: '이후 버전이 같은 부분을 변경해서 그대로는 취소할 수 없습니다.',
    already_undone: '이미 취소된 버전입니다.',
    undo_failed: '취소를 적용하지 못했습니다.',
    brand_locked:
      '이 사이트의 브랜드(색상·글꼴·로고·아이콘)는 고정되어 있습니다. 변경하려면 관리자에게 고정 해제를 요청하세요.',
    edit_invalid: '편집한 내용이 검증을 통과하지 못했습니다.',
    edit_not_found: '편집할 대상을 찾을 수 없습니다. 최신 버전을 불러와 주세요.',
    edit_forbidden_field: '이 항목은 이 작업으로 변경할 수 없습니다.',
    ai_busy: '이 사이트에서 AI가 작업 중입니다. 끝나거나 중지한 뒤에 요청해 주세요.',
    ai_disabled: '운영자가 AI 요청을 일시 중지했습니다. 수동 편집은 계속할 수 있습니다.',
    ai_pricing_unknown:
      'AI 원가 단가가 설정되지 않아 AI 처리를 시작하지 않았습니다. 초안은 바뀌지 않았습니다. 운영자가 설정을 확인할 때까지 기다려 주세요. 수동 편집·공개는 계속할 수 있습니다.',
    ai_budget_exceeded:
      '이 조직의 이번 달 AI 이용 한도에 도달해 AI 요청을 중지했습니다. {date}에 다시 사용할 수 있습니다. 수동 편집·저장은 계속할 수 있고 공개 중인 사이트는 그대로 유지됩니다.',
    ai_platform_budget:
      '서비스 전체의 이번 달 AI 접수 한도에 도달해 새 요청을 받지 않습니다. 늦어도 {date}에 재개합니다. 수동 편집·저장·공개는 계속할 수 있습니다.',
    email_unverified:
      'AI를 사용하려면 이메일 주소 확인이 필요합니다. 확인 메일의 링크를 열어 주세요(“AI에 요청”에서 다시 보낼 수 있습니다). 수동 편집·저장은 계속할 수 있습니다.',
    ai_free_allowance_exhausted:
      '이번 달 무료 AI 한도(참여한 모든 조직에서 1인 1개)의 남은 금액이 요청 1건에 확보하는 금액보다 적어 AI 요청을 중지했습니다. {date}에 다시 사용할 수 있습니다(진행 중인 요청이 끝나면 쓰지 않은 금액은 돌아옵니다). 유료 계약이 있는 조직에서는 그 조직의 한도로 AI를 사용할 수 있습니다. 수동 편집·저장은 계속할 수 있습니다.',
    ai_run_budget:
      '무료 한도에서 요청 1건이 쓸 수 있는 금액을 넘게 되어 AI 처리를 중지했습니다. 초안은 바뀌지 않았습니다. 대상을 좁힌 짧은 요청으로 다시 시도하세요.',
    ai_free_allowance_unavailable:
      '유료 계약이 없는 조직에는 현재 무료 AI 한도를 제공하지 않습니다. AI는 유료 계약이 있는 조직에서 사용할 수 있습니다. 수동 편집·저장은 계속할 수 있습니다.',
    document_invalid: '사이트 데이터에 읽을 수 없는 부분이 있어 사이트를 만들지 못했습니다.',
    asset_missing:
      '사이트에서 쓰는 파일 일부를 찾을 수 없어 만들지 못했습니다. 다시 시도해 주세요.',
    ai_stale: 'AI에 요청한 뒤 이 부품이 변경되어 AI 제안을 적용하지 않았습니다.',
    ai_not_proposed: '이미 적용 또는 버린 제안이거나 아직 준비되지 않았습니다.',
    approval_required: '공개하려면 승인이 필요합니다.',
    approval_outdated: '승인 후 소재가 교체되었습니다. 다시 승인을 요청하세요.',
    self_approval_forbidden:
      '내가 요청했거나 내 변경이 포함된 요청은 승인할 수 없습니다. 다른 승인자에게 요청하세요.',
    approval_provenance_unknown:
      '누가 변경했는지 기록으로 확인할 수 없는 변경이 남아 있어 승인할 수 없습니다. 편집 권한이 있는 사람이 해당 항목을 다시 편집하거나 공개 중인 내용으로 되돌린 뒤 다시 승인을 요청하세요.',
    review_outdated: '요청 후 내용이 바뀌어 이 요청은 무효가 되었습니다. 다시 요청하세요.',
    restore_approval_outdated:
      '복원 승인 후 공개 중인 버전이 바뀌어 이 승인으로는 되돌릴 수 없습니다. 다시 승인을 요청하세요.',
    org_deletion_scheduled: '이 조직은 삭제 예정이라 변경할 수 없습니다.',
    plan_limit_sites:
      '{plan} 요금제에서 사용할 수 있는 사이트는 {max}개까지입니다. 사용하지 않는 사이트를 보관 처리하면 자리가 생깁니다.',
    plan_limit_customDomains:
      '{plan} 요금제에서 사용할 수 있는 커스텀 도메인은 {max}개까지입니다. 사용하지 않는 도메인을 해제하면 자리가 생깁니다.',
    plan_limit_customDomains_none: '{plan} 요금제에서는 커스텀 도메인을 사용할 수 없습니다.',
    plan_limit_members:
      '{plan} 요금제의 멤버는 초대 중인 사람을 포함해 {max}명까지입니다. 초대를 취소하거나 멤버를 제외하면 자리가 생깁니다.',
    plan_limit_storageMb:
      '이 파일을 추가하면 {plan} 요금제의 저장 용량({max})을 넘습니다. 사용하지 않는 소재나 이전 버전을 삭제하면 자리가 생깁니다.',
    plan_limit_languages:
      '{plan} 요금제에서는 사이트 하나에 언어를 {max}개까지 사용할 수 있습니다.',
    plan_feature_removeBadge:
      '{plan} 요금제에서는 공개 사이트의 “Made with voxigon” 표시를 없앨 수 없습니다.',
    plan_feature_approvals: '{plan} 요금제에서는 공개 전 승인을 필수로 설정할 수 없습니다.',
    plan_feature_auditLog: '{plan} 요금제에서는 감사 기록을 볼 수 없습니다.',
    plan_feature_extensions: '{plan} 요금제에서는 확장을 설치하거나 업데이트할 수 없습니다.',
    plan_way_limit: '{required} 요금제에서 늘릴 수 있습니다.',
    plan_way_feature: '{required} 요금제에서는 가능합니다.',
    plan_way_contact: '더 많이 필요하면 문의해 주세요.',
    payment_required:
      '결제를 확인하지 못해 공개·AI·추가를 중지했습니다. “요금제·결제”에서 결제 수단을 업데이트하세요.',
    contract_ended:
      '계약이 종료되어 이 작업을 할 수 없습니다. “요금제·결제”에서 다시 신청하면 원래대로 돌아옵니다.',
    manual_contract: '이 조직은 개별 계약입니다. 변경과 해지는 문의해 주세요.',
    already_subscribed: '이미 유료 계약이 있습니다. 요금제는 “요금제·결제”에서 변경할 수 있습니다.',
    contract_purged: '보관 기간이 지나 이 조직의 데이터를 삭제했습니다. 새 조직을 만들어 주세요.',
    checkout_completed: '신청은 이미 끝났습니다. 반영될 때까지 잠시 기다려 주세요.',
    not_subscribed: '유료 계약이 없습니다. 먼저 요금제를 신청하세요.',
    not_canceling: '예약된 해지가 없습니다.',
    cancel_scheduled:
      '해지가 예약되어 있어 요금제를 변경할 수 없습니다. 먼저 해지 예약을 취소하세요.',
    over_plan_limits: '현재 이용량이 {plan} 요금제의 한도를 넘습니다. 먼저 줄여 주세요: {items}',
    over_plan_limits_ended:
      '현재 이용량이 {plan} 요금제의 한도를 넘습니다: {items}. 계약이 종료된 동안에는 멤버만 줄일 수 있습니다. 현재 이용량에는 {required} 요금제가 필요합니다.',
    plan_change_scheduled:
      '{plan} 요금제로의 변경이 예약되어 있어 그 요금제의 한도를 넘겨 추가할 수 없습니다. 추가하려면 먼저 “요금제·결제”에서 변경 예약을 취소해 주세요.',
    change_not_scheduled: '예약된 요금제 변경이 없습니다.',
    preview_expired: '금액을 확인한 뒤 시간이 지났습니다. 금액을 다시 확인하세요.',
    plan_change_payment_failed:
      '차액 결제가 끝나지 않아 요금제가 바뀌지 않았습니다. 결제 수단을 확인하세요.',
    price_unavailable:
      '이 요금제의 요금을 확인할 수 없어 신청을 시작하지 않았습니다. 요금은 청구되지 않았습니다. 잠시 후 다시 시도하세요.',
    no_payment_account: '등록된 결제 수단이 아직 없습니다. 먼저 요금제를 신청하세요.',
    billing_unavailable: '이 환경에서는 요금제를 신청할 수 없습니다.',
    billing_provider_error: '결제 서비스에 연결하지 못했습니다. 잠시 후 다시 시도하세요.',
    not_ended: '계약이 종료되지 않았습니다.',
    inquiry_html: 'HTML 태그는 보낼 수 없습니다. 태그를 지우고 다시 보내세요.',
    link_unusable: '이 링크는 사용할 수 없습니다.',
    too_many_recipients: '알림 수신자는 최대 {max}개입니다.',
    ask_limit:
      '확인 메일은 주소마다 하루 3통, 조직 전체에서 하루 20통까지 보낼 수 있습니다. 시간을 두고 다시 보내 주세요.',
    webhook_url_invalid:
      'Webhook URL을 확인해 주세요. https://로 시작하고 인터넷에서 열 수 있는 주소여야 합니다.',
    file_empty: '빈 파일입니다.',
    file_too_large: '파일이 너무 큽니다. {max}MB까지 사용할 수 있습니다.',
    file_type:
      '사용할 수 없거나 안전하지 않은 파일입니다. PNG, JPEG, WebP, AVIF, GIF, SVG, GLB, MP4, PDF, WOFF2를 사용할 수 있습니다.',
    file_glb_format: 'GLB 파일을 읽을 수 없습니다. GLB 형식이 아닙니다.',
    file_glb_version: 'GLB 파일을 읽을 수 없습니다. glTF 2.0만 사용할 수 있습니다.',
    file_glb_cut: 'GLB 파일을 읽을 수 없습니다. 파일이 중간에 끊겨 있습니다.',
    file_glb_broken: 'GLB 파일을 읽을 수 없습니다. 파일이 손상되었습니다.',
    file_glb_external:
      'GLB 파일을 읽을 수 없습니다. 다른 파일을 참조하고 있습니다. 모두 하나의 GLB로 내보내 주세요.',
    file_glb_image:
      'GLB 파일을 읽을 수 없습니다. 외부 이미지를 참조하고 있습니다. 텍스처를 포함해 내보내 주세요.',
    file_glb_extension:
      'GLB 파일을 읽을 수 없습니다. 지원하지 않는 확장 기능({names})이 필요합니다.',
  },
});
