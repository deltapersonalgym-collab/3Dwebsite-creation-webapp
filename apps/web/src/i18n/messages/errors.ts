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
    unauthorized: 'ログインが必要です',
    forbidden: 'この操作を行う権限がありません',
    not_found: '見つかりません',
    rate_limited: '試行回数が上限に達しました。{seconds}秒後に再試行してください',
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
      'このサイトのブランド（色・書体・ロゴ）は固定されています。変更するには、管理者が固定を解除してください',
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
  },
  en: {
    generic: 'The request could not be completed ({code}).',
    validation: 'Please check what you entered.',
    network: 'Could not connect. Check your connection and try again.',
    internal: 'A server error occurred. Please try again in a moment.',
    unauthorized: 'Please log in.',
    forbidden: 'You do not have permission to do this.',
    not_found: 'Not found.',
    rate_limited: 'Too many attempts. Please try again in {seconds} seconds.',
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
      'The brand (colors, fonts, logo) of this site is locked. Ask an administrator to unlock it.',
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
  },
  ko: {
    generic: '요청을 처리하지 못했습니다({code}).',
    validation: '입력 내용을 확인해 주세요.',
    network: '연결하지 못했습니다. 네트워크를 확인한 뒤 다시 시도해 주세요.',
    internal: '서버에서 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.',
    unauthorized: '로그인이 필요합니다.',
    forbidden: '이 작업을 할 권한이 없습니다.',
    not_found: '찾을 수 없습니다.',
    rate_limited: '시도 횟수가 한도에 도달했습니다. {seconds}초 후에 다시 시도해 주세요.',
    too_large: '요청이 너무 큽니다.',
    invalid_credentials: '이메일 또는 비밀번호가 올바르지 않습니다.',
    wrong_password: '비밀번호가 올바르지 않습니다.',
    login_locked:
      '비밀번호가 여러 번 틀려서 로그인을 잠시 받지 않습니다(남은 시간 {minutes}분). ‘비밀번호를 잊으셨나요?’에서 비밀번호를 재설정하면 바로 로그인할 수 있습니다.',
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
      '이 사이트의 브랜드(색상·글꼴·로고)는 고정되어 있습니다. 변경하려면 관리자에게 고정 해제를 요청하세요.',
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
  },
});
