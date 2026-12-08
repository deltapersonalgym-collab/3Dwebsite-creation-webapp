# P0 技術的な完全性・セキュリティ・信頼性 — 証跡（Claude Code の自己検証）

**この文書は実装者（Claude Code）の自己検証の記録で、独立監査の合格ではない。** 監査は ChatGPT が行う（[CLAUDE.md](../../CLAUDE.md) の役割）。判定の欄の「FIXED AND SELF-VERIFIED」は「実装者が修正し、回帰試験と実機で確かめた」という意味。

## 対象

| 項目 | 値 |
|---|---|
| ブランチ | `fix/voxigon-p0-integrity`（プルリクエストの宛先は `feat/voxigon-visual-editor`。`main` には入れない） |
| 比較元（検証済みの VX の版） | `8c9418d`（VX の最終のコード `46d0b1d` ＋文書。CI run 48063635291 合格） |
| 最後のコードの版 | `d1f8bcd`（再監査の指摘の修正を含む。以降は文書だけ：`db29766` と、その SHA を記録した次のコミット）。最初の監査の対象は `4e51b15`（PR の先頭 `dbecc00`） |
| 環境 | Node 22、pnpm 10.28.0（lockfile のとおり）、PostgreSQL 16（アプリのロールは非特権・行レベルセキュリティを強制）、Chromium（Playwright）。AI は模擬（`AI_DRIVER=simulated`）。有料の推論・外部サービスは使っていない |

コミット（比較元からの順）：

| コミット | 内容 |
|---|---|
| `2868168` | P0-01 訳の書き込みの検証（キー・存在・訳せる項目・型・言語・プロトタイプの名前、原子性） |
| `3c92a66` | P0-02 承認を原文に結びつけ、承認後に原文が変わった訳は公開しない |
| `3a9372f` | P0-04 依頼の後に原文が変わった AI の訳を適用・保存しない＋多言語の統合試験 |
| `d238ea7` | P0-03 URL を変えたページの転送を言語ごとにする |
| `e821ef1` | P0-07 応答から x-middleware-rewrite を取り除く＋公開版に非公開の情報が出ない試験 |
| `fb0459a` | P0-08 AI の出力を信頼しない入力として扱う（自己承認・用語集・公開する言語・__proto__） |
| `6a6934f` | P0-06 組織の中の権限・承認・上限の穴を塞ぐ |
| `08b60ae` | P0-05 役割を現在の体制に合わせ、P0〜P4 と独自 AI の位置づけを記録（文書） |
| `d646774` | P0-09 3D の一時停止の列を最初の HTML から確保し、CLS をなくす |
| `9d7f8ab` | P0-06 組織の作成の回数の上限＋P0 の E2E |
| `fa5d42c` | 試験の整形 |
| `4e51b15` | E2E：プレビューと公開版の本文の比較を、両方の 3D が落ち着いてから行う（全体の実行で読み込みの時間により揺れていた。単独では合格） |
| `dbecc00` | 証跡と台帳（文書だけ） |
| `53e34e8` | 再監査 3：ai.test.ts の AI ジョブの後片付けとワーカーを自分の組織に限る（CI run 48079841053 の失敗の原因） |
| `ba1d5f5` | 再監査 1（VX-A-003）：以前の書き手の転送表（言語なしの ko/old → ページID）を、公開していない言語のページへ送らない |
| `d1f8bcd` | 再監査 2（PR の指摘 4842001134）：承認の後に素材だけを差し替えたとき、同じ版で承認し直して公開できる |

## 指摘ごとの結果

状態の語：FIXED AND SELF-VERIFIED／FIXED BUT PARTIALLY VERIFIED／NOT REPRODUCED — EVIDENCE ATTACHED／OPEN／BLOCKED／OUT OF SCOPE。「修正前に失敗」は、修正のコードだけを外して同じ試験を実行し、失敗することを確かめたもの。

### 監査の指摘（VX-A-001〜005）

| ID | 重大度 | 再現 | 原因 | 修正 | 変更したファイル | 回帰試験 | 結果 |
|---|---|---|---|---|---|---|---|
| VX-A-001（P0-01） | blocker | 再現した（修正前に site-schema の新しい試験 6/13、API の入口の試験 13/23 が失敗） | 訳のキーの書式が緩く（`__proto__` を通す）、`set_translations` が要素の存在・訳せる項目か・型・言語を確かめず、訳を当てる処理（`writeAt`）が構造の項目（URL・リンク先・3D の型）も書き換えた。プロトタイプの名前の検査はキーの文字列を見ていなかった | 訳を持てるキーの一覧（`translationKeyIndex`）を原文から作り、`applyOps` の `set_translations` で検査（手の編集・直接の API・AI の出力・提案の適用は同じ入口）。訳を当てた文書も設計データの検証に通す。1件でも不正なら全体を断る。既存の不正な訳は読み込めるが当てない（削除はできる）。スタジオの「この言語のみ」の 3D の上書きも許された設定に限る | `packages/site-schema/src/i18n.ts`・`ops.ts`、`studio/translate.ts` | `packages/site-schema/src/i18n.test.ts`「訳の書き込みの検証（VX-A-001）」6件、`apps/web/src/server/services/i18n-integrity.test.ts`「訳の書き込みの検証（VX-A-001・API の入口）」、`e2e/p0-integrity.spec.ts`「API の直接の呼び出し」 | FIXED AND SELF-VERIFIED |
| VX-A-002（P0-02） | high | 再現した（日本語のサイトで韓国語を承認 → 日本語の原文を変更 → 公開が「警告」だけで通った） | 公開前の検査で「訳した後に原文が変わった訳」が警告だった。確認済みにする操作・訳の手入力が原文の目印（h）を結び直さず（未訳の手入力は空の h で、入れた直後から stale） | stale を公開の誤りにした（受付とビルドの両方）。確認済みにする・手入力は表示している原文の目印に結び直す。更新の候補に「この訳のまま確認済みにする」。状態は h と現在の原文から導くため、取り消し・復元・同時編集の後も同じ判定 | `server/publish/checks.ts`、`studio/Languages.tsx`、`i18n/messages/*.ts` | `server/publish/i18n.test.ts`「承認は原文に結びつく（VX-A-002）」、`i18n-integrity.test.ts`「承認と原文の結びつき（VX-A-002）」、E2E「日本語の原文を変えると…確認し直すまで公開できない」（PC・390px） | FIXED AND SELF-VERIFIED |
| VX-A-003（P0-03） | high | 再現した（修正前：`/ko/ring-light` → `/products/r1`（日本語）へ 301） | 転送表が「旧URL → ページID」だけで、配信は同じページIDの最初のページ（既定の言語）へ送っていた。公開をやめた言語の旧URLも別の言語へ送っていた | 値を言語つき（`ko:ページID`）にし、配信は同じ言語の公開版のページだけへ転送。以前の値は旧URLの接頭辞から言語を読む。公開をやめた言語の旧URLは保留（配信では 404）、公開を戻すと再び転送 | `server/publish/seo.ts`・`serve.ts`、`services/publish-build.ts` | `seo.test.ts`（ja・en・ko を既定／追加にした転送、2回の変更、言語のトップ、公開をやめた言語、以前の形式）、`publications.test.ts`「多言語（VX-A-003）」（301 の行き先・hreflang・サイトマップ・独自ドメイン）、E2E の配信の試験 | FIXED AND SELF-VERIFIED（再監査で以前の書き手の転送表の扱いを再指摘され、`ba1d5f5` で修正。[下の節](#再監査の指摘pr-1対象-4e51b15先頭-dbecc00)） |
| VX-A-004（P0-04） | medium+ | 再現した（依頼の後に日本語の原文を変えても、古い原文の訳の提案が適用された） | 提案の適用の確認が対象（targets）の重なりだけで、訳の対象（`translation:ko#…`）と原文の変更（`section:…#props.heading`）は重ならない | 提案の適用の同じトランザクションで、訳の原文の目印が現在の原文と一致しなければ `ai_stale`（版を作らない・提案は stale で確定）。直接保存する AI 翻訳も、作業中に原文が変われば保存せず `ai_conflict`（再依頼できる） | `services/ai.ts`、`site-schema/src/i18n.ts`（`staleTranslationWrites`） | `i18n-integrity.test.ts`「AI の訳の提案の鮮度（VX-A-004）」：原文の変更・訳の手の変更・関係のない手の編集・同時に2回の適用・食い違う提案・破棄・繰り返し・他組織・翻訳中の原文の変更 | FIXED AND SELF-VERIFIED |
| VX-A-005（P0-05） | low | 文書の不一致を確認 | 役割が Antigravity の監査・修正のままだった | CLAUDE.md・開発計画・監査の受け渡しを、Claude Code（実装・修正）／ChatGPT（独立監査・修正の確認）／製品責任者（優先順位・外部サービス・予算・リリースの承認）に更新。Antigravity の記録は履歴として残す。P0〜P4 と独自 AI の位置づけを開発計画に記録 | `CLAUDE.md`、`docs/DEVELOPMENT_PLAN.md`、`docs/AUDIT_HANDOFF.md`、`docs/DELIVERY_STATUS.md` | —（文書） | FIXED AND SELF-VERIFIED |

### P0 の調査で見つけた点（P0-06〜P0-09）

| ID | 重大度 | 再現 | 原因・内容 | 修正 | 回帰試験 | 結果 |
|---|---|---|---|---|---|---|
| P0-07-A 内部の経路の露出 | medium | 再現した（本番と同じ standalone で `x-middleware-rewrite: /site-host/<ホスト名>/<パス>?<クエリ>`。[修正前](p0/x-middleware-rewrite-before.txt)） | Next 16.5.1 の経路処理（`resolve-routes`）が proxy.ts の書き換え先を応答に載せる（設定で止められない） | 起動時に、Node の応答がヘッダーを書き出す直前に取り除く（`server/response-headers.ts`、`instrumentation-node.ts`）。GET・HEAD とも付かない（[修正後](p0/x-middleware-rewrite-after.txt)）。管理画面・`/site-host` の直接アクセスの拒否は変わらない | `response-headers.test.ts`、E2E の配信の試験（`/`・`/ko`・404・サイトマップ・転送） | FIXED AND SELF-VERIFIED |
| P0-07-B 公開版への非公開の情報 | — | 再現しなかった | 公開しない言語の訳・AI の下書き・用語集・編集の目印（`data-vx-*`）・管理画面への参照が、全ページ・404・サイトマップに出ないことを確認 | — | `publications.test.ts`「公開版には…含めない（P0-07）」 | NOT REPRODUCED — EVIDENCE ATTACHED |
| P0-07-C 下書きと公開の分離・中断・復元・版 | — | 既存の試験で確認 | 下書きの編集は次の公開まで出ない、ビルドの失敗・リース切れ・中止で従来版を配信、復元、古い下書きの公開の拒否、変更のない編集は版を増やさない、v1・v2 → v3 の移行、空の DB と既存データの DB の移行 | — | `publications.test.ts`・`sites.test.ts`・`migrate.test.ts`（両方）・`db/migrate.test.ts` | NOT REPRODUCED — EVIDENCE ATTACHED |
| P0-08-A AI による人の確認の迂回 | high | 再現した（決まった応答を返す推論で、範囲 `site` の出力に `set_translations`（approved）・`set_glossary`・`meta.languages` を入れると保存された） | 編集の出力に EditOp の全種類を受け付けていた | これらを「人が決める操作」として断る（1回直させ、直らなければ `ai_invalid_output`、利用量は数える） | `pipeline.test.ts`「モデルの出力は信頼しない…（P0-08）」 | FIXED AND SELF-VERIFIED |
| P0-08-B 翻訳版の AI の直接保存が確認済み | medium | 再現した | 翻訳版の編集の AI の訳を、提案でない依頼でも確認済みで保存していた | 提案（人が変更前後を見て適用）だけ確認済み。直接保存は下書き（公開前に人が確認） | `i18n-integrity.test.ts`「翻訳版の AI の編集を直接保存する依頼では…（P0-08）」 | FIXED AND SELF-VERIFIED |
| P0-08-C `__proto__` の黙った受け付け | low | 再現した（`readJson` が own property の `__proto__` を含む本文を受け付けた。zod の検証は黙って捨てる） | 検証の前に禁止の名前を調べていなかった | API の本文・モデルの出力・編集の入口で、`__proto__`・`constructor`・`prototype`（と 64 段を超える入れ子）を 400 で断る | `http.test.ts`「readJson（P0-08）」、`pipeline.test.ts`、`i18n-integrity.test.ts`、E2E | FIXED AND SELF-VERIFIED |
| P0-06-A アーカイブからの復帰で上限を超える | high | 再現した（無料プラン：A を公開→アーカイブ→B を作成→A を戻す、で2サイトが公開状態） | 復帰で上限を確かめていなかった | 復帰で `enforceLimit`（ロックつき） | `enterprise.test.ts`「アーカイブから戻すときも…（P0-06）」 | FIXED AND SELF-VERIFIED |
| P0-06-B 編集者が公開サイトを止める | medium | 再現した | アーカイブ（配信の停止・再開）が編集の権限だった | 公開の権限（`site.publish`）にする | 同「アーカイブ…は公開の権限が必要」 | FIXED AND SELF-VERIFIED |
| P0-06-C 招待の受諾で役割が書き換わる | medium | 再現した（既存のメンバー（所有者を含む）を別の役割で招待→受諾で書き換え） | 受諾が役割を上書きしていた | 既存のメンバーへの招待は 409、受諾で役割を変えない | 同「すでにメンバーの人は招待できず…」 | FIXED AND SELF-VERIFIED |
| P0-06-D 承認の後の素材の差し替え | medium | 再現した（承認は版に結びつくが、版を固定しない素材は公開時の最新版を使う） | 承認の後の差し替えを見ていなかった | 公開の受付とビルドの両方で、承認の後に差し替えられた素材があれば `approval_outdated` | 同「承認の後に素材が差し替えられたら…（受付時・ビルド時）」 | FIXED AND SELF-VERIFIED（承認し直しの流れの不足を PR の指摘 4842001134 で受け、`d1f8bcd` で修正） |
| P0-06-E 組織の大量作成で全体の AI の枠を使い切れる | medium | コードで確認（実行での再現はしていない） | 組織の作成に回数の上限がなく、組織ごとに無料の AI の枠がある | 1人1日5回まで（429）。利用者ごとの AI の枠・メールの確認の要否は製品責任者の判断（D-13） | E2E「組織の作成の回数」 | FIXED BUT PARTIALLY VERIFIED（緩和のみ。方針は OPEN） |
| P0-06-F 所有者が同時にお互いを外す | low | 決定的には再現しなかった（修正前も試験は合格） | 所有者の数をロックせずに数えていた | 所有者の行を `FOR UPDATE` でロックして数える | 同「2人の所有者が同時に…」 | FIXED BUT PARTIALLY VERIFIED |
| P0-06-G 素材の情報で他組織のサイトを指定 | low | 再現した | サイトの所属を確かめていなかった（外部キーは行レベルセキュリティを通らない） | この組織のサイトだけ | 同「素材の情報の更新で…」 | FIXED AND SELF-VERIFIED |
| P0-06-H 問い合わせの requestId の再送 | low | 再現した（他のメンバーの問い合わせが返った） | 再送の照合に見てよい範囲の条件がなかった | 見てよい問い合わせだけ、ほかは 409 | 同「問い合わせの requestId…」 | FIXED AND SELF-VERIFIED |
| P0-06-I 過去の公開版への復元が承認・ブランドの固定を経ない | low | コードで確認 | 一度公開した内容に戻す操作のため、承認を求めていない | 方針の判断（D-14） | — | OPEN |
| P0-06-J 請求書のリンクが閲覧のみのメンバーにも見える | low | コードで確認 | 請求の画面の権限が閲覧と同じ | 方針の判断（D-14） | — | OPEN |
| P0-06-K 多層の防御 | low | コードで確認 | `jobs`・`email_outbox` に行レベルセキュリティがない（読み出しはサーバーが作った ID だけ）、書き出しのジョブが組織の一致を再確認しない、子の表の外部キーが `(site_id, org_id)` でない、承認者が自分の編集を承認できる | P1 以降の改善として記録（P0 の範囲では悪用の経路なし） | — | OPEN |
| P0-09-A 3D の一時停止の列による CLS | low | 再現した（商品回転 0.011〜0.017、空間展示のスマホ 0.006） | 一時停止の列（56px）を実行ファイルの準備の後に足していた | 最初の HTML から列の高さを確保（動きを減らす設定・スマホの画像だけの設定では CSS で隠す）→ すべて 0 | 計測（[visual-cls.json](p0/visual-cls.json)） | FIXED AND SELF-VERIFIED |
| P0-09-B 空間展示（PC）の注目点の一覧の移動 | low | 再現した（0.0066） | 注目点の一覧を最初は 3D の下に出し、準備ができると 3D の上に重ねるため、一覧の分だけ下の内容が上がる | 表示の方式（重ねる・下に出す）の判断が要るため記録のみ。目標（0.1 以下）の範囲 | 計測 | OPEN |

組織をまたぐ分離（P0-06）は、全 API の組織の解決（URL の組織とメンバーの確認）、子の要素のサイト・組織への結びつき、AI の実行・提案、素材・書き出し、ジョブの所有、`withSystem` の使い方、32 表の行レベルセキュリティを調べ、穴は見つからなかった（[下の節](#p0-06-組織の分離と権限の確認)）。

## 再監査の指摘（PR #1、対象 `4e51b15`／先頭 `dbecc00`）

| 指摘 | 再現 | 原因 | 修正 | 回帰試験・証跡 | 状態 |
|---|---|---|---|---|---|
| 1. VX-A-003 の再指摘：以前の公開版の `ko/old → p`（ページIDだけ） | 再現した（日本語の `new` だけの公開版で `ko/old` が `new` へ 301、作り直しも言語なしの対応を引き継いだ） | 修正前の書き手は、多言語の公開版の追加の言語のページ（`/ko/旧URL`）も言語なしで記録していた。読み手は、その公開版に同じ言語のページがあるときだけ接頭辞を言語として読んだため、韓国語の公開をやめた後の版では既定の言語として扱った | 言語なしの値は、旧URLの先頭がサイトの言語のコードならその言語の URL として読む（既定の言語のコード、既定の言語のページが実際にその名前で始まるサイトを除く）。作り直しでは `ko:p` に直り、公開していなければ保留。公開済みの版は書き換えない | `seo.test.ts`「以前の書き手の公開版…（VX-A-003 再指摘）」「日本語のページの URL が言語のコードで始まるサイト…」、`publications.test.ts`「以前の書き手の公開版…配信・作り直し・復元で…」（配信中の版：韓国語なし 404・日本語 301、作り直し：韓国語なし 404・あり `/ko/ring-light` へ 301、復元：404・301、公開済みの版の転送表は不変）。修正前の読み手で 3 件失敗 | FIXED AND SELF-VERIFIED |
| 2. PR の指摘 4842001134：素材の差し替えの後の承認し直し | 再現した（承認済みの版は requestReview が既存の承認を返し、decideReview は承認待ちだけ、公開の画面は依頼のボタンを隠すため、文書を編集しないと公開できなかった） | 素材の差し替えで無効になった承認を表す状態の遷移がなかった | 無効になった承認は、公開に使っていなければ `superseded` に保存（監査 `site.review.outdated`）、公開に使った承認は根拠として `approved` のまま。同じ版の新しい承認待ちを作る（重複の依頼は1件）。公開の受付は有効な承認だけを使う。公開の画面に理由と依頼のボタン | `enterprise.test.ts`「素材の差し替えで無効になった承認から、文書を変えずに同じ版で承認し直して公開できる（PR の指摘 4842001134）」（修正前に失敗）、E2E `e2e/p0-reapproval.spec.ts`（PC・390px 合格）。画面：[拒否（PC）](p0/e2e-p0-reapproval-1-blocked.png)・[拒否（390px）](p0/e2e-p0-reapproval-1-blocked-390.png)・[依頼](p0/e2e-p0-reapproval-2-requested.png)・[別の承認者の承認](p0/e2e-p0-reapproval-3-approved.png)・[公開（PC）](p0/e2e-p0-reapproval-4-published.png)・[公開（390px）](p0/e2e-p0-reapproval-4-published-390.png)。トレース（`npx playwright show-trace <zip>`）：[公開担当](p0/trace-p0-reapproval-publisher.zip)・[編集者](p0/trace-p0-reapproval-editor.zip)・[承認者](p0/trace-p0-reapproval-approver2.zip) | FIXED AND SELF-VERIFIED |
| 3. PR の run 48079841053・job 147524581462 の失敗（`i18n-integrity.test.ts:141`、`:369` から） | 再現した（`ai.test.ts` と並行に 12 回実行して 5 回失敗。対象のジョブは `cancelled`、または他のプロセスのワーカーが `running`） | `ai.test.ts` だけが、全組織の待機中の `ai.run` を中止し、組織を絞らないワーカーで実行していた。対象のジョブは取り出しの条件から外れる（cancelled）か、別のワーカーが処理中で、組織を絞ったワーカーは何も取れなかった | `ai.test.ts` の中止・`run_at` の更新・ワーカーを自分の組織に限る（ワーカーの本体は変えない）。i18n-integrity の失敗の説明にジョブの状態を出す。「提案で手の訳を上書きしない」の検査はそのまま | 並行 12 回：修正前 5 回失敗 → 修正後 0 回。記録：[ci-race-48079841053.txt](p0/ci-race-48079841053.txt)。全体の実行：`pnpm verify`（下）と CI | FIXED AND SELF-VERIFIED |

## 試験の結果（自己検証）

対象 `d1f8bcd`（再監査の修正を含む最後のコードの版）。手元の実行は、以前の開発で残った git 管理外のファイル（`apps/web/.env`・`apps/web/.data/`）を退避して、CI と同じ状態で行った（`.env` の `APP_BASE_URL` が拡張の試験の前提と違い、`.data/` が lint の対象に入るため）。

| 検査 | コマンド | 結果（`d1f8bcd`） | 参考：最初の監査の対象 `4e51b15` |
|---|---|---|---|
| 依存の導入（lockfile のとおり） | `pnpm install --frozen-lockfile` | 合格（変更なし） | 合格 |
| 整形 | `pnpm format:check` | 合格 | 合格 |
| ワークフローの検査 | `actionlint` | 手元は未導入のため未実行（CI で実行） | 同じ |
| lint | `pnpm lint` | 合格 | 合格 |
| 型 | `pnpm typecheck` | 合格 | 合格 |
| 移行・スキーマの差分 | `pnpm db:check` | 合格（移行の追加なし） | 合格 |
| 単体・結合 | `pnpm test` | 合格 408 件（web 342・site-schema 48・extension-sdk 13・sample-extension 5）、失敗 0、skip 0。web の全体の実行をさらに 3 回：3 回とも 342/342 | 404 件 |
| ビルド | `pnpm build` | 合格 | 合格 |
| E2E（PC 1280×720・幅 390×844） | `pnpm test:e2e` | 合格 79、失敗 0、skip 25（端末を限定した試験の、もう一方の端末での実行：PC だけの流れ 23 件・スマホだけの確認 2 件。P0 の API・配信の試験は PC だけ） | 77・0・25 |
| まとめ | `pnpm verify` | 「すべての検査に合格しました (d1f8bcd)」 | 「(4e51b15)」 |
| 再監査の対象の試験 | 下の「監査の再現手順」 | 合格（再監査の指摘の節） | — |
| CI | GitHub Actions | `d1f8bcd`：push の run [48092775088](https://github.com/deltapersonalgym-collab/3Dwebsite-creation-webapp/actions/runs/48092775088)（verify・image 合格）、プルリクエストの run [48092787800](https://github.com/deltapersonalgym-collab/3Dwebsite-creation-webapp/actions/runs/48092787800)（verify・image 合格） | `4e51b15`：push [48077530978](https://github.com/deltapersonalgym-collab/3Dwebsite-creation-webapp/actions/runs/48077530978)・PR [48077616792](https://github.com/deltapersonalgym-collab/3Dwebsite-creation-webapp/actions/runs/48077616792) 合格。`dbecc00`（文書だけ）：push [48079827884](https://github.com/deltapersonalgym-collab/3Dwebsite-creation-webapp/actions/runs/48079827884) 合格、PR [48079841053](https://github.com/deltapersonalgym-collab/3Dwebsite-creation-webapp/actions/runs/48079841053) は verify が失敗（再監査 3。原因は試験どうしの干渉で `53e34e8` で修正） |

途中で見つけて直したこと：全体の実行で `visual-editor.spec.ts` の「プレビューと公開版の本文の一致」が1回失敗した（単独では 3/3 合格）。3D の操作の説明と一時停止のボタンは 3D の準備ができてから出るため、比較の時点で片方だけ準備ができていると本文が食い違う。両方のページで 3D が落ち着く（`data-scene-state` が ready／fallback）のを待ってから比べるようにした（`4e51b15`。比較の検査そのものは残した）。準備ができた後の本文は一致する（3/3 合格）。

画面の操作（PC 1440×900、本番と同じ構成・模擬AI）：見出しのダブルクリックで直接編集して保存（0.54 秒）、部品の選択とドラッグで並べ替え（0.48 秒）、3D を選んで「回転だけ半分に」を AI に依頼して提案を適用（1.8 秒、6→3 回/分）、取り消し（6 に戻り、手の編集は残る）、再読込で保持、全画面プレビューに編集の目印なし、ページのエラー 0。画像：[直接編集](p0/studio-p0-1440-1-inline.png)、[ドラッグ](p0/studio-p0-1440-2-drag.png)、[AI の提案](p0/studio-p0-1440-3-proposal.png)、[プレビュー](p0/studio-p0-1440-4-preview.png)。幅 390×844 の同じ流れは E2E（`visual-editor.spec.ts`、mobile-390）で合格。

承認後の原文の変更（E2E の画面、PC・390px）：[更新の候補と「この訳のまま確認済みにする」（PC）](p0/e2e-p0-stale-item.png)、[同（390px）](p0/e2e-p0-stale-item-390.png)、[公開の画面（PC）](p0/e2e-p0-stale-publish-blocked.png)、[同（390px。画面の上部。確認の一覧は試験で文言とボタンの無効を確かめた）](p0/e2e-p0-stale-publish-blocked-390.png)。

確認の対応（ブラウザ）：

| 操作 | PC | 390px | 試験・記録 |
|---|---|---|---|
| 管理画面の日本語・English・한국어 | 1440×900（撮影） | 390×844（撮影） | 画面の確認の節、`i18n.spec.ts` |
| 直接編集・選択・保存と再読込・取り消し | 1440×900（操作） | 390×844（E2E） | 上、`visual-editor.spec.ts` |
| 部品単位の AI（模擬） | 1440×900（操作） | 390×844（E2E） | 上、`visual-editor.spec.ts`・`i18n.spec.ts` |
| 食い違う AI の提案 | — | — | 結合試験（`i18n-integrity.test.ts`。画面には同時に2つの提案を持つ操作がない） |
| 多言語の公開・承認後の原文の変更 | 1280×720（E2E） | 390×844（E2E） | `p0-integrity.spec.ts`・`i18n.spec.ts` |
| 公開サイトの転送・内部ヘッダー | 配信（HTTP） | — | `p0-integrity.spec.ts`、結合試験 |
| 権限のない編集・組織をまたぐ編集 | HTTP | — | `p0-integrity.spec.ts`、`cms.spec.ts`、結合試験 |


## 画面の確認（P0-09）

本番と同じ構成（`next` standalone ＋ワーカー、模擬AI）で、3業種の見本サイト（商品回転・スクロール解説・空間展示）を作って公開し、Chromium（headless、deviceScaleFactor 1、通信の制限なし）で撮影・計測した。条件と値は [visual-cls.json](p0/visual-cls.json)。

| 条件 | 結果 |
|---|---|
| 公開ページ 72 件（3業種 × 2ページ × PC 1440×900／スマホ 390×844 × 通常・動きを減らす・素材の失敗、商品回転は日本語・英語・韓国語） | すべて 200、`html lang` は各言語。CLS の最大：修正前 0.017 → 修正後 0.0066（空間展示 PC の注目点の一覧だけ。ほかは 0） |
| WebGL 無効（`--disable-3d-apis`）× 3業種 × PC・スマホ | すべて代替の表示（fallback）、CLS 0。代替の表示では一時停止の列の場所を空けたまま（ずれを防ぐため。[画像](p0/visual-lighting-ja-home-desktop-webgl-off.png)） |
| 管理画面（制作スタジオ）日本語・English・한국어 × PC・スマホ | すべて 200、`html lang` が表示言語。[ja PC](p0/visual-studio-lighting-ja-desktop.png)、[ko PC](p0/visual-studio-lighting-ko-desktop.png)、[en 390](p0/visual-studio-lighting-en-mobile.png)、[ko 390](p0/visual-studio-lighting-ko-mobile.png) |
| 公開ページの見た目の比較（修正前後の同じ条件の画像 72 組） | 差は 3D の回転の角度（撮影の時刻の差）と、WebGL 無効の代替表示での列の場所だけ。文字・余白・配置は同じ |

画像：[商品回転 ja PC](p0/visual-lighting-ja-home-desktop-normal.png)、[商品回転 ko 390](p0/visual-lighting-ko-home-mobile-normal.png)、[商品回転 en 製品 PC](p0/visual-lighting-en-products-desktop-normal.png)、[スクロール解説 PC](p0/visual-service-ja-home-desktop-normal.png)、[スクロール解説 390 動きを減らす](p0/visual-service-ja-home-mobile-reduced-motion.png)、[空間展示 PC](p0/visual-exhibit-ja-showroom-desktop-normal.png)、[空間展示 390](p0/visual-exhibit-ja-home-mobile-normal.png)、[空間展示 WebGL 無効](p0/visual-exhibit-ja-home-desktop-webgl-off.png)。

M10 の計測（`e2e/perf.spec.ts`、モバイル条件・通信の制限あり）で空間展示の CLS 0.0279（素材の失敗時 0.0557）とされた点は、上の2つの原因（一時停止の列・注目点の一覧）による。今回の計測は通信の制限なしのため、値は M10 と直接は比べられない（R11 の再計測は配備先の値が決まった後：D-01・D-12）。

## R01〜R12 との対応

| 試験 | P0 での扱い |
|---|---|
| R01 初回制作 | 変更なし（模擬AIの初稿の E2E は合格。実モデルの利用者試験は D-05・D-06 待ち） |
| R02 部分編集・CMS | 訳の書き込みの検証・原子性、取り消し（承認の状態は原文の目印から導く）、競合と再適用、部品単位の AI の提案の鮮度。E2E の編集・取り消し・保存再読込は合格 |
| R03 AI品質と原価 | AI の出力の検証の強化（人が決める操作・禁止の名前）、失敗時の利用量の記録。品質の採点は実モデル（D-05）待ち |
| R04 デザイン・表示 | 3系統 × PC・390px・動きを減らす・WebGL 無効の撮影と CLS（上の節）。実機とブランドのレビューは D-04 待ち |
| R05 公開・復元 | 承認後に原文・素材が変わったときの公開の拒否、言語ごとの転送、内部の経路の非表示。既存の中断・連打・復元の試験は合格 |
| R06 SEO・LLMO | 転送の後も hreflang・正規 URL・サイトマップが新しい URL で一致することを試験 |
| R07 問い合わせ・計測 | 変更なし（既存の E2E 合格） |
| R08 拡張エコシステム | 変更なし（既存の試験合格） |
| R09 契約・利用量 | アーカイブからの復帰の上限、組織の作成の回数、AI の失敗時の利用量 |
| R10 企業運用 | 招待・所有者・承認と素材・アーカイブの権限・問い合わせの範囲。組織をまたぐ分離の確認 |
| R11 性能・可用性 | CLS の原因の特定と修正（上の節）。配備先での再計測は D-01・D-12 待ち |
| R12 本番運用・災害復旧 | 変更なし（移行の追加なし。空の DB・既存データの DB の移行の試験は合格） |

## P0-06 組織の分離と権限の確認

調べた範囲：`apps/web/src/app/api/**` の全ルート（組織は URL と会員の確認で解決し、本文の組織 ID を信じない）、子の要素（版・AI の実行・公開版・承認・ドメイン・事実・フォーム・拡張の配送・共有）のサイトと組織への結びつき、AI の実行の作成・適用・破棄・中止の権限、素材と書き出し（組織の条件つき、公開の URL・署名つき URL なし）、ジョブ（ジョブの組織で読み直し、依頼者の権限を再確認）、`withSystem`（認証・共有のトークン・ホストの照合・課金の通知など、要求から届くものはすべて安全と判断）、行レベルセキュリティ（組織のデータを持つ 32 表すべてに ENABLE・FORCE と方針）。組織をまたぐ読み書きの穴は見つからなかった。見つかった組織の中の穴は上の表（P0-06-A〜K）。

## 製品責任者の判断が要る点

| ID | 内容 | 推奨 |
|---|---|---|
| D-13 | 利用者ごとの AI の枠、AI を使う前のメールの確認（または支払い情報）の要否。いまは組織ごとの枠と全体の上限だけで、P0 では組織の作成の回数を制限した | メールの確認を AI の利用の条件にし、利用者ごとの月の枠を設ける |
| D-14 | 過去の公開版への復元に承認を求めるか、請求書のリンクを閲覧のみのメンバーに見せるか、承認者が自分の編集を承認できるか | 承認が必要な組織では復元にも承認を求める。請求書は請求の担当（所有者・管理者）だけ。自分の編集の承認は不可 |

## 制約・未検証

- 実モデル・有料の推論・外部サービス（Stripe・メール・DNS・Search Console）は使っていない（P0 の指示どおり）。
- 実機（iOS Safari・Android Chrome）とブランド担当のレビューは D-04 待ち。今回の画面の確認は Chromium の headless。
- 性能の値はローカル（通信の制限なし）。配備先での R11 の計測は D-01・D-12 待ち。
- 所有者の同時削除（P0-06-F）は、修正前にも試験が合格したため、ロックの効果は決定的には示せていない。
- 独立監査（ChatGPT）は未実施。

## P1 への引き継ぎ（AI の構成）

- 推論の境界（`InferenceProvider`）はメッセージと JSON だけに依存し、モデルの事業者・オープンウェイトのモデルに入れ替えられる。P0 で、モデルの出力の検証（型付きの操作・範囲・許可した項目・人が決める操作の拒否・禁止の名前）をモデルの外に置いた。P1 で計画・評価・自己修正の段を足すときも、この検証を最後の関門として残す。
- 訳は「原文の目印（h）つきの項目」で、AI の訳・人の確認・公開の検査が同じ判定を使う。多言語の推論の評価データ（日本語・英語・韓国語）を作るときも、この単位で採点できる。
- 提案（propose）は基準の版・対象・原文の目印に結びつく。P1 の反復の自己修正では、各反復の結果を提案として持ち、適用の前に鮮度を確かめる形にできる。
- 画面の評価（P1）のために、今回の撮影の仕組み（3業種 × 端末 × 言語 × 条件、CLS の発生源つき）を評価データの作成に使える（いまは手元のスクリプト。P1 で試験の仕組みに取り込む）。

## 監査の再現手順

ChatGPT（監査）が同じ結果を再現する手順。秘密の値は不要（試験用の値だけを使う）。

```bash
git fetch origin fix/voxigon-p0-integrity && git checkout d1f8bcd   # 最後のコードの版
pnpm install --frozen-lockfile
pnpm setup:local            # PostgreSQL（非特権のアプリのロール）と .env の用意（README の手順）
pnpm verify                 # 整形・lint・型・移行の差分・単体/結合・ビルド・E2E（PC と幅390px）
```

指摘ごとの確かめ方：

| 指摘 | 試験の実行 | 修正前の再現（修正のコードだけを外す） |
|---|---|---|
| VX-A-001・002・004、P0-08 | `pnpm --filter @mirai/site-schema test -- i18n` と `pnpm --filter @mirai/web exec vitest run src/server/services/i18n-integrity.test.ts src/server/publish/i18n.test.ts src/server/ai/pipeline.test.ts src/server/http.test.ts` | `git checkout 8c9418d -- packages/site-schema/src/i18n.ts packages/site-schema/src/ops.ts apps/web/src/server/services/ai.ts apps/web/src/server/publish/checks.ts` の後に同じ試験を実行すると失敗する（下の表）。確かめた後は `git checkout d1f8bcd -- .` で戻す |
| VX-A-003 | `pnpm --filter @mirai/web exec vitest run src/server/publish/seo.test.ts src/server/services/publications.test.ts -t "VX-A-003"` | `seo.ts`・`serve.ts`・`publish-build.ts` を `8c9418d` に戻すと、`/ko/ring-light` の転送先が `/products/r1`（日本語）になり失敗する |
| P0-06 | `pnpm --filter @mirai/web exec vitest run src/server/services/enterprise.test.ts -t "P0-06"` | `sites.ts`・`members.ts`・`assets.ts`・`support.ts`・`reviews.ts`・`publications.ts`・`publish-build.ts` を P0-06 の前（`fb0459a`）に戻すと 6/7 が失敗する |
| P0-07-A | 本番と同じ構成で起動し `curl -sI -H 'Host: nobody.sites.localhost' http://127.0.0.1:<PORT>/x` | `8c9418d` のビルドでは `x-middleware-rewrite: /site-host/nobody.sites.localhost/x` が付く |
| P0-09 | 見本サイトを公開して、PC 1440×900・スマホ 390×844 で `layout-shift` を記録（条件は [visual-cls.json](p0/visual-cls.json)） | `d646774` の前のビルドで商品回転のサイトの CLS 0.011〜0.017 |
| 画面 | `pnpm --filter @mirai/web test:e2e -- e2e/p0-integrity.spec.ts` | — |
| 再監査 1（VX-A-003） | `pnpm --filter @mirai/web exec vitest run src/server/publish/seo.test.ts src/server/services/publications.test.ts -t "再指摘\|言語のコードで始まる"` | `apps/web/src/server/publish/seo.ts` を `4e51b15` に戻すと 3 件失敗（`ko/old` が `new` へ） |
| 再監査 2（4842001134） | `pnpm --filter @mirai/web exec vitest run src/server/services/enterprise.test.ts -t 4842001134` と `pnpm --filter @mirai/web test:e2e -- e2e/p0-reapproval.spec.ts` | `apps/web/src/server/services/reviews.ts` を `ba1d5f5` に戻すと結合の試験が失敗 |
| 再監査 3（run 48079841053） | `for i in $(seq 1 12); do pnpm --filter @mirai/web exec vitest run src/server/services/ai.test.ts src/server/services/i18n-integrity.test.ts; done` | `apps/web/src/server/services/ai.test.ts` を `dbecc00` に戻すと 12 回中 5 回失敗（失敗の説明に対象のジョブの状態が出る） |

修正前の実行の記録（自己検証）：

| 試験 | 修正前 | 修正後 |
|---|---|---|
| site-schema「訳の書き込みの検証（VX-A-001）」 | 6 件中 6 件失敗 | 合格 |
| web「i18n-integrity」＋「publish/i18n」（その時点の 23 件） | 13 件失敗 | 合格 |
| web「多言語（VX-A-003）」（配信） | 失敗（転送先が日本語のページ） | 合格 |
| web P0-08（AI の出力 2 件・翻訳版の直接保存 1 件）、readJson 4 件 | 7 件失敗 | 合格 |
| web「組織の中の権限・承認・上限（P0-06）」7 件 | 6 件失敗（所有者の同時削除の 1 件は修正前も合格） | 合格 |
| web「公開版には…含めない（P0-07）」 | 合格（再現せず） | 合格 |

