import { defineMessages } from '@/i18n/messages/define';

/**
 * What the server answers when it cannot do something, by the code of the error (`refusal` in i18n-errors.ts), and what
 * is wrong with a value, for the rules of a schema (`rule` there). They are the only source, also for Japanese.
 *
 * Only the server reads them, so no page has to load them. Texts that the browser needs too, or that differ in a
 * product without AI, are in `i18n/messages/errors.ts`.
 */
export const SERVER_ERRORS = defineMessages({
  ja: {
    // What somebody has typed
    too_long: '長すぎる項目があります。{max}文字以内にしてください',
    email_format: 'メールアドレスの形式が正しくありません',
    password_short: 'パスワードは10文字以上にしてください',
    password_long: 'パスワードは200文字以内にしてください',
    password_missing: 'パスワードを入力してください',
    name_missing: '名前を入力してください',
    name_control: '名前に改行や制御文字は使えません',
    name_url: '名前にURLは使えません',
    org_name_missing: '組織名を入力してください',
    org_slug_format: '組織URLは、半角の英小文字・数字・ハイフンで3〜40文字です',
    site_name_missing: 'サイト名を入力してください',
    site_slug_format: 'サイトIDは、半角の英小文字・数字・ハイフンで3〜40文字です',
    share_name_missing: '共有の名前を入力してください',
    share_emails_missing: '閲覧を許可するメールアドレスを入力してください',
    share_code_format: '6桁の数字を入力してください',
    reject_reason_missing: '差し戻す理由を入力してください',
    fact_key_format: 'キーは、半角の英小文字・数字・_ をドットで区切ります（例：product.r1.power）',
    date_format: '日付はYYYY-MM-DDの形で指定してください',
    date_range: '開始日は、終了日と同じか前の日にしてください',
    subject_missing: '件名を入力してください',
    subject_long: '件名は120文字以内です',
    message_missing: '内容を入力してください',
    message_long: '内容は1万文字以内で入力してください',

    // People and organizations
    already_member:
      'この方はすでにメンバーです。役割を変えるには、メンバーの一覧から変更してください',
    last_owner:
      '最後の所有者は、外すことも役割を変えることもできません。先に、ほかのメンバーを所有者にしてください',
    invitation_unusable: 'この招待は、期限が切れたか取り消されています',
    owner_only: '所有者の招待と変更は、所有者だけができます',
    slug_taken: '「{slug}」はすでに使われています。別の名前にしてください',
    confirm_name_mismatch: '組織名が一致しません。表示どおりに入力してください',
    deletion_blocked: 'この組織はまだ削除できません。先に必要な対応を確かめてください',
    withdraw_blocked: 'まだ退会できません。先に必要な対応を確かめてください',
    withdraw_changed: '組織のメンバーか契約が変わりました。もう一度お試しください',
    billing_busy: '契約の別の処理が進んでいます。1分ほど待ってから、もう一度お試しください',
    export_expired: 'ダウンロードの期限を過ぎました。もう一度書き出してください',
    export_not_ready: '書き出しはまだ終わっていません',
    too_many_rows: '書き出せるのは{max}件までです。期間や分類を絞ってください',

    // Sites, files and versions
    site_archived: 'このサイトはアーカイブ中です。サイト一覧で元に戻すと続けられます',
    site_suspended:
      '運営者がこのサイトの公開を停止しているため、この操作はできません（理由：{reason}）。内容を直したら「問い合わせ」から知らせてください',
    document_unreadable: '版{number}のデータを読み込めません。お問い合わせください',
    not_undoable: 'この版は取り消せません。前の内容に戻すには「復元」を使ってください',
    asset_in_use:
      '「{site}」で使っているため、削除できません。先に、使っている場所から外してください',
    asset_in_form:
      '「{site}」のフォーム「{form}」で送っているため、削除できません。先に、別の資料を選ぶか、フォームを外して公開してください',
    asset_in_archive:
      'アーカイブしたサイト「{site}」で使っています。画面を読み込み直してから、もう一度削除してください',
    asset_version_in_use:
      '「{site}」が版{version}に固定しているため、削除できません。固定を外すと、削除できます',
    asset_version_current:
      '最新の版だけを削除することはできません。差し替えるか、素材ごと削除してください',
    asset_kind_mismatch: '差し替えには、今と同じ種類のファイルを選んでください',

    // Sharing a draft
    share_code_wrong:
      '確認コードが正しくないか、期限が切れています。最後に届いたメールのコードを入力してください',

    // Domains
    domain_format: 'ドメイン名を確かめてください（例：www.example.co.jp）',
    domain_unusable: 'このドメインは公開に使えません',
    domain_is_subdomain: '{base}のサブドメインは、「サブドメイン」の欄で変更してください',
    domain_not_active: 'HTTPSで表示できることを確認したドメインだけを主ドメインにできます',
    domain_move_target: '付け替え先のサイトを選んでください',
    domain_target_suspended:
      '運営者がサイト「{site}」の公開を停止しているため、付け替えられません。ほかのサイトを選んでください',
    domain_suspended:
      'このドメインは、運営者が公開を停止しているサイト「{site}」のものです（理由：{reason}）。停止が解除されるまで、ほかのサイトには使えません。「問い合わせ」からご相談ください',
    too_many_domains: '1つのサイトに追加できるドメインは{max}件までです',
    subdomain_format:
      'サブドメインは、半角の英小文字・数字・ハイフンで3〜63文字です（先頭と末尾はハイフン以外）',
    subdomain_reserved: 'このサブドメインは予約されています。別の名前にしてください',
    subdomain_taken: 'このサブドメインは使われています。別の名前にしてください',

    // Publishing and approval
    publish_busy: '公開 #{number}の処理中です。完了するか中止してから、もう一度操作してください',
    publish_check_failed: '公開前の確認で問題が見つかりました。修正してから公開してください',
    publication_files_missing:
      '公開 #{number}のファイルが{count}件見つからないため戻せません。お問い合わせください',
    already_live: '公開 #{number}はすでに配信中です',
    review_not_pending: 'この依頼はすでに処理されています。画面を読み込み直してください',
    restore_without_approval: 'この組織では、承認なしで過去の公開版に戻せます',

    // Business info and suggestions
    fact_key_taken: '同じキーの事業情報があります：{key}',
    sync_not_pending: 'この変更案はすでに処理されています',
    sync_outdated:
      '変更案を作った後に下書きか事業情報が変わったため、変更案を作り直しました。内容を確認してください',
    sync_not_applied: '反映していない変更案は取り消せません',
    site_not_published: 'まだ公開していないサイトです。公開画面から公開してください',
    draft_has_unpublished_changes:
      '下書きに未公開の変更があります。一緒に公開するか、下書きへの反映だけにしてください',
    publish_failed:
      '下書きへの反映はできましたが、公開できませんでした。公開画面から公開してください',
    restore_failed:
      '下書きは戻しましたが、公開ページは戻せませんでした。公開画面の履歴から、反映前の公開版へ戻してください',
    auto_forbidden:
      '自動公開を設定した人が公開できなくなったため、自動では反映しませんでした。承認して反映してください',
    auto_failed: '自動では反映できませんでした。承認して反映してください',
    proposal_outdated:
      'この改善案は、最新のデータや下書きに当てはまらなくなりました。画面を読み込み直してください',
    proposal_not_applicable: 'この改善案は設定の確認です。下書きに適用する変更はありません',
    proposal_unchanged: 'タイトルか説明文を書き換えてから適用してください',

    // Forms
    form_not_found: '資料請求のフォームが見つかりません',
    asset_not_document: '資料には、PDFなどの文書の素材を選んでください',
    webhook_not_set: 'CRM連携が設定されていません',
    webhook_paused: 'CRM連携は一時停止中です。再開すると送ります',
    delivery_not_failed: 'この配送は送り直せる状態ではありません',

    // Search data
    search_not_available: '検索データの接続は、運営者の設定が済むまで使えません',
    search_state_invalid: '接続の手続きが無効です。成果の画面からやり直してください',
    search_state_expired: '接続の手続きの期限が切れました。もう一度接続してください',
    search_state_user: '接続を始めた人のアカウントでログインしてください',
    search_not_connected: '検索データに接続していません',
    search_provider_changed: '検索データの接続方式が変わりました。接続し直してください',
    search_property_not_allowed: '接続したGoogleアカウントで読めるプロパティから選んでください',
    search_auth: 'Googleの認可が取り消されたか、期限が切れています。接続し直してください',
    search_forbidden: 'このプロパティを読む権限がありません',
    search_network: 'Googleに接続できませんでした。時間をおいて、もう一度お試しください',
    search_http: 'Googleから検索データを受け取れませんでした。時間をおいて、もう一度お試しください',

    // Why an export or a request to the AI has failed (`inLanguage`)
    export_failed: '書き出しの途中でエラーが発生しました。もう一度書き出してください',
    export_file_missing:
      '素材のファイルを読み取れないため、書き出しを止めました。もう一度書き出しても同じときは、お問い合わせください',
    ai_unavailable: 'AIサービスに接続できませんでした。時間をおいて、もう一度お試しください',
    ai_timeout: 'AIの応答が時間内に返りませんでした。もう一度お試しください',
    ai_rate_limited: 'AIサービスが混み合っています。少し待ってから、もう一度お試しください',
    ai_rejected: 'AIサービスが依頼を受け付けませんでした',
    ai_invalid_output:
      'AIから使える答えが返りませんでした。もう一度試すか、依頼の書き方を変えてください',
    ai_unverified_claims:
      '確認されていない価格・実績を含む文章しか作れなかったため、保存しませんでした。先に事業情報へ登録してください',
    ai_out_of_scope: '依頼していない箇所まで変更しようとしたため、保存しませんでした',
    ai_conflict:
      'AIの作業中に同じ箇所が編集されたため、保存しませんでした。最新の内容で依頼し直してください',
    ai_not_saved: 'AIの変更を保存できませんでした：{reason}',
    ai_cancelled: '依頼を中止しました',
    ai_job_lost: 'AIの処理が途中で止まりました。もう一度依頼してください',
    ai_forbidden: '依頼した人がこのサイトを編集できなくなったため、実行しませんでした',
    ai_internal: 'AIの処理中にエラーが発生しました。もう一度お試しください',

    // Extensions
    extension_delisted: 'この拡張はカタログから外されているため導入できません',
    no_usable_version: '導入できる版がありません',
    already_installed: 'この拡張はすでにこのサイトに導入されています',
    same_version: 'すでに版{version}を使っています',
    version_suspended: '版{version}は運営者により停止されています。別の版を選んでください',
    version_not_approved: '版{version}は審査で承認されていません',
    incompatible_engine:
      '版{version}は、このサービスの拡張API {apiVersion}と互換ではありません（engine：{engine}）',
    permissions_not_accepted:
      'この版が求める権限に同意してください。権限の一覧が変わっていれば、画面を読み込み直してください',
    settings_invalid: '設定を確認してください',
    consent_mode_required:
      'Google アナリティクス 4は、同意した訪問者だけを集計するサイトで使えます。成果の画面で計測の方式を変えてから導入してください',
    installation_disabled: 'この導入は無効になっています',
    permission_denied: 'この導入には、権限「{permission}」が許可されていません',

    // Developing an extension
    manifest_invalid: 'manifestに問題があります',
    manifest_id_mismatch: 'manifestのid（{id}）が、登録済みの拡張（{registered}）と違います',
    extension_id_taken: '拡張のid「{id}」はすでに使われています',
    version_not_newer: '版{version}は、提出済みの版{newest}より新しくありません',
  },
  en: {
    too_long: 'One of the fields is too long. It takes up to {max} characters.',
    email_format: 'Enter a valid email address.',
    password_short: 'Use at least 10 characters for the password.',
    password_long: 'Use up to 200 characters for the password.',
    password_missing: 'Enter your password.',
    name_missing: 'Enter a name.',
    name_control: 'A name can’t contain line breaks or control characters.',
    name_url: 'A name can’t contain a URL.',
    org_name_missing: 'Enter a name for the organization.',
    org_slug_format:
      'The organization URL takes 3 to 40 characters: lowercase letters, digits and hyphens.',
    site_name_missing: 'Enter a name for the site.',
    site_slug_format:
      'The site ID takes 3 to 40 characters: lowercase letters, digits and hyphens.',
    share_name_missing: 'Enter a name for the share.',
    share_emails_missing: 'Enter the email addresses that may view the draft.',
    share_code_format: 'Enter the six digits of the code.',
    reject_reason_missing: 'Enter the reason for sending it back.',
    fact_key_format:
      'Write the key in lowercase letters, digits and _, separated by dots (for example product.r1.power).',
    date_format: 'Write dates as YYYY-MM-DD.',
    date_range: 'The start date can’t be after the end date.',
    subject_missing: 'Enter a subject.',
    subject_long: 'The subject takes up to 120 characters.',
    message_missing: 'Enter a message.',
    message_long: 'The message takes up to 10,000 characters.',

    already_member:
      'This person is already a member. To change their role, use the list of members.',
    last_owner:
      'The last owner can’t leave or take another role. Make another member an owner first.',
    invitation_unusable: 'This invitation has expired or was withdrawn.',
    owner_only: 'Only an owner can invite or change owners.',
    slug_taken: '“{slug}” is already in use. Choose another name.',
    confirm_name_mismatch: 'The name doesn’t match. Enter it exactly as shown.',
    deletion_blocked: 'This organization can’t be deleted yet. Check what has to be settled first.',
    withdraw_blocked: 'Your account can’t be closed yet. Check what has to be settled first.',
    withdraw_changed: 'The members or the plan of your organization have changed. Try again.',
    billing_busy: 'Another change to your plan is still in progress. Try again in a minute.',
    export_expired: 'The download has expired. Export the data again.',
    export_not_ready: 'The export isn’t finished yet.',
    too_many_rows: 'Up to {max} entries can be exported. Narrow the period or the category.',

    site_archived: 'This site is archived. Restore it in the site list to go on.',
    site_suspended:
      'The operator has taken this site offline, so this isn’t possible (reason: {reason}). Once the problem is fixed, write to us on the Support page.',
    document_unreadable: 'Version {number} can’t be read. Please contact us.',
    not_undoable: 'This version can’t be undone. To go back to earlier content, use “Restore”.',
    asset_in_use: '“{site}” uses this file, so it can’t be deleted. Remove it there first.',
    asset_in_form:
      '“{site}” sends this file from the form “{form}”, so it can’t be deleted. First choose another document, or publish the site without the form.',
    asset_in_archive:
      'The archived site “{site}” uses this file. Reload the page, then delete it again.',
    asset_version_in_use:
      '“{site}” is fixed to version {version}, so it can’t be deleted. You can delete it once nothing is fixed to it.',
    asset_version_current:
      'The latest version can’t be deleted by itself. Replace it, or delete the whole file.',
    asset_kind_mismatch: 'To replace it, choose a file of the same kind.',

    share_code_wrong:
      'This code is wrong or has expired. Enter the code from the latest email you received.',

    domain_format: 'Check the domain name (for example www.example.com).',
    domain_unusable: 'This domain can’t be used for a published site.',
    domain_is_subdomain: 'Change the subdomain of {base} under “Subdomain”.',
    domain_not_active: 'Only a domain that works over HTTPS can be the primary domain.',
    domain_move_target: 'Choose the site that gets the domain.',
    domain_target_suspended:
      'The operator has taken “{site}” offline, so the domain can’t be moved there. Choose another site.',
    domain_suspended:
      'This domain belongs to “{site}”, which the operator has taken offline (reason: {reason}). No other site can use it in the meantime. Write to us on the Support page.',
    too_many_domains: 'A site can have up to {max} domains.',
    subdomain_format:
      'A subdomain takes 3 to 63 characters: lowercase letters, digits and hyphens. It can’t start or end with a hyphen.',
    subdomain_reserved: 'This subdomain is reserved. Choose another name.',
    subdomain_taken: 'This subdomain is already in use. Choose another name.',

    publish_busy:
      'Publish #{number} is in progress. Wait until it is done or cancel it, then try again.',
    publish_check_failed: 'Pre-publish checks found problems. Fix them, then publish again.',
    publication_files_missing:
      'Publish #{number} can’t be restored, because {count, plural, one {# of its files is} other {# of its files are}} missing. Please contact us.',
    already_live: 'Publish #{number} is already live.',
    review_not_pending: 'This request has already been handled. Reload the page.',
    restore_without_approval:
      'In this organization, earlier versions can be restored without approval.',

    fact_key_taken: 'Another entry already has the key {key}.',
    sync_not_pending: 'This change has already been handled.',
    sync_outdated:
      'The draft or the business info changed in the meantime, so the change was prepared again. Check it once more.',
    sync_not_applied: 'A change that was not applied can’t be undone.',
    site_not_published: 'This site isn’t published yet. Publish it on the Publish page.',
    draft_has_unpublished_changes:
      'The draft has other changes that are not published yet. Publish them together, or apply this change to the draft only.',
    publish_failed:
      'The draft was updated, but it could not be published. Publish it from the publishing page.',
    restore_failed:
      'The draft was changed back, but the published pages were not. Restore the earlier version from the history on the publishing page.',
    auto_forbidden:
      'The person who turned on automatic publishing can no longer publish, so nothing was applied. Approve the change to apply it.',
    auto_failed: 'The change could not be applied automatically. Approve it to apply it.',
    proposal_outdated:
      'This suggestion no longer fits the latest data or the draft. Reload the page.',
    proposal_not_applicable:
      'This suggestion is about a setting. There is nothing to apply to the draft.',
    proposal_unchanged: 'Edit the title or the description before you apply it.',

    form_not_found: 'The document request form was not found.',
    asset_not_document: 'Choose a document, such as a PDF.',
    webhook_not_set: 'The CRM integration isn’t set up.',
    webhook_paused: 'The CRM integration is paused. Resume it to send the submission.',
    delivery_not_failed: 'This delivery can’t be sent again at the moment.',

    search_not_available:
      'Search data can’t be connected until the platform operator finishes setting it up.',
    search_state_invalid:
      'The connection could not be completed. Start again on the Insights page.',
    search_state_expired: 'The connection took too long. Connect again.',
    search_state_user: 'Log in with the account that started the connection.',
    search_not_connected: 'Search data is not connected.',
    search_provider_changed: 'The way search data is connected has changed. Reconnect it.',
    search_property_not_allowed:
      'Choose one of the properties that the connected Google account can read.',
    search_auth: 'Google no longer allows access, or it has expired. Reconnect to Google.',
    search_forbidden: 'The connected Google account can’t read this property.',
    search_network: 'Google could not be reached. Try again later.',
    search_http: 'Google did not return the search data. Try again later.',

    export_failed: 'The export stopped because of an error. Export the data again.',
    export_file_missing:
      'The export stopped because an asset file could not be read. If it happens again, contact us.',
    ai_unavailable: 'The AI service could not be reached. Try again later.',
    ai_timeout: 'The AI did not answer in time. Try again.',
    ai_rate_limited: 'The AI service is busy. Wait a moment and try again.',
    ai_rejected: 'The AI service did not accept the request.',
    ai_invalid_output:
      'The AI did not return a usable answer. Try again, or word the request differently.',
    ai_unverified_claims:
      'The AI only wrote text with unverified prices or track records, so nothing was saved. Add them to the business info first.',
    ai_out_of_scope: 'The AI tried to change more than you asked for, so nothing was saved.',
    ai_conflict:
      'The same place was edited while the AI was working, so nothing was saved. Ask again with the latest content.',
    ai_not_saved: 'The AI’s changes were not saved. {reason}',
    ai_cancelled: 'The request was canceled.',
    ai_job_lost: 'The AI stopped before it was done. Ask again.',
    ai_forbidden: 'Nothing was changed because the person who asked can no longer edit this site.',
    ai_internal: 'Something went wrong while the AI was working. Try again.',

    extension_delisted: 'This extension was removed from the catalog, so it can’t be installed.',
    no_usable_version: 'This extension has no version that can be installed.',
    already_installed: 'This extension is already installed on this site.',
    same_version: 'Version {version} is already in use.',
    version_suspended: 'Version {version} was suspended by the operator. Choose another version.',
    version_not_approved: 'Version {version} has not been approved.',
    incompatible_engine:
      'Version {version} doesn’t work with extension API {apiVersion} of this service (engine: {engine}).',
    permissions_not_accepted:
      'Agree to the permissions this version needs. If the list has changed, reload the page.',
    settings_invalid: 'Check the settings.',
    consent_mode_required:
      'Google Analytics 4 works on sites that count only visitors who consent. Change how visits are measured on the Insights page first.',
    installation_disabled: 'This installation is disabled.',
    permission_denied: 'This installation does not have the permission “{permission}”.',

    manifest_invalid: 'There are problems in the manifest.',
    manifest_id_mismatch:
      'The ID in the manifest ({id}) is not the ID of this extension ({registered}).',
    extension_id_taken: 'The extension ID “{id}” is already in use.',
    version_not_newer: 'Version {version} is not newer than version {newest}, which you submitted.',
  },
  ko: {
    too_long: '너무 긴 항목이 있습니다. {max}자 이내로 입력해 주세요.',
    email_format: '이메일 주소 형식이 올바르지 않습니다.',
    password_short: '비밀번호는 10자 이상이어야 합니다.',
    password_long: '비밀번호는 200자 이내여야 합니다.',
    password_missing: '비밀번호를 입력해 주세요.',
    name_missing: '이름을 입력해 주세요.',
    name_control: '이름에 줄바꿈이나 제어 문자를 사용할 수 없습니다.',
    name_url: '이름에 URL을 사용할 수 없습니다.',
    org_name_missing: '조직 이름을 입력해 주세요.',
    org_slug_format: '조직 URL은 영문 소문자·숫자·하이픈으로 3~40자여야 합니다.',
    site_name_missing: '사이트 이름을 입력해 주세요.',
    site_slug_format: '사이트 ID는 영문 소문자·숫자·하이픈으로 3~40자여야 합니다.',
    share_name_missing: '공유 이름을 입력해 주세요.',
    share_emails_missing: '열람을 허용할 이메일 주소를 입력해 주세요.',
    share_code_format: '숫자 6자리를 입력해 주세요.',
    reject_reason_missing: '반려하는 이유를 입력해 주세요.',
    fact_key_format: '키는 영문 소문자·숫자·_를 점으로 구분해 입력합니다(예: product.r1.power).',
    date_format: '날짜는 YYYY-MM-DD 형식으로 입력해 주세요.',
    date_range: '시작일은 종료일보다 늦을 수 없습니다.',
    subject_missing: '제목을 입력해 주세요.',
    subject_long: '제목은 120자 이내여야 합니다.',
    message_missing: '내용을 입력해 주세요.',
    message_long: '내용은 10,000자 이내로 입력해 주세요.',

    already_member: '이미 멤버인 사용자입니다. 역할은 멤버 목록에서 변경할 수 있습니다.',
    last_owner:
      '마지막 소유자는 제외하거나 역할을 바꿀 수 없습니다. 먼저 다른 멤버를 소유자로 지정해 주세요.',
    invitation_unusable: '만료되었거나 취소된 초대입니다.',
    owner_only: '소유자의 초대와 변경은 소유자만 할 수 있습니다.',
    slug_taken: '“{slug}”은(는) 이미 사용 중입니다. 다른 이름을 입력해 주세요.',
    confirm_name_mismatch: '조직 이름이 일치하지 않습니다. 표시된 그대로 입력해 주세요.',
    deletion_blocked: '아직 이 조직을 삭제할 수 없습니다. 먼저 필요한 조치를 확인해 주세요.',
    withdraw_blocked: '아직 탈퇴할 수 없습니다. 먼저 필요한 조치를 확인해 주세요.',
    withdraw_changed: '조직의 멤버나 계약이 바뀌었습니다. 다시 시도해 주세요.',
    billing_busy: '계약에 대한 다른 처리가 진행 중입니다. 1분쯤 뒤에 다시 시도해 주세요.',
    export_expired: '다운로드 기한이 지났습니다. 다시 내보내 주세요.',
    export_not_ready: '내보내기가 아직 끝나지 않았습니다.',
    too_many_rows: '내보낼 수 있는 기록은 {max}건까지입니다. 기간이나 분류를 좁혀 주세요.',

    site_archived: '보관 처리한 사이트입니다. 사이트 목록에서 되돌리면 이어서 작업할 수 있습니다.',
    site_suspended:
      '운영자가 이 사이트의 공개를 중지해 이 작업을 할 수 없습니다(사유: {reason}). 내용을 고친 뒤 “문의” 화면에서 알려 주세요.',
    document_unreadable: '버전 {number}의 데이터를 읽을 수 없습니다. 문의해 주세요.',
    not_undoable: '이 버전은 취소할 수 없습니다. 이전 내용으로 되돌리려면 “복원”을 사용해 주세요.',
    asset_in_use: '“{site}”에서 사용하고 있어 삭제할 수 없습니다. 먼저 사용하는 곳에서 빼 주세요.',
    asset_in_form:
      '“{site}”의 “{form}” 폼에서 보내는 자료라 삭제할 수 없습니다. 먼저 다른 자료를 선택하거나 폼을 빼고 공개해 주세요.',
    asset_in_archive:
      '보관 처리한 사이트 “{site}”에서 사용하고 있습니다. 화면을 새로고침한 뒤 다시 삭제해 주세요.',
    asset_version_in_use:
      '“{site}”에서 버전 {version}을(를) 고정해 두어 삭제할 수 없습니다. 고정을 해제하면 삭제할 수 있습니다.',
    asset_version_current:
      '최신 버전만 따로 삭제할 수는 없습니다. 교체하거나 소재 전체를 삭제해 주세요.',
    asset_kind_mismatch: '교체하려면 지금과 같은 종류의 파일을 선택해 주세요.',

    share_code_wrong:
      '확인 코드가 올바르지 않거나 만료되었습니다. 마지막으로 받은 메일의 코드를 입력해 주세요.',

    domain_format: '도메인 이름을 확인해 주세요(예: www.example.com).',
    domain_unusable: '이 도메인은 공개에 사용할 수 없습니다.',
    domain_is_subdomain: '{base}의 서브도메인은 “서브도메인”에서 변경해 주세요.',
    domain_not_active: 'HTTPS로 표시되는 것을 확인한 도메인만 기본 도메인으로 지정할 수 있습니다.',
    domain_move_target: '도메인을 옮길 사이트를 선택해 주세요.',
    domain_target_suspended:
      '운영자가 사이트 “{site}”의 공개를 중지해 도메인을 옮길 수 없습니다. 다른 사이트를 선택해 주세요.',
    domain_suspended:
      '운영자가 공개를 중지한 사이트 “{site}”의 도메인입니다(사유: {reason}). 중지가 해제될 때까지 다른 사이트에 사용할 수 없습니다. “문의” 화면에서 문의해 주세요.',
    too_many_domains: '사이트 하나에 추가할 수 있는 도메인은 {max}개까지입니다.',
    subdomain_format:
      '서브도메인은 영문 소문자·숫자·하이픈으로 3~63자여야 하며, 하이픈으로 시작하거나 끝날 수 없습니다.',
    subdomain_reserved: '예약된 서브도메인입니다. 다른 이름을 입력해 주세요.',
    subdomain_taken: '이미 사용 중인 서브도메인입니다. 다른 이름을 입력해 주세요.',

    publish_busy:
      '공개 #{number}을(를) 처리하고 있습니다. 끝나거나 중지한 뒤에 다시 시도해 주세요.',
    publish_check_failed: '공개 전 확인에서 문제가 발견되었습니다. 수정한 뒤 공개해 주세요.',
    publication_files_missing:
      '공개 #{number}의 파일 {count}개를 찾을 수 없어 되돌릴 수 없습니다. 문의해 주세요.',
    already_live: '공개 #{number}은(는) 이미 공개 중입니다.',
    review_not_pending: '이미 처리된 요청입니다. 화면을 새로고침해 주세요.',
    restore_without_approval: '이 조직에서는 승인 없이 이전 공개 버전으로 되돌릴 수 있습니다.',

    fact_key_taken: '같은 키의 사업 정보가 있습니다: {key}',
    sync_not_pending: '이미 처리된 변경안입니다.',
    sync_outdated:
      '변경안을 만든 뒤 초안이나 사업 정보가 바뀌어 변경안을 다시 만들었습니다. 내용을 확인해 주세요.',
    sync_not_applied: '반영하지 않은 변경안은 취소할 수 없습니다.',
    site_not_published: '아직 공개하지 않은 사이트입니다. 공개 화면에서 공개해 주세요.',
    draft_has_unpublished_changes:
      '초안에 아직 공개하지 않은 변경이 있습니다. 함께 공개하거나 초안에만 반영해 주세요.',
    publish_failed: '초안에는 반영했지만 공개하지 못했습니다. 공개 화면에서 공개해 주세요.',
    restore_failed:
      '초안은 되돌렸지만 공개 페이지는 되돌리지 못했습니다. 공개 화면의 기록에서 반영 전 공개 버전으로 되돌려 주세요.',
    auto_forbidden:
      '자동 공개를 설정한 사람이 더 이상 공개할 수 없어 자동으로 반영하지 않았습니다. 승인해서 반영해 주세요.',
    auto_failed: '자동으로 반영하지 못했습니다. 승인해서 반영해 주세요.',
    proposal_outdated:
      '이 개선안은 최신 데이터나 초안에 더 이상 맞지 않습니다. 화면을 새로고침해 주세요.',
    proposal_not_applicable:
      '이 개선안은 설정을 확인하는 내용입니다. 초안에 적용할 변경은 없습니다.',
    proposal_unchanged: '제목이나 설명문을 고친 뒤 적용해 주세요.',

    form_not_found: '자료 요청 폼을 찾을 수 없습니다.',
    asset_not_document: '자료에는 PDF 같은 문서 소재를 선택해 주세요.',
    webhook_not_set: 'CRM 연동이 설정되어 있지 않습니다.',
    webhook_paused: 'CRM 연동이 일시 중지되어 있습니다. 다시 시작하면 전송됩니다.',
    delivery_not_failed: '지금은 다시 보낼 수 없습니다.',

    search_not_available: '검색 데이터 연결은 운영자 설정이 끝날 때까지 사용할 수 없습니다.',
    search_state_invalid: '연결 절차가 유효하지 않습니다. 성과 화면에서 다시 시작해 주세요.',
    search_state_expired: '연결 절차의 기한이 지났습니다. 다시 연결해 주세요.',
    search_state_user: '연결을 시작한 계정으로 로그인해 주세요.',
    search_not_connected: '검색 데이터가 연결되어 있지 않습니다.',
    search_provider_changed: '검색 데이터의 연결 방식이 바뀌었습니다. 다시 연결해 주세요.',
    search_property_not_allowed: '연결한 Google 계정에서 읽을 수 있는 속성 중에서 선택해 주세요.',
    search_auth: 'Google의 승인이 취소되었거나 만료되었습니다. 다시 연결해 주세요.',
    search_forbidden: '연결한 Google 계정으로는 이 속성을 읽을 수 없습니다.',
    search_network: 'Google에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.',
    search_http: 'Google에서 검색 데이터를 받지 못했습니다. 잠시 후 다시 시도해 주세요.',

    export_failed: '내보내는 중에 오류가 발생했습니다. 다시 내보내 주세요.',
    export_file_missing:
      '소재 파일을 읽을 수 없어 내보내기를 중단했습니다. 다시 내보내도 같으면 문의해 주세요.',
    ai_unavailable: 'AI 서비스에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.',
    ai_timeout: 'AI가 제시간에 응답하지 않았습니다. 다시 시도해 주세요.',
    ai_rate_limited: 'AI 서비스가 혼잡합니다. 잠시 기다린 뒤 다시 시도해 주세요.',
    ai_rejected: 'AI 서비스가 요청을 받아들이지 않았습니다.',
    ai_invalid_output:
      'AI가 사용할 수 있는 답을 보내지 않았습니다. 다시 시도하거나 요청 문구를 바꿔 주세요.',
    ai_unverified_claims:
      '확인되지 않은 가격이나 실적이 포함된 글만 만들어져 저장하지 않았습니다. 먼저 사업 정보에 등록해 주세요.',
    ai_out_of_scope: 'AI가 요청하지 않은 부분까지 바꾸려고 해서 저장하지 않았습니다.',
    ai_conflict:
      'AI가 작업하는 동안 같은 부분이 편집되어 저장하지 않았습니다. 최신 내용으로 다시 요청해 주세요.',
    ai_not_saved: 'AI의 변경을 저장하지 못했습니다. {reason}',
    ai_cancelled: '요청을 취소했습니다.',
    ai_job_lost: 'AI 처리가 도중에 멈췄습니다. 다시 요청해 주세요.',
    ai_forbidden: '요청한 사람이 더 이상 이 사이트를 편집할 수 없어 실행하지 않았습니다.',
    ai_internal: 'AI가 작업하는 중에 오류가 발생했습니다. 다시 시도해 주세요.',

    extension_delisted: '카탈로그에서 제외된 확장이라 설치할 수 없습니다.',
    no_usable_version: '설치할 수 있는 버전이 없습니다.',
    already_installed: '이 사이트에 이미 설치된 확장입니다.',
    same_version: '이미 버전 {version}을(를) 사용하고 있습니다.',
    version_suspended: '버전 {version}은(는) 운영자가 중지했습니다. 다른 버전을 선택해 주세요.',
    version_not_approved: '버전 {version}은(는) 심사에서 승인되지 않았습니다.',
    incompatible_engine:
      '이 서비스의 확장 API {apiVersion}에서는 버전 {version}을(를) 사용할 수 없습니다(engine: {engine}).',
    permissions_not_accepted:
      '이 버전에 필요한 권한에 동의해 주세요. 권한 목록이 바뀌었다면 화면을 새로고침해 주세요.',
    settings_invalid: '설정을 확인해 주세요.',
    consent_mode_required:
      'Google 애널리틱스 4는 동의한 방문자만 집계하는 사이트에서 사용할 수 있습니다. 성과 화면에서 측정 방식을 바꾼 뒤 설치해 주세요.',
    installation_disabled: '비활성화된 설치입니다.',
    permission_denied: '이 설치에는 “{permission}” 권한이 허용되지 않았습니다.',

    manifest_invalid: 'manifest에 문제가 있습니다.',
    manifest_id_mismatch: 'manifest의 id({id})가 등록된 확장({registered})과 다릅니다.',
    extension_id_taken: '확장 id “{id}”은(는) 이미 사용 중입니다.',
    version_not_newer: '버전 {version}은(는) 제출한 버전 {newest}보다 새 버전이 아닙니다.',
  },
});
