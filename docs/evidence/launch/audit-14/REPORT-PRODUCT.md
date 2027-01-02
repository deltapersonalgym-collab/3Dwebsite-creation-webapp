# voxigon 独立監査 14 回目（3/3：画面・3D・文章・公開したページ）報告書

---

## 1. 結論

**判定：差し戻し**

黒を基調とした全体の造形、余計な装飾や AI 特有の決まり文句を排した文章設計、静止画から 3D への引き継ぎ、文字単位の書体サブセット配信、モバイル向けの `@media (pointer: coarse)` 設計など、基盤の完成度は非常に高い水準にあります。一方で、**「制作スタジオの編集データ消失」「3 言語編集時の原文破壊」「公開サイトのバッジと 3D 操作ボタンの重なり」「法的記載・料金表記の食い違い」**など、公開前に修正が必要な重大な不具合が複数確認されました。

### 公開前に修正が必須のもの（公開ブロッカー）
- **高（3 件）**：
  - `LA-C-201`：制作スタジオからの画面内遷移（戻る・公開へ進む）で未保存・オフライン・競合・ログアウト中の編集が警告なく失われる／モバイルのバックグラウンド移行時に保留編集が確定されない
  - `LA-C-202`：翻訳版（英語・韓国語）の編集中に既定言語（原文）の文章や 3D 設定を破壊・上書きする 3 つの経路
  - `LA-C-203`：連続入力（バースト）中の操作で、直前の編集が古い確定データで黙って上書きされ巻き戻る
- **中（8 件）**：
  - `LA-C-204`：Free プランの公開サイト（デスクトップ）で「Made with voxigon」バッジが 3D の一時停止ボタン・**「3Dで表示」**ボタンに重なり押せない
  - `LA-C-205`：翻訳版で 3D の適用範囲を「この言語のみ」にすると、オブジェクト編集・3D 直接操作・カメラ回転が一切効かなくなり誤解を招くエラーが出る
  - `LA-C-206`：トップページ埋め込みスタジオで 3D 操作ヒントが「エディターを試す」ボタンと重なる（`front-studio.jpg` で実見確認）
  - `LA-C-207`：トップページで 3D 自動起動が抑止される環境（ソフトウェア GPU・データ節約）に「3Dで表示」ボタンが出ず、画像差し替えデモも無反応になる
  - `LA-C-208`：公開ページのスマホ・タッチ端末でモバイルメニューがページ内リンク・外側タップ・Escape で閉じず、主要操作部品の高さが 44px 未満
  - `LA-C-209`：プライバシーポリシー（3 言語）が「管理画面から名前の変更ができる」と記載しているが、アカウント画面に表示名の変更機能がない
  - `LA-C-210`：Enterprise プランの上限表記が、料金ページ（`〜から`）と管理画面「契約・請求」（固定値）で食い違っている
  - `LA-C-211`：英語・韓国語の公開前検査でロゴ／アイコン由来（ページ未紐づき）の指摘が日本語のまま表示される
- **低（1 件・公開前の修正を推奨）**：
  - `LA-C-215`：証跡文書（`src/docs/evidence/launch/README.md` 4 節）の転送量説明が測定実装と食い違っている

### 公開後でもよいもの
- **中（3 件）**：`LA-C-212`（追加パネル「＋」起動時に「3D」タブが切り替わらない）、`LA-C-213`（素材一覧の「権利未確認」が色の丸点のみ）、`LA-C-214`（契約状態変更後に画面上部の契約警告バナーが古いまま残る）
- **低（3 件）**：`LA-C-216`（韓国語 UI・LP の助詞誤り・用語ゆれ・不自然な直訳）、`LA-C-217`（日本語・英語の文言不一致と英米つづり混在）、`LA-C-218`（公開ページの `<nav>` ラベル重複とレイヤー折り畳みボタンのキーボード到達不可）

---

## 2. 確かめた範囲

※ 本監査は**静的コード閲覧と添付スクリーンショットの確認のみ**で実施しました。ビルド・単体試験・E2E 試験・ブラウザーでの実動作は一切実行していません。

### 実際に読んだファイル・画像
- **方針・仕様・証跡・差分一覧**：
  - [AUDIT_PROMPT_PRODUCT.md](AUDIT_PROMPT_PRODUCT.md)
  - [changed-files.txt](diff/changed-files.txt)、[commits.txt](diff/commits.txt)
  - [DESIGN.md](src/docs/DESIGN.md)、[PRODUCT_PLAN.md](src/docs/PRODUCT_PLAN.md)、[RELEASE_ACCEPTANCE.md](src/docs/RELEASE_ACCEPTANCE.md)、[DECISIONS.md](src/docs/DECISIONS.md)（全編 T-1〜T-137）、[README.md](src/docs/evidence/launch/README.md)
- **画面写真（`pictures/` 全 13 枚をすべて高解像度で目視確認）**：
  - [front.jpg](pictures/front.jpg)、[front-studio.jpg](pictures/front-studio.jpg)、[studio.jpg](pictures/studio.jpg)、[dashboard.jpg](pictures/dashboard.jpg)、[publish.jpg](pictures/publish.jpg)、[pricing.jpg](pictures/pricing.jpg)、[site.jpg](pictures/site.jpg)、[front-phone.jpg](pictures/front-phone.jpg)、[site-phone.jpg](pictures/site-phone.jpg)、[overview-front.jpg](pictures/overview-front.jpg)、[overview-studio.jpg](pictures/overview-studio.jpg)、[overview-admin.jpg](pictures/overview-admin.jpg)、[overview-phones.jpg](pictures/overview-phones.jpg)
- **言葉・辞書・テンプレート・法務文書**：
  - `src/apps/web/src/i18n/messages/` 配下全辞書（`common.ts`, `auth.ts`, `errorPage.ts`, `errors.ts`, `upgrade.ts`, `without-ai.ts`, `demo.ts`, `canvas.ts`, `editor.ts`, `studio.ts`, `sites.ts`, `security.ts`, `inspector.ts`, `panels.ts`, `publish.ts`, `content.ts`, `org.ts`, `extend.ts`, `nav.ts`）
  - [format.ts](src/apps/web/src/i18n/format.ts)、[plan-text.ts](src/apps/web/src/i18n/plan-text.ts)、[official-extensions.ts](src/apps/web/src/i18n/official-extensions.ts)、[insight-text.ts](src/apps/web/src/i18n/insight-text.ts)
  - [texts.ts](src/apps/web/src/marketing/texts.ts)、[measured.ts](src/apps/web/src/marketing/measured.ts)、[measure-published.ts](src/apps/web/scripts/measure-published.ts)、[error-texts.ts](src/apps/web/src/server/error-texts.ts)、[templates/index.ts](src/apps/web/src/templates/index.ts)、[wording.test.ts](src/apps/web/src/app/wording.test.ts)、[hover.test.ts](src/apps/web/src/app/hover.test.ts)
  - [terms.ts](src/apps/web/src/marketing/legal/terms.ts)、[privacy.ts](src/apps/web/src/marketing/legal/privacy.ts)、[disclosure.ts](src/apps/web/src/marketing/legal/disclosure.ts)、[LegalPage.tsx](src/apps/web/src/marketing/legal/LegalPage.tsx)
- **トップページ・公開ページ・`/try`**：
  - `src/apps/web/src/app/(marketing)/`（`page.tsx`, `pricing/page.tsx`, `enterprise/page.tsx`, `templates/[key]/page.tsx`）、`src/apps/web/src/app/try/`（`page.tsx`, `Try.tsx`）
  - `src/apps/web/src/marketing/`（`PublicPage.tsx`, `HeaderTone.tsx`, `LanguageMenu.tsx`, `marketing.css`, `pricing/PlanTable.tsx`, `pricing/rows.ts`, `pricing/pricing.css`, `enterprise/InquiryForm.tsx`）および `marketing/home/` 配下全コンポーネント・CSS（`Stage.tsx`, `Editor.tsx`, `EditorPicture.tsx`, `Templates.tsx`, `TemplateIndex.tsx`, `Pictures.tsx`, `PictureChoice.tsx`, `Publishing.tsx`, `Arrival.tsx`, `Closing.tsx`, `ClosingScene.tsx`, `Plans.tsx`, `Operations.tsx`, `Questions.tsx`, `home.css`, `sections.css`）
- **制作スタジオ・スキーマ**：
  - [Studio.tsx](src/apps/web/src/app/app/[orgSlug]/sites/[siteId]/Studio.tsx)、`studio/` 配下（`store.ts`, `context.tsx`, `Shell.tsx`, `TopBar.tsx`, `Rail.tsx`, `Notices.tsx`, `translate.ts`, `places.tsx`, `server-backend.ts`, `actions.ts`, `shortcuts.ts`, `doc-ops.ts`, `scene-ops.ts`, `embed.ts`, `controls.tsx`, `studio.css`）
  - `studio/canvas/`（`Canvas.tsx`, `InlineText.tsx`, `Bars.tsx`, `Marks.tsx`, `dom.ts`, `track.ts`）、`studio/scene/SceneTool.ts`
  - `studio/inspector/`（`Inspector.tsx`, `ObjectInspector.tsx`, `PageInspector.tsx`, `SectionInspector.tsx`, `SceneInspector.tsx`, `content.tsx`, `fields.tsx`）
  - `studio/panels/`（`LanguagesPanel.tsx`, `LayersPanel.tsx`, `ThemePanel.tsx`, `FontField.tsx`, `HistoryPanel.tsx`, `AddPanel.tsx`, `AssetsPanel.tsx`, `KeysPanel.tsx`, `SiteIcon.tsx`, `AiPanel.tsx`）
  - `studio/demo/`（`DemoStudio.tsx`, `LocalStudio.tsx`, `keeper.ts`, `local-editor.ts`, `kept-works.ts`, `local-files.ts`, `Handle.tsx`, `AccountOffer.tsx`）
  - [document.ts](src/packages/site-schema/src/document.ts)、[i18n.ts](src/packages/site-schema/src/i18n.ts)、[ops.ts](src/packages/site-schema/src/ops.ts)
- **3D 描画・公開サイト配信**：
  - [SitePage.tsx](src/apps/web/src/site-renderer/SitePage.tsx)、[site.css](src/apps/web/src/site-renderer/site.css)、[types.ts](src/apps/web/src/site-renderer/types.ts)、[page-text.ts](src/apps/web/src/site-renderer/page-text.ts)、[strings.ts](src/apps/web/src/site-renderer/strings.ts)
  - `site-renderer/scene/`（`SceneBlock.tsx`, `Poster.tsx`, `graphics.ts`, `loader.ts`, `watch.ts`, `engine.ts`, `stage.ts`, `environment.ts`, `rings.ts`, `outline.ts`, `model-files.ts`, `stills.ts`）、[site-runtime/main.tsx](src/apps/web/src/site-runtime/main.tsx)
  - `server/publish/`（`render.tsx`, `serve.ts`, `seo.ts`, `csp.ts`, `badge.ts`, `fonts.ts`, `icon.ts`, `checks.ts`, `template-fonts.tsx`）、[publish-build.ts](src/apps/web/src/server/services/publish-build.ts)、[collect.ts](src/server/analytics/collect.ts)、[security-headers.ts](src/apps/web/src/server/security-headers.ts)
- **管理画面・認証・共通部品**：
  - [layout.tsx](src/apps/web/src/app/layout.tsx)、[globals.css](src/apps/web/src/app/globals.css)、[admin.css](src/apps/web/src/app/admin.css)、[admin-pages.css](src/apps/web/src/app/admin-pages.css)、[not-found.tsx](src/apps/web/src/app/not-found.tsx)、[global-error.tsx](src/apps/web/src/app/global-error.tsx)
  - [Dialog.tsx](src/apps/web/src/components/Dialog.tsx)、[AdminNav.tsx](src/apps/web/src/components/AdminNav.tsx)、[Popover.tsx](src/apps/web/src/components/Popover.tsx)、[UpgradePrompt.tsx](src/apps/web/src/components/UpgradePrompt.tsx)、[PlanChange.tsx](src/apps/web/src/components/PlanChange.tsx)、[PlanSummary.tsx](src/apps/web/src/components/PlanSummary.tsx)、[useAction.tsx](src/apps/web/src/components/useAction.tsx)
  - `app/[orgSlug]/`（`layout.tsx`, `page.tsx`, `SiteList.tsx`, `not-found.tsx`, `new/Templates.tsx`, `new/TemplateDialog.tsx`, `new/TemplateGallery.tsx`, `new/KeptWorks.tsx`, `new/templates.css`, `assets/AssetsClient.tsx`, `assets/Tile.tsx`, `assets/Details.tsx`, `assets/assets.css`, `billing/BillingClient.tsx`, `members/MembersClient.tsx`, `settings/SettingsClient.tsx`, `settings/TwoFactorPolicyClient.tsx`, `audit/AuditClient.tsx`, `reviews/page.tsx`, `support/SupportClient.tsx`）
  - `sites/[siteId]/`（`publish/PublishClient.tsx`, `publish/Run.tsx`, `publish/server-text.ts`, `publish/Domains.tsx`, `facts/FactsClient.tsx`, `forms/FormsClient.tsx`, `forms/Recipients.tsx`, `insights/InsightsClient.tsx`, `extensions/ExtensionsClient.tsx`）
  - `app/account/`（`page.tsx`, `DevicesClient.tsx`, `WithdrawClient.tsx`, `two-factor/TwoFactorClient.tsx`）、`(auth)/`（`layout.tsx`, `login/LoginForm.tsx`, `signup/page.tsx`, `signup/SignupForm.tsx`, `forgot-password/page.tsx`, `reset-password/page.tsx`, `verify-email/page.tsx`, `notifications/Answer.tsx`）、`preview/`（`Draft.tsx`, `draft.css`, `[orgSlug]/[siteId]/[[...slug]]/page.tsx`）、`share/[token]/`（`page.tsx`, `ShareGate.tsx`）

### 未検証事項
- **動的挙動・実行確認全般**：テストスイート、型検査、ビルド、Lighthouse、実ブラウザー上の描画・メモリ推移（WebGL コンテキスト生成・破棄の長期計測）・実ネットワーク遅延下の競合・スクリーンリーダー読み上げ挙動・キーボードのフォーカス順の実測。
- **未読ファイル**：
  - 運営者専用画面（`app/ops/*`）、開発者向け拡張登録画面（`app/[orgSlug]/extensions/DeveloperClient.tsx`）、公開サブ画面の一部（`publish/Approval.tsx`, `History.tsx`, `RestoreApproval.tsx`, `Shares.tsx`）、インサイト個別部品（`insights/Traffic.tsx`, `SearchData.tsx`, `Proposals.tsx`, `Completions.tsx`）、フォーム補助部品（`forms/CrmConnection.tsx`, `FormSettings.tsx`, `SentDocuments.tsx`）、事業情報同期（`facts/FactSyncPanel.tsx`）、2 段階認証セットアップ詳細（`two-factor/SetupClient.tsx`, `RecoveryCodes.tsx`）。
  - 3D カタログの個別ジオメトリ（`scene/catalog/*`, `scene/materials.ts`, `scene/finishes.ts`）、書体切り出し内部実装（`server/fonts/*`）、メール文面（`server/mail/*`）、バックエンドサービス・DB・API ルート全般（本監査 3/3 の対象外中心）。

---

## 3. 指摘

### LA-C-201（重大度：高｜公開前必須）
**制作スタジオからの画面内遷移で未保存・オフライン・競合・ログアウト中の編集が警告なく失われる（およびモバイルのバックグラウンド移行時に保留編集が確定されない）**
- **ファイルと行**：
  - [context.tsx](src/apps/web/src/app/app/[orgSlug]/sites/[siteId]/studio/context.tsx#L308-L325)
  - [TopBar.tsx](src/apps/web/src/app/app/[orgSlug]/sites/[siteId]/studio/TopBar.tsx#L96-L116)
  - [places.tsx](src/apps/web/src/app/app/[orgSlug]/sites/[siteId]/studio/places.tsx#L44-L56)
  - [store.ts](src/apps/web/src/app/app/[orgSlug]/sites/[siteId]/studio/store.ts#L721-L726)
  - [InlineText.tsx](src/apps/web/src/app/app/[orgSlug]/sites/[siteId]/studio/canvas/InlineText.tsx#L217)
  - （比較：[LocalStudio.tsx](src/apps/web/src/app/app/[orgSlug]/sites/[siteId]/studio/demo/LocalStudio.tsx#L173-L180)）
- **再現の入力と経路**：
  1. ログイン済みの制作スタジオで文章や 3D を編集する。
  2. ネットワークを切断して未保存（`offline`）または競合（`conflict`）・セッション切れ（`signedOut`）にするか、編集直後（インライン入力の 3 秒タイマー／バーストの 800ms タイマー／`POST /edits` 送信中）に、上部バー左端の戻る（ロゴ）ボタンまたは右端の「公開」ボタンを押す。
  3. また、スマホでインライン編集やスライダー操作の直後に別アプリへ切り替える（タブが `hidden` になる）。
- **実際に起こること**：
  - 戻るボタン（`TopBar.tsx:106` の `<Link>`）と公開ボタン（`places.tsx:50` の `<Link>`）は Next.js のクライアント遷移であり、ブラウザーの `beforeunload` が発火しない。
  - 確認ダイアログなしで即座に `StudioProvider` がアンマウントされ、`store.dispose()` が再送タイマーを破棄し `flush()` を待たずに終了する。オフライン／競合／セッション切れで保留中の変更は警告なく永久に失われ、編集直後の「公開」遷移でも送信中の変更が反映される前の版で公開画面が開く競合が起きる。
  - さらに、アカウントなしの `LocalStudio.tsx:173-180` とは異なり、ログイン版 `context.tsx:309` は `visibilitychange === 'hidden'` で `canvas.current?.saveText()` や `store.finish()` を呼ばないため、スマホでバックグラウンド移行後に OS がタブを破棄すると、インライン編集（最大 3 秒）やバースト編集（最大 800ms）が未送信のまま消える。
- **期待する挙動**：
  - 未保存の変更・通信待ち・競合・セッション切れがある状態でクライアント遷移（戻る・公開・素材など）しようとした場合、保存完了を待つか離脱確認を出して編集を失わないこと。
  - タブが `hidden` になった際にも、未確定のテキスト編集とバーストを直ちに確定・送信開始すること。
- **反している基準**：R01（編集・保存・離席・通信失敗でデータ損失がないこと）、製品責任者の求め。
- **確信の度合い**：高

---

### LA-C-202（重大度：高｜公開前必須）
**翻訳版（英語・韓国語）の編集中に、既定の言語（原文）の文章や 3D 設定を破壊・上書きする 3 つの経路**
- **ファイルと行**：
  - （経路 1）[SceneInspector.tsx](src/apps/web/src/app/app/[orgSlug]/sites/[siteId]/studio/inspector/SceneInspector.tsx#L125-L145)
  - （経路 2）[translate.ts](src/apps/web/src/app/app/[orgSlug]/sites/[siteId]/studio/translate.ts#L90-L123)、[i18n.ts](src/packages/site-schema/src/i18n.ts#L414-L431)、[PageInspector.tsx](src/apps/web/src/app/app/[orgSlug]/sites/[siteId]/studio/inspector/PageInspector.tsx#L34-L44)、[InlineText.tsx](src/apps/web/src/app/app/[orgSlug]/sites/[siteId]/studio/canvas/InlineText.tsx#L183)、[fields.tsx](src/apps/web/src/app/app/[orgSlug]/sites/[siteId]/studio/inspector/fields.tsx#L76)、[content.tsx](src/apps/web/src/app/app/[orgSlug]/sites/[siteId]/studio/inspector/content.tsx#L59)
  - （経路 3）[PageInspector.tsx](src/apps/web/src/app/app/[orgSlug]/sites/[siteId]/studio/inspector/PageInspector.tsx#L167-L194)
- **再現の入力と経路**：
  1. 既定言語が日本語のサイトに英語または韓国語を追加し、制作スタジオの上部バーで翻訳版（例：英語）に切り替える。
  2. **経路 1**：3D インスペクターで 3D の種類（`product_turntable` / `scroll_explainer` / `spatial_exhibit`）を切り替える。
  3. **経路 2**：省略可能な文字項目（ページ SEO タイトル・説明、ヒーローの眉見出し・補足文、仕様表の注記、ギャラリーのキャプション、CTA 本文、フォーム本文など）について、翻訳版で文字を空にして削除する、あるいは原文が空の項目に翻訳版で文字を入力する。
  4. **経路 3**：ページインスペクターで「メニューに表示」スイッチをオンにして、現在のページをナビゲーションに追加する。
- **実際に起こること**：
  - **経路 1**：`SceneInspector.tsx:125-145` の `changeKind` が、翻訳済みの `useDoc().page.scene` を土台に `next` を作り、`routeEdit` を経由しない `commitSource([{ op: 'set_scene', ... }])` で保存する。そのため既定言語（日本語）の `scene.alt`、`steps[].caption`、`hotspots[].label`、さらには言語別 3D 上書き値まで翻訳版の値で上書きされる。
  - **経路 2**：省略可能項目を空にすると `unset` が発行されるが、`translationEntriesFromEdit` は項目消滅を構造変更（`entries = {}`、`outside = ['structure']`）とみなすため、`routeEdit` が `unset` を**原文文書に直接適用し、日本語原文と他言語の翻訳をすべて消去する**。逆に原文で未設定（`undefined`）の省略可能項目へ翻訳版から文字を入れると、`i18n.ts:417` の `fieldsBefore.has(f.key)` が偽となり `withSourceText` が原文を戻せず、**英語／韓国語の文章が日本語原文の項目に直接書き込まれる**。
  - **経路 3**：`PageInspector.tsx:191` が翻訳済みの `page.title` で新規メニュー項目を作成するため、`fieldsBefore` に存在せず、**日本語サイトのナビゲーションに英語／韓国語のラベルが原文として書き込まれる**。
- **期待する挙動**：
  - 翻訳版の編集中に 3D 種類の変更・メニュー追加・省略可能文字項目の編集を行っても、既定言語（原文）および他言語の文章や設定が一切壊れたり外国語で上書きされたりしないこと。
- **反している基準**：R01 / R11（3 言語の編集でほかの言語を壊さないこと）。
- **確信の度合い**：高

---

### LA-C-203（重大度：高｜公開前必須）
**連続入力（バースト）中の構造・オブジェクト操作で、直前の編集が古い確定データによって黙って巻き戻る**
- **ファイルと行**：
  - [actions.ts](src/apps/web/src/app/app/[orgSlug]/sites/[siteId]/studio/actions.ts#L52)
  - [SceneTool.ts](src/apps/web/src/app/app/[orgSlug]/sites/[siteId]/studio/scene/SceneTool.ts#L392-L410)
  - [store.ts](src/apps/web/src/app/app/[orgSlug]/sites/[siteId]/studio/store.ts)（`burst` の遅延確定と `commit` 時の `finish()`）
- **再現の入力と経路**：
  1. 制作スタジオで 3D オブジェクトを選択し、矢印キーで位置を微調整する（`SceneTool.nudge` → `store.type` で 800ms のバースト待機状態になる）、またはインスペクターの数値・スライダー・テキストを連続変更する。
  2. 800ms 以内に `Cmd+D`（複製）、オブジェクトの表示／非表示切替、オブジェクト追加、あるいは項目複製・並べ替えなどの `actions.ts` 経由の操作を実行する。
- **実際に起こること**：
  - `actions.ts:52` は `const now = () => store.get().settled;` としており、未確定のバースト（`store.get().doc` には反映済みだが `settled` には未反映）を含まない古い文書からオブジェクト配列やセクション配列を読み出して新しい配列を組み立て、`commitSource` を呼ぶ。
  - `store.commit` は先にバーストを確定させた直後に、その古い配列で `update_scene` / `update_section` を上書き適用するため、直前の移動・調整がエラーも通知もなく元の位置へ巻き戻る。
- **期待する挙動**：
  - `actions.ts` の各操作は、直前のバースト編集を先に確定させた最新文書（または `store.get().doc` 相当の最新状態）を基に次の操作を組み立て、直前の編集を失わないこと。
- **反している基準**：R01（編集・キーボード・3D 直接操作で変更を失わないこと）、製品責任者の求め。
- **確信の度合い**：高

---

### LA-C-204（重大度：中｜公開前必須）
**Free プランの公開サイト（デスクトップ）で「Made with voxigon」バッジが 3D の一時停止ボタンおよび「3Dで表示」ボタンに重なり操作できない**
- **ファイルと行**：
  - [badge.ts](src/apps/web/src/server/publish/badge.ts#L16-L24)
  - [site.css](src/apps/web/src/site-renderer/site.css#L895-L914)
- **再現の入力と経路**：
  1. Free プランの組織で、背景 3D（`backdrop` または `story`、高さ `100svh`：`launch`・`showroom`・`story`・`app`・`studio`・`event` など主要テンプレートの大半）を持つサイトを公開する。
  2. 幅 641px 以上のデスクトップブラウザーで公開ページを開く（自動回転がある状態、またはソフトウェア GPU／データ節約モードで「3Dで表示」ボタンが出る状態）。
- **実際に起こること**：
  - Free プランのバッジ `a.vx-made` は `position: fixed; right: 16px; bottom: 16px; z-index: 40;`（高さ約 30px・幅約 145px）で画面右下に固定配置される。
  - 一方、3D の一時停止／再生ボタン（`.site-scene__button--icon`、40×40px）と「3Dで表示」ボタン（`.site-scene__button--start`）も `right: var(--site-pad)`（32px）・`bottom: 20px` に配置されているため、ファーストビューおよび `site-story`（`position: sticky; height: 100svh`）のスクロール中ずっと、`z-index: 40` のバッジがボタンの下側約 26px と横幅全体を覆い隠す。
  - 訪問者が回転停止ボタンや「3Dで表示」ボタンを押そうとするとバッジにクリックが吸われ、voxigon 本体ページが別タブで開いてしまう。
- **期待する挙動**：
  - バッジと 3D 操作ボタン（一時停止・3D で表示・ホットスポット）の位置が重ならず、Free プランでもすべての 3D 操作ボタンと動き停止制御（WCAG 2.2.2）が確実に視認・操作できること。
- **反している基準**：R05（公開サイトの表示とアクセシビリティ）、`DESIGN.md` §4/§5、製品責任者の求め（押せないところがないこと）。
- **確信の度合い**：高

---

### LA-C-205（重大度：中｜公開前必須）
**翻訳版で 3D の適用範囲を「この言語のみ」にすると、オブジェクト編集・3D ハンドル操作・カメラ回転が一切効かなくなり、誤解を招くエラーが出る**
- **ファイルと行**：
  - [Inspector.tsx](src/apps/web/src/app/app/[orgSlug]/sites/[siteId]/studio/inspector/Inspector.tsx#L96-L110)
  - [translate.ts](src/apps/web/src/app/app/[orgSlug]/sites/[siteId]/studio/translate.ts#L90-L91)（および [L144-L165](src/apps/web/src/app/app/[orgSlug]/sites/[siteId]/studio/translate.ts#L144-L165)）
  - [i18n.ts](src/packages/site-schema/src/i18n.ts#L106-L116)
  - [context.tsx](src/apps/web/src/app/app/[orgSlug]/sites/[siteId]/studio/context.tsx#L450-L478)
- **再現の入力と経路**：
  1. 制作スタジオで翻訳版（英語・韓国語）に切り替え、3D シーンまたは 3D オブジェクトを選択する。
  2. インスペクター上部の切替を「この言語のみ」にする。
  3. オブジェクトの位置・回転・大きさ・材質・色を変更する、3D 上の矢印や輪をドラッグする、またはカメラを左右に回す（`camera.azimuth`）・ずらす（`camera.shift`）。
- **実際に起こること**：
  - `Inspector.tsx:97` は `selection.kind === 'object'` でも「全言語に反映／この言語のみ」切替を表示しているが、言語別上書きを許す `SCENE_OVERRIDE_PATHS`（`i18n.ts:106-116`）は 9 項目（`motion.*`, `camera.fov/distance/height`, `lighting.preset/intensity`, `background.color`）のみで、`objects` や `camera.azimuth`/`shift`、`lighting.angle`/`follow` を一切含まない。
  - そのため「この言語のみ」選択中は、オブジェクトインスペクターの操作がすべて失敗し、3D ドラッグやカメラ回転はドラッグ中無反応（`preview`/`type` が `false`）のまま、確定時に「この変更は翻訳版ではできません。既定の言語に切り替えてください。」という事実に反するエラー（「全言語に反映」に戻せば翻訳版のまま編集可能）が表示される。
- **期待する挙動**：
  - 言語別上書きに対応していない対象（オブジェクト選択時や非対応項目）では「この言語のみ」を選べないようにするか明確に対象範囲を限定し、不可能な操作で無反応や誤った解決案内を出さないこと。
- **反している基準**：R01 / R11（3D 直接操作と 3 言語編集の一貫性）、製品責任者の求め（次に何をすればよいか分かるエラー）。
- **確信の度合い**：高

---

### LA-C-206（重大度：中｜公開前必須）
**トップページ埋め込みスタジオで 3D 操作ヒントが「エディターを試す」ボタンと重なって表示される**
- **ファイルと行**：
  - [front-studio.jpg](pictures/front-studio.jpg)、[overview-front.jpg](pictures/overview-front.jpg)（2 枚目）
  - [Bars.tsx](src/apps/web/src/app/app/[orgSlug]/sites/[siteId]/studio/canvas/Bars.tsx#L314-L325)
  - [studio.css](src/apps/web/src/app/app/[orgSlug]/sites/[siteId]/studio/studio.css#L2613-L2633)
  - [Stage.tsx](src/apps/web/src/marketing/home/Stage.tsx#L253-L267)
- **再現の入力と経路**：
  1. 初回訪問（`objectDrag` 未完了）のデスクトップブラウザーでトップページ `/` を開き、下にスクロールして埋め込み制作スタジオを表示する。
- **実際に起こること**：
  - `Stage.tsx:258-259` が自動で立体を選択し回転モードにするため、キャンバス下端 `bottom: 12px` に `.vx-scenebar` と `.vx-hint`（「輪をつかんで回します。何もない所をドラッグすると、見る向きだけ変わります。」）が表示される。
  - `front-studio.jpg` で実際に確認できるとおり、このヒント帯がキャンバス内の「エディターを試す」ボタンの文字と枠に物理的に重なっている。
- **期待する挙動**：
  - トップページの見せ場である埋め込みスタジオの初期表示において、操作ヒントやアクションバーがページ内の見出しやボタンに重ならないこと。
- **反している基準**：製品責任者の求め（トップページを世界でも一流の見た目にする、余計な重なりのないスタジオ）、`DESIGN.md` §1/§4。
- **確信の度合い**：高（画面写真で目視確認済み）

---

### LA-C-207（重大度：中｜公開前必須）
**トップページで 3D 自動起動が抑止される環境（ソフトウェア GPU・データ節約）に「3Dで表示」ボタンが出ず、画像差し替えデモも静止画のまま無反応になる**
- **ファイルと行**：
  - [SceneBlock.tsx](src/apps/web/src/site-renderer/scene/SceneBlock.tsx#L543-L558)
  - [Stage.tsx](src/apps/web/src/marketing/home/Stage.tsx#L135-L141)
  - [PictureChoice.tsx](src/apps/web/src/marketing/home/PictureChoice.tsx#L76-L83)（および [L117-L132](src/apps/web/src/marketing/home/PictureChoice.tsx#L117-L132)）
  - [ClosingScene.tsx](src/apps/web/src/marketing/home/ClosingScene.tsx#L21-L35)
- **再現の入力と経路**：
  1. ソフトウェア GPU（`lowGraphics`）またはデータ節約モード（`navigator.connection.saveData === true`）のブラウザーでトップページ `/` を開く。
  2. ヒーロー、中段の「持っている画像を 3D の中へ」（`#pictures`）、最下部の 3D を確認し、`#pictures` で「画像を選ぶ」ボタンから PNG/JPEG/WebP を選択する。
- **実際に起こること**：
  - `DECISIONS.md` T-121 では「絵のある 3D は、グラフィックの機能がない端末と、データ節約の設定がオンの端末では、絵のまま出す。「3Dで表示」を押した人にだけ動かし、そのタブの間は続くページでも動かす」と定めている。
  - しかし `SceneBlock.tsx:544` が `!watch && (waiting || ...)` でボタン表示を判定している一方、`Stage.tsx`・`PictureChoice.tsx`・`ClosingScene.tsx` は常に `<SceneWatchContext value={watch}>` を渡しているため（`hold: false` の通常表示時であっても `watch` が truthy になり）、**トップページ上の 3 つの 3D すべてで「3Dで表示」ボタンが非表示になる**。
  - 特に `PictureChoice.tsx` では「画像を選ぶ」ボタンが有効なまま表示されており、訪問者が手元の画像を選んでも 3D が待機状態（`waiting`）のまま静止画から切り替わらず、画像が反映されたことも反映されない理由も分からず無反応に見える。
- **期待する挙動**：
  - ソフトウェア GPU／データ節約端末でトップページの 3D が待機している場合も、利用者が望めば「3Dで表示」で起動できること。また `#pictures` で画像を選んだ際には 3D を起動して反映するか、実行できない理由を明確に伝えること。
- **反している基準**：`DECISIONS.md` T-121、製品責任者の求め（3D が動かない・制限された端末でも破綻なく使えること）。
- **確信の度合い**：高

---

### LA-C-208（重大度：中｜公開前必須）
**公開ページのスマホ・タッチ端末で、モバイルメニューがページ内リンク・外側タップ・Escape で閉じず、主要な操作部品の高さが 44px 未満**
- **ファイルと行**：
  - [PublicPage.tsx](src/apps/web/src/marketing/PublicPage.tsx#L65-L72)
  - [marketing.css](src/apps/web/src/marketing/marketing.css#L82)（および [L269-L284](src/apps/web/src/marketing/marketing.css#L269-L284)）
  - [pricing.css](src/apps/web/src/marketing/pricing/pricing.css#L57-L65)
  - [front-phone.jpg](pictures/front-phone.jpg)、[overview-phones.jpg](pictures/overview-phones.jpg)
- **再現の入力と経路**：
  1. 幅 390px のスマホ（またはタッチ端末）で `/` および `/pricing` を開く。
  2. ヘッダー右端のメニューボタンをタップしてメニューを開き、「テンプレート」（`#templates`）をタップする、またはメニュー外をタップ／Escape キーを押す。
  3. ヘッダーのメニューボタン・言語ボタン・「無料で始める」ボタン、`/pricing` の月払い／年払い切替の寸法を確認する。
- **実際に起こること**：
  - `LanguageMenu.tsx` とは異なり、`<details className="mk-top__menu">` には開閉制御スクリプトがないため、`/` 上で `#templates` をタップしてスクロールしてもメニューが開きっぱなしになり、外側タップや Escape でも閉じない。
  - また `studio.css` や `admin.css` と異なり、`marketing.css` と `pricing.css` には `@media (pointer: coarse)` の 44px 保証がない。スマホ幅で `.mk-top__menu summary` と `.mk-lang summary` は `40px × 40px`、ヘッダーの主行動ボタン `.mk-button--small` は `min-height: 36px`、`/pricing` の月払い／年払い切替 `.pricing-every span` も `min-height: 36px` と 44px を下回っている。
- **期待する挙動**：
  - モバイルメニューがリンク選択（ページ内アンカー含む）・外側タップ・Escape キーで閉じ、フォーカスも適切に戻ること。
  - タッチ端末において、公開ページのヘッダー操作部品と料金ページの切替操作が 44px 以上のタップ領域を持つこと。
- **反している基準**：`DESIGN.md` §4（`「指で触る画面では、押す場所の高さを 44px 以上にする」「トップページは 44px」`）、製品責任者の求め（スマホ・キーボードで仕事ができること）。
- **確信の度合い**：高

---

### LA-C-209（重大度：中｜公開前必須）
**プライバシーポリシー（3 言語）が「管理画面から名前の変更ができる」と記載しているが、アカウント画面に表示名の変更機能がない**
- **ファイルと行**：
  - [privacy.ts](src/apps/web/src/marketing/legal/privacy.ts#L135)（日本語）、[L328](src/apps/web/src/marketing/legal/privacy.ts#L328)（英語）、[L471](src/apps/web/src/marketing/legal/privacy.ts#L471)（韓国語）
  - [account/page.tsx](src/apps/web/src/app/app/account/page.tsx#L31-L36)
- **再現の入力と経路**：
  1. `/privacy`（ja / en / ko）の「開示や削除の求め」（Your rights / 열람과 삭제 요청）を読む。
  2. 記載に従いログインして `/app/account` を開き、自分の表示名を変更しようとする。
- **実際に起こること**：
  - プライバシーポリシーは 3 言語すべてで「名前の変更、データの書き出し、退会は、管理画面から行えます。」（EN: `"You can change your name, export data and delete your account yourself in the workspace."` / KO: `"이름 변경, 데이터 내보내기, 탈퇴는 관리 화면에서 할 수 있습니다."`）と案内している。
  - しかし `/app/account`（`account/page.tsx:31-36`）のプロフィール欄は `<Rows>` による読み取り専用表示のみで、表示名を変更する UI も API（`/api/v1/auth/` 配下）も存在しない（変更できるのは組織設定の「組織名」のみ）。
- **期待する挙動**：
  - アカウント画面で表示名を変更できるようにするか、あるいはプライバシーポリシーの記述を実態（窓口連絡が必要な事項と管理画面でできる事項）と一致させること。
- **反している基準**：監査依頼の「文章：事実と違う約束」、法的開示の正確性。
- **確信の度合い**：高

---

### LA-C-210（重大度：中｜公開前必須）
**Enterprise プランの上限表記が、料金ページ（`〜から`）と管理画面「契約・請求」（固定値）で食い違っている**
- **ファイルと行**：
  - [plan-text.ts](src/apps/web/src/i18n/plan-text.ts#L130-L134)
  - [BillingClient.tsx](src/apps/web/src/app/app/[orgSlug]/billing/BillingClient.tsx#L730-L738)
  - [rows.ts](src/apps/web/src/marketing/pricing/rows.ts#L15-L19)
  - [pricing.jpg](pictures/pricing.jpg)、[overview-admin.jpg](pictures/overview-admin.jpg)（2 枚目）
- **再現の入力と経路**：
  1. 公開の料金ページ `/pricing` と、管理画面の `/app/[orgSlug]/billing` のプラン比較表で Enterprise 列を見比べる（3 言語すべて）。
- **実際に起こること**：
  - `/pricing`（`rows.ts:15-19`、`pricing.jpg`）では Enterprise の上限が `100から` / `100から` / `300から` / `500 GBから`（EN: `from 100` 等、KO: `100부터` 等）と下限表記になっている。
  - 一方、管理画面の「契約・請求」（`plan-text.ts:130-134`、`overview-admin.jpg` 2 枚目）では `100件` / `100件` / `300人` / `500 GB` と固定上限として表示されており、同じ画面上の説明（「上限とサポートを契約で決める組織向け」）および `/pricing` と食い違っている。
- **期待する挙動**：
  - 管理画面「契約・請求」でも Enterprise の基準値が固定上限ではなく「〜から（契約で調整可能）」であることが料金ページと同じ意味で伝わる表記に揃っていること。
- **反している基準**：R06（プラン条件の一貫性）、`DECISIONS.md` T-97（料金ページと画面が食い違わないこと）、監査依頼の「言葉のゆれ・事実と違う約束」。
- **確信の度合い**：高（画面写真とコードの両方で確認）

---

### LA-C-211（重大度：中｜公開前必須）
**英語・韓国語の公開前検査で、ロゴやサイトアイコン由来の指摘（ページ未紐づき）が日本語のまま表示される**
- **ファイルと行**：
  - [server-text.ts](src/apps/web/src/app/app/[orgSlug]/sites/[siteId]/publish/server-text.ts#L12-L40)（および [L88-L100](src/apps/web/src/app/app/[orgSlug]/sites/[siteId]/publish/server-text.ts#L88-L100)）
  - [Run.tsx](src/apps/web/src/app/app/[orgSlug]/sites/[siteId]/publish/Run.tsx#L136)
  - [checks.ts](src/apps/web/src/server/publish/checks.ts#L75-L109)
- **再現の入力と経路**：
  1. 管理画面の表示言語を英語または韓国語にする。
  2. サイトのロゴまたはサイトアイコン（`theme.logo` / `theme.icon`）に権利未確認（`unknown`）の素材を設定するか、設定済み素材を削除し、公開画面（`/app/[orgSlug]/sites/[siteId]/publish`）を開く。
- **実際に起こること**：
  - `checks.ts:75-109` は `theme.logo` / `theme.icon` 由来の検査結果に `pageId: undefined` と日本語の `message`（「ロゴの素材「…」の権利が未確認です…」など）を返す。
  - `Run.tsx:136` で `page` が `undefined` になり、`server-text.ts:98` が `if (CHECK_PAGE[c.code] && !page) return c.message;` に分岐するため、英語・韓国語 UI 上に日本語のエラー／警告文がそのまま表示される。
- **期待する挙動**：
  - ページに紐づかないサイト全体の素材（ロゴ・アイコン）の公開前検査も、英語・韓国語 UI ではそれぞれの言語で正しく表示されること。
- **反している基準**：R11（英語・韓国語画面に日本語が混ざらないこと）、`DECISIONS.md` T-133。
- **確信の度合い**：高

---

### LA-C-212（重大度：中｜公開後でもよい）
**制作スタジオの追加パネルをキャンバス上の「＋」ボタンから開くと、「3D」タブをクリックしても切り替わらない**
- **ファイルと行**：
  - [AddPanel.tsx](src/apps/web/src/app/app/[orgSlug]/sites/[siteId]/studio/panels/AddPanel.tsx#L30-L46)
  - [context.tsx](src/apps/web/src/app/app/[orgSlug]/sites/[siteId]/studio/context.tsx#L419-L424)
- **再現の入力と経路**：
  1. 制作スタジオでキャンバス上のセクション間に表示される青い「＋」ボタンをクリックし、挿入位置付き（`insertAt !== null`）で追加パネルを開く。
  2. 追加パネル上部のセグメント切替で「3D」タブをクリックする。
- **実際に起こること**：
  - `AddPanel.tsx:32` が `const shown = insertAt === null ? tab : 'section';` と強制しているため、「3D」タブを押して `setTab('scene')` が走っても `insertAt` がクリアされず、画面は「セクション」タブのまま一切切り替わらない（パネルを一度閉じて左レールから開き直すまで「3D」タブが機能しない）。
- **期待する挙動**：
  - 「3D」タブをクリックしたら `insertAt` を解除して 3D 追加タブへ切り替わるか、挿入位置指定中は「3D」タブを出さない／理由を示すなど、押せるのに無反応な状態を作らないこと。
- **反している基準**：R01、製品責任者の求め（制作スタジオの操作が確実に反応すること）。
- **確信の度合い**：高

---

### LA-C-213（重大度：中｜公開後でもよい）
**素材一覧の「権利未確認」状態が、タイル上で色の丸点だけで表現されている**
- **ファイルと行**：
  - [Tile.tsx](src/apps/web/src/app/app/[orgSlug]/assets/Tile.tsx#L59-L64)
  - [assets.css](src/apps/web/src/app/app/[orgSlug]/assets/assets.css#L54-L60)
  - [overview-admin.jpg](pictures/overview-admin.jpg)（6 枚目）
- **再現の入力と経路**：
  1. 権利が `unknown`（未確認）の画像やモデルをアップロードし、管理画面の「素材」一覧（`/app/[orgSlug]/assets`）を開く（特に `title` ツールチップが出ないタッチ端末や色覚特性のある環境）。
- **実際に起こること**：
  - タイル右下には `6px × 6px` の琥珀色の丸点（`.media-dot`）だけが表示され、説明の語は `.vx-visually-hidden` とホバー限定の `title` に隠れている（`overview-admin.jpg` 6 枚目で目視確認）。
  - 同じアプリ内の他画面（`.adm-badge`）や同じ画面の絞り込みボタン（`AssetsClient.tsx:355`）のように言葉や固有のアイコン形が添えられておらず、視覚上は「色だけの状態表示」になっている。
- **期待する挙動**：
  - タイル上でも、短い言葉（「未確認」など）または色だけに頼らない固有のアイコン形を添えて権利未確認であることが一目で分かること。
- **反している基準**：`DESIGN.md` §2（`「状態は色だけで伝えず、必ず言葉か形を添える」`）。
- **確信の度合い**：高

---

### LA-C-214（重大度：中｜公開後でもよい）
**決済完了後や「Freeで続ける」の実行後に、画面上部の契約警告バナーがリロードするまで古い状態のまま残る**
- **ファイルと行**：
  - [BillingClient.tsx](src/apps/web/src/app/app/[orgSlug]/billing/BillingClient.tsx#L290-L303)（および [L321-L337](src/apps/web/src/app/app/[orgSlug]/billing/BillingClient.tsx#L321-L337)、[L417-L420](src/apps/web/src/app/app/[orgSlug]/billing/BillingClient.tsx#L417-L420)）
  - [app/[orgSlug]/layout.tsx](src/apps/web/src/app/app/[orgSlug]/layout.tsx#L28-L56)（および [L92-L108](src/apps/web/src/app/app/[orgSlug]/layout.tsx#L92-L108)）
- **再現の入力と経路**：
  1. 契約状態が `ended`（契約終了）または `restricted` / `past_due` の組織で `/app/[orgSlug]/billing` を開く（画面最上部にサーバー描画の赤／黄の契約警告バナーが表示される）。
  2. 「Freeで続ける」を実行する、または有料プランへ再申し込みして決済画面から `?checkout=success&session_id=...` で戻る。
- **実際に起こること**：
  - カード更新後の `backFromPortal()`（`BillingClient.tsx:299`）では `router.refresh()` を呼んで上部バナーを更新しているが、`checkout=success`（L321–337）と `continueFree()`（L417–420）はクライアント状態 `setO(...)` のみ更新して `router.refresh()` を呼ばない。
  - そのため本文では「Free」や「有効」と表示されているのに、ページ最上部の赤い警告バナー（「契約が終了しました…」）がページ再読み込みまで残る。
- **期待する挙動**：
  - 契約状態が回復・変化する操作（決済確定・Free 継続）の後も、レイアウトの契約警告バナーが即座に最新状態へ同期すること。
- **反している基準**：R06（契約状態の表示整合性）。
- **確信の度合い**：高

---

### LA-C-215（重大度：低｜公開前修正推奨）
**証跡文書 `src/docs/evidence/launch/README.md` 4 節のデータ転送量の記述が、測定スクリプトの実装と食い違っている**
- **ファイルと行**：
  - [evidence/launch/README.md](src/docs/evidence/launch/README.md#L57)
  - [measure-published.ts](src/apps/web/scripts/measure-published.ts#L149-L152)
  - [measured.ts](src/apps/web/src/marketing/measured.ts#L1-L12)
- **再現の入力と経路**：
  1. `src/docs/evidence/launch/README.md` 4 節（57 行目）の記述と、`scripts/measure-published.ts:149-152` の集計式を照合する。
- **実際に起こること**：
  - `README.md:57` は「3D の前に 73 KB、**3D を含めて 271 KB** を読み込み」と記載している。
  - しかし `measure-published.ts:150-152` は `before: sum(loads.filter(l => l.at <= at))`（73 KB）と `after: sum(loads.filter(l => l.at > at))`（271 KB）を排他的に分けて集計しており、`271 KB` は「後から届く 3D 部品のみ」の容量（合計は約 344 KB）である（なおトップページの `Publishing.tsx` / `texts.ts` は「後から届く3Dの部品 271 KB」と正しく記載している）。
- **期待する挙動**：
  - 証跡文書の記載を測定実装と一致させること（「3D の前に 73 KB、後から届く 3D の部品が 271 KB（合計 344 KB）」）。
- **反している基準**：監査依頼の「書いてあることが事実と違うときは指摘する」。
- **確信の度合い**：高

---

### LA-C-216（重大度：低｜公開後でもよい）
**韓国語の UI・トップページに助詞の文法誤り、用語のゆれ、日本語直訳による不自然な表現がある**
- **ファイルと行**：
  - **助詞の固定（文法誤り）**：[org.ts](src/apps/web/src/i18n/messages/org.ts#L1357-L1377)（L1357 `'{plan}로 변경'`, L1359/1361/1373 `'{plan}로 바뀝니다'`, L1377 `'{plan}로 변경했습니다'`, L1365 `'{amount}은'`；同じファイル L1445 は正しく `'{plan}(으)로 변경'`）、[panels.ts](src/apps/web/src/i18n/messages/panels.ts#L531) 付近および [content.ts](src/apps/web/src/i18n/messages/content.ts) の検索結果 0 件文（`“{query}”와` がパッチム有無を考慮せず固定）
  - **用語のゆれ**：独自ドメインが 3 通りに分裂（[disclosure.ts](src/apps/web/src/marketing/legal/disclosure.ts#L116)・[terms.ts](src/apps/web/src/marketing/legal/terms.ts#L453) の `내 도메인`、[org.ts](src/apps/web/src/i18n/messages/org.ts#L1417) の `커스텀 도메인`、[org.ts](src/apps/web/src/i18n/messages/org.ts#L1609) の `사용자 도메인`）。スマートフォンも `휴대폰`（[marketing/texts.ts](src/apps/web/src/marketing/texts.ts#L696)・[panels.ts](src/apps/web/src/i18n/messages/panels.ts#L523)）と `스마트폰`（[marketing/texts.ts](src/apps/web/src/marketing/texts.ts#L743)・[L755](src/apps/web/src/marketing/texts.ts#L755)）が混在。監査ログも管理画面（[nav.ts](src/apps/web/src/i18n/messages/nav.ts#L74)・[org.ts](src/apps/web/src/i18n/messages/org.ts#L1426)）の `감사 기록` とトップページ側の `감사 로그` が混在。
  - **日本語直訳による不自然さ**：[marketing/texts.ts](src/apps/web/src/marketing/texts.ts#L678)（および L700, L718, L722, L767）で日本語「立体」をそのまま可算の具体物として `입체`（「검은 입체를 잡아서」「내장 입체」「입체를 선택하면」）と訳しており、韓国語では抽象名詞寄りのため不自然（`3D 도형` / `입체 도형` / `오브젝트` 等が自然）。また [marketing/texts.ts](src/apps/web/src/marketing/texts.ts#L762) の `'액자에 넣어 겁니다.'` は「걸다（掛ける）」の活用が未来推量「-을 겁니다（〜でしょう）」と誤読されやすい（例：`액자에 담아 걸어 보세요.` 等が明瞭）。
- **再現の入力と経路**：韓国語（`/ko`、および UI 言語を韓国語に設定した契約変更・監査履歴・スタジオ画面）を閲覧する。
- **実際に起こること**：`Team` への変更時に `"Team로 변경"`（正しくは `"Team으로 변경"`）、金額末尾が母音（2/4/5/9 等）のときに不自然な助詞 `"¥4,000은"` 等が出力され、画面間で専門用語が統一されていない。
- **期待する挙動**：韓国語話者が違和感なく読める正しい助詞（`(으)로`・`은(는)` 等または助詞が要らない語順への言い換え）、統一された用語、自然な表現になっていること。
- **反している基準**：監査依頼の「文章：3 言語の文を読み、機械的な訳・言葉のゆれを挙げる（韓国語と英語は、その言語の書き手の目で）」、`DESIGN.md` §7。
- **確信の度合い**：高

---

### LA-C-217（重大度：低｜公開後でもよい）
**日本語・英語の UI 文言における設定項目名の不一致および英米つづりの混在**
- **ファイルと行**：
  - [publish.ts](src/apps/web/src/i18n/messages/publish.ts#L544)（EN: `cancelled: 'Canceled'`）に対し、`editor.ts`・`studio.ts` は `Cancelled`（米語・英語のつづり混在）
  - [publish.ts](src/apps/web/src/i18n/messages/publish.ts#L654)（EN: `“Hide from search”`）および [checks.ts](src/apps/web/src/server/publish/checks.ts#L154)（JA: `「検索に載せない」`）に対し、実際のページインスペクター（`inspector.ts`）のラベルは英語 `Keep out of search results`・日本語 `検索結果に出さない`
- **再現の入力と経路**：公開前検査の警告（トップページ noindex 等）と、実際の制作スタジオのページインスペクターを見比べる／公開履歴の中止状態とスタジオ側の中止表示を見比べる。
- **実際に起こること**：警告メッセージが引用している設定名と実際の画面ラベルが一致せず、英語画面で `Canceled` と `Cancelled` が混在している。
- **期待する挙動**：エラーや警告で画面の項目名を引用する際は実際の UI ラベルと一致させ、英語のつづり（米国英語 `Canceled` か英国英語 `Cancelled` か）を統一すること。
- **反している基準**：`DESIGN.md` §7（同じものを画面ごとに別の言葉で呼ばない）、監査依頼の「言葉のゆれ」。
- **確信の度合い**：高

---

### LA-C-218（重大度：低｜公開後でもよい）
**公開ページのランドマーク名重複と、レイヤーパネル折り畳みボタンのキーボード到達不可**
- **ファイルと行**：
  - [PublicPage.tsx](src/apps/web/src/marketing/PublicPage.tsx#L50) および [L82](src/apps/web/src/marketing/PublicPage.tsx#L82)
  - [LayersPanel.tsx](src/apps/web/src/app/app/[orgSlug]/sites/[siteId]/studio/panels/LayersPanel.tsx#L326-L339)
- **再現の入力と経路**：
  1. 公開ページ（`/`, `/pricing`, `/terms` 等）をスクリーンリーダーのランドマーク一覧で確認する。
  2. 制作スタジオのレイヤーパネルで、キーボードの Tab キー・矢印キーだけでセクションの子要素を展開／折り畳みしようとする。
- **実際に起こること**：
  - `PublicPage.tsx:50`（ヘッダーの `<nav>`）と `L82`（フッターの `<nav>`）が同じ `aria-label={header.pages}`（「ページ」／`Pages`／`페이지`）を持っており、読み上げソフトのランドマーク一覧で区別できない。
  - `LayersPanel.tsx:332` の `Twisty` ボタンに `tabIndex={-1}` が付いている一方、キーボードでの展開・折り畳み操作（例：`ArrowLeft` / `ArrowRight`）が実装されていないため、キーボード利用者が選択中セクションを畳んだり未選択セクションを開いたりできない。
- **期待する挙動**：
  - ヘッダーとフッターの `<nav>` に別々の `aria-label`（例：フッター用ラベル）を付与すること。
  - レイヤーパネルの展開／折り畳みがキーボードのみでも操作できること。
- **反している基準**：製品責任者の求め（キーボードだけ・読み上げでも仕事ができること）、WCAG 2.1.1 / ARIA ランドマーク指針。
- **確信の度合い**：高

---

## 4. フィードバック（判定条件ではない提案・優先順 5 件）

1. **トップページ最下部（`Closing`）の CTA をログイン状態に揃える**：
   [overview-front.jpg](pictures/overview-front.jpg) の見た目および [Closing.tsx](src/apps/web/src/marketing/home/Closing.tsx) では、ログイン済みユーザー（`known === true`）に対してもヘッダーは「ワークスペースを開く」に変わるのに、最下部のボタンは「無料で始める（`/signup`）」のままです。ログイン済み時は最下部も `/app` への導線に揃えると体験が一貫します。
2. **社外向け限定共有プレビュー（`/share/[token]`）でも多言語切り替えに対応する**：
   組織内プレビュー（[preview/.../page.tsx](src/apps/web/src/app/preview/[orgSlug]/[siteId]/[[...slug]]/page.tsx)）は `?lang=` で全言語を切り替えられますが、限定共有（[share/[token]/.../page.tsx](src/apps/web/src/app/share/[token]/[[...slug]]/page.tsx)）は既定言語しか表示できません。3 言語サイトのクライアント確認用途では、共有リンクでも公開対象（または全）言語を切り替えられると実用的です。
3. **トップページ埋め込みスタジオの初期選択競合と編集後ビューの縦長対応**：
   [Stage.tsx](src/apps/web/src/marketing/home/Stage.tsx#L127-L132) と [L253-L267](src/apps/web/src/marketing/home/Stage.tsx#L253-L267) で、3D 読み込み完了前にユーザーがすぐスクロールしてスタジオを開くと `opening.current` が `null` のままになり、自動選択・回転モード切替が走らない場合があります。あわせて [Editor.tsx](src/apps/web/src/marketing/home/Editor.tsx#L74-L96) の `ChangedView` にも `whole: true` を渡すと縦長ウインドウでの挙動が初期表示と揃います。
4. **アカウント作成前の引き継ぎ画面（`KeptWorks.tsx`）で上限到達時に入力中のサイト名を保持する**：
   [KeptWorks.tsx](src/apps/web/src/app/app/[orgSlug]/new/KeptWorks.tsx#L157-L158) でプラン上限到達（`if (full)`）により決済画面へ遷移する経路では `noteProgress` が呼ばれず、直前に書き換えたサイト名が決済後に戻ったとき消えます。遷移前に保存しておくと `TemplateDialog` と同じ丁寧な戻り体験になります。
5. **英語・韓国語の公開前検査メッセージを構造化して素材名・件数を出す**：
   `LA-C-211` の修正とあわせ、英語・韓国語でも「どの素材」「どの事業情報」「何件未訳か」が分かるよう検査結果に構造化パラメータを持たせると、日本語と同等の解決しやすさになります。

---

## 5. Claude Code に渡す依頼文

```markdown
独立監査 14 回目（3/3：画面・3D・文章・公開したページ）の結果、差し戻しとなりました。以下の公開前必須項目（優先）および公開後項目について修正と検証を行ってください。

### 対象となる指摘と求める結果

#### 1. 制作スタジオのデータ損失・3言語破損の防止（高・公開前必須）
- **LA-C-201（画面内遷移とモバイル離席時のデータ保護）**
  - 対象：`studio/context.tsx`, `TopBar.tsx`, `places.tsx`, `store.ts`, `InlineText.tsx`
  - 求める結果：未確定のインライン編集・バースト編集・送信中・オフライン・競合・セッション切れのいずれかがある状態でスタジオ内リンク（戻る・公開・素材など）から画面遷移するとき、変更が警告なく破棄されないこと（保存完了を待つか離脱確認を出す）。またログイン版スタジオでもタブが `hidden` になった時点で未確定テキストとバーストを確定・送信開始すること。
- **LA-C-202（翻訳版編集時の原文破壊 3 経路の解消）**
  - 対象：`SceneInspector.tsx`, `PageInspector.tsx`, `translate.ts`, `packages/site-schema/src/i18n.ts` 等
  - 求める結果：翻訳版（英語・韓国語）を選択した状態で、(a) 3D 種類の変更、(b) 省略可能な文字項目（SEO タイトル／説明、眉見出し、補足文、注記、キャプション、CTA・フォーム本文等）の消去・新規入力、(c) ページのメニュー追加を行っても、既定言語（原文）および他言語の文言・3D 設定が上書きされたり消去されたりしないこと。
- **LA-C-203（バースト中の操作による巻き戻り防止）**
  - 対象：`studio/actions.ts`, `store.ts`
  - 求める結果：矢印キーによる 3D 微調整や連続入力のバースト待機中（800ms 以内）に複製・非表示・追加・並び替え等の操作を実行しても、直前のバースト編集が古い確定データで上書きされず保持されること。

#### 2. 3D 操作・表示・モバイル操作性の修正（中・公開前必須）
- **LA-C-204（Free プランバッジと 3D ボタンの重なり解消）**
  - 対象：`server/publish/badge.ts`, `site-renderer/site.css`
  - 求める結果：Free プランの公開サイト（幅 641px 以上のデスクトップ、`backdrop` / `story` を含む全配置）で、「Made with voxigon」バッジが 3D の一時停止ボタンおよび「3Dで表示」ボタンに重ならず、両方とも問題なく視認・クリックできること。
- **LA-C-205（3D「この言語のみ」とオブジェクト編集・直接操作の整合）**
  - 対象：`Inspector.tsx`, `translate.ts`, `context.tsx`
  - 求める結果：言語別上書きに対応していないオブジェクト編集や非対応プロパティに対して「この言語のみ」による無反応や誤ったエラー（「既定の言語に切り替えてください」）が発生しないこと。対応範囲を UI と動作の両面で一致させること。
- **LA-C-206（トップページ埋め込みスタジオのヒント重なり解消）**
  - 対象：`studio/canvas/Bars.tsx`, `studio/studio.css`, `marketing/home/Stage.tsx`
  - 求める結果：トップページで埋め込みスタジオが開いた初期状態（`front-studio.jpg` と同条件）で、3D 操作ヒントがキャンバス内の「エディターを試す」ボタン等と重ならないこと。
- **LA-C-207（低性能端末／データ節約時のトップページ 3D 起動と画像差し替え）**
  - 対象：`site-renderer/scene/SceneBlock.tsx`, `marketing/home/Stage.tsx`, `PictureChoice.tsx`, `ClosingScene.tsx`
  - 求める結果：ソフトウェア GPU またはデータ節約設定オンの端末でも、トップページの待機中 3D に利用者が任意で 3D を起動できる導線（または `#pictures` で画像選択時に 3D を起動／案内する仕組み）が機能し、画像選択が無反応にならないこと。
- **LA-C-208（公開ページのモバイルメニュー開閉と 44px タッチ領域）**
  - 対象：`marketing/PublicPage.tsx`, `marketing/marketing.css`, `marketing/pricing/pricing.css`
  - 求める結果：スマホ・タッチ端末で公開ページのモバイルメニューがページ内リンク（`#templates` 等）選択・外側タップ・Escape キーで閉じ、ヘッダーの各ボタン（メニュー・言語・CTA）および `/pricing` の月払い／年払い切替がタッチ端末で 44px 以上のタップ領域を満たすこと。

#### 3. 法的記載・料金表記・多言語検査・証跡文書の整合（中〜低・公開前必須）
- **LA-C-209（プライバシーポリシーとアカウント画面の整合）**
  - 対象：`marketing/legal/privacy.ts`（3 言語）または `app/account/`
  - 求める結果：「管理画面から名前の変更ができる」という記載と実機能（アカウント画面）が一致すること（名前変更機能を追加するか、法的文言を実態に合わせる）。
- **LA-C-210（Enterprise 上限表記の統一）**
  - 対象：`i18n/plan-text.ts`, `BillingClient.tsx`
  - 求める結果：管理画面「契約・請求」の Enterprise 列の上限表記が、料金ページ `/pricing` と同じく「〜から（契約で調整可能）」である旨と矛盾しないこと（3 言語）。
- **LA-C-211（英語・韓国語のサイト全体素材に対する公開前検査の翻訳）**
  - 対象：`publish/server-text.ts`, `publish/Run.tsx`, `server/publish/checks.ts`
  - 求める結果：ロゴやサイトアイコンなど `pageId` がない公開前検査でも、英語・韓国語 UI に日本語が混ざらないこと。
- **LA-C-215（証跡文書の転送量記述の訂正）**
  - 対象：`docs/evidence/launch/README.md` 4 節
  - 求める結果：`measure-published.ts` の計測定義に合わせ、271 KB が「3D を含めた合計」ではなく「後から届く 3D 部品」である事実を正確に記載すること。

#### 4. 公開後でもよい項目（併せて対応可）
- **LA-C-212**：`AddPanel.tsx` でキャンバス「＋」から開いた後も「3D」タブが機能する（または誤認させない）こと。
- **LA-C-213**：`assets/Tile.tsx` / `assets.css` で権利未確認の状態を色だけでなく言葉または形で示すこと（`DESIGN.md` §2）。
- **LA-C-214**：`BillingClient.tsx` の決済確定・Free 継続後に上部契約警告バナーが即座に更新されること。
- **LA-C-216〜218**：韓国語の助詞・用語ゆれ・直訳の修正、日英ラベル不一致と `Canceled`/`Cancelled` の統一、公開ページ `<nav>` の `aria-label` 区別とレイヤー折り畳みのキーボード操作対応。

### 必要な試験
1. **ユニット試験**：
   - `translate.test.ts` / `i18n.test.ts`：翻訳版編集中の省略可能文字項目の消去・新規入力、3D 種類変更、メニュー追加で原文が変わらないことの回帰試験。
   - `store.test.ts` / `actions` 周辺：バースト待機中の `actions` 操作で直前バーストが巻き戻らないことの試験。
   - `publish/server-text` / `plan-text`：ロゴ・アイコン由来チェックの EN/KO 出力、Enterprise 上限表記の整合試験。
2. **E2E 試験（Playwright）**：
   - スタジオでオフライン／未保存状態からの戻る・公開リンク押下時に編集が保護されること、および `visibilitychange` 時に保留編集が確定されること。
   - Free プラン公開サイト（デスクトップ・`backdrop`／`story`）でバッジと一時停止／「3Dで表示」ボタンのバウンディングボックスが重ならないこと。
   - ソフトウェア GPU 模擬条件のトップページで 3D 起動導線と `#pictures` の画像選択が破綻しないこと。
   - スマホ幅（390px・タッチ模擬）で公開ページのモバイルメニューが `#templates` タップ・外側タップ・Escape で閉じ、各操作要素が 44px 以上であること。
   - トップページ埋め込みスタジオ初期表示でヒントとボタンが重ならないこと（スクリーンショット確認含む）。
   - 既存の `wording.test.ts`・`hover.test.ts`・`messages.test.ts`・`without-ai.spec.ts`・`public-pages.spec.ts` がすべて通ること。

### 守る境界
- `CURRENT_SCHEMA_VERSION`（3）および既存文書フォーマットの互換性を壊さないこと（T-81）。
- 公開サイトの CSP（`'unsafe-eval'` 不許可・スクリプト重量 280KB 上限）および `AI_DRIVER=none` 時の AI 非表示保証を緩めないこと。
- `DESIGN.md` のデザイン規則（色・ホバー限定・44px タッチ領域・決まり文句禁止）を守ること。
```

---

## 6. 次回への引き継ぎメモ

- **未確認だった高リスク修正の重点確認**：再監査では `LA-C-201`（スタジオ遷移・離席のデータ保護）、`LA-C-202`（翻訳版編集による原文破壊 3 経路）、`LA-C-203`（バースト中の上書き巻き戻り）を回帰試験コードと実装の両面で最優先確認すること。
- **実機・実環境での再確認**：今回は静的閲覧と JPEG 確認のみ。再監査では `front-studio.jpg` の重なり解消（`LA-C-206`）、Free プラン公開サイトのバッジ位置（`LA-C-204`）、スマホ 390px の公開ページ操作性（`LA-C-208`）を新しいスクリーンショットと E2E 結果で確かめること。
- **今回未読だった周辺画面**：運営者画面（`app/ops/*`）、拡張開発者画面（`DeveloperClient.tsx`）、承認・共有・インサイト・事業情報同期の個別部品、メール文面（`server/mail/*`）は今回未読のため、必要に応じて次回以降に確認すること。
- **既知の保留項目**：`AI_DRIVER=none` の初回公開前提（R03 保留）および `evidence/launch/README.md` §8 記載の実外部アカウント・実機・Safari/Firefox・読み上げソフト未確認は継続事項。

