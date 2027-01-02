import { defineMessages } from './define';

/**
 * 名前空間 publish（公開の画面・承認待ちの一覧・下書きの限定共有・下書きのプレビュー）。
 * check・pubError・domainError は、サーバーが日本語の文章で返す説明（公開前の確認・公開の失敗・ドメインの確認）を
 * コードごとに英語・韓国語で出すための文言。日本語の画面ではサーバーの詳しい文言をそのまま出す（errors と同じ扱い）。
 */
export const publish = defineMessages({
  ja: {
    page: {
      title: '公開',
      lead: '下書きを確認して公開します。失敗したり中止したりしても、いま配信中の内容は変わりません。',
    },
    version: '版{number}',
    number: '公開 #{number}',
    listSeparator: '、',
    notPublished: 'まだ公開していません',
    status: {
      title: '公開の状態',
      state: '状態',
      live: '配信中：公開 #{number}（下書きの版{revision}）{when}',
      liveRestored: '配信中：公開 #{number}（公開 #{source}を復元、下書きの版{revision}）{when}',
      publicUrl: '公開URL',
      futureUrl: '{url}（公開すると開けます）',
      draft: '下書き',
      draftSame: '版{draft}。配信中の内容と同じです。',
      badge: '公開ページに「Made with voxigon」と表示されます。',
      removeBadge: '表示を外す',
      draftAhead: '版{draft}。未公開の変更があります。公開するまで公開ページには反映されません。',
      badgeLabel: 'バッジ',
      delivered: '公開 #{number}を配信しました',
      stopped: '運営者が{when}に停止しました',
      stoppedUrl: '{url}（停止中は開けません）',
    },
    /** The operator has stopped the site */
    stopped: {
      lead: '運営者がこのサイトの公開を停止しています。ページも、共有した下書きも開けません。編集とデータの書き出しは、これまでどおりできます。',
      title: '停止の理由',
      next: '内容を直したとき、または理由に心当たりがないときは、{support}から知らせてください。内容を確かめて、問題がなければ停止を解除します。',
    },
    restoreReview: {
      title: '過去の公開版へ戻す承認',
      pending:
        '承認待ち：公開 #{target}（{published}に公開）へ戻す。承認されるまで、配信中の{live}をそのまま配信します。',
      approved: '承認済み：公開 #{target}（{published}に公開）へ戻す。承認：{name}',
      live: '公開 #{number}（{when}）',
      noLive: '公開版（なし）',
      outdated:
        '承認の後に公開中の版が変わったため、この承認では戻せません。今の公開中の版を確かめて、もう一度依頼してください。',
      selfRequested: 'あなたが依頼した復元です。ほかの承認者に承認してもらってください。',
      approve: '復元を承認する',
      execute: '承認された復元を実行',
      requestAgain: 'もう一度依頼する',
      requestedNotice:
        '公開 #{number}へ戻す承認を依頼しました。承認されるまで今の公開版を配信します',
      approvedNotice: '公開 #{number}へ戻す復元を承認しました',
      rejectedNotice: '復元の依頼を差し戻しました',
      history: '復元の承認の履歴（{count}件）',
      historyList: '復元の承認の履歴',
      historyItem: '公開 #{target}へ戻す（配信中だった版：{live}）',
    },
    review: {
      title: '承認',
      required: 'この組織では、公開する前に承認が要ります。',
      optional: '公開の前に、ほかの人に確認してもらえます。',
      status: {
        pending: '承認待ち',
        approved: '承認済み',
        rejected: '差し戻し',
        withdrawn: '取り下げ',
        superseded: '無効（承認後に変更あり）',
      },
      none: '承認の依頼なし',
      ask: '承認を依頼する',
      requested: '依頼：{name}（{when}）',
      decidedApproved: '承認：{name}（{when}）',
      decided: '判断：{name}（{when}）',
      requestNote: '依頼の内容：{note}',
      rejectReason: '差し戻しの理由：{note}',
      comment: 'コメント：{note}',
      selfRequested: '自分が依頼した版は承認できません。別の承認者に依頼してください。',
      ineligible:
        'この版の公開の差分（公開中の版との違い）に、あなたの変更（編集・提案の適用・素材の差し替え）が含まれるため承認できません。差分に関わっていない承認者に依頼してください。',
      contributors: '公開中の版との差分に関わった人（承認できません）：{names}',
      unknownProvenance:
        'この版には、誰が変えたか記録から確かめられない変更が{count}件残っています（退会した人の変更など）。変更した人と承認する人が別であることを確かめられないため、誰も承認できません。',
      unknownRevision: '版{number}「{summary}」',
      unknownAsset: '素材「{name}」の版{version}',
      unknownRecovery:
        '直し方：編集の権限を持つ人が、該当の項目を編集し直すか公開中の内容に戻してください（素材は差し替え直してください）。記録が残ると、承認を依頼し直せます。編集し直した人はこの版を承認できません。',
      outdated:
        '承認の後に、この版で使う素材（画像・3Dモデル）が差し替えられました（{count}件）。この承認では公開できません。差し替えた素材を確認してもらうため、もう一度承認を依頼してください。',
      outdatedLive:
        '承認の後に公開中の版が変わりました（別の公開・過去の版への復元）。この承認は前の公開中の版との差分に対するものなので公開できません。今の公開中の版との差分で、もう一度承認を依頼してください。',
      outdatedNoBaseline:
        'この承認には、差分の基準にした公開中の版の記録がありません（以前の形式の承認）。この承認では公開できないため、もう一度承認を依頼してください。',
      noteLabel: '承認者への伝言（任意）',
      notePlaceholder: '変更した内容・確認してほしい点',
      request: 'この版の承認を依頼する',
      requestedNotice: '版{number}の承認を依頼しました',
      diffHint:
        '公開中の版との差分は、制作スタジオの「版の履歴」で確認できます。承認すると、公開担当がこの版を公開できます。',
      decisionLabel: 'コメント（差し戻しは必須）',
      approve: '承認する',
      approvedNotice: '版{number}を承認しました',
      reject: '差し戻す',
      rejectedNotice: '版{number}を差し戻しました',
      withdraw: '依頼を取り下げる',
      withdrawnNotice: '承認の依頼を取り下げました',
      history: '承認の履歴（{count}件）',
      historyList: '承認の履歴',
      quoted: '「{note}」',
    },
    run: {
      title: '公開する',
      target: '下書きの版{number}を公開します。',
      noIssues: '公開前の確認で、問題は見つかりませんでした。',
      errorsTitle: '公開する前に直してください',
      errorsList: '公開前の確認（修正が必要）',
      warningsTitle: '確認してください（このままでも公開できます）',
      warningsList: '公開前の確認（注意）',
      queued: '公開 #{number}を準備中です。作成が終わると公開ページが切り替わります。',
      building: '公開 #{number}を作成中です。作成が終わると公開ページが切り替わります。',
      retrying: '（再試行しています：{reason}）',
      cancel: '中止する',
      cancelledNotice: '公開 #{number}を中止しました。配信中の公開版は変わりません',
      submit: '公開する',
      noPermission: '公開する権限がありません。公開は、公開担当・管理者・所有者に頼んでください。',
      awaitingApproval: 'この版は承認待ちです。承認されると公開できます。',
      needsApproval: 'この版は承認されていません。承認を依頼してください。',
      approvalOutdated: '承認の後に素材が差し替えられました。もう一度承認を依頼してください。',
      approvalOutdatedLive: '承認の後に公開中の版が変わりました。もう一度承認を依頼してください。',
      approvalOutdatedNoBaseline:
        '以前の形式の承認のため公開できません。もう一度承認を依頼してください。',
      failed: '公開 #{number}は失敗しました：{reason}',
    },
    seo: {
      summary: '検索エンジンに伝わる情報（{count}ページ）',
      lead: '公開すると、タイトル・説明文・正規URL・構造化データ・サイトマップを、ページの内容から作ります。「検索結果に出さない」ページはサイトマップに入りません。',
      colTitle: 'タイトル・説明文',
      colSearch: '検索',
      colTypes: '構造化データ',
      noDescription: '（説明文なし）',
      source: {
        seo: '設定済み',
        page: 'ページの説明',
        generated: '本文から自動作成',
        none: 'なし',
      },
      indexable: '載せる',
      noindex: '載せない',
    },
    history: {
      title: '公開履歴',
      rollback: '1つ前の公開版に戻す',
      restoreTitle: '公開 #{number}の内容に戻しますか？',
      restoreText: '公開ページがすぐに切り替わります。下書きは変わりません。',
      restoreAction: '戻す',
      restoredNotice: '公開 #{number}の内容に戻しました',
      checks: '公開中のページの確認（注意）',
      list: '公開版の一覧',
      colVersion: '公開',
      colStatus: '状態',
      colPeople: '担当',
      colDate: '日時',
      colActions: '操作',
      showAll: '{count}件すべてを表示',
      status: {
        queued: '順番待ち',
        building: '作成中',
        succeeded: '完了',
        failed: '失敗',
        cancelled: '中止',
      },
      live: '配信中',
      restoredFrom: '公開 #{number}を復元',
      pages: '{count}ページ',
      approval: '承認：{approver}（依頼：{requester}）',
      publishedBy: '公開：{name}',
      restore: 'この版に戻す',
      requestRestore: 'この版へ戻す承認を依頼',
      requestTitle: '公開 #{number}へ戻す承認を依頼しますか？',
      requestText: '承認されるまで、いまの公開版を配信し続けます。',
      requestAction: '承認を依頼する',
    },
    domains: {
      simulated: 'この環境の証明書は模擬です（実際のHTTPS証明書は発行されません）。',
      subdomainChanged: 'サブドメインを変更しました',
      subdomain: 'サブドメイン',
      subdomainHelp: 'voxigonが用意するアドレスです。',
      subdomainNote: '変更すると、前のアドレスでは開けなくなります。',
      change: '変更',
      custom: '独自ドメイン',
      customHelp: 'お持ちのドメインで公開します。',
      none: '独自ドメインはありません。',
      list: '独自ドメインの一覧',
      status: {
        pending: '所有の確認待ち',
        verified: '証明書の発行待ち',
        failed: '証明書の発行に失敗',
        active: '配信中（HTTPS）',
      },
      primary: '主ドメイン',
      simulatedCert: '模擬の証明書',
      dnsHint: 'ドメインのDNSに次のレコードを設定し、「所有を確認」を押してください。',
      certHint:
        '所有は確認できています。接続先のレコードが反映されると、証明書を発行して、このドメインで公開します。',
      certFailedHint:
        '所有は確認できています。証明書を発行できなかったため、このドメインではまだ公開していません。次のレコードが合っているか確かめてから、「もう一度確認」を押してください。',
      colType: '種類',
      colName: '名前',
      colValue: '値',
      txt: '所有の確認',
      cname: '接続先',
      apex: 'ルートドメイン用',
      notVerified:
        '所有を確認できませんでした。DNSの設定が反映されるまで、時間がかかることがあります。',
      verifiedNotice: '所有を確認しました。証明書を発行しています。',
      verify: '所有を確認',
      recheck: 'もう一度確認',
      recheckNotice: '確認を始めました。結果が出るまで、数分かかることがあります。',
      unsetPrimary: '主ドメインを解除',
      setPrimary: '主ドメインにする',
      moveTarget: '{host}の付け替え先',
      moveTargetPlaceholder: 'サイトを選ぶ',
      moveTitle: '{host}を別のサイトへ付け替える',
      moveText: 'このドメインを開いた人には、付け替え先のサイトが表示されます。',
      movedNotice: '{host}を「{site}」へ付け替えました',
      movedNoticePrimary:
        '{host}を「{site}」へ付け替えました。主ドメインは{primary}に変わりました。',
      move: '付け替える',
      removeTitle: '{host}を外しますか？',
      removeText: 'すぐに、このドメインではサイトを開けなくなります。',
      removedNotice: '{host}を外しました',
      removedNoticePrimary: '{host}を外しました。主ドメインは{primary}に変わりました。',
      successor: '主ドメインは{host}に変わります。',
      remove: '外す',
      addedNotice: 'ドメインを追加しました。次に、上のレコードをDNSに設定してください。',
      addLabel: '追加するドメイン',
      addPlaceholder: '例：www.example.co.jp',
      add: 'ドメインを追加',
    },
    shares: {
      region: '限定共有',
      title: '下書きの限定共有',
      lead: '公開前の下書きを、許可したメールアドレスの人だけに見せます。見る人は、メールで届く確認コードを入力します。',
      createdTitle: '共有リンクを作成しました',
      createdText: 'リンクはまだ誰にも送られていません。コピーして、見せたい相手に送ってください。',
      name: '共有の名前',
      namePlaceholder: '例：A社様 確認用',
      expiry: '有効期限',
      days: '{count}日',
      emails: '閲覧を許可するメールアドレス（改行・カンマ区切り）',
      pin: '今の下書きの版に固定する',
      pinNote: '外すと、共有した後の編集も見えます。',
      create: '共有リンクを作成',
      createAction: '作成する',
      list: '限定共有の一覧',
      status: {
        active: '有効',
        revoked: '取り消し済み',
        expired: '期限切れ',
        stopped: '停止中',
      },
      latestDraft: '最新の下書き',
      until: '{when}まで',
      copy: 'リンクをコピー',
      revokeTitle: '「{name}」の共有を取り消しますか？',
      revokeText: '送ったリンクは、すぐに開けなくなります。',
      revokeAction: '共有を取り消す',
      revokedNotice: '共有を取り消しました',
      revoke: '取り消す',
    },
    /** 公開前の確認（コードごと。英語・韓国語の画面用。{page} はページのパス） */
    placeOnPage: '「{page}」の{place}',
    translation: {
      lang: { ja: '日本語', en: '英語', ko: '韓国語' },
      translation_missing:
        '{lang}版に訳のない項目が{count}件あります。訳を作るか、{lang}版を公開の対象から外してください',
      translation_unapproved:
        '{lang}版に確認していない訳が{count}件あります。担当者が確認してから公開してください',
      translation_stale:
        '{lang}版の{count}件は、訳した後に原文が変わりました。訳を見直して確認済みにするか、{lang}版を公開の対象から外してください',
      translation_figure_missing: '「{text}」の{lang}訳に、原文の「{detail}」がありません',
      translation_figure_added: '「{text}」の{lang}訳に、原文にない「{detail}」があります',
      translation_glossary_keep:
        '「{text}」の{lang}訳に、原文のまま残す用語「{detail}」がありません',
      translation_glossary_fixed:
        '「{text}」の{lang}訳に、決めた訳語（{detail}）が使われていません',
    },
    check: {
      document_invalid: '設計データに誤りがあります。制作スタジオで最近の変更を確認してください',
      asset_missing:
        '{where}の素材が見つかりません（削除された可能性があります）。素材を選び直してください',
      asset_version_missing: '{where}の素材「{asset}」の版{version}がありません',
      asset_kind: '{where}に、種類の異なる素材「{asset}」が指定されています',
      asset_rights_unknown: '素材「{asset}」の権利が未確認です。公開してよいか確認してください',
      icon_svg_large:
        'サイトのアイコンに選んだ「{asset}」は、1MBを超えるSVGのため使えません。このまま公開すると、サイト名の頭文字がアイコンになります。PNGか、もっと小さいSVGを選んでください',
      icon_svg_parts:
        'サイトのアイコンに選んだ「{asset}」は、文字や画像、ほかのファイルを使っているSVGのため使えません。このまま公開すると、サイト名の頭文字がアイコンになります。PNGか、図形だけのSVGを選んでください',
      link_placeholder:
        '「{page}」の「{label}」のリンク先が、見本（{value}）のままです。実際のURL・メールアドレス・電話番号に変えてください',
      link_self:
        '「{page}」の「{label}」のリンク先が、同じページになっています。押しても同じページがもう一度開くだけです。別のリンク先を選んでください',
      seo_home_noindex:
        'トップページが「検索結果に出さない」設定です。サイト全体が検索に出にくくなります',
      seo_nav_noindex:
        '「{page}」はメニューにありますが「検索結果に出さない」設定です。意図した設定か確認してください',
      seo_title_long:
        '「{page}」のタイトルが長すぎます（{count}文字）。検索結果で途中までしか表示されません',
      seo_title_duplicate:
        '{count}ページのタイトルが同じです（{title}）。ページごとに内容が分かるタイトルにしてください',
      seo_description_duplicate:
        '{count}ページの説明文が同じです。ページごとの説明文を設定してください',
      seo_orphan_page:
        '「{page}」（{path}）はどのページからもリンクされていません。メニューかボタンからつないでください',
      seo_product_specs_missing:
        '製品ページ「{page}」に仕様の表がありません。仕様・用途など比較に使う情報を本文に載せてください',
      seo_service_scope_missing:
        'サービスページ「{page}」に提供内容・事例がありません。対象や提供範囲を本文に載せてください',
      fact_missing: '「{page}」が参照する事業情報（{key}）が登録されていません',
      fact_unverified:
        '「{page}」に未確認の事業情報「{fact}」が使われています。確認してから公開してください',
      fact_rejected: '「{page}」に却下の事業情報「{fact}」が使われています。本文から外してください',
      fact_mismatch:
        '「{page}」の「{row}」（{value}）が確認済みの事業情報（{fact}）と一致しません。同期案を確認してください',
      form_no_notification:
        '「{page}」のフォームの受信を知らせる先（通知メール・CRM連携）がありません。受信内容は「フォーム」の画面でだけ確認できます',
      form_notification_waiting:
        '「{page}」のフォームの通知先が、まだ受け取りを承諾していません。承諾されるまで、受信内容は「フォーム」の画面でだけ確認できます',
      form_document_missing:
        '「{page}」の資料請求フォームで送る資料がありません。申込は受け付けますが、資料は自動で送りません',
      form_email_missing:
        '「{page}」の資料請求フォームに必須のメールアドレスの項目がありません。資料を送る宛先がわかりません',
      extension_fallback_empty:
        '「{page}」の拡張のブロック「{block}」に、拡張が使えないときの代わりの表示がありません。拡張が止まると何も表示されません',
      extension_not_installed:
        '「{page}」の拡張のブロック「{block}」の拡張（{extension}）は、このサイトに導入されていません。代わりの表示になります',
      extension_inactive:
        '「{page}」の拡張のブロック「{block}」の拡張「{extension}」は、無効か停止されています。代わりの表示になります',
      extension_permission_missing:
        '「{page}」の拡張のブロック「{block}」を表示するには「公開ページにブロックを表示する」の権限が必要です。代わりの表示になります',
      extension_block_missing:
        '「{page}」の拡張のブロック「{block}」は、導入中の版の拡張「{extension}」にありません。代わりの表示になります',
      extension_block_settings: '「{page}」の拡張のブロック「{block}」の設定を確認してください',
    },
    /** 公開の失敗（コードごと。英語・韓国語の画面用） */
    pubError: {
      publish_forbidden: '依頼者がこのサイトを公開できなくなったため、公開しませんでした',
      revision_missing: '元の版が見つかりません',
      publish_check_failed: '公開前の確認で問題が見つかりました。修正してから公開してください',
      runtime_missing: '公開用の実行ファイルが配置されていません。運営者に連絡してください',
      publish_timeout: '公開ビルドが時間内に終わりませんでした。配信中の公開版は変わっていません',
      publish_build_failed: '公開ファイルの作成に失敗しました。配信中の公開版は変わっていません',
      aborted: '中断されました',
      approval_outdated:
        '承認の後に素材が差し替えられたため、公開しませんでした。もう一度承認を依頼してください',
      site_suspended: '運営者がこのサイトの公開を停止したため、公開しませんでした',
    },
    /** ドメインの確認・証明書の発行の問題（コードごと。英語・韓国語の画面用） */
    domainError: {
      dns_error: 'DNSの問い合わせに失敗しました。時間をおいてお試しください',
      txt_not_found:
        'TXTレコードが見つからないか、値が一致しません。案内の値をそのまま設定してください（反映には数分〜数時間かかることがあります）',
      points_to_private: 'ドメインが内部のアドレスを指しています',
      dns_not_resolving: 'ドメインの向き先（CNAME・A）がまだ見つかりません',
      https_wrong_target: 'HTTPSで届きましたが、このサイトではありませんでした',
      https_unreachable: 'HTTPSで表示できません（証明書の発行待ち、またはDNSの向き先の誤り）',
      cert_failed: '証明書を発行できませんでした',
      cert_api_denied: '証明書を発行するサービスに断られました。運営者に知らせました',
      cert_api_unreachable: '証明書を発行するサービスに接続できません',
      cert_api_error: '証明書を発行するサービスがエラーを返しました',
      cert_pending: '証明書の発行を待っています',
      cert_timeout:
        '証明書を確認できませんでした。DNSの向き先を見直してから、「もう一度確認」を押してください',
    },
    reviews: {
      title: '承認待ち',
      required: 'この組織では、承認を受けた版だけを公開できます。',
      optional: 'この組織では公開の承認は任意です（組織の設定で必須にできます）。',
      approver: '公開中の版との差分を確かめてから、承認または差し戻しをしてください。',
      viewer: '承認・差し戻しは承認者・管理者・所有者が行います。',
      colSite: 'サイト',
      colVersion: '版',
      colRequest: '依頼',
      colNote: '伝言',
      colAction: '操作',
      empty: '承認待ちはありません。',
      review: '確認する',
    },
    share: {
      title: '限定公開のプレビュー',
      bar: '限定公開のプレビュー（{label}、版{number}）',
      viewingAs: '{email}として閲覧中',
      viewingAsMember: 'メンバーとして閲覧中',
      ended: {
        title: 'このリンクは開けません',
        body: '期限が切れたか、共有が終わったか、URLが違います。リンクを送った人に、新しいリンクを依頼してください。',
      },
      gate: {
        unexpected: '予期しないエラーが発生しました',
        emailLead: '閲覧を許可されたメールアドレスを入力してください。確認コードをお送りします。',
        email: 'メールアドレス',
        sending: '送信中…',
        send: '確認コードを送る',
        sent: '{email}が閲覧を許可されている場合、確認コードを送りました（有効期限10分）。',
        code: '確認コード（6桁）',
        verifying: '確認中…',
        open: 'プレビューを開く',
        reenter: 'メールアドレスを入力し直す',
      },
    },
    preview: {
      title: '下書きのプレビュー',
      bar: '下書きのプレビュー（版{number}）',
      backToStudio: '制作スタジオへ戻る',
    },
  },
  en: {
    page: {
      title: 'Publish',
      lead: 'Check the draft, then publish it. If publishing fails or you cancel it, the live site stays as it is.',
    },
    version: 'Version {number}',
    number: 'Publish #{number}',
    listSeparator: ', ',
    notPublished: 'Not published yet',
    status: {
      title: 'Publishing status',
      state: 'Status',
      live: 'Live: publish #{number} (draft version {revision}) {when}',
      liveRestored:
        'Live: publish #{number} (restored from publish #{source}, draft version {revision}) {when}',
      publicUrl: 'Public URL',
      futureUrl: '{url} (opens once the site is published)',
      draft: 'Draft',
      draftSame: 'Version {draft}, the same as the live site.',
      badge: 'Published pages show “Made with voxigon”.',
      removeBadge: 'Remove the badge',
      draftAhead:
        'Version {draft}, with changes that are not live yet. Visitors will not see them until you publish.',
      badgeLabel: 'Badge',
      delivered: 'Publish #{number} is now live',
      stopped: 'Taken offline by the operator on {when}',
      stoppedUrl: '{url} (does not open while the site is offline)',
    },
    stopped: {
      lead: 'The operator has taken this site offline. Neither its pages nor shared drafts can be opened. You can still edit the site and export your data.',
      title: 'Why it is offline',
      next: 'Once the problem is fixed, or if you think we made a mistake, write to us on the {support} page. We will check the site and make it available again if everything is in order.',
    },
    restoreReview: {
      title: 'Approval to restore a previous version',
      pending:
        'Waiting for approval: restore publish #{target} (published {published}). Until it is approved, {live} stays live.',
      approved: 'Approved: restore publish #{target} (published {published}). Approved by {name}',
      live: 'publish #{number} ({when})',
      noLive: 'no published version',
      outdated:
        'The live version changed after this approval, so it can no longer be used. Check the current live version and request approval again.',
      selfRequested: 'You requested this restore. Ask another approver to approve it.',
      approve: 'Approve restore',
      execute: 'Run the approved restore',
      requestAgain: 'Request again',
      requestedNotice:
        'Requested approval to restore publish #{number}. The current version stays live until it is approved',
      approvedNotice: 'Approved the restore of publish #{number}',
      rejectedNotice: 'Sent the restore request back',
      history: 'Restore approval history ({count})',
      historyList: 'Restore approval history',
      historyItem: 'Restore publish #{target} (live at the time: {live})',
    },
    review: {
      title: 'Approval',
      required: 'This organization requires approval before publishing.',
      optional: 'Someone else can check the draft before you publish it.',
      status: {
        pending: 'Pending approval',
        approved: 'Approved',
        rejected: 'Changes requested',
        withdrawn: 'Withdrawn',
        superseded: 'Invalid (changed after approval)',
      },
      none: 'No approval request',
      ask: 'Ask for approval',
      requested: 'Requested by {name} ({when})',
      decidedApproved: 'Approved by {name} ({when})',
      decided: 'Reviewed by {name} ({when})',
      requestNote: 'Request: {note}',
      rejectReason: 'Requested changes: {note}',
      comment: 'Comment: {note}',
      selfRequested: 'You cannot approve a version you requested. Ask another approver.',
      ineligible:
        'You cannot approve this version because the changes since the live version include your own work (edits, applied suggestions or replaced assets). Ask an approver who was not involved in these changes.',
      contributors:
        'People involved in the changes since the live version (cannot approve): {names}',
      unknownProvenance:
        'This version still contains {count} change(s) whose author cannot be confirmed from the records (for example, by someone who has left). Because no one can confirm that the approver is independent of the author, nobody can approve it.',
      unknownRevision: 'version {number} “{summary}”',
      unknownAsset: 'asset “{name}”, version {version}',
      unknownRecovery:
        'To fix this, someone with edit rights should edit the affected items again or set them back to the live content (replace the asset again for assets). Once the change is recorded, request approval again. The person who re-edited cannot approve this version.',
      outdated:
        '{count} asset(s) used by this version (images or 3D models) were replaced after approval, so this approval cannot be used to publish. Request approval again so the replaced assets are reviewed.',
      outdatedLive:
        'The live version changed after this approval (another publish or a restore). The approval covered the changes against the previous live version, so it cannot be used. Request approval again for the changes against the current live version.',
      outdatedNoBaseline:
        'This approval does not record which live version it was compared with (an older approval). It cannot be used to publish; request approval again.',
      noteLabel: 'Message to the approver (optional)',
      notePlaceholder: 'What changed and what to check',
      request: 'Request approval for this version',
      requestedNotice: 'Requested approval for version {number}',
      diffHint:
        'You can compare this with the published version in Version history in the studio. Once approved, a publisher can publish this version.',
      decisionLabel: 'Comment (required to request changes)',
      approve: 'Approve',
      approvedNotice: 'Approved version {number}',
      reject: 'Request changes',
      rejectedNotice: 'Requested changes on version {number}',
      withdraw: 'Withdraw request',
      withdrawnNotice: 'Withdrew the approval request',
      history: 'Approval history ({count})',
      historyList: 'Approval history',
      quoted: '“{note}”',
    },
    run: {
      title: 'Publish',
      target: 'Publishes draft version {number}.',
      noIssues: 'The checks before publishing found no problems.',
      errorsTitle: 'Fix these before you publish',
      errorsList: 'Pre-publish checks (must fix)',
      warningsTitle: 'Please check (you can publish anyway)',
      warningsList: 'Pre-publish checks (warnings)',
      queued:
        'Preparing publish #{number}. The live site will switch over when the build finishes.',
      building:
        'Building publish #{number}. The live site will switch over when the build finishes.',
      retrying: ' (retrying: {reason})',
      cancel: 'Cancel',
      cancelledNotice: 'Canceled publish #{number}. The live version is unchanged.',
      submit: 'Publish',
      noPermission:
        'You do not have permission to publish. Ask a publisher, an admin or the owner.',
      awaitingApproval:
        'This version is waiting for approval. You can publish it once it is approved.',
      needsApproval: 'This version has not been approved. Ask for approval first.',
      approvalOutdated: 'An asset was replaced after the approval. Ask for approval again.',
      approvalOutdatedLive: 'The live version changed after the approval. Ask for approval again.',
      approvalOutdatedNoBaseline:
        'This is an older kind of approval and cannot be used. Ask for approval again.',
      failed: 'Publish #{number} failed: {reason}',
    },
    seo: {
      summary: 'What search engines will read ({count, plural, one {# page} other {# pages}})',
      lead: 'Publishing creates titles, descriptions, canonical URLs, structured data and the sitemap from the content of the pages. Pages that are kept out of search results are left out of the sitemap.',
      colTitle: 'Title and description',
      colSearch: 'Search',
      colTypes: 'Structured data',
      noDescription: '(No description)',
      source: {
        seo: 'Set manually',
        page: 'Page description',
        generated: 'Generated from content',
        none: 'None',
      },
      indexable: 'Indexed',
      noindex: 'Not indexed',
    },
    history: {
      title: 'Publish history',
      rollback: 'Roll back to the previous version',
      restoreTitle: 'Go back to publish #{number}?',
      restoreText: 'The live site changes right away. The draft stays as it is.',
      restoreAction: 'Go back',
      restoredNotice: 'Restored the content of publish #{number}',
      checks: 'Checks of the published pages (warnings)',
      list: 'Published versions',
      colVersion: 'Version',
      colStatus: 'Status',
      colPeople: 'People',
      colDate: 'Date',
      colActions: 'Actions',
      showAll: 'Show all {count}',
      status: {
        queued: 'Queued',
        building: 'Building',
        succeeded: 'Completed',
        failed: 'Failed',
        cancelled: 'Canceled',
      },
      live: 'Live',
      restoredFrom: 'Restored publish #{number}',
      pages: '{count, plural, one {# page} other {# pages}}',
      approval: 'Approved by {approver} (requested by {requester})',
      publishedBy: 'Published by {name}',
      restore: 'Restore this version',
      requestRestore: 'Request approval to restore',
      requestTitle: 'Ask for approval to go back to publish #{number}?',
      requestText: 'The current version stays live until the request is approved.',
      requestAction: 'Ask for approval',
    },
    domains: {
      simulated:
        'Certificates in this environment are simulated (no real HTTPS certificate is issued).',
      subdomainChanged: 'Subdomain updated',
      subdomain: 'Subdomain',
      subdomainHelp: 'The address that voxigon provides.',
      subdomainNote: 'After a change, the previous address no longer works.',
      change: 'Change',
      custom: 'Custom domains',
      customHelp: 'Publish under a domain you own.',
      none: 'No custom domains.',
      list: 'Custom domains',
      status: {
        pending: 'Awaiting ownership verification',
        verified: 'Awaiting certificate',
        failed: 'Certificate not issued',
        active: 'Live (HTTPS)',
      },
      primary: 'Primary domain',
      simulatedCert: 'Simulated certificate',
      dnsHint: 'Add these records to the DNS of the domain, then click “Verify ownership”.',
      certHint:
        'Ownership is verified. Once the target record has taken effect, the certificate is issued and the site goes live under this domain.',
      certFailedHint:
        'Ownership is verified, but the certificate could not be issued, so the site is not live under this domain yet. Make sure these records are correct, then click “Check again”.',
      colType: 'Type',
      colName: 'Name',
      colValue: 'Value',
      txt: 'Ownership',
      cname: 'Target',
      apex: 'For a root domain',
      notVerified: 'Could not verify ownership. DNS changes can take a while to arrive.',
      verifiedNotice: 'Ownership verified. The certificate is being issued.',
      verify: 'Verify ownership',
      recheck: 'Check again',
      recheckNotice: 'Checking now. It can take a few minutes until there is a result.',
      unsetPrimary: 'Unset as primary',
      setPrimary: 'Make primary',
      moveTarget: 'Site to move {host} to',
      moveTargetPlaceholder: 'Choose a site',
      moveTitle: 'Move {host} to another site',
      moveText: 'Visitors to this domain will see the site you choose.',
      movedNotice: 'Moved {host} to “{site}”',
      movedNoticePrimary: 'Moved {host} to “{site}”. The primary domain is now {primary}.',
      move: 'Move',
      removeTitle: 'Remove {host}?',
      removeText: 'The site can no longer be opened under this domain, starting right away.',
      removedNotice: 'Removed {host}',
      removedNoticePrimary: 'Removed {host}. The primary domain is now {primary}.',
      successor: 'The primary domain changes to {host}.',
      remove: 'Remove',
      addedNotice: 'Domain added. Next, add the records above to its DNS.',
      addLabel: 'Domain to add',
      addPlaceholder: 'e.g. www.example.com',
      add: 'Add domain',
    },
    shares: {
      region: 'Private sharing',
      title: 'Share the draft privately',
      lead: 'Shows the unpublished draft only to the email addresses you allow. Viewers enter a code that is sent to them by email.',
      createdTitle: 'Share link created',
      createdText:
        'Nobody has received the link yet. Copy it and send it to the people you want to show the draft to.',
      name: 'Share name',
      namePlaceholder: 'e.g. Review for Client A',
      expiry: 'Expires in',
      days: '{count, plural, one {# day} other {# days}}',
      emails: 'Allowed email addresses (one per line or comma-separated)',
      pin: 'Lock to the current draft version',
      pinNote: 'Without this, viewers also see what you edit later.',
      create: 'Create share link',
      createAction: 'Create link',
      list: 'Private shares',
      status: {
        active: 'Active',
        revoked: 'Revoked',
        expired: 'Expired',
        stopped: 'Stopped',
      },
      latestDraft: 'Latest draft',
      until: 'until {when}',
      copy: 'Copy link',
      revokeTitle: 'Revoke the share “{name}”?',
      revokeText: 'The link stops working right away, also for people who already have it.',
      revokeAction: 'Revoke share',
      revokedNotice: 'Share revoked',
      revoke: 'Revoke',
    },
    placeOnPage: 'Page “{page}”, {place}',
    translation: {
      lang: { ja: 'Japanese', en: 'English', ko: 'Korean' },
      translation_missing:
        'The {lang} version has {count, plural, one {# untranslated item} other {# untranslated items}}. Translate what is missing or stop publishing the {lang} version.',
      translation_unapproved:
        'The {lang} version has {count, plural, one {# translation} other {# translations}} that nobody has reviewed. Review every translation before publishing.',
      translation_stale:
        '{count, plural, one {# item} other {# items}} of the {lang} version changed in the original after translation. Review and approve again, or stop publishing the {lang} version.',
      translation_figure_missing:
        'The {lang} translation of “{text}” is missing “{detail}” from the original.',
      translation_figure_added:
        'The {lang} translation of “{text}” contains “{detail}”, which is not in the original.',
      translation_glossary_keep:
        'The {lang} translation of “{text}” does not keep the term “{detail}” in its original form.',
      translation_glossary_fixed:
        'The {lang} translation of “{text}” does not use the agreed term ({detail}).',
    },
    check: {
      document_invalid: 'The site data contains an error. Check your recent changes in the studio.',
      asset_missing:
        '{where}: the asset cannot be found (it may have been deleted). Choose it again.',
      asset_version_missing: '{where}: version {version} of the asset “{asset}” no longer exists.',
      asset_kind: '{where}: the asset “{asset}” is of the wrong type for this place.',
      asset_rights_unknown:
        'The usage rights of the asset “{asset}” have not been confirmed. Check that it can be published.',
      icon_svg_large:
        'Site icon: “{asset}” cannot be used because the SVG is larger than 1 MB. If you publish now, the icon will be the first letter of the site name. Choose a PNG or a smaller SVG.',
      icon_svg_parts:
        'Site icon: “{asset}” cannot be used because the SVG contains text, images or references to other files. If you publish now, the icon will be the first letter of the site name. Choose a PNG or an SVG made only of shapes.',
      link_placeholder:
        '“{label}” on page “{page}” still leads to a sample ({value}). Replace it with your real URL, email address or phone number.',
      link_self:
        '“{label}” on page “{page}” links to that same page. Pressing it only opens the page again. Choose where it should lead instead.',
      seo_home_noindex:
        'The home page is set to “Keep out of search results”. The whole site will be harder to find in search.',
      seo_nav_noindex:
        'Page “{page}” is in the menu but set to “Keep out of search results”. Check that this is intended.',
      seo_title_long:
        'The title of page “{page}” is too long ({count} characters) and will be cut off in search results.',
      seo_title_duplicate:
        '{count} pages have the same title ({title}). Give each page a title that describes its content.',
      seo_description_duplicate:
        '{count} pages have the same description. Set a description for each page.',
      seo_orphan_page:
        'Page “{page}” ({path}) is not linked from any other page. Link to it from the menu or a button.',
      seo_product_specs_missing:
        'Product page “{page}” has no specs table. Add the specs, uses and other details people compare.',
      seo_service_scope_missing:
        'Service page “{page}” has no offerings or case studies. Describe who it is for and what is included.',
      fact_missing: 'Page “{page}” refers to business info that has not been registered ({key}).',
      fact_unverified:
        'Page “{page}” uses the business info “{fact}”, which has not been verified. Verify it before publishing.',
      fact_rejected:
        'Page “{page}” uses the business info “{fact}”, which was rejected. Remove it from the content.',
      fact_mismatch:
        '“{row}” on page “{page}” ({value}) does not match the verified business info ({fact}). Review the suggested update.',
      form_no_notification:
        'The form on page “{page}” has no notification destination (email or CRM). Messages can only be viewed under Forms.',
      form_notification_waiting:
        'The recipients of notifications for the form on page “{page}” have not agreed to receive them yet. Until then, messages can only be viewed under Forms.',
      form_document_missing:
        'The document request form on page “{page}” has no document to send. Requests are accepted, but nothing is sent automatically.',
      form_email_missing:
        'The document request form on page “{page}” has no required email field, so there is no address to send the document to.',
      extension_fallback_empty:
        'The extension block “{block}” on page “{page}” has no fallback content. Nothing will be shown if the extension stops working.',
      extension_not_installed:
        'The extension block “{block}” on page “{page}” uses an extension that is not installed on this site ({extension}). Its fallback content will be shown.',
      extension_inactive:
        'The extension block “{block}” on page “{page}” uses “{extension}”, which is disabled or suspended. Its fallback content will be shown.',
      extension_permission_missing:
        'The extension block “{block}” on page “{page}” needs the “Show blocks on published pages” permission. Its fallback content will be shown.',
      extension_block_missing:
        'The extension block “{block}” on page “{page}” is not in the installed version of “{extension}”. Its fallback content will be shown.',
      extension_block_settings:
        'Check the settings of the extension block “{block}” on page “{page}”.',
    },
    pubError: {
      publish_forbidden: 'Not published because the requester can no longer publish this site.',
      revision_missing: 'The source version could not be found.',
      publish_check_failed: 'Pre-publish checks found problems. Fix them, then publish again.',
      runtime_missing: 'The publishing runtime is not installed. Contact the service operator.',
      publish_timeout: 'The publish build did not finish in time. The live version is unchanged.',
      publish_build_failed: 'Building the published files failed. The live version is unchanged.',
      aborted: 'Publishing was interrupted.',
      approval_outdated:
        'Not published because an asset was replaced after approval. Request approval again.',
      site_suspended: 'Not published because the operator has taken this site offline.',
    },
    domainError: {
      dns_error: 'The DNS lookup failed. Please try again later.',
      txt_not_found:
        'The TXT record was not found or its value does not match. Set the value exactly as shown (changes can take minutes to hours to take effect).',
      points_to_private: 'The domain points to an internal address.',
      dns_not_resolving: 'The domain’s DNS target (CNAME or A) cannot be found yet.',
      https_wrong_target: 'The domain responded over HTTPS, but not with this site.',
      https_unreachable:
        'The site cannot be reached over HTTPS (the certificate may still be pending, or the DNS target may be wrong).',
      cert_failed: 'The certificate could not be issued.',
      cert_api_denied: 'The certificate service refused the request. We have been notified.',
      cert_api_unreachable: 'Cannot connect to the certificate service.',
      cert_api_error: 'The certificate service returned an error.',
      cert_pending: 'Waiting for the certificate to be issued.',
      cert_timeout:
        'The certificate could not be confirmed. Check the DNS target, then click “Check again”.',
    },
    reviews: {
      title: 'Pending approvals',
      required: 'In this organization, only approved versions can be published. ',
      optional:
        'Approval is optional in this organization (you can make it required in organization settings). ',
      approver: 'Compare each one with the published version, then approve it or send it back.',
      viewer: 'Approvers, admins and owners approve or request changes.',
      colSite: 'Site',
      colVersion: 'Version',
      colRequest: 'Requested by',
      colNote: 'Message',
      colAction: 'Action',
      empty: 'No approvals are pending.',
      review: 'Review',
    },
    share: {
      title: 'Private preview',
      bar: 'Private preview ({label}, version {number})',
      viewingAs: 'Viewing as {email}',
      viewingAsMember: 'Viewing as a member',
      ended: {
        title: 'This link does not work',
        body: 'It has expired, sharing was stopped, or the address is wrong. Ask the person who sent it for a new link.',
      },
      gate: {
        unexpected: 'An unexpected error occurred',
        emailLead:
          'Enter the email address that was given access. We will send you a verification code.',
        email: 'Email address',
        sending: 'Sending…',
        send: 'Send code',
        sent: 'If {email} has access, we sent a verification code (valid for 10 minutes).',
        code: 'Verification code (6 digits)',
        verifying: 'Verifying…',
        open: 'Open preview',
        reenter: 'Use a different email address',
      },
    },
    preview: {
      title: 'Draft preview',
      bar: 'Draft preview (version {number})',
      backToStudio: 'Back to studio',
    },
  },
  ko: {
    page: {
      title: '공개',
      lead: '초안을 확인한 뒤 공개합니다. 공개가 실패하거나 도중에 중지해도 지금 공개 중인 내용은 그대로입니다.',
    },
    version: '버전 {number}',
    number: '공개 #{number}',
    listSeparator: ', ',
    notPublished: '아직 공개하지 않았습니다',
    status: {
      title: '공개 상태',
      state: '상태',
      live: '공개 중: 공개 #{number}(초안 버전 {revision}) {when}',
      liveRestored: '공개 중: 공개 #{number}(공개 #{source} 복원, 초안 버전 {revision}) {when}',
      publicUrl: '공개 URL',
      futureUrl: '{url}(공개하면 열 수 있습니다)',
      draft: '초안',
      draftSame: '버전 {draft}. 공개 중인 내용과 같습니다.',
      badge: '공개 페이지에 “Made with voxigon”이 표시됩니다.',
      removeBadge: '표시 없애기',
      draftAhead:
        '버전 {draft}. 아직 공개하지 않은 변경이 있습니다. 공개하기 전까지는 공개 페이지에 반영되지 않습니다.',
      badgeLabel: '배지',
      delivered: '공개 #{number}을(를) 배포했습니다',
      stopped: '운영자가 {when}에 중지했습니다',
      stoppedUrl: '{url}(중지된 동안에는 열 수 없습니다)',
    },
    stopped: {
      lead: '운영자가 이 사이트의 공개를 중지했습니다. 페이지도, 공유한 초안도 열 수 없습니다. 편집과 데이터 내보내기는 그대로 할 수 있습니다.',
      title: '중지 사유',
      next: '문제를 고쳤거나 착오라고 생각되면 {support} 화면에서 알려 주세요. 확인한 뒤 문제가 없으면 공개 중지를 해제합니다.',
    },
    restoreReview: {
      title: '이전 공개 버전으로 되돌리는 승인',
      pending:
        '승인 대기: 공개 #{target}({published} 공개)(으)로 되돌립니다. 승인될 때까지 {live}을(를) 계속 제공합니다.',
      approved: '승인됨: 공개 #{target}({published} 공개)(으)로 되돌립니다. 승인: {name}',
      live: '공개 #{number}({when})',
      noLive: '공개 버전(없음)',
      outdated:
        '승인 후 공개 중인 버전이 바뀌어 이 승인으로는 되돌릴 수 없습니다. 현재 공개 버전을 확인하고 다시 요청하세요.',
      selfRequested: '내가 요청한 복원입니다. 다른 승인자에게 승인을 받으세요.',
      approve: '복원 승인',
      execute: '승인된 복원 실행',
      requestAgain: '다시 요청',
      requestedNotice:
        '공개 #{number}(으)로 되돌리는 승인을 요청했습니다. 승인될 때까지 현재 공개 버전을 제공합니다',
      approvedNotice: '공개 #{number}(으)로 되돌리는 복원을 승인했습니다',
      rejectedNotice: '복원 요청을 반려했습니다',
      history: '복원 승인 기록({count}건)',
      historyList: '복원 승인 기록',
      historyItem: '공개 #{target}(으)로 되돌리기(당시 공개 버전: {live})',
    },
    review: {
      title: '승인',
      required: '이 조직에서는 공개하기 전에 승인이 필요합니다.',
      optional: '공개하기 전에 다른 사람에게 확인을 받을 수 있습니다.',
      status: {
        pending: '승인 대기',
        approved: '승인됨',
        rejected: '반려됨',
        withdrawn: '철회됨',
        superseded: '무효(승인 후 변경됨)',
      },
      none: '승인 요청 없음',
      ask: '승인 요청하기',
      requested: '요청: {name}({when})',
      decidedApproved: '승인: {name}({when})',
      decided: '결정: {name}({when})',
      requestNote: '요청 내용: {note}',
      rejectReason: '반려 사유: {note}',
      comment: '코멘트: {note}',
      selfRequested: '내가 요청한 버전은 승인할 수 없습니다. 다른 승인자에게 요청하세요.',
      ineligible:
        '이 버전의 공개 차이(공개 중인 버전과의 차이)에 내 변경(편집·제안 적용·소재 교체)이 포함되어 있어 승인할 수 없습니다. 이 변경에 관여하지 않은 승인자에게 요청하세요.',
      contributors: '공개 중인 버전과의 차이에 관여한 사람(승인 불가): {names}',
      unknownProvenance:
        '이 버전에는 누가 변경했는지 기록으로 확인할 수 없는 변경이 {count}건 남아 있습니다(탈퇴한 사람의 변경 등). 변경한 사람과 승인하는 사람이 다른지 확인할 수 없어 누구도 승인할 수 없습니다.',
      unknownRevision: '버전 {number} “{summary}”',
      unknownAsset: '소재 “{name}”의 버전 {version}',
      unknownRecovery:
        '해결 방법: 편집 권한이 있는 사람이 해당 항목을 다시 편집하거나 공개 중인 내용으로 되돌리세요(소재는 다시 교체하세요). 기록이 남으면 다시 승인을 요청할 수 있습니다. 다시 편집한 사람은 이 버전을 승인할 수 없습니다.',
      outdated:
        '승인 후 이 버전에서 사용하는 소재(이미지·3D 모델)가 교체되었습니다({count}건). 이 승인으로는 공개할 수 없습니다. 교체한 소재를 확인받도록 다시 승인을 요청하세요.',
      outdatedLive:
        '승인 후 공개 중인 버전이 바뀌었습니다(다른 공개·이전 버전 복원). 이 승인은 이전 공개 버전과의 차이에 대한 것이므로 공개할 수 없습니다. 현재 공개 버전과의 차이로 다시 승인을 요청하세요.',
      outdatedNoBaseline:
        '이 승인에는 차이의 기준이 된 공개 버전의 기록이 없습니다(이전 형식의 승인). 이 승인으로는 공개할 수 없으니 다시 승인을 요청하세요.',
      noteLabel: '승인자에게 남길 메시지(선택)',
      notePlaceholder: '변경한 내용, 확인이 필요한 점',
      request: '이 버전의 승인 요청',
      requestedNotice: '버전 {number}의 승인을 요청했습니다',
      diffHint:
        '공개 중인 버전과의 차이는 제작 스튜디오의 “버전 기록”에서 확인할 수 있습니다. 승인하면 공개 담당자가 이 버전을 공개할 수 있습니다.',
      decisionLabel: '코멘트(반려 시 필수)',
      approve: '승인',
      approvedNotice: '버전 {number}을(를) 승인했습니다',
      reject: '반려',
      rejectedNotice: '버전 {number}을(를) 반려했습니다',
      withdraw: '요청 철회',
      withdrawnNotice: '승인 요청을 철회했습니다',
      history: '승인 기록({count}건)',
      historyList: '승인 기록',
      quoted: '“{note}”',
    },
    run: {
      title: '공개하기',
      target: '초안 버전 {number}을(를) 공개합니다.',
      noIssues: '공개 전 확인에서 문제가 발견되지 않았습니다.',
      errorsTitle: '공개하기 전에 고쳐 주세요',
      errorsList: '공개 전 확인(수정 필요)',
      warningsTitle: '확인해 주세요(그대로 공개할 수도 있습니다)',
      warningsList: '공개 전 확인(주의)',
      queued: '공개 #{number}을(를) 준비하고 있습니다. 생성이 끝나면 공개 페이지가 전환됩니다.',
      building: '공개 #{number}을(를) 생성하고 있습니다. 생성이 끝나면 공개 페이지가 전환됩니다.',
      retrying: '(다시 시도하는 중: {reason})',
      cancel: '중지',
      cancelledNotice: '공개 #{number}을(를) 중지했습니다. 현재 공개 중인 버전은 바뀌지 않습니다',
      submit: '공개하기',
      noPermission: '공개할 권한이 없습니다. 공개 담당자·관리자·소유자에게 요청하세요.',
      awaitingApproval: '이 버전은 승인 대기 중입니다. 승인되면 공개할 수 있습니다.',
      needsApproval: '이 버전은 승인되지 않았습니다. 승인을 요청하세요.',
      approvalOutdated: '승인 후 소재가 교체되었습니다. 다시 승인을 요청하세요.',
      approvalOutdatedLive: '승인 후 공개 중인 버전이 바뀌었습니다. 다시 승인을 요청하세요.',
      approvalOutdatedNoBaseline:
        '이전 형식의 승인이라 공개할 수 없습니다. 다시 승인을 요청하세요.',
      failed: '공개 #{number}이(가) 실패했습니다: {reason}',
    },
    seo: {
      summary: '검색 엔진에 전달되는 정보({count}페이지)',
      lead: '공개하면 제목, 설명, 정규 URL, 구조화 데이터, 사이트맵을 페이지 내용으로 만듭니다. “검색 결과에 표시하지 않기”로 설정한 페이지는 사이트맵에 넣지 않습니다.',
      colTitle: '제목·설명',
      colSearch: '검색',
      colTypes: '구조화 데이터',
      noDescription: '(설명 없음)',
      source: {
        seo: '직접 설정',
        page: '페이지 설명',
        generated: '본문에서 자동 생성',
        none: '없음',
      },
      indexable: '표시',
      noindex: '표시 안 함',
    },
    history: {
      title: '공개 기록',
      rollback: '이전 공개 버전으로 되돌리기',
      restoreTitle: '공개 #{number}의 내용으로 되돌릴까요?',
      restoreText: '공개 페이지가 바로 바뀝니다. 초안은 그대로입니다.',
      restoreAction: '되돌리기',
      restoredNotice: '공개 #{number}의 내용으로 되돌렸습니다',
      checks: '공개 중인 페이지 확인(주의)',
      list: '공개 버전 목록',
      colVersion: '공개',
      colStatus: '상태',
      colPeople: '담당자',
      colDate: '일시',
      colActions: '작업',
      showAll: '{count}건 모두 보기',
      status: {
        queued: '대기 중',
        building: '생성 중',
        succeeded: '완료',
        failed: '실패',
        cancelled: '중지됨',
      },
      live: '공개 중',
      restoredFrom: '공개 #{number} 복원',
      pages: '{count}페이지',
      approval: '승인: {approver}(요청: {requester})',
      publishedBy: '공개: {name}',
      restore: '이 버전으로 되돌리기',
      requestRestore: '이 버전으로 되돌리는 승인 요청',
      requestTitle: '공개 #{number}(으)로 되돌리는 승인을 요청할까요?',
      requestText: '승인될 때까지 지금의 공개 버전을 계속 제공합니다.',
      requestAction: '승인 요청',
    },
    domains: {
      simulated: '이 환경의 인증서는 모의 인증서입니다(실제 HTTPS 인증서는 발급되지 않습니다).',
      subdomainChanged: '서브도메인을 변경했습니다',
      subdomain: '서브도메인',
      subdomainHelp: 'voxigon이 제공하는 주소입니다.',
      subdomainNote: '변경하면 이전 주소로는 열 수 없습니다.',
      change: '변경',
      custom: '커스텀 도메인',
      customHelp: '보유한 도메인으로 공개합니다.',
      none: '커스텀 도메인이 없습니다.',
      list: '커스텀 도메인 목록',
      status: {
        pending: '소유권 확인 대기',
        verified: '인증서 발급 대기',
        failed: '인증서 발급 실패',
        active: '서비스 중(HTTPS)',
      },
      primary: '기본 도메인',
      simulatedCert: '모의 인증서',
      dnsHint: '도메인의 DNS에 다음 레코드를 설정한 뒤 “소유권 확인”을 누르세요.',
      certHint:
        '소유권은 확인되었습니다. 연결 대상 레코드가 반영되면 인증서를 발급하고 이 도메인으로 공개합니다.',
      certFailedHint:
        '소유권은 확인되었지만 인증서를 발급하지 못해 아직 이 도메인으로 공개되지 않았습니다. 다음 레코드가 올바른지 확인한 뒤 “다시 확인”을 누르세요.',
      colType: '유형',
      colName: '이름',
      colValue: '값',
      txt: '소유권 확인',
      cname: '연결 대상',
      apex: '루트 도메인용',
      notVerified: '소유권을 확인하지 못했습니다. DNS 설정이 반영되기까지 시간이 걸릴 수 있습니다.',
      verifiedNotice: '소유권을 확인했습니다. 인증서를 발급하고 있습니다.',
      verify: '소유권 확인',
      recheck: '다시 확인',
      recheckNotice: '다시 확인하고 있습니다. 결과가 나오기까지 몇 분 걸릴 수 있습니다.',
      unsetPrimary: '기본 도메인 해제',
      setPrimary: '기본 도메인으로 지정',
      moveTarget: '{host} 도메인을 옮길 사이트',
      moveTargetPlaceholder: '사이트 선택',
      moveTitle: '{host} 도메인을 다른 사이트로 옮기기',
      moveText: '이 도메인을 연 사람에게는 옮긴 사이트가 표시됩니다.',
      movedNotice: '{host} 도메인을 “{site}” 사이트로 옮겼습니다',
      movedNoticePrimary:
        '{host} 도메인을 “{site}” 사이트로 옮겼습니다. 기본 도메인이 {primary}(으)로 바뀌었습니다.',
      move: '옮기기',
      removeTitle: '{host} 도메인을 제거할까요?',
      removeText: '이 도메인으로는 바로 사이트를 열 수 없게 됩니다.',
      removedNotice: '{host} 도메인을 제거했습니다',
      removedNoticePrimary:
        '{host} 도메인을 제거했습니다. 기본 도메인이 {primary}(으)로 바뀌었습니다.',
      successor: '기본 도메인이 {host}(으)로 바뀝니다.',
      remove: '제거',
      addedNotice: '도메인을 추가했습니다. 이제 위의 레코드를 DNS에 설정하세요.',
      addLabel: '추가할 도메인',
      addPlaceholder: '예: www.example.co.kr',
      add: '도메인 추가',
    },
    shares: {
      region: '제한 공유',
      title: '초안 제한 공유',
      lead: '공개 전 초안을 허용한 이메일 주소의 사용자에게만 보여 줍니다. 보는 사람은 이메일로 받은 확인 코드를 입력합니다.',
      createdTitle: '공유 링크를 만들었습니다',
      createdText:
        '링크는 아직 아무에게도 전송되지 않았습니다. 복사해서 보여 줄 사람에게 보내세요.',
      name: '공유 이름',
      namePlaceholder: '예: A사 검토용',
      expiry: '유효 기간',
      days: '{count}일',
      emails: '열람을 허용할 이메일 주소(줄바꿈·쉼표로 구분)',
      pin: '현재 초안 버전으로 고정',
      pinNote: '해제하면 공유한 뒤에 편집한 내용도 보입니다.',
      create: '공유 링크 만들기',
      createAction: '만들기',
      list: '제한 공유 목록',
      status: {
        active: '유효',
        revoked: '취소됨',
        expired: '만료됨',
        stopped: '중지됨',
      },
      latestDraft: '최신 초안',
      until: '{when}까지',
      copy: '링크 복사',
      revokeTitle: '“{name}” 공유를 취소할까요?',
      revokeText: '이미 보낸 링크도 바로 열 수 없게 됩니다.',
      revokeAction: '공유 취소하기',
      revokedNotice: '공유를 취소했습니다',
      revoke: '공유 취소',
    },
    placeOnPage: '“{page}” 페이지의 {place}',
    translation: {
      lang: { ja: '일본어', en: '영어', ko: '한국어' },
      translation_missing:
        '{lang}판에 번역되지 않은 항목이 {count}개 있습니다. 번역하거나 {lang}판을 공개 대상에서 빼 주세요.',
      translation_unapproved:
        '{lang}판에 확인하지 않은 번역이 {count}개 있습니다. 담당자가 확인한 뒤 공개해 주세요.',
      translation_stale:
        '{lang}판에 번역 후 원문이 바뀐 항목이 {count}개 있습니다. 번역을 다시 확인해 승인하거나 {lang}판을 공개 대상에서 빼 주세요.',
      translation_figure_missing: '“{text}”의 {lang} 번역에 원문의 “{detail}”이(가) 없습니다.',
      translation_figure_added: '“{text}”의 {lang} 번역에 원문에 없는 “{detail}”이(가) 있습니다.',
      translation_glossary_keep:
        '“{text}”의 {lang} 번역에 원문 그대로 두어야 하는 용어 “{detail}”이(가) 없습니다.',
      translation_glossary_fixed:
        '“{text}”의 {lang} 번역이 정해진 번역어({detail})를 따르지 않습니다.',
    },
    check: {
      document_invalid:
        '사이트 데이터에 오류가 있습니다. 제작 스튜디오에서 최근 변경 사항을 확인하세요.',
      asset_missing:
        '{where}: 소재를 찾을 수 없습니다(삭제되었을 수 있습니다). 소재를 다시 선택하세요.',
      asset_version_missing: '{where}: 소재 “{asset}”의 버전 {version}이(가) 없습니다.',
      asset_kind: '{where}: 소재 “{asset}”의 종류가 이 위치에 맞지 않습니다.',
      asset_rights_unknown:
        '소재 “{asset}”의 권리가 확인되지 않았습니다. 공개해도 되는지 확인하세요.',
      icon_svg_large:
        '사이트 아이콘으로 선택한 “{asset}”은(는) 1MB를 넘는 SVG여서 사용할 수 없습니다. 지금 공개하면 사이트 이름의 첫 글자가 아이콘이 됩니다. PNG나 더 작은 SVG를 선택하세요.',
      icon_svg_parts:
        '사이트 아이콘으로 선택한 “{asset}”은(는) 글자나 이미지, 다른 파일을 사용하는 SVG여서 사용할 수 없습니다. 지금 공개하면 사이트 이름의 첫 글자가 아이콘이 됩니다. PNG나 도형만으로 된 SVG를 선택하세요.',
      link_placeholder:
        '“{page}” 페이지의 “{label}”이(가) 아직 예시({value})로 연결됩니다. 실제 URL, 이메일 주소, 전화번호로 바꾸세요.',
      link_self:
        '“{page}” 페이지의 “{label}”이(가) 같은 페이지로 연결됩니다. 눌러도 같은 페이지가 다시 열릴 뿐입니다. 다른 링크 대상을 선택하세요.',
      seo_home_noindex:
        '홈 페이지가 “검색 결과에 표시하지 않기”로 설정되어 있습니다. 사이트 전체가 검색에 잘 나오지 않게 됩니다.',
      seo_nav_noindex:
        '“{page}” 페이지는 메뉴에 있지만 “검색 결과에 표시하지 않기”로 설정되어 있습니다. 의도한 설정인지 확인하세요.',
      seo_title_long:
        '“{page}” 페이지의 제목이 너무 깁니다({count}자). 검색 결과에서 일부만 표시됩니다.',
      seo_title_duplicate:
        '{count}개 페이지의 제목이 같습니다({title}). 페이지마다 내용을 알 수 있는 제목을 지정하세요.',
      seo_description_duplicate:
        '{count}개 페이지의 설명이 같습니다. 페이지마다 설명을 설정하세요.',
      seo_orphan_page:
        '“{page}” 페이지({path})는 어느 페이지에서도 링크되어 있지 않습니다. 메뉴나 버튼에서 연결하세요.',
      seo_product_specs_missing:
        '제품 페이지 “{page}”에 사양 표가 없습니다. 사양, 용도 등 비교에 쓰이는 정보를 본문에 넣으세요.',
      seo_service_scope_missing:
        '서비스 페이지 “{page}”에 제공 내용이나 사례가 없습니다. 대상과 제공 범위를 본문에 넣으세요.',
      fact_missing: '“{page}” 페이지가 참조하는 사업 정보({key})가 등록되어 있지 않습니다.',
      fact_unverified:
        '“{page}” 페이지에 확인되지 않은 사업 정보 “{fact}”이(가) 사용되었습니다. 확인한 뒤 공개하세요.',
      fact_rejected:
        '“{page}” 페이지에 반려된 사업 정보 “{fact}”이(가) 사용되었습니다. 본문에서 제거하세요.',
      fact_mismatch:
        '“{page}” 페이지의 “{row}”({value})이(가) 확인된 사업 정보({fact})와 일치하지 않습니다. 동기화 제안을 확인하세요.',
      form_no_notification:
        '“{page}” 페이지의 폼에 수신 알림 대상(알림 메일·CRM 연동)이 없습니다. 받은 내용은 “폼” 화면에서만 확인할 수 있습니다.',
      form_notification_waiting:
        '“{page}” 페이지 폼의 알림 수신자가 아직 동의하지 않았습니다. 동의하기 전까지 받은 내용은 “폼” 화면에서만 확인할 수 있습니다.',
      form_document_missing:
        '“{page}” 페이지의 자료 요청 폼에서 보낼 자료가 없습니다. 신청은 받지만 자료는 자동으로 보내지 않습니다.',
      form_email_missing:
        '“{page}” 페이지의 자료 요청 폼에 필수 이메일 주소 항목이 없습니다. 자료를 보낼 주소를 알 수 없습니다.',
      extension_fallback_empty:
        '“{page}” 페이지의 확장 블록 “{block}”에 확장을 사용할 수 없을 때의 대체 표시가 없습니다. 확장이 멈추면 아무것도 표시되지 않습니다.',
      extension_not_installed:
        '“{page}” 페이지의 확장 블록 “{block}”이(가) 사용하는 확장({extension})이 이 사이트에 설치되어 있지 않습니다. 대체 표시가 나타납니다.',
      extension_inactive:
        '“{page}” 페이지의 확장 블록 “{block}”이(가) 사용하는 확장 “{extension}”이(가) 비활성화되었거나 중지되었습니다. 대체 표시가 나타납니다.',
      extension_permission_missing:
        '“{page}” 페이지의 확장 블록 “{block}”을(를) 표시하려면 “공개 페이지에 블록 표시” 권한이 필요합니다. 대체 표시가 나타납니다.',
      extension_block_missing:
        '“{page}” 페이지의 확장 블록 “{block}”이(가) 설치된 버전의 확장 “{extension}”에 없습니다. 대체 표시가 나타납니다.',
      extension_block_settings: '“{page}” 페이지의 확장 블록 “{block}”의 설정을 확인하세요.',
    },
    pubError: {
      publish_forbidden: '요청자가 더 이상 이 사이트를 공개할 수 없어 공개하지 않았습니다.',
      revision_missing: '원본 버전을 찾을 수 없습니다.',
      publish_check_failed: '공개 전 확인에서 문제가 발견되었습니다. 수정한 뒤 공개하세요.',
      runtime_missing: '공개용 실행 파일이 배치되어 있지 않습니다. 운영자에게 문의하세요.',
      publish_timeout:
        '공개 빌드가 제한 시간 안에 끝나지 않았습니다. 현재 공개 중인 버전은 바뀌지 않았습니다.',
      publish_build_failed:
        '공개 파일 생성에 실패했습니다. 현재 공개 중인 버전은 바뀌지 않았습니다.',
      aborted: '중단되었습니다.',
      approval_outdated: '승인 후 소재가 교체되어 공개하지 않았습니다. 다시 승인을 요청하세요.',
      site_suspended: '운영자가 이 사이트의 공개를 중지해 공개하지 않았습니다.',
    },
    domainError: {
      dns_error: 'DNS 조회에 실패했습니다. 잠시 후 다시 시도하세요.',
      txt_not_found:
        'TXT 레코드를 찾을 수 없거나 값이 일치하지 않습니다. 안내된 값을 그대로 설정하세요(반영에 몇 분에서 몇 시간이 걸릴 수 있습니다).',
      points_to_private: '도메인이 내부 주소를 가리키고 있습니다.',
      dns_not_resolving: '도메인의 연결 대상(CNAME·A)을 아직 찾을 수 없습니다.',
      https_wrong_target: 'HTTPS로 연결되었지만 이 사이트가 아니었습니다.',
      https_unreachable:
        'HTTPS로 표시할 수 없습니다(인증서 발급 대기 중이거나 DNS 연결 대상이 잘못되었습니다).',
      cert_failed: '인증서를 발급하지 못했습니다.',
      cert_api_denied: '인증서 서비스가 요청을 거부했습니다. 운영자에게 알렸습니다.',
      cert_api_unreachable: '인증서 서비스에 연결할 수 없습니다.',
      cert_api_error: '인증서 서비스가 오류를 반환했습니다.',
      cert_pending: '인증서 발급을 기다리고 있습니다.',
      cert_timeout:
        '인증서를 확인하지 못했습니다. DNS 연결 대상을 확인한 뒤 “다시 확인”을 누르세요.',
    },
    reviews: {
      title: '승인 대기',
      required: '이 조직에서는 승인받은 버전만 공개할 수 있습니다. ',
      optional:
        '이 조직에서는 공개 승인이 선택 사항입니다(조직 설정에서 필수로 바꿀 수 있습니다). ',
      approver: '공개 중인 버전과의 차이를 확인한 뒤 승인하거나 반려해 주세요.',
      viewer: '승인과 반려는 승인자, 관리자, 소유자가 합니다.',
      colSite: '사이트',
      colVersion: '버전',
      colRequest: '요청',
      colNote: '전달 사항',
      colAction: '작업',
      empty: '승인 대기 중인 항목이 없습니다.',
      review: '확인하기',
    },
    share: {
      title: '제한 공개 미리보기',
      bar: '제한 공개 미리보기({label}, 버전 {number})',
      viewingAs: '{email} 주소로 보는 중',
      viewingAsMember: '멤버로 보는 중',
      ended: {
        title: '열 수 없는 링크입니다',
        body: '기한이 지났거나, 공유가 끝났거나, 주소가 잘못되었습니다. 링크를 보낸 사람에게 새 링크를 요청해 주세요.',
      },
      gate: {
        unexpected: '예기치 않은 오류가 발생했습니다',
        emailLead: '열람이 허용된 이메일 주소를 입력하세요. 확인 코드를 보내 드립니다.',
        email: '이메일 주소',
        sending: '보내는 중…',
        send: '확인 코드 보내기',
        sent: '{email}에 열람 권한이 있으면 확인 코드를 보냈습니다(유효 시간 10분).',
        code: '확인 코드(6자리)',
        verifying: '확인 중…',
        open: '미리보기 열기',
        reenter: '이메일 주소 다시 입력',
      },
    },
    preview: {
      title: '초안 미리보기',
      bar: '초안 미리보기(버전 {number})',
      backToStudio: '제작 스튜디오로 돌아가기',
    },
  },
});
