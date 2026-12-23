# voxigon 独立監査 13 回目（P1-C-001〜005・F26 再監査）報告

---

## 1. 結論

- **P1 の実装の判定：差し戻し**
  - `P1-C-002`・`P1-C-003`・`P1-C-004`・`P1-C-005`・`F26` の修正はコードおよび文書上**合格**。
  - 一方で、**`P1-C-001`（`54f6a02`）を差し戻し**とする。前回の再現例自体は通らなくなったが、今回の修正で導入された「足す部品（`createdSections`）」と「項目の足し先（`ownerSections`）」の判定に 2 系統の欠陥があり、3 言語の自然な「既存部品への項目・ボタン・文言の追加」依頼で**選択の食い違い確認・存在確認をすり抜け、正しい既存部品編集を拒否したうえで、頼まれていない新しい部品の追加（`add_section`）を保存・提案する回帰**が入っている。
  - さらに、前からあった高重大度の不具合 **`P1-C-006`** を新規検出した。単文で位置を指定した部品追加（例：`特長の部品を一番上に追加して`／`Add another features section at the top`／`특징 섹션을 맨 위에 추가해 주세요`）において、同一パスに競合する `reorder` と `add` の 2 規則が生成され、**部品を 1 つも追加せず既存の部品を先頭へ移動する誤った `move_section` 出力が検証 0 件で保存・提案される一方、正しい `add_section` は常に拒否される**。
- **R03（実モデルでの AI 品質の受け入れ）：未達・保留（NOT MET / BLOCKED）**
  - 本監査は読み取りのみの実装監査であり、R03 の状態は変わらない。凍結集合 `heldout-2026-12-10.1` の未使用、本番既定（`AI_PIPELINE=p0`・`AI_RENDER_REVIEW=off`・無料枠 0）の維持を確認した（実稼働・CI 実行自体は未検証）。

---

## 2. 指摘ごとの判定

| ID | 判定 | 要約・根拠 |
|---|---|---|
| **P1-C-001** | **差し戻し** | 前回再現例は解消したが、修正コミット `54f6a02` の `isOwner`・`SECTION_TAIL`・`ownerSections` 昇格ロジックに回帰があり、3 言語の既存部品への追加依頼で誤った `add_section` を保存・提案する |
| **P1-C-002** | **合格** | `contentLocale` 未指定時の既定言語フォールバックが入口・P1・P0 の全経路で一貫して入り、試験も妥当 |
| **P1-C-003** | **合格** | 描画確認の全中断境界、`services/ai.ts` の中断・`attempts` 排他、ジョブ制限時間と残り時間クランプ・リース更新の整合を確認 |
| **P1-C-004** | **合格** | `Presence.count` による上下限検証・上限超過確認・複数ボタン文言結合確認・複合節マージが整合し、試験も妥当 |
| **F26** | **合格** | `ValueRule.others` により追加ボタン候補スロット全体に対するリンク先制約が効き、日本語「〜へのボタン」も補完された |
| **P1-C-005** | **合格** | 監査担当変更、D-13・開発計画・`BENCHMARK.md` の整合、ChatGPT 判定履歴の非改変、R03 分離を確認 |

### 各指摘の詳細とコード根拠

#### P1-C-001（`54f6a02`）：差し戻し
- **解消できた点**：
  - [edit.ts](src/apps/web/src/server/ai/p1/edit.ts#L447-L449) が `sectionTypes: []` での無条件消去をやめ、[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L3599-L3602) の `typesUnderSelection` で `createdTypes` と `unresolvedSections` を残すようになった。
  - 前回の再現例（`section:sec_hero000001` 選択下での `Add a FAQ section`／`よくある質問の部品を追加して`、および `Add a FAQ section with heading "Alpha"`／`見出しが「アルファ」のよくある質問の部品を追加して`）は、`createdTypes: ['faq']` が維持され、[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L3001-L3035) で `byType: { faq: { min: 1, max: 1 } }` が付くため、別種別追加・既存部品書き換え・文言違いを [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L3731-L3734) の `contractViolations` で止められる。
  - また `特長に項目を1つ追加して`／`Add an item to the features`／`특징 섹션에 제목을 추가해 주세요` のように `に`・`to`・`에` を使う形では `isOwner` が `true` となり、[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L3618-L3634) の `selectionConflict` と [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L1320-L1326) の `missingTypes` が機能する。
- **差し戻しの理由（`54f6a02` で入った 2 系統の回帰。R02／R03 の「対象外の変更 0 件」・P1-A-004 の契約不変条件に違反）**：
  1. **3 言語の所有・修飾形（`部品の`／`섹션의`／`section('s)`）による既存部品への項目・ボタン追加が「新規部品の追加」に誤分類される**：
     - **再現入力**（`editFixtureDoc()`、`apply`／`propose` 両経路）：
       - `ja`：`特長の部品の項目を追加して`、`メインビジュアルの部品のボタンを追加して`
       - `ko`：`특징 섹션의 항목을 추가해 주세요`、`히어로 섹션의 버튼을 추가해 주세요`
       - `en`：`Add a features section item`、`Add the features section's heading`、`Add a hero section button`、`Add the hero section's button`
     - **コード経路**：
       - `ja`／`ko` では [edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L1716-L1727) の `sovUnits` が `S0` と `F1` の間の `の部品の`／` 섹션의 ` を助詞のみとみなせず 2 節に分割する。続けて `54f6a02` で追加された [edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L1762-L1765) が `SECTION_TAIL`（[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L521)）で `の部品`／`섹션` を削って残りを ` の`／` 의 ` とするため、`SOV_PARTICLES` に一致して第 1 節が `inherit: true` になり、[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L1873-L1877) で後続節から `pol: 'change'` と `kinds: ['add']` を継承する。
       - 次に [edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L1387-L1393) が `isOwner(before, after)`（[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L1548-L1558)）を呼ぶが、`ja`/`ko` は `after` が `"の部品の"`／`" 섹션의 "`（後続の `F1` は別節にあり、末尾も `に`/`へ`/`에` ではなく `の`/`의`）であり、`en` も `after` が `" section \uE000F1\uE001"`／`" section's \uE000F1\uE001"`（`section` が挟まるため L1553 の `/^\s*'s\b/` にも L1555 の `/^\s*(?:の|의)?\s*${F}/` にも不一致）のため、**3 言語すべてで `isOwner` が `false` となり `createdSections.add(...)` が実行される**。
       - `54f6a02` では [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L1903-L1914) の `dropDescriptors`、`selectionConflict`（L3620–3625）、`missingTypes`（L1321–1324）がいずれも「文書に同種部品が存在するか」ではなく `intent.createdTypes` に依存するよう変更されたため、`dropDescriptors` が `items`/`ctaLabel`/`heading` を `intent.modify` から削除し、契約は `pages[P].sections[]` への `add`（`byType: { features|hero: { min: 1, max: 1 } }`）のみを許す形になる。
     - **実際に起こること**：
       1. **対象の部品自体を選んだ場合**（例：`scope: ['section:sec_feat000001']` で `特長の部品の項目を追加して`）：正しい `update_section`（既存 `sec_feat000001` への項目追加）が `ai_out_of_scope` で拒否され、誤った `add_section`（新しい `features` 部品の重複追加）が検証通過し保存・提案される。
       2. **別の部品を選んだ場合**（例：`scope: ['section:sec_hero000001']` で `特長の部品の項目を追加して`）：`selectionConflict` が質問せずにすり抜け、`add_section(type: 'features')` が保存・提案される。
       3. **その部品がないページを選んだ場合**（例：`scope: ['page:pg_cont000001']` で `特長の部品の項目を追加して`）：`missingTypes` が質問せずにすり抜け、問い合わせページへ新しい `features` 部品を `add_section` する出力が保存・提案される。
     - **回帰である根拠**：修正前（`cb615cc`）では `sovUnits` に `SECTION_TAIL` がなく `特長の部品の`／`특징 섹션의` は `unresolvedSections` として確認（`needs_input`）に倒れ、`dropDescriptors` も `!comps.some(...)` を見ていたため既存部品があるページでは項目が捨てられなかった。`54f6a02` により安全側の確認や既存部品編集が「無断の `add_section` 保存・提案」へ悪化した。
  2. **項目語を伴わない引用文言の追加先指定で、`edit-request.ts:1479-1480` が `ownerSections` を強制的に `createdSections` へ上書きする**：
     - **再現入力**（`editFixtureDoc()`、`apply`／`propose` 両経路）：
       - `ja`：`特長に「保証あり」を追加して`
       - `en`：`Add "Warranty" to the features section`
       - `ko`：`특징 섹션에 "보증 포함"을 추가해 주세요`
     - **コード経路**：`isOwner` は正しく `true` を返し `ownerSections.add('features')` となるが、文中に項目語（`項目`/`見出し` 等）がないため `fieldOps` が空になり、`54f6a02` で追加された [edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L1479-L1480) の `if (!Object.values(fieldOps).some((ops) => ops.has('add'))) for (const t of ownerSections) createdSections.add(t);` が `ownerSections` を無条件に `createdSections` へ昇格させる。
     - **実際に起こること**：`scope: ['section:sec_hero000001']`（別部品選択）や `scope: ['page:pg_cont000001']`（特長部品なし）でも `selectionConflict`・`missingTypes` をすり抜け、`CreateSpec.texts: ['保証あり']` 付きの**新しい `features` 部品追加（`add_section`）が保存・提案される**（修正前 `cb615cc` では `section:sec_hero000001` 選択時に `selectionConflict` が正しく確認していた）。
- **試験の点検**：[contract.r12.test.ts](src/apps/web/src/server/ai/p1/contract.r12.test.ts#L264-L325) および [ai-p1-audit-c.test.ts](src/apps/web/src/server/services/ai-p1-audit-c.test.ts#L310-L373) は `に`・`to`・`에` の形だけを検証しており、所有・修飾形（`部品の`／`섹션의`／`section('s)`）および項目語なしの足し先指定が欠落していた。

#### P1-C-002（`378e0e8`）：合格
- **根拠**：
  - [services/ai.ts](src/apps/web/src/server/services/ai.ts#L1181) が `contentLocale: editLang ?? defaultLang(doc)` を渡し、[edit.ts](src/apps/web/src/server/ai/p1/edit.ts#L436) と [pipeline.ts](src/apps/web/src/server/ai/pipeline.ts#L364) もそれぞれ `opts.contentLocale ?? defaultLang(opts.doc)` を既定値とした。
  - `ko-KR`・`en-US`・`ja-JP` サイトで `contentLocale` を省略した場合、契約の `literalChecks`（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L3219-L3240)）とプロンプトの言語指示の両方が `defaultLang(doc)` に一致する。他言語を明示した翻訳版編集（`translating !== null`）では `editLang` が優先され従来動作を壊さない（[services/ai.ts](src/apps/web/src/server/services/ai.ts#L1079-L1081)）。
  - [contract.r12.test.ts](src/apps/web/src/server/ai/p1/contract.r12.test.ts#L439-L457) と [ai-p1-audit-c.test.ts](src/apps/web/src/server/services/ai-p1-audit-c.test.ts#L375-L420) が、誤出力拒否→修正保存と、P0/P1 両方での省略時・明示時プロンプト一致を適切に検証している。

#### P1-C-003（`a51aaf0`）：合格
- **根拠**：
  - [render-review.ts](src/apps/web/src/server/ai/p1/render-review.ts#L221-L348)：`stopIfUserAborted()` が全正常返却経路 `done()`（L224）、各ラウンド先頭（L259）、修正推論前（L279）、修正後（L309）、各 `catch`（L247・L304・L345）に配置され、外側 `opts.signal` の中断を初稿返却に握りつぶさず、累計 `usage` を載せて `AiError('ai_cancelled')` を送出する。内側 `reviewCtl` の期限切れのみ最良検証済み候補を返す分離も維持されている。
  - [services/ai.ts](src/apps/web/src/server/services/ai.ts#L1100-L1197)：`stopIfAborted` が推論の `catch`（L1184）および正常返却直後（L1196）の両方で呼ばれ、`lock_lost`（`ai_runs` 非更新で再送出）・`cancelled`（利用量記録＋`cancelled`）・`timeout`（`recordFailure` で利用量記録＋`queued`/`failed`＋`JobError` 送出）を分岐処理する。
  - [services/ai.ts](src/apps/web/src/server/services/ai.ts#L1308-L1316) と [services/ai.ts](src/apps/web/src/server/services/ai.ts#L782-L785)：`applyEdit` の `within` で `ai_runs FOR UPDATE` 後に `status !== 'running'`（`RunCancelled`）と `signal.aborted || locked.attempts !== run.attempts`（`RunAborted`）を検証して版コミットをロールバックし、`finish` も `eq(aiRuns.attempts, run.attempts)` を条件に加えたため、引き継ぎ済みワーカーによる遅着保存・提案確定を防いでいる。原価は `recordedCostSql` による `ai_run_calls` 集計（L769–772）で二重計上・漏れを防いでいる。
  - [services/ai.ts](src/apps/web/src/server/services/ai.ts#L529-L539)・[services/ai.ts](src/apps/web/src/server/services/ai.ts#L831-L835)・[eval/pipelines.ts](src/apps/web/src/server/ai/eval/pipelines.ts#L156)・[worker.ts](src/apps/web/src/server/jobs/worker.ts#L161-L170)：`jobTimeoutMs` が P0 を変えず P1 の連続推論＋描画確認期限＋保存余裕 5 秒を合算し、`withRenderReview` が残り時間でクランプ・残余なしならスキップして検証済み初稿を保存する。ワーカーのリース更新（既定 10 秒周期）は `job.timeoutMs` と独立しており整合する。
  - [render-review.test.ts](src/apps/web/src/server/ai/p1/render-review.test.ts#L322-L413) と [ai-p1-audit-c.test.ts](src/apps/web/src/server/services/ai-p1-audit-c.test.ts#L471-L693) が全境界と DB 状態・利用量・制限時間計算を網羅している。（軽微な改善点は 5 節に記載。）

#### P1-C-004（`3e2117c`）：合格
- **根拠**：
  - [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L193) に `Presence.count?: Range` を導入し、[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L1394) で `intent.quantity` を付与、[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L1482-L1496) で空きスロット超過（`too_many_buttons`）と 2 つ以上追加時の文言・リンク先未特定（`create_binding_unresolved`）を確認に倒す。
  - 複合節の合成 [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L806-L835)（`mergePresence`）でも同グループの数合算・上限超過・二重束縛（`same.bound && bound`）を正しく確認する。
  - [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L3823-L3830) が `done.size < n.min`（`missing`）と `n.max !== null && done.size > n.max`（`count`）の両側を検査し、[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L4137-L4144) が専用修復文を出す。
  - [contract.r12.test.ts](src/apps/web/src/server/ai/p1/contract.r12.test.ts#L340-L437) と [ai-p1-audit-c.test.ts](src/apps/web/src/server/services/ai-p1-audit-c.test.ts#L422-L469) が 0/1 ボタン・3 言語・`allowedPaths`・複合節を適切に検証している。

#### F26（`3e2117c`）：合格
- **根拠**：
  - [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L143) に `ValueRule.others?: string[]` を追加し、合成時の積集合マージ（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L691-L698)）、追加ボタン候補スロットに対する規則生成（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L1997-L2039)）、違反検査での候補横断判定（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L3785-L3803)）を一貫実装している。
  - [edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L1303) により日本語の「製品ページへのボタン」もリンク先として読める。
  - [contract.r12.test.ts](src/apps/web/src/server/ai/p1/contract.r12.test.ts#L413-L436) および [ai-p1-audit-c.test.ts](src/apps/web/src/server/services/ai-p1-audit-c.test.ts#L456-L463) で誤リンク先拒否→修正成功を確認できる。（引用文言＋リンク先併記時の扱いは 5 節のフィードバックに記載。）

#### P1-C-005（`5be3da08`）：合格
- **根拠**：
  - [DELIVERY_STATUS.md](src/docs/DELIVERY_STATUS.md#L28-L62)：引き継ぎ欄の監査担当変更（Antigravity Gemini 4 Neon）、D-13 行の `P1-A-001`・`P1-A-002`（`ecfcd0b` 含む）合格反映、P1 行での ChatGPT 11 回目合格履歴の保全と 12 回目差し戻し→再監査待ち・R03 未達分離を確認。
  - [DEVELOPMENT_PLAN.md](src/docs/DEVELOPMENT_PLAN.md#L44-L53)：P1 を「未着手」から「進行中」へ更新し、11 回目・12 回目・R03 の状態を正確に記述。
  - [BENCHMARK.md](src/docs/evaluations/p1/BENCHMARK.md#L3-L35)：退役集合 `heldout-2026-12-09.1` と `--suite heldout-2026-12-09.1` を明記し、`--suite heldout`／`heldout-2026-12-10.1` の使用禁止を明示（[suites.ts](src/apps/web/src/server/ai/eval/suites.ts#L1-L95) と整合）。
  - [AUDIT_HANDOFF.md](src/docs/AUDIT_HANDOFF.md#L1-L85)・[RELEASE_ACCEPTANCE.md](src/docs/RELEASE_ACCEPTANCE.md#L1-L28)・[OPERATIONS.md](src/docs/OPERATIONS.md#L157-L165)・[P1-ai.md](src/docs/evidence/P1-ai.md#L1-L135)・[fix-docs.diff](diff/fix-docs.diff#L1-L274)：`CLAUDE.md` 含む役割変更が整合し、ChatGPT の PASS/CLOSED 記録は履歴として改変されず保持されている。`OPERATIONS.md` の制限時間（270/510/750/845 秒）とクランプ記述も [services/ai.ts](src/apps/web/src/server/services/ai.ts#L529-L539) と一致。[audit-12/README.md](src/docs/evidence/p1/audit-12/README.md#L1-L149) の前後試験件数（失敗 78・合格 225・skip 23＝326 件）は [tests-before-after.tsv](src/docs/evidence/p1/audit-12/tests-before-after.tsv#L1-L327) の行数と一致。

---

## 3. 確かめた範囲

### 実際に読んだファイル
- 依頼・差分・履歴：
  - [AUDIT_PROMPT.md](AUDIT_PROMPT.md)
  - [commits.txt](diff/commits.txt)
  - [fix-code.diff](diff/fix-code.diff)（全行）
  - [fix-docs.diff](diff/fix-docs.diff)（全行）
- コード（AI P1／P0・サービス・ワーカー・設定・DB・スキーマ）：
  - [edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts)（全行）
  - [contract.ts](src/apps/web/src/server/ai/p1/contract.ts)（全行）
  - [edit.ts](src/apps/web/src/server/ai/p1/edit.ts)（全行）
  - [intent.ts](src/apps/web/src/server/ai/p1/intent.ts)（全行）
  - [render-review.ts](src/apps/web/src/server/ai/p1/render-review.ts)（全行）
  - [browser-reviewer.ts](src/apps/web/src/server/ai/p1/browser-reviewer.ts)（全行）
  - [draft.ts](src/apps/web/src/server/ai/p1/draft.ts)（全行）
  - [brief-plan.ts](src/apps/web/src/server/ai/p1/brief-plan.ts)（全行）
  - [pipeline.ts](src/apps/web/src/server/ai/pipeline.ts)（全行）
  - [prompts.ts](src/apps/web/src/server/ai/prompts.ts)（全行）
  - [localized-edit.ts](src/apps/web/src/server/ai/localized-edit.ts)（全行）
  - [budget.ts](src/apps/web/src/server/ai/budget.ts)（全行）
  - [provider.ts](src/apps/web/src/server/ai/provider.ts)（全行）
  - [scope.ts](src/apps/web/src/server/ai/scope.ts)（全行）
  - [plan.ts](src/apps/web/src/server/ai/plan.ts)（全行）
  - [fixtures.ts](src/apps/web/src/server/ai/fixtures.ts)（全行）
  - [eval/pipelines.ts](src/apps/web/src/server/ai/eval/pipelines.ts)（全行）
  - [eval/suites.ts](src/apps/web/src/server/ai/eval/suites.ts)（全行）
  - [services/ai.ts](src/apps/web/src/server/services/ai.ts)（全行）
  - [services/ai-metering.ts](src/apps/web/src/server/services/ai-metering.ts)（全行）
  - [services/sites.ts](src/apps/web/src/server/services/sites.ts#L1-L500)
  - [jobs/worker.ts](src/apps/web/src/server/jobs/worker.ts)（全行）
  - [jobs/queue.ts](src/apps/web/src/server/jobs/queue.ts)（全行）
  - [jobs/handlers.ts](src/apps/web/src/server/jobs/handlers.ts)（全行）
  - [config.ts](src/apps/web/src/server/config.ts)（全行）
  - [db/schema.ts](src/apps/web/src/server/db/schema.ts#L150-L850)
  - [i18n.ts](src/packages/site-schema/src/i18n.ts)（全行）
- 試験：
  - [contract.r12.test.ts](src/apps/web/src/server/ai/p1/contract.r12.test.ts)（`fix-code.diff` で全行確認）
  - [ai-p1-audit-c.test.ts](src/apps/web/src/server/services/ai-p1-audit-c.test.ts)（全行）
  - [render-review.test.ts](src/apps/web/src/server/ai/p1/render-review.test.ts)（全行）
  - [contract.r10.test.ts](src/apps/web/src/server/ai/p1/contract.r10.test.ts#L1-L500)
- 文書・証跡：
  - [RELEASE_ACCEPTANCE.md](src/docs/RELEASE_ACCEPTANCE.md)、[DEVELOPMENT_PLAN.md](src/docs/DEVELOPMENT_PLAN.md)、[AUDIT_HANDOFF.md](src/docs/AUDIT_HANDOFF.md)、[BENCHMARK.md](src/docs/evaluations/p1/BENCHMARK.md)、[DELIVERY_STATUS.md](src/docs/DELIVERY_STATUS.md)（P1 行の中央の一部長大行を除く全範囲）、[OPERATIONS.md](src/docs/OPERATIONS.md#L1-L399)、[P1-ai.md](src/docs/evidence/P1-ai.md#L1-L300)・[L1250-L1417](src/docs/evidence/P1-ai.md#L1250-L1417)、[audit-12/PROMPT.md](src/docs/evidence/p1/audit-12/PROMPT.md)、[audit-12/REPORT.md](src/docs/evidence/p1/audit-12/REPORT.md)、[audit-12/README.md](src/docs/evidence/p1/audit-12/README.md)、[tests-before-after.tsv](src/docs/evidence/p1/audit-12/tests-before-after.tsv)、[dev-eval-e70f6a8.txt](src/docs/evidence/p1/audit-12/dev-eval-e70f6a8.txt)、[e2e-p1-e70f6a8.txt](src/docs/evidence/p1/audit-12/e2e-p1-e70f6a8.txt)

### 未検証（読んでいない範囲・実行していない確認）
- **コマンド・試験の実行（すべて未検証）**：`pnpm verify`、Vitest（単体・PostgreSQL 結合）、Playwright E2E、実 Chromium 描画確認、模擬評価、行列ファイル（`.jsonl`）の SHA-256 照合、GitHub Actions CI ログの外部確認はいずれも実行していない。
- **未読ファイル（未検証）**：フロントエンド UI（スタジオ画面・`AiPanel` 周辺）、API ルート層、既存の契約行列テストの一部（`contract.r6`〜`r9`・`r11` 等）、請求・承認・公開の実装・テスト詳細、`scripts/ai-provider-check.ts`、資料から除外されたファイル（`eval/*heldout-2*`、`rubric-scope.ts`、`CLAUDE.md` 本体、画像・動画・JSONL）。

---

## 4. 新しい指摘

（※ `54f6a02` で入った `P1-C-001` の回帰 2 系統は、2 節の `P1-C-001`（差し戻し）で整理済み。以下は今回新たに発見した前からあった不具合。）

### P1-C-006
- **重大度**：高
- **ファイルと行**：
  - [edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L532-L541)（`STRUCTURE` が `一番上`／`at the top`／`맨 위` を `'add'` と同時に `'move'` にも一致させる）
  - [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L2989-L3043)（`structurePaths` が同一パス `pages[P].sections[]` に対して `mode: 'reorder'` と `mode: 'add'` の 2 件を順に積む）
  - [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L3731-L3734)（`contractViolations` が `contract.membership.find((m) => m.path === p)` で先頭の `reorder` 規則しか検証しない）
  - [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L3835-L3841)（`add` の下限義務検査が `!changed.includes(m.path)` を条件にしており、`move_section` で `pages[P].sections[]` が変化すると検査を丸ごとスキップする）
  - [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L3162-L3169)（`positionHolds` が `rule.ids === null` のとき追加要素 `added()` が空なら `true` を返す）
  - （副次）[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L1320-L1324)（`structure` が `['add', 'move']` になるため `addOnly` が `false` となり、ページ上に未存在の部品種別を位置指定追加しようとすると `section_not_found` で誤停止する）
- **再現の入力と経路**：
  - サイト文書：`editFixtureDoc()`（`pg_home000001` の 2 番目に `sec_feat000001` (`features`) が存在）
  - 範囲：`scope: ['page:pg_home000001']` または `scope: ['section:sec_feat000001']`（`apply`・`propose` 両経路、`requestAiRun` → `JobWorker` → `runEditP1` → 保存／提案）
  - 依頼文（3 言語）：
    - `ja`：`特長の部品を一番上に追加して`
    - `en`：`Add another features section at the top`（または `Add a features section at the top`）
    - `ko`：`특징 섹션을 맨 위에 추가해 주세요`
  - モデル出力（誤出力）：`ops: [{ op: 'move_section', pageId: 'pg_home000001', sectionId: 'sec_feat000001', toIndex: 0 }]`（部品を 1 つも追加せず、既存の `features` 部品を先頭へ移動する）
  - 対照のモデル出力（正出力）：`ops: [{ op: 'add_section', pageId: 'pg_home000001', index: 0, section: { id: 'new:feat2', type: 'features', props: { heading: '新しい特長', items: [{ id: 'itm_1', title: '省電力', body: '消費電力を抑えます' }] } } }]`
- **実際に起こること**：
  1. `editRequest` が `structure: ['add', 'move']`、`createdSections: ['features']`、`destination: 'first'` を返す。
  2. `structurePaths` が `kinds.has('move')` と `kinds.has('add')` の両方を実行し、`contract.membership` に `[0]: { path: 'pages[pg_home000001].sections[]', mode: 'reorder', ids: ['sec_feat000001'] }`、`[1]: { path: 'pages[pg_home000001].sections[]', mode: 'add', create: { byType: { features: { min: 1, max: 1 } }, count: { min: 1, max: 1 } } }` の 2 件、`contract.positions` に `ids: ['sec_feat000001']` と `ids: null` の 2 件を積む。
  3. **誤出力 `move_section` を当てた場合**：`changed` は `['pages[pg_home000001].sections[]']`。`contractViolations` L3732 の `.find()` は `[0]` の `reorder` だけを見つけて `membershipOk === true` と判定し、L3838 は `!changed.includes(m.path)` が `false` のため `[1]` の `add` 義務を完全にスキップし、`positions[0]` は移動で満たされ、`positions[1]` は `added()` が空のため `positionHolds` が `true` を返す。`opProblems`・`intentProblems`・`withinUserScope` もすべて通過し、**部品を 1 つも追加しない誤った既存部品移動が 1 回目で保存（`apply`）または提案（`propose`）される**。
  4. **正出力 `add_section` を当てた場合**：L3732 の `.find()` が `[0]` の `reorder` を引いて配列長不一致で違反とし、`positions[0]` も既存 `sec_feat000001` が先頭でないため違反となり、**正しい出力は必ず `ai_out_of_scope` で拒否される**（`add_section` を含むいかなる出力も `reorder` 規則を満たせない）。
  5. なお、`よくある質問の部品を一番上に追加して`／`Add a FAQ section at the top`／`자주 묻는 질문 섹션을 맨 위에 추가해 주세요` のようにページ上にない種別を先頭追加しようとすると、`addOnly` が `false` になり [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L1321-L1326) で「よくある質問の部品がこのページにありません（`section_not_found`）」と誤停止する。
- **期待する挙動**：
  - 位置指定を伴う部品追加の依頼では、既存部品の移動（`reorder`）を許可せず、新しい部品の追加（`add`）と追加部品の位置制約だけ（または曖昧なら確認の質問）を契約とし、部品を 1 つも追加しない `move_section` は拒否、正しい `add_section(index: 0)` は受理する。
  - また、同一パスに複数の `Membership` 規則が並存した場合でも、先頭 1 件だけで他規則を無効化したり `changed.includes(m.path)` で追加義務を飛ばしたりしないこと。
- **反している基準**：R02・R03（対象外の変更 0 件・依頼された操作の実行義務）、P1-A-004 の契約不変条件（8〜10 回目で確定した追加義務の実行保証および契約の非抜け道性）。
- **前からあったか**：前からあった（監査 12 回目以前の `edit-request.ts`・`contract.ts` に既に存在）。
- **確信の度合い**：高（全分岐をソースコード上で 1 行ずつトレースして確認済み。ただし実行試験自体は未実施）。

---

## 5. フィードバック（判定の条件ではない提案・優先順）

1. **`propose` モードの中断・`attempts` 不一致時の整合強化**（[services/ai.ts](src/apps/web/src/server/services/ai.ts#L756-L789)・[L1264-L1285](src/apps/web/src/server/services/ai.ts#L1264-L1285)）：`apply` と同様に `propose` の `finish` トランザクション内でも `signal.aborted` を確認しておくと、L1196〜L1266 の極小窓で `timeout` が到達した場合の提案書込を防げる。また `attempts` 不一致で `finish` が `null` を返した際に `propose` が `{ status: 'proposed' }` を返さず `lock_lost` を投げる形に揃えるとより明快。
2. **ページ選択での複合依頼（見出し変更＋新規部品追加）での `otherSectionProblem` 過剰拒否**（[intent.ts](src/apps/web/src/server/ai/p1/intent.ts#L242-L244)・[L587-L591](src/apps/web/src/server/ai/p1/intent.ts#L587-L591)）：実装担当の認識どおり、`page:` 範囲で `Change the heading to "New Light" and add a FAQ section` のような複合依頼を送ると、`namedSectionType` が追加予定の `'faq'` を返すため既存 `hero` の変更が弾かれる。`namedSectionType` から追加専用の `createdTypes` を除くと自然な複合依頼が通る。
3. **ボタン追加時に引用文言とリンク先を併記した依頼の扱い**（[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts#L1278)・[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L1997-L2039)）：`Add a button "See Products" linking to the product page` や `「製品を見る」という製品ページにリンクするボタンを追加して` では、`action=true` により `cta` が `ctaAction` に写像されるため引用文言が `ctaLabel` として検査されずリンク先のみ検査される。また存在しないページ名をリンク先に書いた場合に `valueRules` が無言で規則を落とす点も、確認に倒すか検討すると堅い。
4. **`groundPlan` の最大ページ数と `P1_MAX_PAGES` の整合**（[brief-plan.ts](src/apps/web/src/server/ai/p1/brief-plan.ts#L238)・[services/ai.ts](src/apps/web/src/server/services/ai.ts#L520-L539)）：6 ページ計画にフォームページが後付けされると 7 ページ（同時 3 で 3 バッチ）となり `jobTimeoutMs` の `P1_MAX_PAGES=6`（2 バッチ）想定を 1 バッチ超過しうる。現状の残り時間クランプで初稿破棄は防げるが、上限定数を揃えておくと見積もりがずれない。
5. **契約規則の不変条件（同一パスの規則重複禁止・節分類の直交性）とファイル分割**（[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts)・[contract.ts](src/apps/web/src/server/ai/p1/contract.ts)）：今回 `P1-C-001`・`P1-C-006` の双方で、語彙・節分割・契約評価の暗黙の前提ずれが抜け道を生んだ。契約生成後の不変条件（同一 `path` への矛盾する `Membership` 規則を許さない、あるいは全件 AND 評価する等）を構造で担保し、語彙・パーサー・契約評価の責務分離を進めると再発を防ぎやすい。

---

## 6. Claude Code に渡す依頼文

```markdown
独立監査 13 回目の結果、P1-C-002・P1-C-003・P1-C-004・P1-C-005・F26 の修正は合格でしたが、P1-C-001 の差し戻しおよび新規指摘 P1-C-006（重大度：高）のため、P1 実装は差し戻しとなりました。以下 2 件を修正し、再監査できる状態にしてください。

## 指摘と求める結果

### 1. P1-C-001（差し戻し・54f6a02 で入った回帰 2 系統）
- **現象 A**：3 言語の所有・修飾形を使った「既存部品への項目・見出し・ボタン追加」の依頼（例：`特長の部品の項目を追加して`、`メインビジュアルの部品のボタンを追加して`、`특징 섹션의 항목을 추가해 주세요`、`히어로 섹션의 버튼을 추가해 주세요`、`Add a features section item`、`Add the features section's heading`、`Add a hero section button`、`Add the hero section's button`）が、新規部品追加（`createdTypes`）に誤分類される。
  - その結果、対象部品自体を選んでいても正しい `update_section` が `ai_out_of_scope` で拒否される一方、誤った `add_section`（同種部品の重複追加）が保存・提案される。また別部品選択時の選択食い違い確認や、対象部品がないページでの不存在確認もすり抜けて `add_section` が保存・提案される。
- **現象 B**：項目語を伴わず既存の部品へ引用文言を追加する依頼（例：`特長に「保証あり」を追加して`、`Add "Warranty" to the features section`、`특징 섹션에 "보증 포함"을 추가해 주세요`）で、足し先と判定された部品種類が後から新規部品追加（`createdTypes`）へ昇格される。
  - その結果、別部品選択時・対象部品なしのページでも確認をすり抜け、新しい部品を重複追加する `add_section` が保存・提案される。
- **求める結果**：
  - 3 言語とも、既存部品を足し先として名指しした項目・ボタン・文言の追加依頼で、新規部品の `add_section` を許可・保存・提案しないこと。
  - 対象部品を選んでいる場合は既存部品への変更として正しく受理し（文言追加先が曖昧な場合は安全に確認へ倒す）、別部品を選んでいる場合やページにその部品がない場合は推論せずに確認を返すこと。
  - 前回の P1-C-001 の再現例（部品選択下での `Add a FAQ section`／`よくある質問の部品を追加して`、見出し文言付き追加、2 種別同時追加など）は引き続きすべて満たすこと。

### 2. P1-C-006（新規・重大度：高・前からあった不具合）
- **現象**：単文で位置（先頭・末尾など）を指定して部品を追加する依頼（例：`特長の部品を一番上に追加して`、`Add another features section at the top`、`특징 섹션을 맨 위에 추가해 주세요`）で、`reorder` と `add` の矛盾する 2 つの `Membership` 規則が同一パス `pages[P].sections[]` に生成される。
  - 契約違反検査が同一パスの先頭規則（`reorder`）しか照合せず、かつ追加義務検査が `changed` に当該パスが含まれるとスキップされ、追加要素の位置検査も追加 0 件で `true` となるため、**部品を 1 つも追加せず既存の部品を先頭へ移動する誤った `move_section` 出力が検証を通過し、保存・提案される**。逆に、正しい `add_section` 出力は常に拒否される。
  - またページ上に未存在の部品種別を先頭追加しようとした場合（例：`よくある質問の部品を一番上に追加して`、`Add a FAQ section at the top`、`자주 묻는 질문 섹션을 맨 위에 추가해 주세요`）も、`section_not_found` で誤停止する。
- **求める結果**：
  - 位置指定を伴う部品追加の依頼で、部品を追加せずに既存部品を移動するだけの出力（`move_section`）を絶対に保存・提案しないこと（`page:`・`section:` の両範囲、`apply`・`propose` 両経路、3 言語）。
  - 正しい位置への `add_section` を受理し、誤った位置や誤った種別・個数の出力は拒否すること。未存在の部品種別の位置指定追加も `section_not_found` で誤停止しないこと。
  - 同一パスに対する複数の `Membership` 規則が互いに打ち消し合ったり、追加・削除義務の検査をすり抜けたりしない構造を保つこと。

## 必要な試験
- **修正前再現の確認**：現行 `e70f6a8` で上記 P1-C-001（現象 A・B、3 言語）および P1-C-006（3 言語・誤 `move_section` 通過と正 `add_section` 拒否）が再現することを、修正前のテスト結果として記録し、修正後にすべて合格することを示すこと。
- **単体（契約）＋通常入口（PostgreSQL 結合）**：
  - 契約単体テスト（`contract.r12.test.ts` 相当または追加ファイル）で、3 言語 × 範囲（`page:`・一致 `section:`・不一致 `section:`・対象なしページ・`allowedPaths`）× 正出力・誤出力を検証すること。
  - 通常のサービス入口（`requestAiRun` → `JobWorker` → `runEditP1` → 保存／提案、PostgreSQL）で、`apply`・`propose` 両モードについて、誤出力→修正→成功、および誤出力×2→版 0・提案なしを検証すること。
- **回帰**：既存の `pnpm verify`、`E2E_AI_PIPELINE=p1`、P0 不変条件、P1-A-001〜005・P1-C-002〜004・F26、および r6〜r12 の契約行列回帰試験がすべて合格すること（既存テストを弱めたり消したりしない）。

## 守る境界
- 凍結した判定の集合 `heldout-2026-12-10.1` は開かない・変更しない・実行しない。
- 本番の既定（`AI_PIPELINE=p0`、`AI_RENDER_REVIEW=off`、無料枠 0）は変えない。
- 有料推論の実行、PR のマージ、配備は行わない。
- 直し方の詳細や設計は実装担当に任せるが、個別の例文への場当たり的な例外追加ではなく、所有・足し先判定と `Membership` 規則評価の根本原因を解消すること。
```

---

## 7. 次回への引き継ぎメモ

- 監査 13 回目対象：コード `e70f6a8`／証跡先頭 `5be3da08`（前回 `8059c2e` からの差分）。読み取りのみで実施（コマンド・試験・実 Chromium はすべて未検証）。
- 判定：**P1 実装＝差し戻し**、**R03＝未達・保留（NOT MET / BLOCKED）**。
- 今回合格：`P1-C-002`、`P1-C-003`、`P1-C-004`、`P1-C-005`、`F26`。P0 不変条件（組織分離・権限・承認・公開・精算・再試行・二重保存）への回帰は読解範囲で確認されず。
- 未解決 2 件：
  1. **`P1-C-001`（差し戻し・`54f6a02` 回帰）**：3 言語の所有・修飾形（`特長の部品の項目を追加して`／`특징 섹션의 항목을 추가해 주세요`／`Add a features section item` 等）と項目語なし引用文言（`特長に「保証あり」を追加して` 等）が `createdTypes` に誤分類され、選択食い違い・不存在確認をすり抜けて誤 `add_section` を保存・提案し、正 `update_section` を拒否する。
  2. **`P1-C-006`（新規・高・前からあった）**：単文の位置指定部品追加（`特長の部品を一番上に追加して` 等）で同一パスに `reorder`＋`add` が並存し、`.find()` と `!changed.includes(m.path)` により誤 `move_section`（追加 0 件）が保存・提案され、正 `add_section` が常に拒否される。
- 次回再監査の重点：`P1-C-001`・`P1-C-006` の根本修正差分、3 言語・各選択範囲・`apply`/`propose` での修正前後再現記録、同一パス複数 `Membership` 規則の扱い、および既存回帰維持。
- 凍結集合 `heldout-2026-12-10.1` 未使用と本番既定（`p0`・`off`・無料枠 0）維持を継続確認。

