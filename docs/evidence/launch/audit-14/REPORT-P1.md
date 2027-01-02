## 1. 結論

- **P1 全体判定**：**差し戻し**
  - 新たに確認された指摘が **4 件**（**高 1 件**：`P1-C-007`、**中 3 件**：`P1-C-008`・`P1-C-009`・`P1-C-010`）あり、いずれも今回の修正で導入された不備です。
- **`P1-C-001` の判定**：**差し戻し**
  - 前回再現入力（`特長の部品の項目を追加して`・`特長に「保証あり」を追加して` 等、日英韓）および `追加`/`Add`/`추가` を用いる名前付き持ち主（`お客様の声に項目を追加して` 等）は、[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L2218-L2482) の文法ベースの役割判定（`sovRole`/`enRole`/`clauseSections`）と `notCreated`（[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L1925-L1931)、[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L2062)）、および `dropDescriptors`/`structurePaths` の `hasOwner` ガード（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L2569)、[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L3980)）によって解消されています。
  - しかし、同種の不備として **`入れて` / `Put` / `Place` / `Include` / `Create` による追加で名前付き持ち主（例：`私たちについて`・`お客様の声`・`About us`・`Testimonials`・`「フッター」の部品`）が丸ごと欠落し、別部品（メインビジュアル・特長など）や誤選択中の部品へ黙って追加を許す欠陥（`P1-C-007`・高）**、および **`ownerNames` 経由でサイト・ページ項目（メニュー・色・3D）の追加が `outside_named_section` 検査を素通りする欠陥（`P1-C-008`・中）** が残存しています。
- **`P1-C-006` の判定**：**解消**（ただし、今回導入の序数位置 `ordinal` 処理に別件の中程度不備 `P1-C-010` あり）
  - 前回指摘の「位置指定付き追加（`特長の部品を一番上に追加して` 等）が既存部品の移動として読まれ、追加義務が落ちる」事象と、同一配列パス上の複数ルール競合は、`MOVE_VERB`/`MOVE_PLACE` 分離（[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L566-L569)、[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L1726-L1732)）、`combineMembership` の単一節・複合節双方での適用（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L806)、[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L887-L923)、[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L1886)）、`contractViolations` の `rules.every` 化と無条件の追加義務検査（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L4677-L4681)、[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L4783-L4785)）、`positionHolds` の未追加時 `false` 返却（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L4089)）、`placeKept`（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L1892)、[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L2614-L2638)）で解消されています。
  - なお、今回同時に導入された序数位置指定（`2番目`/`0番目`）に、モバイル固有順の無視および `0番目` の黙殺（`P1-C-010`・中）があるため修正が必要です。
- **前回フィードバック 1〜4・統合修正 2 件の確認結果**：
  - **Feedback 1（`propose`/`apply` 確定直前の行ロック）**：解消確認（[ai.ts](src/apps/web/src/server/services/ai.ts#L903-L913)、[ai.ts](src/apps/web/src/server/services/ai.ts#L1280-L1388)）。`propose`/`apply` とも `confirmRunning` で `ai_runs FOR UPDATE` を取り、`attempts` → `status` → `signal.aborted` の順で確認後に `storeResult` で確定しており、引き継ぎ・中止・中断時の二重保存／誤報告を防止しています。
  - **Feedback 2（`namedSectionType` の追加専用種類除外）**：解消確認（[intent.ts](src/apps/web/src/server/ai/p1/intent.ts#L324-L329)）。
  - **Feedback 3（追加ボタンの文言・リンク先両検査と未知リンク先確認）**：解消確認（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L1198-L1231)、[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L2838-L2863)、[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L2910-L2925)、[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L4118-L4152)、[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L3417-L3612)）。
  - **Feedback 4（`P1_MAX_PAGES = 6` の共通化）**：解消確認（[brief-plan.ts](src/apps/web/src/server/ai/p1/brief-plan.ts#L35)、[brief-plan.ts](src/apps/web/src/server/ai/p1/brief-plan.ts#L66)、[brief-plan.ts](src/apps/web/src/server/ai/p1/brief-plan.ts#L230-L247)、[ai.ts](src/apps/web/src/server/services/ai.ts#L535)）。
  - **統合修正 1（部品 `style`・3D `scene.objects[].image` の保護）**：**一部漏れあり（`P1-C-009`・中）**。
  - **統合修正 2（手動改行を含む見出しの検索 `oneLine`/`quoted`）**：解消確認（[one-line.ts](src/packages/site-schema/src/one-line.ts#L1-L10)、[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L3029)、[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L3033-L3037)、[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L4151-L4160)、[contract.look.test.ts](src/apps/web/src/server/ai/p1/contract.look.test.ts#L139-L173)）。新しい文言の検査は引き続き `norm` のままで改行を無視していません。
- **R03 の状態（別記）**：**未達・保留**
  - 初回公開は `AI_DRIVER=none`（既定 `AI_PIPELINE='p0'`、`AI_RENDER_REVIEW='off'`）であり実モデル未選定のため、R03 の実モデル達成判定は保留のままです（本監査も読み取り専用のコード監査であり、実モデルによる評価は未実施です）。

---

## 2. 確かめた範囲

### 実際に読んだファイル（読み取り専用）
- 依頼・基準・前回報告書・差分一覧
  - [AUDIT_PROMPT_P1.md](AUDIT_PROMPT_P1.md)（全文）
  - [RELEASE_ACCEPTANCE.md](src/docs/RELEASE_ACCEPTANCE.md)（全文）
  - [REPORT.md](src/docs/evidence/p1/audit-13/REPORT.md)、[README.md](src/docs/evidence/p1/audit-13/README.md)、[dev-eval.txt](src/docs/evidence/p1/audit-13/dev-eval.txt)、[e2e-p1.txt](src/docs/evidence/p1/audit-13/e2e-p1.txt)（各全文）
  - [commits.txt](diff/commits.txt)（全文）、[changed-files.txt](diff/changed-files.txt)（全文確認・P1 関連と `site-schema` 差分一覧を再確認）、[p1-code.diff](diff/p1-code.diff)（1–800 行、5800–12930 行）
- P1 本体・周辺サービス・スキーマ
  - [edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts)（全 4932 行）
  - [contract.ts](src/apps/web/src/server/ai/p1/contract.ts)（全 5503 行）
  - [intent.ts](src/apps/web/src/server/ai/p1/intent.ts)（全 730 行）
  - [edit.ts](src/apps/web/src/server/ai/p1/edit.ts)（全 788 行）
  - [brief-plan.ts](src/apps/web/src/server/ai/p1/brief-plan.ts)（全 346 行）
  - [ai.ts](src/apps/web/src/server/services/ai.ts)（全 1621 行）
  - [index.ts](src/apps/web/src/server/ai/index.ts)（全 54 行）、[fixtures.ts](src/apps/web/src/server/ai/fixtures.ts)（全 204 行）、[pipelines.ts](src/apps/web/src/server/ai/eval/pipelines.ts)（1–150 行）
  - [config.ts](src/apps/web/src/server/config.ts)（全 732 行）、[worker.ts](src/apps/web/src/server/jobs/worker.ts)（全 218 行）、[handlers.ts](src/apps/web/src/server/jobs/handlers.ts)（全 59 行）
  - [one-line.ts](src/packages/site-schema/src/one-line.ts)、[leafpaths.ts](src/packages/site-schema/src/leafpaths.ts)、[document.ts](src/packages/site-schema/src/document.ts)、[diff.ts](src/packages/site-schema/src/diff.ts)、[paths.ts](src/packages/site-schema/src/paths.ts)、[ops.ts](src/packages/site-schema/src/ops.ts)、[index.ts](src/packages/site-schema/src/index.ts)（各全文）
- テストファイル
  - [contract.r13.test.ts](src/apps/web/src/server/ai/p1/contract.r13.test.ts)（全 5607 行：1–1199、1200–2399、2400–3199、3200–3999、4000–5607）
  - [contract.look.test.ts](src/apps/web/src/server/ai/p1/contract.look.test.ts)（全 173 行）
  - [ai-p1-audit-c.test.ts](src/apps/web/src/server/services/ai-p1-audit-c.test.ts)（全 1562 行：本体 1–700・1330–1562 および [p1-code.diff](diff/p1-code.diff) 経由で全追加分を確認）
  - 既存 AI サービステストの変更点確認として冒頭 60 行を読んだファイル：[ai-p1-contract.test.ts](src/apps/web/src/server/services/ai-p1-contract.test.ts)、[ai.test.ts](src/apps/web/src/server/services/ai.test.ts)、[ai-admission.test.ts](src/apps/web/src/server/services/ai-admission.test.ts)、[ai-reconcile.test.ts](src/apps/web/src/server/services/ai-reconcile.test.ts)、[ai-usage-accounting.test.ts](src/apps/web/src/server/services/ai-usage-accounting.test.ts)

### テストの妥当性と前回再現入力の追跡確認
- **新規テストの健全性**：[contract.r13.test.ts](src/apps/web/src/server/ai/p1/contract.r13.test.ts)・[contract.look.test.ts](src/apps/web/src/server/ai/p1/contract.look.test.ts)・[ai-p1-audit-c.test.ts](src/apps/web/src/server/services/ai-p1-audit-c.test.ts) のいずれも `accepts`（通るべき出力の保存/提案）と `rejects`（違反出力の `ai_out_of_scope` 拒否）または `asks`（無推論 `needs_input`）を対で検証しており、空通しや既存テストの削除・弱体化は認められませんでした（[changed-files.txt](diff/changed-files.txt) 上も既存の P1 契約テストは削除されていません）。ただし、`contract.r13.test.ts` の名前付き持ち主テスト（[contract.r13.test.ts](src/apps/web/src/server/ai/p1/contract.r13.test.ts#L2446-L2545)）は `追加`/`Add`/`추가` のみを対象としており、`入れて`/`Put` 形（`P1-C-007`）がカバーされていませんでした。
- **前回再現入力の境界確認（コード追跡）**：
  - `特長の部品の項目を追加して`（日・英・韓）：[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L2259) / [edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L2372-L2380) で `features` が `owner` となり、`notCreated`（[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L1928)、[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L2062)）と `dropDescriptors`（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L2569)）により `sec_feat000001.props.items[]` への `add` 契約になる。項目追加のみ通り、`add_section`・見出し変更は [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L4673-L4686) で停止。他部品（`section:sec_hero000001`）選択時は [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L4550-L4574) で `selection_conflict`、`allowedPaths` 指定時は [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L1985-L2020) で `allowed_paths_mismatch`。
  - `特長に「保証あり」を追加して`（日・英・韓）：`ownerTypes: ['features']`・`modify: []` となり、[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L3980) の `if (hasOwner(intent)) return partUnresolvedQuestion(...)` で無推論 `needs_input`（`part_unresolved`）として停止（新規 `features` 部品追加も既存項目の勝手な編集も不可）。
  - `特長の部品を一番上に追加して`（日・英・韓）：[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L1726-L1732) で `'move'` が除外され `destination: 'first'` となり、[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L3986-L4002) で `pages[HOME].sections[]` の `add(features, 1)` と `PositionRule(ids: null, relation: 'first')` を生成。先頭への `add_section(features, index: 0)` のみ通り、既存 `sec_feat000001` の `move_section` は [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L4677-L4681)・[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L4784-L4785)・[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L4089) の三重で停止、末尾追加は [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L4096) で停止。`propose`/`apply`・全 `scope` 共通。
  - P0 不変条件・既定値：[config.ts](src/apps/web/src/server/config.ts#L154)、[config.ts](src/apps/web/src/server/config.ts#L204-L210)、[config.ts](src/apps/web/src/server/config.ts#L726) で `AI_DRIVER=none` 対応・`AI_PIPELINE='p0'`・`AI_RENDER_REVIEW='off'` が維持され、[ai.ts](src/apps/web/src/server/services/ai.ts#L547-L553)、[ai.ts](src/apps/web/src/server/services/ai.ts#L980-L992)、[ai.ts](src/apps/web/src/server/services/ai.ts#L1540-L1621) で `site.edit` 権限・テナント分離（`inOrg`/`withOrg`）・`aiIsOff()` 拒否・提案適用の行ロックを確認しました。

### 未検証の範囲（未読・未実行）
- **コマンド・テスト・評価の実行**：本監査は読み取り専用制約のため、Vitest（単体・DB 統合テスト）・Playwright E2E・型検査（`tsc`）・Lint・ビルド・実モデル評価は**すべて未実行（未検証）**です。
- **未読ファイル**：P1 以外の領域（パート 2/3 の課金・認証・2FA・公開配信・Canvas/Studio UI・DB 運用スクリプト・マーケティングページ等）、P1 の `draft.ts`/`render-review.ts`/`browser-reviewer.ts`/`guidance.ts`/`prompts.ts`（[p1-code.diff](diff/p1-code.diff) 対象外のため未読）、既存テストの 61 行目以降（[ai-p1-contract.test.ts](src/apps/web/src/server/services/ai-p1-contract.test.ts) 等）、および `docs/evidence/p1/audit-13/tests-before-after.tsv`（監査フォルダ内に該当ファイル未配置）は**未検証**です。

---

## 3. 指摘

### P1-C-007
- **深刻度**：**高**
- **ファイルと行番号**：
  - [edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L1218-L1226)
  - [edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L1271-L1299)
  - [edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L1782-L1790)
  - [edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L1897-L1901)
  - [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L4550-L4574)
- **再現入力と経路**：
  1. 標準フィクスチャ `editFixtureDoc()`（[fixtures.ts](src/apps/web/src/server/ai/fixtures.ts#L41-L78)：`sec_hero000001` hero、`sec_feat000001` features「特長」、`sec_text000001` text「私たちについて」）に対し、`scope: ['page:pg_home000001']`（または `['section:sec_hero000001']` / `['section:sec_feat000001']`）で以下を依頼：
     - `私たちについてにボタンを入れて`（`page:pg_home000001` または `section:sec_hero000001`）
     - `私たちについてに項目を入れて`（`page:pg_home000001` または `section:sec_feat000001`）
     - `私たちについてに画像を入れて`（`page:pg_home000001` または `section:sec_hero000001`）
     - サイトに存在しない部品名での `「フッター」の部品にボタンを入れて` / `Put a button in the "Footer" section` / `「お客様の声」の部品に項目を入れて` / `Put an item in the "Testimonials" section`（`page:pg_home000001` または `section:sec_hero000001` / `section:sec_feat000001`）
  2. `rich('ja')()` / `rich('en')()`（[contract.r13.test.ts](src/apps/web/src/server/ai/p1/contract.r13.test.ts#L2410-L2435)：`sec_feat000001`「特長」/`Features`、`sec_voic000001`「お客様の声」/`Testimonials`、`sec_text000001`「私たちについて」/`About us`）に対し：
     - `お客様の声に項目を入れて` / `Put an item in the Testimonials section` / `Put an item into Testimonials`（`scope: ['section:sec_feat000001']` と**別の部品を選択中**）
     - `Put a button in the About us section` / `Put a button into About us`（`scope: ['page:pg_home000001']` または `['section:sec_hero000001']`）
  - **コード経路**：
    1. `parseEditRequest` のステップ 1b（[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L1219-L1226)）で、`入れて` や `Put`/`Place`/`Include`/`Create` は `ADD_VERB`（[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L572)）に含まれないため `adds === false` となり、`markHeadings`（実在見出し）および `markQuotedNames`（`「フッター」の部品`・`"Footer" section` 等の引用付き部品名、存在しなくても `type: 'text'` で付与、[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L3089)）がそれらを `\uE000S<n>\uE001`（`term: { k: 'S', type, name }`）に変換する。
    2. ステップ 3c の `p.term.name` 解除（[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L1272-L1276)）は `EN_CREATE_SECTION` / `SOV_CREATE_SECTION` の直後にしか実行されない。その**後ろ**で `EN_PUT_INTO`（[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L1281-L1283)）・`SOV_PUT_INTO`（[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L1284-L1287)）・`SOV_WANT_SECTION`（[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L1289-L1299)）が `入れて`/`Put` 等を `追加し`/`add` へ書き換えるが、`p.term.name` 付きの `S` マークは解除されないまま残る。
    3. `aggregate` では `adding` が `true` になるため `namesIn` がスキップされ（[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L1787)）、`namedOwners` は `S` マークを読めないため `ownerNames: []`（[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L2559)、[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L2743)、[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L2807)）、さらに [edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L1897)（`if (t.k === 'S' && !t.name)`）が `t.name` 付きを除外するため `sectionTypes: []` になる（`ownerTypes` にだけ型が入る）。
    4. `selectionConflict` は [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L4560) で `if (!types.length) return null;` と早期リターンし（`outside` の `ownerTypes` 検査にも到達しない）、`resolveContract` も `ownerNames: []`・`sectionTypes: []` のまま `narrow` を素通りする（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L1336)、[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L1622-L1630)）。
- **今の挙動**：
  - `私たちについてにボタンを入れて` / `「フッター」の部品にボタンを入れて` / `Put a button in the "Footer" section` / `Put a button in the About us section` が、ボタンを持てない `sec_text000001` や存在しない「フッター」ではなく **`sec_hero000001`（メインビジュアル）への `secondaryCta` 追加契約**を返し、そのまま保存・提案が通る。
  - `私たちについてに項目を入れて` / `「お客様の声」の部品に項目を入れて` / `Put an item in the "Testimonials" section` が **`sec_feat000001`（特長）への項目追加契約**を返し、そのまま保存・提案が通る。
  - `お客様の声に項目を入れて` / `Put an item in the Testimonials section`（`section:sec_feat000001` 選択中）が選択不一致で止まらず、**選択中の `sec_feat000001`（特長）への項目追加**を通す。
- **あるべき挙動**：
  - `EN_PUT_INTO` / `SOV_PUT_INTO` / `SOV_WANT_SECTION` によって追加動詞が導入された後も `p.term.name` 付きの `S` マークを元のテキスト（または引用表現）へ戻し、`namedOwners` → `ownersByName` の正規経路で対象部品を解決する。対象部品が存在しない・選択範囲外である・その部品型が要求された要素（ボタン・項目・画像）を持てない場合は、別部品で代替せず `needs_input` で確認すること。
- **違反する基準**：R02・R03（意図しない別部品への変更禁止）・P1-A-004・`P1-C-001`
- **確信度**：高（コードの全経路を逐行追跡し、標準フィクスチャ `editFixtureDoc()` 上での成立を確認済み）
- **既存か今回導入か**：**今回導入**（`P1-C-001` / `P1-C-006` 修正で追加した `markHeadings`/`markQuotedNames` とステップ 3c の処理順不整合によるリグレッション）

---

### P1-C-008
- **深刻度**：**中**
- **ファイルと行番号**：
  - [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L1336-L1359)
  - [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L1949-L1959)
- **再現入力と経路**：
  1. `rich('ja')()` / `rich('en')()`（`sec_voic000001` 見出し「お客様の声」/`Testimonials` を持つページ）で、`scope: null` または `['site']` として以下を依頼：
     - `お客様の声の部品にメニューを追加して` / `Add a menu item to the testimonials section`
     - `お客様の声の部品に色を追加して` / `Add a color to the testimonials section`
  2. 3D 演出のないページ（`scene: undefined`）に「お客様の声」/`Testimonials` 部品がある状態で、`scope: ['page:<pageId>']` として以下を依頼：
     - `お客様の声の部品に3Dを追加して` / `Add a 3D scene to the testimonials section`
  - **コード経路**：
    1. `clauseSections` が `部品`/`section` を `owner` と判定し、`namedOwners`（[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L2762)、[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L2829)）が `ownerNames: [{ name: 'お客様の声'/'testimonials', sure: true }]` を抽出する。
    2. `resolveContract` ステップ 0（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L1347-L1358)）で `ownersByName` が `sec_voic000001` を特定するが、`receives = read.ownerNames.length > 0` が `true` のため [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L1357) が第 3 引数 `names` に `null` を渡す。
    3. ステップ 6 の `familyPaths` がサイト／ページ項目（`navigation.items[]` への `add`、`theme.colors` への `permit`、`pages[P].scene` への `presence: add`）を返す（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L3542-L3604)）。
    4. ステップ 9b（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L1949-L1959)）の `if (names)` が `names === null` のため実行されず、ステップ 10 も `site` 範囲や同一ページ内のため通過する。
- **今の挙動**：
  - 特定の部品（「お客様の声の部品」）への追加依頼にもかかわらず、サイト全体の `navigation.items[]` への項目追加・`theme.colors` の変更・ページ単位の `pages[P].scene` 追加を許可する契約が生成され、保存・提案が通る（一方、変更系の `お客様の声の部品のメニューを変えて` は `names` が非 null のため `outside_named_section` で正しく確認する）。
- **あるべき挙動**：
  - `receives === true`（`ownerNames` 解決）のときもステップ 9b に解決済み部品 ID 集合を渡し、名指しした部品の外（`navigation`・`theme`・`scene` 等）に当たる契約は `outside_named_section` として `needs_input` で確認すること。
- **違反する基準**：R02・R03（名指し対象外への変更禁止）・P1-A-004・`P1-C-001`
- **確信度**：高
- **既存か今回導入か**：**今回導入**（`ownerNames` と `resolveContract` ステップ 0 は今回の `P1-C-001` 修正で新設）

---

### P1-C-009
- **深刻度**：**中**
- **ファイルと行番号**：
  - [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L4206-L4253)
  - [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L4275-L4306)
  - [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L4825-L4834)
  - [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L4899-L4918)
- **再現入力と経路**：
  1. **3D オブジェクト画像の新規追加禁止漏れ**：`editFixtureDoc()`（または `contract.look.test.ts` の `styled()`）に対し、`scope: ['page:pg_prod000001']` で `画像は追加しないで、3Dを編集して` / `Don't add images, update the 3D scene` / `이미지는 추가하지 말고 3D를 수정해 주세요` を依頼。
     - `edit-request.ts:1871-1880` で `kinds = ['add']` のため `preserve = false` となり、`keep` には入らず `prohibitNew: ['image']` のみが契約に設定される（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L4412)）。`permit` は `['pages[pg_prod000001].scene']`。
     - モデルが `{ op: 'update_scene', pageId: 'pg_prod000001', changes: { objects: [frame(ASSET)] } }`（3D オブジェクトに `image` を追加）を返すと、`contractViolations`（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L4825-L4829)）は `fieldInstances(before/after, 'image')` を比較するが、`fieldInstances`（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L4908)）には `scene.fallbackImage`・`theme.logo`・`theme.icon` しかなく **`page.scene?.objects[].image` が抜けている**。
  2. **部品個別色（`style.color` / `style.background` の色）の保護ガード漏れ**：`sec_feat000001` に `style: { background: { kind: 'color', color: '#112233' }, color: '#445566' }` があるページに対し、`scope: ['page:pg_home000001']` で `配色以外を全部変えて` / `Change everything except the colors` を依頼。
     - [intent.ts](src/apps/web/src/server/ai/p1/intent.ts#L503) の `fieldsOfPath` は `style.color`/`style.background` を `['theme']` に分類するため直接書き換えは止まるが、`sectionGuardPaths`（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L4206-L4253)）に `case 'theme'` がなく `protectGuards`（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L4305)）もトップレベルの `'theme'` しかガードしない。
     - モデルが `remove_section`（`sec_feat000001` を削除）または `set_section_layout`（`hidden: true` で非表示）を返すと、`changedPaths` は `pages[pg_home000001].sections[]` / `...layout.mobile.hidden` のみとなり `fieldsOfPath` は `'theme'` を返さず、`guards`/`visible` にも入っていないため違反 0 件となる（同様に `fieldInstances(doc, 'theme')` も `style` 色を含まないため `prohibitNew`/`prohibitRemoved` も抜ける）。
- **今の挙動**：
  - `画像は追加しないで、3Dを編集して` で 3D オブジェクトに画像を追加する出力が違反なしで通る。
  - `配色以外を全部変えて` で固有の配色（`style.color` / `style.background.color`）を持つ部品を削除・非表示にする出力が違反なしで通る（同条件の `style.padTop` や `style.background` 画像では `guards`/`visible` で止まるのと不整合）。
- **あるべき挙動**：
  - `fieldInstances`（`f === 'image'`）に `page.scene?.objects` の `image`（`pages[P].scene.objects[O].image`）を含めること。
  - `sectionGuardPaths` に `case 'theme'` を追加し、`s.style?.color` および `s.style?.background?.kind === 'color'` の `style.background` を返し、`protectGuards` でも `theme` を各部品へ展開すること。
- **違反する基準**：R02・R03（変えない・追加しない指示の遵守）・P1-A-004
- **確信度**：高
- **既存か今回導入か**：**今回導入**（統合修正 `9a82364` で `style` と `scene.objects[].image` を保護対象に追加した際の適用漏れ）

---

### P1-C-010
- **深刻度**：**中**
- **ファイルと行番号**：
  - [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L3889-L3894)
  - [edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L4040-L4042)
  - [edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L4130-L4137)
- **再現入力と経路**：
  1. **モバイル固有順を持つページでの序数移動**：デスクトップ配列順が `[HERO, FEAT, TEXT, CTA]`、既存の `layout.mobile.order` によりモバイル表示順が `[CTA, TEXT, HERO, FEAT]` のページに対し、`scope: ['page:pg_home000001']` で `スマホでメインビジュアルを2番目に移動して` / `Move the hero section to 2nd place on mobile` を依頼。
     - `positionRules`（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L3891)）が `device` を無視して `page.sections.filter((s) => !moving.includes(s.id))[intent.ordinal - 2]` を参照するため、デスクトップ順の残り `[FEAT, TEXT, CTA]` の先頭である **`FEAT`（モバイルでは末尾）** を `ref` に選んでしまう。
     - 続く検査の `positionHolds`（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L4091-L4100)）は `effectiveOrder(after, page, 'mobile')` で評価するため、正しい 2 番目 `[CTA, HERO, TEXT, FEAT]` を `position` 違反で拒否し、誤った 4 番目（末尾）`[CTA, TEXT, FEAT, HERO]` を通す（また 3 部品でモバイル順 `[TEXT, HERO, FEAT]` のときに `スマホで特長の部品を2番目に移動して` を依頼すると、`ref = HERO` となり既に 2 番目にあると誤認し `already_in_state` を返す）。
  2. **無効な序数 `0番目` / `0th` / `0번째` の黙殺**：`editFixtureDoc()` に対し `scope: ['page:pg_home000001']` で `よくある質問の部品を0番目に追加して` / `Add a FAQ section in the 0th place` / `자주 묻는 질문 섹션을 0번째에 추가해 주세요` を依頼。
     - `JA_ORDINAL` / `EN_ORDINAL` / `KO_ORDINAL`（[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L4040-L4042)）が `\d{1,2}` で `0` に一致し、`placeOf`（[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L4121)）が `unclear` 検査前に `0番目に` を除去する。その後 [edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L4131) の `parseInt('0', 10) || ORDINALS[lang].indexOf('0') + 1` が `0` となり、`{ place: null, nth: null, unclear: null }` を返す。
- **今の挙動**：
  - モバイル固有順があるページで `スマホで…を2番目に移動して` を依頼すると、正しい位置を拒否し誤った位置（末尾など）を受理する。
  - `0番目に追加して` で位置指定が黙って落とされ、任意の場所（末尾など）への追加が通る（`99番目に追加して` は `place_unclear` で確認するのと不整合）。
- **あるべき挙動**：
  - `positionRules` で `intent.ordinal` の直前部品を求めるとき、`device` が指定されている場合は `effectiveOrder(doc, page.id, device)` の順（`!moving.includes(id)`）を使うこと。
  - `placeOf` で `counted.length > 0` かつ `n < 1` の場合（または `0` を `nth` の数値から除外し `unclear` 扱いとする場合）は `unclear` を返し、`place_unclear` で確認すること。
- **違反する基準**：R02・R03（依頼で指定した位置の遵守／解釈できない位置の黙殺禁止）・P1-A-004
- **確信度**：高
- **既存か今回導入か**：**今回導入**（`P1-C-006` 修正で追加した `ordinal` / `placeOf` の実装による新規不備）

---

## 4. フィードバック

1. **ステップ 3c における「追加動詞の後付け変換」と名前付き部品認識の順序設計の一本化（および英語 `in <裸の固有名詞>` の扱い）**
   - [edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L1218-L1306) では `adds` をステップ 1b で先読みし、ステップ 3c 途中で一度だけ `p.term.name` を解除する構造が `P1-C-007` の原因になっています。`EN_PUT_INTO` / `SOV_PUT_INTO` / `SOV_WANT_SECTION` の完了後に一括で `p.term.name` 解除（または追加変換後の統一読み取り）を行う構造へ整理すると、将来の表現追加での再発を防げます。また、英語 `namedOwners`（[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L2809-L2817)）では `into Testimonials` は `bare` で拾える一方 `in Testimonials`（冠詞なし・`section` なし）は `to` が `false` のため拾われず、サイト実在見出しでも無視され得るため、`in` でも実在見出し候補として `sure: false` で渡す改善を推奨します。
2. **`brandLocked`（ブランド固定・M09）と部品個別 `style` 色（`style.color` / `style.background.color`）の整合確認**
   - [ai.ts](src/apps/web/src/server/services/ai.ts#L1411) の `withoutBrandChanges` は `theme` の `colors`/`typography`/`logo`/`icon` のみを除外対象としており、今回追加された `section.style.color` や `section.style.background`（`kind: 'color'`）は `update_section` で通ります。ブランド固定時に部品個別の上書き色も禁止する仕様かどうかを明文化・整合させることを推奨します。
3. **`keep: ['image']` 下での新規 3D オブジェクト追加（別 ID）に対する画像保護の検討**
   - [leafpaths.ts](src/packages/site-schema/src/leafpaths.ts#L16-L31) の `changedLeafPaths` は ID 配列（`scene.objects`）に新規 ID が追加された際に `...objects[]` のみを返し、新規要素の内部（`image`）までは展開しません。`P1-C-009` の `fieldInstances` 修正で `画像を追加しないで`（`prohibitNew: ['image']`）は防げますが、`画像以外を全部変えて`（`protect: ['image']`）で別 ID の 3D 額縁オブジェクト（`image` 付き）を追加する挙動も抑止したい場合は、新規追加オブジェクト内の `image` も保護対象として検査する拡張を検討してください。
4. **`finish()` の利用量加算における `attempts` 条件の一貫性**
   - Feedback 1 で `propose` / `apply` の結果保存は `confirmRunning` により確実に保護されましたが、[ai.ts](src/apps/web/src/server/services/ai.ts#L764-L780) の `finish` 内の 1 つ目の `update`（`calls`/`inputTokens`/`outputTokens`/`latencyMs` 加算）には `attempts` 条件がありません（`needs_input`/`refused` 経路の [ai.ts](src/apps/web/src/server/services/ai.ts#L1239-L1254) は `confirmRunning` を経由せずに呼ぶ）。原価自体は `ai_usage_records` ベースの `recordedCostSql` で正確ですが、`calls` 等の二重加算余地を完全に塞ぐなら `attempts` 条件の整理を検討してください。
5. **回帰テストの拡充対象**
   - 今回の 4 指摘（`P1-C-007`〜`P1-C-010`）はいずれも既存テストの隙間（`入れて`/`Put` 形＋名前付き持ち主、`ownerNames`＋サイト項目、`prohibitNew: ['image']`＋3D オブジェクト画像、`protect: ['theme']`＋色付き部品削除・非表示、モバイル固有順設定済みページでの序数移動、`0番目` 追加）で起きています。修正と合わせて [contract.r13.test.ts](src/apps/web/src/server/ai/p1/contract.r13.test.ts)・[contract.look.test.ts](src/apps/web/src/server/ai/p1/contract.look.test.ts) に日英韓の回帰ケースを追加してください。

---

## 5. Claude Code に渡す依頼文

```text
第14回P1独立監査で差し戻しとなった4件（P1-C-007〜P1-C-010）を修正し、回帰テストと検証を実行してください。

1. P1-C-007（高）：parseEditRequest ステップ 3c の名前付き S マーク解除漏れ
- 対象：apps/web/src/server/ai/p1/edit-request.ts（L1218-1306, L2809-2817）
- 原因：ステップ 1b で adds=false のため markHeadings / markQuotedNames が名前付き持ち主を S マーク（p.term.name あり）に変換した後、L1272-1276 の解除が EN_PUT_INTO / SOV_PUT_INTO / SOV_WANT_SECTION の前にあるため、入れて / Put / Place / Include / Create による追加時に名前付き持ち主の S マークが残り、sectionTypes=[]・ownerNames=[] となって別部品（Hero/Features 等）や誤選択中の部品へ黙って追加を許してしまう。
- 修正：
  - EN_PUT_INTO / SOV_PUT_INTO / SOV_WANT_SECTION 実行後にも !adds && ADD_VERB.test(words(s)) なら p.term.name 付きの S マークを元の文言へ戻す（引用由来の markQuotedNames で変換されたものも引用・持ち主名として namedOwners が正しく拾えるようにする）。
  - 英語の `Put an item in Testimonials` / `Put a button in About us` のように `in` + 冠詞なし固有名詞（実在見出し）でも名前が落ちないよう namedOwners の `in` 扱いも確認する。
  - `selectionConflict`（contract.ts L4560）でも、`sectionTypes` が空でも `ownerTypes` が選択と食い違えば検出されるか合わせて確認する。
- 回帰テスト（contract.r13.test.ts、日英・複数 scope で `asks` / `rejects`）：
  - editFixtureDoc() 上の「私たちについてにボタンを入れて」「私たちについてに項目を入れて」「私たちについてに画像を入れて」「「フッター」の部品にボタンを入れて」「Put a button in the "Footer" section」「「お客様の声」の部品に項目を入れて」「Put an item in the "Testimonials" section」が Hero/Features へ追加せず `needs_input` になること。
  - rich() 上の「お客様の声に項目を入れて」「Put an item in the Testimonials section」「Put an item into Testimonials」で `section:sec_feat000001` 選択時に `needs_input`、`page:pg_home000001` / `section:sec_voic000001` 選択時に `sec_voic000001` のみに追加されること。

2. P1-C-008（中）：ownerNames 解決時の Step 9b（outside_named_section）素通り
- 対象：apps/web/src/server/ai/p1/contract.ts（L1336-1359, L1949-1959）
- 原因：resolveContract ステップ 0 で `receives = read.ownerNames.length > 0` のとき `names` に `null` を渡しているため、ステップ 9b の部品外検査がスキップされ、「お客様の声の部品にメニューを追加して」「Add a menu item to the testimonials section」「Add a color to the testimonials section」「お客様の声の部品に3Dを追加して」等が navigation / theme / scene の変更契約を通してしまう。
- 修正：`receives` が true でも解決済み部品 ID 集合をステップ 9b の検査に使い、名指し部品の外に当たる変更を `outside_named_section` で確認する（既存の `receives` 挙動である `part_unresolved` 等を壊さないこと）。
- 回帰テスト（contract.r13.test.ts）：上記の日英韓ケースを `site` / `null` / `page:` 各 scope で `asks` 検証する。

3. P1-C-009（中）：style 色と 3D scene.objects[].image の保護漏れ（統合修正 9a82364 の補完）
- 対象：apps/web/src/server/ai/p1/contract.ts（L4206-4253, L4275-4306, L4899-4918）
- 修正：
  - `fieldInstances`（f === 'image'）に `page.scene?.objects` の `o.image`（`pages[${page.id}].scene.objects[${o.id}].image`）を追加する。
  - `sectionGuardPaths` に `case 'theme'` を追加し、`s.style?.color` と `s.style?.background?.kind === 'color'` の `style.background` を返すようにし、`protectGuards` の `case 'theme'` でも各ページの全部品について `sectionGuardPaths('theme', section)` をガード登録する。
- 回帰テスト（contract.look.test.ts）：
  - 「画像は追加しないで、3Dを編集して」（日英韓）で `scene.objects` に `image` 付きオブジェクトを追加／既存オブジェクトに `image` を付与する出力が `ai_out_of_scope` で拒否され、`lighting.intensity` のみの変更が通ること。
  - `style.background: { kind: 'color', ... }` / `style.color` を持つ部品があるページで「配色以外を全部変えて」（日英韓）のとき、その部品の `remove_section` や `set_section_layout(hidden: true)` が `ai_out_of_scope` で拒否されること。

4. P1-C-010（中）：序数位置（ordinal）のモバイル固有順無視と `0番目` 黙殺
- 対象：apps/web/src/server/ai/p1/contract.ts（L3889-3894）、apps/web/src/server/ai/p1/edit-request.ts（L4040-4042, L4130-4137）
- 修正：
  - `positionRules` の `intent.ordinal` 処理で、`device` が指定されているときは `effectiveOrder(doc, page.id, device)`（から `moving` を除いた順）で直前部品 ID を求める。
  - `placeOf` で `0番目` / `0th` / `0번째`（`counted.length > 0 && n < 1`）を黙殺せず `unclear` を返し、`place_unclear` で確認させる。
- 回帰テスト（contract.r13.test.ts）：
  - 既存 `layout.mobile.order` で順序が異なる 4 部品ページで「スマホでメインビジュアルを2番目に移動して」（日英韓）を実行し、モバイル上の正しい 2 番目が通り、デスクトップ基準の誤った位置が `ai_out_of_scope` で拒否されること。
  - 「よくある質問の部品を0番目に追加して」「Add a FAQ section in the 0th place」「자주 묻는 질문 섹션을 0번째에 추가해 주세요」が `needs_input`（`place_unclear`）になること。

修正後、関連する単体テスト・DB統合テスト（contract.r13.test.ts / contract.look.test.ts / ai-p1-audit-c.test.ts / contract.test.ts / ai-p1-contract.test.ts）・型検査を実行し、結果を証跡に記録してください。
```

---

## 6. 次回への引き継ぎメモ

- 第 14 回 P1 監査は **差し戻し**（`P1-C-007` 高、`P1-C-008`〜`P1-C-010` 中）。R03 は初回公開 `AI_DRIVER=none` のため **未達・保留**。
- `P1-C-006` 本体（位置指定付き追加の移動誤読・複数ルール競合）、Feedback 1〜4、改行見出し対応はコード上解消済み。
- `P1-C-007`（最優先）：[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L1272-L1299) で `EN_PUT_INTO`/`SOV_PUT_INTO` 後の `p.term.name` 解除漏れにより、名前付き持ち主が別部品へ黙って適用される点を要確認。
- `P1-C-008`：[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L1357) の `ownerNames` 解決時に Step 9b（`outside_named_section`）が働くか要確認。
- `P1-C-009`：[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L4206-L4306)・[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L4908) で `scene.objects[].image`（`fieldInstances`）と `style` 色（`sectionGuardPaths`/`protectGuards`）の補完を要確認。
- `P1-C-010`：[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L3891) のモバイル序数移動（`effectiveOrder` 使用）と [edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L4131) の `0番目` 確認化を要確認。
- 次回は上記 4 件の修正差分と新規回帰テストに加え、実行環境でテスト通過結果（証跡）が更新されているか確認すること。

