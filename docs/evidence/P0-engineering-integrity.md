# P0 技術的な完全性・セキュリティ・信頼性 — 証跡（Claude Code の自己検証）

**独立監査の結果：P0 は独立監査（ChatGPT）で合格（2026-12-09。コード `09b7ee2`・証跡の先頭 `8898130`）。** プルリクエスト #1 は開いたままマージの承認待ち。D-13 の残件は P1 に引き継いだ（[開発計画](../DEVELOPMENT_PLAN.md#p0-から-p1-に引き継いだ残件d-13)）。

**この文書の本文は実装者（Claude Code）の自己検証の記録で、それ自体は独立監査の合格ではない。** 監査は ChatGPT が行う（[CLAUDE.md](../../CLAUDE.md) の役割）。判定の欄の「FIXED AND SELF-VERIFIED」は「実装者が修正し、回帰試験と実機で確かめた」という意味。

## 対象

| 項目 | 値 |
|---|---|
| ブランチ | `fix/voxigon-p0-integrity`（プルリクエストの宛先は `feat/voxigon-visual-editor`。`main` には入れない） |
| 比較元（検証済みの VX の版） | `8c9418d`（VX の最終のコード `46d0b1d` ＋文書。CI run 48063635291 合格） |
| 最後のコードの版 | **`09b7ee2`**（5 回目の再監査の指摘（D-13、HTTP の誤りの応答の精算）の修正。以降は文書だけ）。5 回目の再監査の対象は `2494244`（証跡の先頭 `6ac8248`）、4 回目は `a028e97`（証跡の先頭 `c66d1fb`）、3 回目は `2d1dece`（証跡の先頭 `c4ae1f1`）、2 回目は `d1f8bcd`（PR の先頭 `796141c`）、最初は `4e51b15`（PR の先頭 `dbecc00`） |
| 独立監査の判定 | **合格**（ChatGPT、2026-12-09。対象：コード `09b7ee2`・証跡の先頭 `8898130`）。各回の再監査の経緯は下の節と [台帳](../DELIVERY_STATUS.md) |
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
| `db29766`・`796141c` | 証跡と台帳（文書だけ） |
| `804d795` | VX-A-003（2 回目の再監査）：以前の転送表の言語を、その転送と転送先のページに固有の証拠だけで決める |
| `83a1a5b` | D-13（製品責任者の承認済み）：AI の受付でメールアドレスの確認と、利用者ごとの無料の枠（移行 0016） |
| `2d1dece` | D-14（製品責任者の承認済み）：復元の承認・請求書は所有者と管理者だけ・公開の差分に関わった人は承認できない（移行 0017） |
| `c4ae1f1` | 証跡と台帳（文書だけ） |
| `a9ad96e` | 3 回目の再監査 1（D-14）：公開の承認を、候補と差分の基準にした配信中の公開版に結び付ける（移行 0018） |
| `77ba40d` | 3 回目の再監査 2（D-14）：記録者を特定できない変更が残る候補は、承認者の確認では承認させない（移行 0019） |
| `a028e97` | 3 回目の再監査 3（D-13）：無料の枠は作業の前に1回分の上限を確保し、推論の前に確かめ、終わったら精算する（移行 0020） |
| `c66d1fb` | 証跡と台帳（文書だけ） |
| `7ae7e38` | 4 回目の再監査（D-13）：利用量を確かめられない推論の原価を押さえた額のまま数え、前の試行・中断した推論の押さえを判定に含める（移行 0021） |
| `2494244` | 監査履歴の画面：遅れて届いた前の条件の結果で表示を上書きしない（`pnpm verify` の E2E で見つけた既存の不具合） |
| `6ac8248` | 証跡と台帳（文書だけ） |
| `09b7ee2` | 5 回目の再監査（D-13）：HTTP の誤りの応答（408・429・4xx・5xx）は状態コードだけで原価なしとせず、確かな利用量の報告がなければ押さえたまま数える |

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
| P0-06-E 組織の大量作成で全体の AI の枠を使い切れる | medium | コードで確認（実行での再現はしていない） | 組織の作成に回数の上限がなく、組織ごとに無料の AI の枠がある | 1人1日5回まで（429）。D-13（承認済み）で、AI の前のメールの確認と利用者ごとの無料の枠（全組織で1つ）を実装（`83a1a5b`） | E2E「組織の作成の回数」、`ai-admission.test.ts`、E2E `d13-ai-admission.spec.ts` | FIXED AND SELF-VERIFIED（本番の枠の金額は P1 の後） |
| P0-06-F 所有者が同時にお互いを外す | low | 決定的には再現しなかった（修正前も試験は合格） | 所有者の数をロックせずに数えていた | 所有者の行を `FOR UPDATE` でロックして数える | 同「2人の所有者が同時に…」 | FIXED BUT PARTIALLY VERIFIED |
| P0-06-G 素材の情報で他組織のサイトを指定 | low | 再現した | サイトの所属を確かめていなかった（外部キーは行レベルセキュリティを通らない） | この組織のサイトだけ | 同「素材の情報の更新で…」 | FIXED AND SELF-VERIFIED |
| P0-06-H 問い合わせの requestId の再送 | low | 再現した（他のメンバーの問い合わせが返った） | 再送の照合に見てよい範囲の条件がなかった | 見てよい問い合わせだけ、ほかは 409 | 同「問い合わせの requestId…」 | FIXED AND SELF-VERIFIED |
| P0-06-I 過去の公開版への復元が承認・ブランドの固定を経ない | low | コードで確認 | 一度公開した内容に戻す操作のため、承認を求めていない | D-14（承認済み）：承認が必須の組織では復元にも別の承認者の承認（`2d1dece`）。ブランドの固定の扱いは D-14 の対象外（公開版のスナップショットを戻すため、当時のブランドに戻る） | `reviews-d14.test.ts`、E2E `d14-approval.spec.ts` | 承認：FIXED AND SELF-VERIFIED。ブランドの固定：OPEN |
| P0-06-J 請求書のリンクが閲覧のみのメンバーにも見える | low | コードで確認 | 請求の画面の権限が閲覧と同じ | D-14（承認済み）：請求書の一覧・金額・リンクは所有者・管理者だけ（権限 `billing.view`、画面と API。`2d1dece`） | `reviews-d14.test.ts`、E2E `d14-approval.spec.ts` | FIXED AND SELF-VERIFIED |
| P0-06-K 多層の防御 | low | コードで確認 | `jobs`・`email_outbox` に行レベルセキュリティがない（読み出しはサーバーが作った ID だけ）、書き出しのジョブが組織の一致を再確認しない、子の表の外部キーが `(site_id, org_id)` でない、承認者が自分の編集を承認できる | 承認者の自分の編集の承認は D-14（承認済み）で禁止（公開の差分に関わった人は承認できない。`2d1dece`）。ほかは P1 以降の改善として記録（P0 の範囲では悪用の経路なし） | `reviews-d14.test.ts` | 自分の編集の承認：FIXED AND SELF-VERIFIED。ほか：OPEN |
| P0-09-A 3D の一時停止の列による CLS | low | 再現した（商品回転 0.011〜0.017、空間展示のスマホ 0.006） | 一時停止の列（56px）を実行ファイルの準備の後に足していた | 最初の HTML から列の高さを確保（動きを減らす設定・スマホの画像だけの設定では CSS で隠す）→ すべて 0 | 計測（[visual-cls.json](p0/visual-cls.json)） | FIXED AND SELF-VERIFIED |
| P0-09-B 空間展示（PC）の注目点の一覧の移動 | low | 再現した（0.0066） | 注目点の一覧を最初は 3D の下に出し、準備ができると 3D の上に重ねるため、一覧の分だけ下の内容が上がる | 表示の方式（重ねる・下に出す）の判断が要るため記録のみ。目標（0.1 以下）の範囲 | 計測 | OPEN |

組織をまたぐ分離（P0-06）は、全 API の組織の解決（URL の組織とメンバーの確認）、子の要素のサイト・組織への結びつき、AI の実行・提案、素材・書き出し、ジョブの所有、`withSystem` の使い方、32 表の行レベルセキュリティを調べ、穴は見つからなかった（[下の節](#p0-06-組織の分離と権限の確認)）。

## 再監査の指摘（PR #1、対象 `4e51b15`／先頭 `dbecc00`）

| 指摘 | 再現 | 原因 | 修正 | 回帰試験・証跡 | 状態 |
|---|---|---|---|---|---|
| 1. VX-A-003 の再指摘：以前の公開版の `ko/old → p`（ページIDだけ） | 再現した（日本語の `new` だけの公開版で `ko/old` が `new` へ 301、作り直しも言語なしの対応を引き継いだ） | 修正前の書き手は、多言語の公開版の追加の言語のページ（`/ko/旧URL`）も言語なしで記録していた。読み手は、その公開版に同じ言語のページがあるときだけ接頭辞を言語として読んだため、韓国語の公開をやめた後の版では既定の言語として扱った | 言語なしの値は、旧URLの先頭がサイトの言語のコードならその言語の URL として読む（既定の言語のコード、既定の言語のページが実際にその名前で始まるサイトを除く）。作り直しでは `ko:p` に直り、公開していなければ保留。公開済みの版は書き換えない | `seo.test.ts`「以前の書き手の公開版…（VX-A-003 再指摘）」「日本語のページの URL が言語のコードで始まるサイト…」、`publications.test.ts`「以前の書き手の公開版…配信・作り直し・復元で…」（配信中の版：韓国語なし 404・日本語 301、作り直し：韓国語なし 404・あり `/ko/ring-light` へ 301、復元：404・301、公開済みの版の転送表は不変）。修正前の読み手で 3 件失敗 | FIXED AND SELF-VERIFIED |
| 2. PR の指摘 4842001134：素材の差し替えの後の承認し直し | 再現した（承認済みの版は requestReview が既存の承認を返し、decideReview は承認待ちだけ、公開の画面は依頼のボタンを隠すため、文書を編集しないと公開できなかった） | 素材の差し替えで無効になった承認を表す状態の遷移がなかった | 無効になった承認は、公開に使っていなければ `superseded` に保存（監査 `site.review.outdated`）、公開に使った承認は根拠として `approved` のまま。同じ版の新しい承認待ちを作る（重複の依頼は1件）。公開の受付は有効な承認だけを使う。公開の画面に理由と依頼のボタン | `enterprise.test.ts`「素材の差し替えで無効になった承認から、文書を変えずに同じ版で承認し直して公開できる（PR の指摘 4842001134）」（修正前に失敗）、E2E `e2e/p0-reapproval.spec.ts`（PC・390px 合格）。画面：[拒否（PC）](p0/e2e-p0-reapproval-1-blocked.png)・[拒否（390px）](p0/e2e-p0-reapproval-1-blocked-390.png)・[依頼](p0/e2e-p0-reapproval-2-requested.png)・[別の承認者の承認](p0/e2e-p0-reapproval-3-approved.png)・[公開（PC）](p0/e2e-p0-reapproval-4-published.png)・[公開（390px）](p0/e2e-p0-reapproval-4-published-390.png)。トレース（`npx playwright show-trace <zip>`）：[公開担当](p0/trace-p0-reapproval-publisher.zip)・[編集者](p0/trace-p0-reapproval-editor.zip)・[承認者](p0/trace-p0-reapproval-approver2.zip) | FIXED AND SELF-VERIFIED |
| 3. PR の run 48079841053・job 147524581462 の失敗（`i18n-integrity.test.ts:141`、`:369` から） | 再現した（`ai.test.ts` と並行に 12 回実行して 5 回失敗。対象のジョブは `cancelled`、または他のプロセスのワーカーが `running`） | `ai.test.ts` だけが、全組織の待機中の `ai.run` を中止し、組織を絞らないワーカーで実行していた。対象のジョブは取り出しの条件から外れる（cancelled）か、別のワーカーが処理中で、組織を絞ったワーカーは何も取れなかった | `ai.test.ts` の中止・`run_at` の更新・ワーカーを自分の組織に限る（ワーカーの本体は変えない）。i18n-integrity の失敗の説明にジョブの状態を出す。「提案で手の訳を上書きしない」の検査はそのまま | 並行 12 回：修正前 5 回失敗 → 修正後 0 回。記録：[ci-race-48079841053.txt](p0/ci-race-48079841053.txt)。全体の実行：`pnpm verify`（下）と CI | FIXED AND SELF-VERIFIED |

## 2 回目の再監査（VX-A-003）と、製品責任者が承認した D-13・D-14（対象 `d1f8bcd`／PR の先頭 `796141c`）

作業の前の確認（2026-12-08）：リモートと PR #1 の先頭は `796141c`、宛先 `feat/voxigon-visual-editor` は `8c9418d` のまま、作業ツリーは変更なし、`796141c` の CI は push [48098625985](https://github.com/deltapersonalgym-collab/3Dwebsite-creation-webapp/actions/runs/48098625985)・PR [48098644162](https://github.com/deltapersonalgym-collab/3Dwebsite-creation-webapp/actions/runs/48098644162) とも合格。間に別のコミットはなく、比較元は `796141c`（コードは `d1f8bcd`）。独立監査で合格済みの P0-R-002（素材の差し替えの後の承認し直し、`d1f8bcd`）と P0-R-003（試験どうしの干渉、`53e34e8`）の修正はそのまま残し、回帰を再実行した（下）。

### VX-A-003（2 回目の再監査）— `804d795`

| 項目 | 内容 |
|---|---|
| 固定例 | 日本語の `/new` = ページ `p`、無関係な日本語の `/ko` = ページ `g`、韓国語は未公開、以前の書き手の `"ko/old": "p"`（韓国語の URL から作られた） |
| 再現（`d1f8bcd`） | `redirectTarget(manifest, "ko/old", "p")` が `"new"`、`computeRedirects` が言語なしの `"p"` を引き継ぐ（`{"ko/old":"p"}`）。記録：[vx-a-003-reaudit2.txt](p0/vx-a-003-reaudit2.txt) |
| 原因 | 読み手が、同じ公開版にある無関係な日本語のページ `/ko`（`g`）を、転送 `ko/old` と転送先 `p` の言語の根拠に使っていた |
| 修正 | 言語なしの値で旧URLの先頭がサイトの言語のコード（既定の言語を除く）のときは、**その旧URLでそのページを配信した成功した公開版の記録**（`site_publications.manifest` の `pages[旧URL].pageId = p` の言語）だけを証拠にする（`apps/web/src/server/publish/redirect-evidence.ts`、配信は公開版ごとに記憶し DB の失敗では証拠なしとして記録を残す）。証拠がなければ言語を決めない（配信は 404、作り直し・復元では記録しない）。新しい書き手は `redirectsVersion: 2` と言語つきの値だけを書く。公開済みの版は書き換えない |
| HTTP の結果（結合試験で観察） | 韓国語は未公開：`/ko/old` **404**、`/ko` **200**、`/new` **200**、`/old` 301 → `/new`。作り直し（`ko:p` に直る）・復元でも同じ。韓国語を再び公開：`/ko/old` **301 → `/ko/new`**、`/ko/new` 200。以前の書き手の公開版の転送表は不変 |
| 試験 | `seo.test.ts`「VX-A-003 再監査の固定例」「以前の形式…記録で言語を確かめて…」「新しい書き手の公開版（redirectsVersion 2）…」、日本語の言語のコードで始まる URL の互換の試験（既存、合格）。`publications.test.ts`「VX-A-003 再監査の固定例…」（配信中の版・作り直し・復元・韓国語の再公開） |
| 状態 | FIXED AND SELF-VERIFIED（P0 の最終の独立監査で合格：2026-12-09、`09b7ee2`） |

### D-13：AI の前のメールアドレスの確認と、利用者ごとの無料の枠 — `83a1a5b`

| 方針（製品責任者の承認済み） | 実装 | 試験 |
|---|---|---|
| 確認していない人は AI（初稿・部分修正・翻訳）を始められない。制作スタジオを開く・見本を手で編集・保存はできる。無料の試用に支払い情報は求めない | サーバーの受付（`requestAiRun`）で 403 `email_unverified`。確認メールの再送 `POST /api/v1/auth/verify-email/resend`（1人1時間3回）。招待の受諾（招待のメールの URL）でも確認済み | `ai-admission.test.ts`「未確認の人は…」「招待の受諾…」、E2E `d13-ai-admission.spec.ts`（PC・390px） |
| 1人1つの月の無料の枠（全組織で共通、組織を作っても・加わっても増えない） | 有料の契約のない組織（`free`）の依頼は `ai_runs.charge = 'personal'` として依頼した人の枠から引く（移行 0016）。月の区切りは Asia/Tokyo | 「無料の組織をいくつ作っても・加わっても枠は1つ…」 |
| 有料のチームはチームの枠。個人の枠を使い切っても有料のチームでは使える | `active`・`canceling`・`past_due` は `charge = 'org'`。個人の枠は見ない | 「有料のチームの依頼はチームの枠から引く…」、E2E の有料のチーム |
| 組織の上限・全体の上限は引き続き掛かる | 個人の枠 → 組織の上限 → 全体の上限の順に確かめる | 「組織の上限と全体の上限は…」 |
| 上限で止めるのは AI だけ。理由と戻る日を示す。手動の編集・保存・公開中のサイトは続く | 402 `ai_free_allowance_exhausted`・`ai_budget_exceeded`、503 `ai_platform_budget` に `resetAt`。画面（ja/en/ko）に理由・戻る日・再送のボタン | 上の試験で手動の編集・公開・配信を確認。E2E で日本語・English・한국어 |
| 金額は設定。本番の金額は P1 の計測の後。未設定で無料の上限なしにしない | `AI_FREE_ALLOWANCE_YEN`（未設定は 0：無料の AI なし、402 `ai_free_allowance_unavailable`）。試験は明示の値（結合 100 円・E2E 100 円）。`.env.example`・OPERATIONS.md に記載 | 「無料の枠の設定がなければ…」 |
| 組織をまたぐ同時の依頼・再送で一貫させ、1つの依頼を二重に数えない | （`83a1a5b` の時点。3 回目の再監査の指摘 3 で、作業の前の確保・精算に改めた：上の節）利用者ごとの勧告ロックの中で判定し、無料の枠の依頼は1人同時に1件（2件目は 409 `ai_free_busy`）。同じ `requestId` の再送は同じ実行を返す。ジョブの再配達でも原価は二重に記録しない（既存の試験） | 「別々の組織からの同時の依頼は1件だけ受け付け、再送は…」（3組織から同時に3件：1件受付・2件 409、再送は同じ実行、原価は1回分） |

画面（E2E の撮影。`a028e97` で撮り直し：1回の依頼の確保の額と残りを示す文言。E2E の試験用の設定は枠 100 円・確保 40 円。模擬の推論は単価 0 円のため、使い切りの状態は合成の利用の記録を DB に入れて作った）：[未確認（PC）](p0/d13-1-email-unverified.png)・[未確認（390px）](p0/d13-1-email-unverified-390.png)・[確認の後（PC）](p0/d13-2-verified.png)・[同（390px）](p0/d13-2-verified-390.png)・[使い切り：組織 A](p0/d13-3-free-exhausted-org-a.png)・[使い切り：組織 B](p0/d13-4-free-exhausted-org-b.png)・[有料のチームでは使える](p0/d13-5-paid-team-allowed.png)・[English](p0/d13-6-free-exhausted-en.png)・[한국어](p0/d13-7-free-exhausted-ko.png)・[組織の上限](p0/d13-8-org-limit.png)。

### D-14：復元の承認・請求書・自分の変更の承認の禁止 — `2d1dece`

| 方針（製品責任者の承認済み） | 実装 | 試験 |
|---|---|---|
| (a) 承認が必須の組織では、過去の公開版へ戻す前に、依頼した人とは別の承認者の新しい承認。承認は戻す先に結び付け、配信中の版・戻す先と公開日を示す | 承認の種類 `restore`（移行 0017：`kind`・戻す先・依頼の時の配信中の公開版）。依頼 `POST …/reviews/restore`（公開の権限）→ 承認（`site.approve`、依頼した人は不可）→ 実行（`restorePublication` が戻す先と今の配信中に結び付いた未使用の承認を確かめる、1回だけ） | `reviews-d14.test.ts`「承認が必須なら、依頼 → 別の承認者の承認 → 実行…」、E2E `d14-approval.spec.ts`（PC・390px） |
| 承認待ちの間は今の版を配信。依頼の後に配信中が変わったら新しい承認 | 承認待ちは承認の時に 409 `review_outdated`（無効にする）、承認済みは実行の時に 409 `restore_approval_outdated` | 「依頼・承認の後に配信中の公開版が変わったら…」 |
| 依頼・判断・実行を監査し、以前の公開の記録を残す | `site.restore.request`・`site.review.approve`／`reject`（`kind: restore`、戻す先・配信中の番号）・`site.publish.restore`（`reviewId`・承認者）。復元は新しい公開版を足し、以前の公開版の行は不変（試験で番号・状態・マニフェスト・承認を比較） | 同上（差し戻し・重複の依頼・自分の依頼の承認の拒否を含む） |
| 承認が任意の組織は、公開の権限で直ちに戻せる | 従来どおり（復元の承認の依頼は 400） | 「承認が任意の組織では…」 |
| (b) 請求書の一覧・金額・ダウンロードは所有者・管理者だけ（画面と API）。AI の利用・上限の表示は編集する役割も | 権限 `billing.view`（所有者・管理者）。他の役割は `invoices: null`・`canViewInvoices: false`、画面は制限の説明 | 「一覧・金額・リンクは所有者・管理者だけに返す…」、E2E（API で役割ごと、画面で所有者と編集者） |
| (c) 依頼した人と、候補の公開の差分に関わった人（所有者も）は承認できない。AI の提案を適用した人・素材を差し替えた人も | `review-eligibility.ts`：候補と配信中の公開版（未公開ならサイトの作成の版）の実際の差分（項目のパス、追加された要素の中を含む）を求め、基準の後の版のうち差分の項目を変えた版の作成者、その版の AI の依頼者・提案を適用した人、候補で使う素材を基準の後に差し替え・追加した人を担当者とする。403 `self_approval_forbidden`。画面に理由と担当者の名前 | 「A が変えた版を B が依頼しても A は承認できない…」「所有者も…差分の外の過去の編集（公開済み・元に戻した変更）の人は承認できる」「AI の依頼者・AI の提案を適用した人・素材を差し替えた人は承認できない」、E2E の管理者の拒否と承認者の承認 |
| 記録の欠けで自己承認を黙って通さない | （`2d1dece` の時点）作成者の記録のない版・素材の版が差分に関わるときは、承認者の明示の確認で承認できた。**3 回目の再監査の指摘 2 で改めた**（確認では承認させず、直すまで止める。上の節） | （置き換えた） |
| 1人の運用では承認を任意に。必須にするときは別の承認者が要ることを説明 | 組織の設定の説明（ja/en/ko）と、公開の画面の説明文 | E2E の設定の画面 |

以前の方針（T-67：承認が必須でも過去の公開版へは承認なしで戻せる）は D-14 で改めた。`enterprise.test.ts` の該当の試験は新しい方針（承認なしは 409、承認の後に戻せる、方針の変更の監査履歴）に書き換えた。

画面とトレース：[復元の依頼（PC）](p0/d14-1-restore-requested.png)・[同（390px）](p0/d14-1-restore-requested-390.png)・[承認（PC）](p0/d14-2-restore-approved.png)・[同（390px）](p0/d14-2-restore-approved-390.png)・[実行（PC）](p0/d14-3-restored.png)・[同（390px）](p0/d14-3-restored-390.png)・[差分に関わった管理者の承認の拒否](p0/d14-4-self-approval-blocked.png)・[請求書（所有者）](p0/d14-5-invoices-owner.png)・[請求書（編集者）](p0/d14-6-invoices-editor.png)・[組織の設定](p0/d14-7-settings-approval.png)。トレース（`npx playwright show-trace <zip>`）：[復元・公開担当](p0/trace-d14-restore-publisher.zip)・[復元・承認者](p0/trace-d14-restore-approver.zip)・[390px の公開担当](p0/trace-d14-restore-publisher-390.zip)・[390px の承認者](p0/trace-d14-restore-approver-390.zip)・[自己承認の拒否](p0/trace-d14-self-approval-admin.zip)・[承認者の承認](p0/trace-d14-self-approval-approver.zip)・[請求書・所有者](p0/trace-d14-invoices-owner.zip)・[請求書・編集者](p0/trace-d14-invoices-editor.zip)。

### 独立監査で合格済みの修正の回帰（P0-R-002・P0-R-003）

| 修正 | 再実行した回帰 | 結果 |
|---|---|---|
| P0-R-002（`d1f8bcd`、素材の差し替えの後の承認し直し） | `enterprise.test.ts`「素材の差し替えで無効になった承認から…（PR の指摘 4842001134）」、E2E `p0-reapproval.spec.ts`（PC・390px）。D-14 で承認の処理を変えたため影響あり | 合格（結合は全体の実行に含む。E2E は D-14 の対象の実行と `pnpm verify`）。証跡の画面・トレースは監査済みの版のまま残した |
| P0-R-003（`53e34e8`、`ai.test.ts` のジョブを自分の組織に限る） | `ai.test.ts`・`i18n-integrity.test.ts` を全体の実行で。新しい試験（`ai-admission.test.ts`・`reviews-d14.test.ts`）もワーカー・`run_at` の更新を自分の組織に限った | 合格 |

## 3 回目の再監査（対象 `2d1dece`／証跡の先頭 `c4ae1f1`）の指摘への対応

作業の前の確認（2026-12-08）：リモートと PR #1 の先頭は `c4ae1f1`、宛先は `8c9418d` のまま、作業ツリーは変更なし。VX-A-003 は合格。D-13・D-14 の指摘 3 件を、それぞれ1つのコミットで直した。P0-R-002（素材の差し替えの後の承認し直し）・P0-R-003 の修正は残し、回帰を再実行した。

### 指摘 1（D-14・R10）：公開の承認を、候補と差分の基準の配信中の公開版に結び付ける — `a9ad96e`

| 項目 | 内容 |
|---|---|
| `2d1dece` の挙動（コードで確認） | 公開の承認は版（候補）にだけ結び付いていた。`approvalForPublish` とビルドは素材の差し替えだけを確かめ、承認の後に配信中の公開版が変わっても（別の公開・復元）、前の公開版との差分で承認された承認で公開できた |
| 修正 | 承認に、承認の時に差分を評価した配信中の公開版を記録する（依頼の時にも記録し、承認の時に評価した基準で記録し直す。移行 0018 の `baseline_recorded`）。1つの判定 `approvalProblem` を、公開の受付・ビルドの開始・配信の切り替えの直前（サイトの行のロックの後）で使う。理由は `live_changed`（別の公開・復元）・`no_baseline`（移行前の承認）・`assets`（従来）。切り替えの直前に変わっていれば切り替えずに公開を失敗にする。使えない承認があっても同じ版の新しい依頼を受け付ける（使っていない承認は置き換え済み、監査 `site.review.outdated` に理由）。完了した公開の根拠の承認は「承認」のまま。配信中の公開版を作った承認は、差分がなければ使えない扱いにしない（素材だけの承認し直しの流れは従来どおり） |
| 試験 | `reviews-d14.test.ts`「承認の後に配信中の公開版が変わったら（復元）…」「受け付けた後、配信の切り替えの前に…（ビルドの間の変更）」「基準の記録がない以前の承認（移行の前）…」「配信中の公開版を作った承認は…P0-R-002 の流れ」。切り替えの直前の確認を外すと「ビルドの間」の試験が失敗することを確かめた。P0-R-002 の `enterprise.test.ts`（4842001134）と E2E `p0-reapproval.spec.ts` は合格 |
| 状態 | FIXED AND SELF-VERIFIED（P0 の最終の独立監査で合格：2026-12-09、`09b7ee2`） |

### 指摘 2（D-14・R10）：記録者を特定できない変更が残る候補は、承認者の確認では承認させない — `77ba40d`

| 項目 | 内容 |
|---|---|
| `2d1dece` の挙動（試験で確認） | 記録者が分からない変更があっても、承認者が `acknowledgeUnknownProvenance: true` を送れば承認できた（`2d1dece` の `reviews-d14.test.ts`「記録者が分からない変更は、明示の確認なしに承認できない（確認は承認と監査履歴に残る）」がこの挙動を確かめて合格していた）。版の作成者がなければ、AI の実行・監査履歴に記録があっても「分からない」と数えていた |
| 修正 | 人の特定に信頼できる来歴を使う：版の作成者、AI の実行の依頼者・提案を適用した人、素材の版の作成者、追記だけの監査履歴（`ai.run.requested`・`ai.proposal.applied`・`asset.upload`・`asset.replace`）の操作者の ID とメールアドレス。承認者は ID かメールアドレスで照合する。どの記録からも特定できない変更のうち、候補の中身として残るもの（その項目を最後に変えた版・使う素材の版）がある間は、誰も承認できない（409 `approval_provenance_unknown`、確認は受け付けない。列は移行 0019 で削除）。公開の受付も承認待ちのまま止まる。画面とエラーに該当の版・素材と直し方（ja/en/ko）：編集の権限を持つ人が該当の項目を編集し直す・公開中の内容に戻す・素材を差し替え直すと最後の書き手が特定でき、承認を依頼し直せる |
| 試験 | `reviews-d14.test.ts`「記録者が分からない変更が候補に残る間は、承認者の確認でも承認できず公開も止まる」（確認を送っても 409・理由と直し方・公開は止まる・差し戻しはできる）、「特定できる人が該当の項目を編集し直すと解消し…元に戻しても解消する」、「版の作成者の記録がなくても、AI の実行・素材の版・監査履歴の信頼できる記録で人を特定する」、「素材の使う版の記録者がどこにも残っていなければ止め、特定できる人が差し替え直すと解消する」 |
| 状態 | FIXED AND SELF-VERIFIED（P0 の最終の独立監査で合格：2026-12-09、`09b7ee2`） |

### 指摘 3（D-13）：無料の枠は作業の前に確保し、上限の中で推論し、終わったら精算する — `a028e97`

| 項目 | 内容 |
|---|---|
| `2d1dece` の挙動（試験で確認） | 受付は「使った額が枠未満か」だけを見て、1回の依頼の原価に上限がなかった。`2d1dece` の `ai-admission.test.ts` は、1回の成功した依頼の原価が枠全体（100 円）を超えること（`toBeGreaterThan(FREE_ALLOWANCE_YEN)`）を前提にして合格していた |
| 修正 | 受付の時に、1回の依頼（再試行を含む）が使える上限 `AI_FREE_RUN_MAX_YEN`（未設定は枠と同じ、枠より大きければ枠に切り詰める）を、利用者ごとの勧告ロックの中で枠から確保する（移行 0020 の `reserved_micro_yen`）。残りが確保の額に足りなければ 402（残り・確保の額・戻る日）。ジョブは推論の前ごとに「これまでの原価（前の試行の分を含む）＋この推論の最悪の原価」が確保を超えないか確かめ、超えるなら推論せずに止める（`ai_run_budget`、再試行しない、下書きは変わらない）。最悪の原価は、入力＝UTF-8 のバイト数＋会話の書式の分、出力＝`maxTokens`。待機中・実行中は確保の額を、終わったら実際の原価だけを数える（精算。残りは戻る）。組織をまたぐ同時の依頼は、確保の合計が枠を超えない分だけ受け付ける（以前の「同時に1件」の制限は外した）。同じ依頼の再送は二重に確保しない。有料のチームは確保なしでチームの枠 |
| 試験 | `ai-admission.test.ts`（9 件。試験用の設定：単価 100万トークンあたり 1,000 円・出力最大 1,000 トークン・枠 25 円・確保 20 円。模擬の部分修正の1回の推論は見込み約 10 円・実際約 4 円）：作業の前の確保で別の組織の依頼を断る、精算で戻る、2回の依頼で残りが確保の額を下回ったら全組織で止める（各依頼の原価は確保の額以下・合計は枠以下）、推論の前の停止（確保 5 円）・修正の推論での停止（確保 12 円）・再試行をまたぐ上限、有料のチーム、同時の依頼（枠 50 円で 2 件受付・1 件 402）と再送・精算の後の受付。`budget.test.ts`（見込みが模擬の実際の原価を下回らない、上限の判定）。上限の確認を外すと 2 件が失敗することを確かめた。E2E は試験用の枠 100 円・確保 40 円 |
| 状態 | FIXED AND SELF-VERIFIED（P0 の最終の独立監査で合格：2026-12-09、`09b7ee2`）。本番の枠と1回の確保の額は P1 の原価の計測の後に決める |

## 4 回目の再監査（対象 `a028e97`／証跡の先頭 `c66d1fb`）の指摘への対応

作業の前の確認（2026-12-09）：リモートと PR #1 の先頭は `c66d1fb`、宛先は `8c9418d` のまま、作業ツリーは変更なし。D-14 の 2 件（`a9ad96e`・`77ba40d`）は合格。残る D-13 の原価の数え方の指摘を1つのコミットで直した。

### 指摘 4（D-13）：確かめられない推論の原価を、押さえた額のまま数える — `7ae7e38`

| 項目 | 内容 |
|---|---|
| `a028e97` の挙動（コードと試験で確認） | `OpenAiCompatibleProvider` は `usage` の欠けた値を 0 にしていた（`usage?.prompt_tokens ?? 0`）。利用量の報告のない成功の応答は、`BudgetedProvider` を入力・出力 0 トークン（原価 0）で通り、確保は精算で枠に戻った。送った後の時間切れは原価を記録せずに再試行に回り、前の試行の原価は「記録された原価」だけで数えていた（時間切れの推論は 0） |
| 修正 | **利用量の区別**：推論サービスの `usage.prompt_tokens`・`completion_tokens` が両方とも 0 以上の整数のときだけ確かな利用量とする（明示の 0 は 0）。報告がない・負・小数・文字列・片方だけは「確かめられない」（`usageConfirmed: false`、0 で数えない）。失敗には要求が届いた可能性（`dispatched`）を付ける：送った後の時間切れ・中止・5xx・読めない応答・送った後の切断は「届いた可能性あり」、接続の拒否・名前解決の失敗・429・4xx・送る前の中止は「届いていない」。**推論1回ごとの記録**（移行 0021 の `ai_run_calls`、行レベルセキュリティ・FORCE）：推論の前に最悪の原価を押さえ（`pending`）、推論の後に、確かな利用量なら実際の原価で精算（`settled`）、確かめられなければ押さえた額のまま残す（`unconfirmed`）。届いていないと分かるものだけ 0 で精算する。精算の記録に失敗しても押さえが残る。**判定**：推論の前の押さえと確保の判定は、実行の行をロックした同じトランザクションで、前の試行・中断した推論の押さえ（`pending`・`unconfirmed`）を含めて行う（`ai_run_budget`）。**数え方**：実行の原価・無料の枠・組織と全体の上限は記録から数える（精算済みは確かな原価、それ以外は押さえた額）。押さえは実行が終わっても（成功・失敗・取り残しの確定）枠に戻さず、再試行・別の依頼の確保に使えない（利用量の `heldYen`）。**冪等**：記録は（実行・試行・番号）で一意、精算は押さえからの1回だけ。同じジョブの再配達は推論の記録を増やさない。**照合**：後から確かな利用量が分かったときだけ `settleCall` で `unconfirmed` を実際の原価に下げられる（「届いていない」への変更は受け付けない）。記録より前の試行の原価（実行の行だけにある分）は、次の推論の前に記録へ引き継ぐ |
| 試験（模擬の通信。有料の推論は使っていない） | `provider.test.ts`（4 件追加）：確かな利用量と明示の 0、報告がない・不正（負・文字列・小数・片方だけ・利用量なし）、送った後の時間切れ・中止・500・読めない応答は届いた可能性あり、閉じたポート・429・400・送る前の中止は届いていない。`budget.test.ts`（記録の単体）。`ai-usage-accounting.test.ts`（10 件。OpenAI 互換のアダプターを模擬の通信 `fetchImpl` でつなぎ、本物のジョブ・DB で実行。単価 100万トークンあたり 1,000 円・出力最大 1,000 トークン）：確かな利用量は実際の原価で精算し確保を戻す／明示の 0 は 0、報告なし・不正は押さえた額のまま（成功しても）／押さえは次の依頼の確保に使えず、「届いていない」への変更も受け付けず、確かな利用量の照合でだけ戻る（二度目の精算は変えない）／時間切れの押さえを残して再試行し合計で数える／再試行の前の照合を二重に数えない／記録より前の試行の原価の引き継ぎ／時間切れの押さえ＋次の見込みが確保を超えれば再試行で推論しない／ワーカーの中断で残った押さえを再試行が数え、終わっても戻さない（後の精算で実際の原価へ）／ジョブの喪失の確定でも押さえを数える／成功の後の再配達で二重に数えない。修正前の再現：利用量の確認を外す（常に確か）と 4 件、押さえを数えない（確かな原価だけ）と 7 件が失敗することを確かめた。D-13 の既存の試験（`ai-admission.test.ts` 9 件・`ai.test.ts`・E2E `d13-ai-admission.spec.ts`）は合格 |
| 状態 | FIXED AND SELF-VERIFIED（P0 の最終の独立監査で合格：2026-12-09、`09b7ee2`）。本番の枠・1回の確保の額と、推論サービスごとの原価の上限の確かめ（見込みの前提）・照合の方法は P1 |

### `pnpm verify` で見つけた既存の不具合：監査履歴の絞り込みの表示の上書き — `2494244`

| 項目 | 内容 |
|---|---|
| 見つけた経緯 | `7ae7e38` の `pnpm verify` の E2E で、`enterprise.spec.ts`「監査履歴：担当者・版・時刻で照合でき、CSV に書き出せる…」が1回失敗した（分類とサイトを続けて「すべて」に変えた後、表に「招待から参加」が出ない）。同じコードで E2E の全体を再実行すると 87 件合格。D-13 の変更とは関係しない、M09-d からの既存の不具合 |
| 原因 | 監査履歴の画面は条件を変えるたびに読み込み、届いた応答をそのまま表示していた。前の条件（サイトで絞った）の応答が後の条件の応答より遅れて届くと、表示が前の条件の結果で上書きされる |
| 修正 | 最後の読み込みの応答だけを表示に使う（`AuditClient.tsx`。続きの読み込みの応答も、その後に条件を変えていれば捨てる） |
| 試験 | E2E `enterprise.spec.ts`「監査履歴：条件を続けて変えても、遅れて届いた前の条件の結果で表示を上書きしない」（サイトで絞った応答だけを 1.5 秒遅らせて順序を固定）。修正前のビルドでは失敗し、修正後のビルドでは 3 回続けて合格した。再試行や skip で通してはいない |
| 状態 | FIXED AND SELF-VERIFIED（P0 の最終の独立監査で合格：2026-12-09、`09b7ee2`） |

## 5 回目の再監査（対象 `2494244`／証跡の先頭 `6ac8248`）の指摘への対応

作業の前の確認（2026-12-09）：リモートと PR #1 の先頭は `6ac8248`、宛先は `8c9418d` のまま、作業ツリーは変更なし。成功の応答で利用量の報告がない・不正なときの押さえ（4 回目の指摘）と、監査履歴の画面の修正（`2494244`）は合格。残る D-13 の指摘を1つのコミットで直した。

### 指摘 5（D-13）：HTTP の誤りの応答を、状態コードだけで「届いていない」としない — `09b7ee2`

| 項目 | 内容 |
|---|---|
| `2494244` の挙動（コードと試験で確認） | OpenAI 互換のアダプターは、HTTP 429 とほかの 4xx（408 を含む）の応答を「届いていない」（`dispatched: false`）として、精算を `not_dispatched`（原価 0）にしていた。4 回目の節の「届いていないと分かるもの（接続の拒否・名前解決の失敗・429・4xx・送る前の中止）」はこの扱いの記録で、`09b7ee2` で改めた。状態コードだけでは、要求が推論サービスに届いていないことも、原価が発生していないことも言えない |
| 修正 | HTTP の誤りの応答（408・429・ほかの 4xx・5xx）は要求が届いたものとする（`dispatched: true`）。応答の本文に確かな利用量の報告（`usage.prompt_tokens`・`completion_tokens` がともに 0 以上の整数。明示の 0 を含む）があればその原価で精算し、なければ押さえたまま残す（`unconfirmed`）。推論サービスごとの「原価なし」の保証は使わない（P1 で推論サービスごとに確かめる）。再試行の可否は精算と別に状態コードで決める（従来どおり：429・5xx は再試行、408 とほかの 4xx は再試行しない）。0 で精算するのは、送る前の失敗だと分かるもの（接続の拒否・名前解決の失敗・経路なし・送る前の中止）だけ（従来どおり） |
| 試験（模擬の通信。有料の推論は使っていない） | `provider.test.ts`（2 件追加、1 件を改めた）：408・429・400・500 の応答は届いたもので、利用量の報告がなければ確かめられない（再試行の可否は従来どおり）、片方だけの利用量は確かでない、誤りの応答の確かな利用量（429 の明示の 0、503 の 1,200／50）を読む、「届いていない」は接続の拒否と送る前の中止だけ。`budget.test.ts`（1 件追加）：誤りの応答は確かな利用量があればその原価、なければ押さえたまま。`ai-usage-accounting.test.ts`（5 件追加、計 15 件。本物のジョブ・DB）：408 は押さえたまま失敗で終わり、枠に戻らず次の依頼の確保にも使えない（402）／429 の押さえは再試行に使えない（確保 15 円：押さえ約 10 円＋次の見込み約 10 円で、再試行は推論せず `ai_run_budget`）／429 の後の再試行は押さえを数えて推論し、押さえと実際の原価の合計で数える／確かな 0 の利用量が付いた 429 は 0 で精算し、同じ確保 15 円で再試行できる／接続の拒否は 0 で精算して再試行できる。修正前の再現：`provider.ts` を `2494244` に戻すと、新しい試験のうち 5 件（408・429 の精算と押さえ、誤りの応答の利用量）が失敗する（確かな 0 の 429 と接続の拒否の 2 件は、従来も 0 で精算していたため修正前も合格） |
| 状態 | FIXED AND SELF-VERIFIED（P0 の最終の独立監査で合格：2026-12-09、`09b7ee2`）。推論サービスごとの「原価なし」の保証の確かめは P1 |

## 試験の結果（自己検証）

### 最後のコードの版 `09b7ee2`（5 回目の再監査の指摘の修正）

手元の実行は前回と同じく、git 管理外の `apps/web/.env`・`apps/web/.data/` を退避した状態で行った。

| 検査 | コマンド | 結果（`09b7ee2`） |
|---|---|---|
| まとめ | `pnpm verify` | 「すべての検査に合格しました (09b7ee2)」 |
| 整形・lint・型・移行の差分 | `pnpm format:check`・`pnpm lint`・`pnpm typecheck`・`pnpm db:check` | 合格（移行の追加なし） |
| ワークフローの検査 | `actionlint` | 手元は未導入のため未実行（CI で実行） |
| 単体・結合 | `pnpm test` | 合格 **463** 件（web 397・site-schema 48・extension-sdk 13・sample-extension 5）、失敗 0、skip 0 |
| 対象を絞った回帰 | `vitest run src/server/ai ai-usage-accounting.test.ts ai.test.ts ai-admission.test.ts migrate.test.ts` | 85 件合格（`ai-usage-accounting` 15 件・`provider` 12 件を含む）。`provider.ts` を `2494244` に戻すと 5 件が失敗することを確かめた |
| ビルド | `pnpm build` | 合格 |
| E2E（PC 1280×720・幅 390×844） | `pnpm test:e2e` | 合格 **88**、失敗 0、skip 30（端末を限定した試験の、もう一方の端末での実行） |
| CI | GitHub Actions | `09b7ee2`：push の run [48233793281](https://github.com/deltapersonalgym-collab/3Dwebsite-creation-webapp/actions/runs/48233793281)・プルリクエストの run [48233801391](https://github.com/deltapersonalgym-collab/3Dwebsite-creation-webapp/actions/runs/48233801391)（verify・image とも合格） |

### 以前のコードの版 `2494244`（4 回目の再監査の指摘の修正）

手元の実行は前回と同じく、git 管理外の `apps/web/.env`・`apps/web/.data/` を退避した状態で行った。

| 検査 | コマンド | 結果（`2494244`） |
|---|---|---|
| まとめ | `pnpm verify` | 「すべての検査に合格しました (2494244)」 |
| 整形・lint・型・移行の差分 | `pnpm format:check`・`pnpm lint`・`pnpm typecheck`・`pnpm db:check` | 合格（移行 0021 を追加。`schema.ts` と一致。新しい表も行レベルセキュリティ・FORCE と方針あり：`migrate.test.ts`） |
| ワークフローの検査 | `actionlint` | 手元は未導入のため未実行（CI で実行） |
| 単体・結合 | `pnpm test` | 合格 **455** 件（web 389・site-schema 48・extension-sdk 13・sample-extension 5）、失敗 0、skip 0 |
| 対象を絞った回帰 | `vitest run ai-usage-accounting.test.ts provider.test.ts budget.test.ts pipeline.test.ts ai.test.ts ai-admission.test.ts migrate.test.ts` | 合格（`ai-usage-accounting` 10 件・`provider` 10 件を含む）。修正の一部を外すと失敗することを確かめた（上の節） |
| ビルド | `pnpm build` | 合格 |
| E2E（PC 1280×720・幅 390×844） | `pnpm test:e2e` | 合格 **88**、失敗 0、skip 30（端末を限定した試験の、もう一方の端末での実行）。D-13 の画面と、監査履歴の表示の順序の試験を含む |
| CI | GitHub Actions | `2494244`：push の run [48214409061](https://github.com/deltapersonalgym-collab/3Dwebsite-creation-webapp/actions/runs/48214409061)・プルリクエストの run [48214416080](https://github.com/deltapersonalgym-collab/3Dwebsite-creation-webapp/actions/runs/48214416080)（verify・image とも合格） |

### 以前のコードの版 `a028e97`（3 回目の再監査の指摘 1〜3 の修正）

手元の実行は前回と同じく、git 管理外の `apps/web/.env`・`apps/web/.data/` を退避した状態で行った。

| 検査 | コマンド | 結果（`a028e97`） |
|---|---|---|
| まとめ | `pnpm verify` | 「すべての検査に合格しました (a028e97)」 |
| 整形・lint・型・移行の差分 | `pnpm format:check`・`pnpm lint`・`pnpm typecheck`・`pnpm db:check` | 合格（移行 0018・0019・0020 を追加。`schema.ts` と一致） |
| ワークフローの検査 | `actionlint` | 手元は未導入のため未実行（CI で実行） |
| 単体・結合 | `pnpm test` | 合格 **437** 件（web 371・site-schema 48・extension-sdk 13・sample-extension 5）、失敗 0、skip 0 |
| 対象を絞った回帰 | `vitest run reviews-d14.test.ts`・`ai-admission.test.ts`・`budget.test.ts`・`enterprise.test.ts`・`publications.test.ts`・`billing.test.ts` | `reviews-d14` 15 件・`ai-admission` 9 件（3 回連続）・`budget` 3 件・承認／公開／請求の既存 71 件、すべて合格。上限の確認・切り替えの直前の確認を外すと該当の試験が失敗することを確かめた |
| ビルド | `pnpm build` | 合格 |
| E2E（PC 1280×720・幅 390×844） | `pnpm test:e2e` | 合格 **87**、失敗 0、skip 29（端末を限定した試験の、もう一方の端末での実行）。D-13 の画面（文言の変更を含む）・D-14 の画面・P0-R-002 の `p0-reapproval.spec.ts` を含む |
| CI | GitHub Actions | `a028e97`：push の run [48188688757](https://github.com/deltapersonalgym-collab/3Dwebsite-creation-webapp/actions/runs/48188688757)・プルリクエストの run [48188696162](https://github.com/deltapersonalgym-collab/3Dwebsite-creation-webapp/actions/runs/48188696162)（verify・image とも合格） |

### 以前のコードの版 `2d1dece`（2 回目の再監査の VX-A-003・D-13・D-14）

手元の実行は前回と同じく、git 管理外の `apps/web/.env`・`apps/web/.data/` を退避した状態で行った。

| 検査 | コマンド | 結果（`2d1dece`） |
|---|---|---|
| まとめ | `pnpm verify` | 「すべての検査に合格しました (2d1dece)」 |
| 整形・lint・型・移行の差分 | `pnpm format:check`・`pnpm lint`・`pnpm typecheck`・`pnpm db:check` | 合格（移行 0016・0017 を追加。`schema.ts` と一致） |
| ワークフローの検査 | `actionlint` | 手元は未導入のため未実行（CI で実行） |
| 単体・結合 | `pnpm test` | 合格 **425** 件（web 359・site-schema 48・extension-sdk 13・sample-extension 5）、失敗 0、skip 0。新しい試験：`ai-admission.test.ts` 7 件（3 回連続で合格）、`reviews-d14.test.ts` 8 件（2 回連続で合格）。`seo.test.ts`・`publications.test.ts` の VX-A-003 |
| ビルド | `pnpm build` | 合格 |
| E2E（PC 1280×720・幅 390×844） | `pnpm test:e2e` | 合格 **87**、失敗 0、skip 29（端末を限定した試験の、もう一方の端末での実行。前回の 25 件に、D-13・D-14 の PC だけの試験 4 件の幅 390 での実行が加わった） |
| 対象を絞った E2E（撮影つき） | `E2E_SHOTS=docs/evidence/p0 … playwright test e2e/d13-ai-admission.spec.ts`、同 `e2e/d14-approval.spec.ts e2e/p0-reapproval.spec.ts e2e/enterprise.spec.ts e2e/publish.spec.ts e2e/billing.spec.ts`、`e2e/i18n.spec.ts e2e/ai.spec.ts e2e/p0-integrity.spec.ts` | d13：4 合格・2 skip。d14 と承認・公開・請求の既存：30 合格・20 skip・失敗 0。i18n・ai・p0-integrity：合格（同じ実行の d13 の 3 件の失敗は試験の側の問題で、依頼文と時間を直して上の再実行で合格） |
| CI | GitHub Actions | `2d1dece`：push の run [48116590223](https://github.com/deltapersonalgym-collab/3Dwebsite-creation-webapp/actions/runs/48116590223)・プルリクエストの run [48116610851](https://github.com/deltapersonalgym-collab/3Dwebsite-creation-webapp/actions/runs/48116610851)（verify・image とも合格）。`83a1a5b`（D-13 まで）：PR の run [48113435213](https://github.com/deltapersonalgym-collab/3Dwebsite-creation-webapp/actions/runs/48113435213) 合格、push の run 48113419018 は次の push で取り消し（同じブランチの新しい実行に置き換え） |

### 以前のコードの版 `d1f8bcd`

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
| R05 公開・復元 | 承認後に原文・素材が変わったときの公開の拒否、言語ごとの転送（以前の転送表は転送と転送先に固有の記録だけで言語を決める）、内部の経路の非表示、承認が必須の組織の復元の承認（D-14）。既存の中断・連打・復元の試験は合格 |
| R06 SEO・LLMO | 転送の後も hreflang・正規 URL・サイトマップが新しい URL で一致することを試験 |
| R07 問い合わせ・計測 | 変更なし（既存の E2E 合格） |
| R08 拡張エコシステム | 変更なし（既存の試験合格） |
| R09 契約・利用量 | アーカイブからの復帰の上限、組織の作成の回数、AI の失敗時の利用量、利用者ごとの無料の AI の枠とメールの確認（D-13） |
| R10 企業運用 | 招待・所有者・承認と素材・アーカイブの権限・問い合わせの範囲。組織をまたぐ分離の確認。D-14 で追加：A の変更を B が依頼しても A は承認できない、関わっていない承認者は承認できる、差分の外の過去の編集の人は承認できる、AI の提案の適用・素材の差し替え、記録者の欠け、請求書の画面と API、復元の承認・差し戻し・重複の依頼・配信中の変更・承認が任意の組織 |
| R11 性能・可用性 | CLS の原因の特定と修正（上の節）。配備先での再計測は D-01・D-12 待ち |
| R12 本番運用・災害復旧 | 変更なし（移行の追加なし。空の DB・既存データの DB の移行の試験は合格） |

## P0-06 組織の分離と権限の確認

調べた範囲：`apps/web/src/app/api/**` の全ルート（組織は URL と会員の確認で解決し、本文の組織 ID を信じない）、子の要素（版・AI の実行・公開版・承認・ドメイン・事実・フォーム・拡張の配送・共有）のサイトと組織への結びつき、AI の実行の作成・適用・破棄・中止の権限、素材と書き出し（組織の条件つき、公開の URL・署名つき URL なし）、ジョブ（ジョブの組織で読み直し、依頼者の権限を再確認）、`withSystem`（認証・共有のトークン・ホストの照合・課金の通知など、要求から届くものはすべて安全と判断）、行レベルセキュリティ（組織のデータを持つ 32 表すべてに ENABLE・FORCE と方針）。組織をまたぐ読み書きの穴は見つからなかった。見つかった組織の中の穴は上の表（P0-06-A〜K）。

## 製品責任者の判断（D-13・D-14 は承認済み）

| ID | 方針 | 状態 |
|---|---|---|
| D-13 | AI の前のメールアドレスの確認、利用者ごとの月の無料の枠（全組織で1つ）、有料のチームはチームの枠、組織と全体の上限は継続 | **製品責任者の承認済み（2026-12-08）**。実装 `83a1a5b`（再監査の修正 `a028e97`・`7ae7e38`・`09b7ee2`）、自己検証済み、独立監査で合格（2026-12-09）。**本番の枠の金額は P1 の原価・品質の計測の後に決める（未設定の間は無料の AI なし）**。残件は P1-D13-1〜6 |
| D-14 | 承認が必須の組織の復元に別の承認者の承認、請求書は所有者・管理者だけ、公開の差分に関わった人は承認できない | **製品責任者の承認済み（2026-12-08）**。実装 `2d1dece`（再監査の修正 `a9ad96e`・`77ba40d`）、自己検証済み、独立監査で合格（2026-12-09） |

## 制約・未検証

- 実モデル・有料の推論・外部サービス（Stripe・メール・DNS・Search Console）は使っていない（P0 の指示どおり）。
- 実機（iOS Safari・Android Chrome）とブランド担当のレビューは D-04 待ち。今回の画面の確認は Chromium の headless。
- 性能の値はローカル（通信の制限なし）。配備先での R11 の計測は D-01・D-12 待ち。
- 所有者の同時削除（P0-06-F）は、修正前にも試験が合格したため、ロックの効果は決定的には示せていない。
- D-13：本番の無料の AI の枠の金額 `AI_FREE_ALLOWANCE_YEN` と、1回の依頼の確保の額 `AI_FREE_RUN_MAX_YEN` は未設定（P1 の原価・品質の計測の後に製品責任者が決める。未設定の枠は 0）。E2E の模擬の推論は単価 0 円のため、使い切りの画面は合成の利用の記録で作った（結合試験は試験用の単価で、実際の模擬の実行の原価と確保・精算を確かめた）。推論の最悪の原価の見込みは、入力のトークン数が UTF-8 のバイト数（＋会話の書式の分）を超えないこと（バイト単位の BPE）と、配信が `max_tokens` を守ることを前提にする。前提を外れる配信（実モデル）は P1 で確かめる。前提を外れて見込みを超える原価が返っても、実際の原価をそのまま記録する（枠の計算は正しく、その依頼だけが確保を超える）。
- D-14：記録者の特定は、版・AI の実行・素材の版・監査履歴の ID とメールアドレスで行う。どれにも残らない変更は、直すまで誰も承認できない（承認者の確認では解消しない）。ブランドの固定と復元の関係（P0-06-I）は対象外。
- D-13（4 回目の再監査）：確かめられない推論は最悪の原価の見込み（押さえ）で数える。照合（`settleCall`）の呼び出し口はあるが、推論サービスの記録と突き合わせる仕組み・画面・API はまだない（推論サービスを決める P1 で用意する）。それまでは押さえたまま枠に戻らない（利用者に不利な側に倒している）。見込みの前提（入力のトークン数が UTF-8 のバイト数＋書式の分を超えない、配信が `max_tokens` を守る）が実際の推論サービスで成り立つかは P1 で推論サービスごとに確かめる。「届いていない」として 0 で精算するのは送る前の失敗だと分かるもの（接続の拒否・名前解決の失敗・経路なし・送る前の中止）だけで、HTTP の誤りの応答は確かな利用量の報告がなければ押さえる（5 回目の再監査）。推論サービスが状態コードごとに「原価なし」を保証するなら押さえを外せるが、その保証の確かめは P1（それまでは使わない）。推論の前の押さえの記録は推論ごとに DB の1回の書き込みを足す。
- 独立監査（ChatGPT）：3 回目の再監査で VX-A-003 は合格、4 回目の再監査で D-14 の 2 件（`a9ad96e`・`77ba40d`）は合格、5 回目の再監査で 4 回目の指摘の修正（成功の応答の利用量の欠け・不正の押さえ）と監査履歴の画面の修正 `2494244` は合格。5 回目の再監査の指摘（D-13、HTTP の誤りの応答）の修正 `09b7ee2` を含め、最終の再監査（対象 `09b7ee2`／`8898130`）で P0 は合格（2026-12-09）。

## P1 への引き継ぎ（AI の構成）

- D-13 の残件（本番の金額、最悪の原価の見込みの前提・「原価なし」の保証・要求が届いたかの判定の確かめ、推論サービスの記録との照合の仕組み、記録の負荷の計測）は P1-D13-1〜6 として [開発計画](../DEVELOPMENT_PLAN.md#p0-から-p1-に引き継いだ残件d-13) に引き継いだ。
- 推論の境界（`InferenceProvider`）はメッセージと JSON だけに依存し、モデルの事業者・オープンウェイトのモデルに入れ替えられる。P0 で、モデルの出力の検証（型付きの操作・範囲・許可した項目・人が決める操作の拒否・禁止の名前）をモデルの外に置いた。P1 で計画・評価・自己修正の段を足すときも、この検証を最後の関門として残す。
- 訳は「原文の目印（h）つきの項目」で、AI の訳・人の確認・公開の検査が同じ判定を使う。多言語の推論の評価データ（日本語・英語・韓国語）を作るときも、この単位で採点できる。
- 提案（propose）は基準の版・対象・原文の目印に結びつく。P1 の反復の自己修正では、各反復の結果を提案として持ち、適用の前に鮮度を確かめる形にできる。
- 画面の評価（P1）のために、今回の撮影の仕組み（3業種 × 端末 × 言語 × 条件、CLS の発生源つき）を評価データの作成に使える（いまは手元のスクリプト。P1 で試験の仕組みに取り込む）。

## 監査の再現手順

ChatGPT（監査）が同じ結果を再現する手順。秘密の値は不要（試験用の値だけを使う）。

```bash
git fetch origin fix/voxigon-p0-integrity && git checkout 09b7ee2   # 最後のコードの版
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
| 3 回目の再監査 1（承認と配信中の公開版） | `pnpm --filter @mirai/web exec vitest run src/server/services/reviews-d14.test.ts -t "結び付く"` | `apps/web/src/server/services/publish-build.ts` の切り替えの直前の確認（`if (issue) throw new ApprovalOutdated(issue)`）を外すと「ビルドの間の変更」が失敗する |
| 3 回目の再監査 2（記録者が分からない変更） | `pnpm --filter @mirai/web exec vitest run src/server/services/reviews-d14.test.ts -t "記録者\|来歴\|素材の使う版"` | `2d1dece` では承認者の確認（`acknowledgeUnknownProvenance`）で承認できた（同じ版の試験がそれを確かめていた） |
| 3 回目の再監査 3（無料の枠の確保） | `pnpm --filter @mirai/web exec vitest run src/server/services/ai-admission.test.ts src/server/ai/budget.test.ts` | `apps/web/src/server/services/ai.ts` の上限の確認（`run.charge === 'personal'` の `BudgetedProvider`）を外すと 2 件が失敗する。`2d1dece` では1回の依頼の原価が枠全体を超えた |
| 5 回目の再監査（D-13、HTTP の誤りの応答） | `pnpm --filter @mirai/web exec vitest run src/server/ai/provider.test.ts src/server/ai/budget.test.ts src/server/services/ai-usage-accounting.test.ts` | `git checkout 2494244 -- apps/web/src/server/ai/provider.ts` の後に同じ試験を実行すると 5 件が失敗する（408・429 が原価 0 で精算され、押さえが再試行で使われる）。確かめた後は `git checkout 09b7ee2 -- apps/web/src/server/ai/provider.ts` で戻す |
| 4 回目の再監査（D-13、確かめられない原価） | `pnpm --filter @mirai/web exec vitest run src/server/services/ai-usage-accounting.test.ts src/server/ai/provider.test.ts src/server/ai/budget.test.ts` | `apps/web/src/server/ai/provider.ts` の `usageConfirmed` を常に `true` にすると 4 件、`apps/web/src/server/services/ai-metering.ts` の `ledgerChargedSql` で押さえ（`else c.hold_micro_yen`）を `else 0` にすると 7 件が失敗する。`a028e97` では利用量の報告のない応答が原価 0 で精算された |
| 監査履歴の表示の順序（`2494244`） | `pnpm --filter @mirai/web test:e2e e2e/enterprise.spec.ts --project=desktop`（ビルドの後。`--` を付けると全体が実行される） | `apps/web/src/app/app/[orgSlug]/audit/AuditClient.tsx` を `7ae7e38` に戻してビルドすると「監査履歴：条件を続けて変えても…」が失敗する |
| 2 回目の再監査（VX-A-003） | `pnpm --filter @mirai/web exec vitest run src/server/publish/seo.test.ts src/server/services/publications.test.ts -t "VX-A-003 再監査の固定例"` | `d1f8bcd` では固定例で `redirectTarget` が `new`、`computeRedirects` が `{"ko/old":"p"}`（[記録](p0/vx-a-003-reaudit2.txt)） |
| D-13 | `pnpm --filter @mirai/web exec vitest run src/server/services/ai-admission.test.ts`、`pnpm --filter @mirai/web test:e2e -- e2e/d13-ai-admission.spec.ts` | `d1f8bcd` には受付の判定がない（未確認でも依頼でき、組織ごとの枠だけ） |
| D-14 | `pnpm --filter @mirai/web exec vitest run src/server/services/reviews-d14.test.ts`、`pnpm --filter @mirai/web test:e2e -- e2e/d14-approval.spec.ts` | `d1f8bcd` では承認が必須でも復元に承認が要らず、請求書は全員に返り、差分に関わった人も承認できる |
| 再監査 1（VX-A-003、`ba1d5f5`） | `804d795` で 2 回目の再監査の試験に置き換えた（上の行）。互換の試験は `-t "言語のコードで始まる"` | `ba1d5f5` の時点では `apps/web/src/server/publish/seo.ts` を `4e51b15` に戻すと 3 件失敗（`ko/old` が `new` へ） |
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

