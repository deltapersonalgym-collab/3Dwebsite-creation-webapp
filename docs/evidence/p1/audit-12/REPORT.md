# voxigon（P1）独立監査報告

## 1. 結論

- **A. 最後の作業（[record-8059c2e.diff](diff/record-8059c2e.diff)）**：**合格**（ただし、同一台帳の旧行および周辺文書に残る軽微な不整合を低指摘 `P1-C-005` として記録する）
  - ChatGPT の 11 回目（最終）判定（P1-A-001〜005 すべて合格、P1 実装監査は `PASS / CLOSED`）を誇張・欠落なく記録している。
  - **実装監査の合格と R03（実モデルの品質受け入れ）の未達を混同していない**。軽量検証ハーネスによる確認範囲の限界、PostgreSQL・Chromium・全試験を監査者が再実行していない事実、`heldout-2026-12-10.1` 未実施、本番既定（`AI_PIPELINE=p0`・`AI_RENDER_REVIEW=off`）の維持も誠実に記載されている。
  - 一方で、[DELIVERY_STATUS.md](src/docs/DELIVERY_STATUS.md#L55) の D-13 行に「独立監査 1 回目で差し戻し、修正の再監査待ち」が残るなど、周辺文書との同期漏れがある（`P1-C-005`）。
- **B. P1 の実装（対象 `cb615cc`／スナップショット `8059c2e`、比較元 `03bb296`）**：**差し戻し**
  - P1-A-001・P1-A-002、移行 `0022`・`0023`、組織分離（RLS）・権限・ブランド固定・承認・公開の P0 不変条件は堅実である。
  - しかし、通常のサービス入口・`section:` 選択・既定言語省略・描画確認の中断処理において、編集の契約やジョブ中断の不変条件をすり抜けて意図外の保存・提案が通り得る具体的な不具合（重大度「高」2 件：`P1-C-001`・`P1-C-002`、重大度「中」2 件：`P1-C-003`・`P1-C-004`）をコード上で確認した。
- **R03（実モデルでの AI 品質の受け入れ）**：**未達・保留（NOT MET / BLOCKED）**
  - 判定の集合 `heldout-2026-12-10.1` に対する実モデル評価は未実施（D-05 承認待ち）。模擬・手元の小規模モデルの結果は R03 の根拠にならない。

---

## 2. 確かめた範囲

読み取りのみで実施した。コマンド・テスト・マイグレーション・実 Chromium は一切実行していない。

### 実際に読んだファイル
- **監査資料・差分**
  - [AUDIT_PROMPT.md](AUDIT_PROMPT.md)
  - [p1-stat.txt](diff/p1-stat.txt)、[commits.txt](diff/commits.txt)、[record-8059c2e.diff](diff/record-8059c2e.diff)、[p1-modified-files.diff](diff/p1-modified-files.diff)
- **仕様・台帳・証跡・評価文書**
  - [RELEASE_ACCEPTANCE.md](src/docs/RELEASE_ACCEPTANCE.md)、[DEVELOPMENT_PLAN.md](src/docs/DEVELOPMENT_PLAN.md)、[DELIVERY_STATUS.md](src/docs/DELIVERY_STATUS.md)、[OPERATIONS.md](src/docs/OPERATIONS.md)（L1–667 のうち先頭〜10 章途中）
  - [P1-ai.md](src/docs/evidence/P1-ai.md)（冒頭・対象・コミット表・`00000000000`・`0000000000`・`000000000`・結論・6〜12 節）、[r10/README.md](src/docs/evidence/p1/a004/r10/README.md)
  - [D05-PILOT.md](src/docs/evaluations/p1/D05-PILOT.md)、[PROTOCOL.md](src/docs/evaluations/p1/PROTOCOL.md)、[MODELS.md](src/docs/evaluations/p1/MODELS.md)、[BENCHMARK.md](src/docs/evaluations/p1/BENCHMARK.md)、[visual-review.md](src/docs/evaluations/p1/visual-review.md)、[heldout-2026-12-10.1.freeze.json](src/docs/evaluations/p1/heldout-2026-12-10.1.freeze.json)
- **P1 実装・AI 基盤・サービス・ジョブ・スキーマ・移行**
  - 部分編集・契約・初稿・描画確認：[edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts)、[contract.ts](src/apps/web/src/server/ai/p1/contract.ts)、[edit.ts](src/apps/web/src/server/ai/p1/edit.ts)、[intent.ts](src/apps/web/src/server/ai/p1/intent.ts)、[draft.ts](src/apps/web/src/server/ai/p1/draft.ts)、[brief-plan.ts](src/apps/web/src/server/ai/p1/brief-plan.ts)、[guidance.ts](src/apps/web/src/server/ai/p1/prompts.ts)／[guidance.ts](src/apps/web/src/server/ai/p1/guidance.ts)、[render-review.ts](src/apps/web/src/server/ai/p1/render-review.ts)、[browser-reviewer.ts](src/apps/web/src/server/ai/p1/browser-reviewer.ts)
  - 共通 AI・課金・精算・管理：[pipeline.ts](src/apps/web/src/server/ai/pipeline.ts)、[plan.ts](src/apps/web/src/server/ai/plan.ts)、[fact-guard.ts](src/apps/web/src/server/ai/fact-guard.ts)、[scope.ts](src/apps/web/src/server/ai/scope.ts)、[localized-edit.ts](src/apps/web/src/server/ai/localized-edit.ts)、[provider.ts](src/apps/web/src/server/ai/provider.ts)、[budget.ts](src/apps/web/src/server/ai/budget.ts)、[ai/index.ts](src/apps/web/src/server/ai/index.ts)、[fixtures.ts](src/apps/web/src/server/ai/fixtures.ts)、[config.ts](src/apps/web/src/server/config.ts)、[admin.ts](src/apps/web/src/server/admin.ts)
  - サービス・ジョブ・DB：[ai.ts](src/apps/web/src/server/services/ai.ts)、[ai-metering.ts](src/apps/web/src/server/services/ai-metering.ts)、[ai-reconcile.ts](src/apps/web/src/server/services/ai-reconcile.ts)、[sites.ts](src/apps/web/src/server/services/sites.ts)、[reviews.ts](src/apps/web/src/server/services/reviews.ts)（L1–800）、[publications.ts](src/apps/web/src/server/services/publications.ts)、[worker.ts](src/apps/web/src/server/jobs/worker.ts)、[handlers.ts](src/apps/web/src/server/jobs/handlers.ts)、[tenant.ts](src/apps/web/src/server/db/tenant.ts)、[schema.ts](src/apps/web/src/server/db/schema.ts)（`aiRuns`・`aiRunCalls`・`publications` 周辺）
  - 移行・スキーマ：[0021_voxigon_ai_run_calls.sql](src/apps/web/drizzle/0021_voxigon_ai_run_calls.sql)、[0022_voxigon_ai_call_reconcile.sql](src/apps/web/drizzle/0022_voxigon_ai_call_reconcile.sql)、[0023_voxigon_ai_call_pricing.sql](src/apps/web/drizzle/0023_voxigon_ai_call_pricing.sql)、[_journal.json](src/apps/web/drizzle/meta/_journal.json)、[document.ts](src/packages/site-schema/src/document.ts)、[ops.ts](src/packages/site-schema/src/ops.ts)、[i18n.ts](src/packages/site-schema/src/i18n.ts)、[diff.ts](src/packages/site-schema/src/diff.ts)、[paths.ts](src/packages/site-schema/src/paths.ts)、[leafpaths.ts](src/packages/site-schema/src/leafpaths.ts)、[refs.ts](src/packages/site-schema/src/refs.ts)、[site-schema/index.ts](src/packages/site-schema/src/index.ts)
  - 評価・スクリプト・試験：[rubric.ts](src/apps/web/src/server/ai/eval/rubric.ts)、[rubric-scope.EXCERPT-lines-1-68.ts.txt](src/apps/web/src/server/ai/eval/rubric-scope.EXCERPT-lines-1-68.ts.txt)、[pipelines.ts](src/apps/web/src/server/ai/eval/pipelines.ts)、[suite.ts](src/apps/web/src/server/ai/eval/suite.ts)、[suites.ts](src/apps/web/src/server/ai/eval/suites.ts)、[freeze.ts](src/apps/web/src/server/ai/eval/freeze.ts)、[meter.ts](src/apps/web/src/server/ai/eval/meter.ts)、[ai-provider-check.ts](src/apps/web/scripts/ai-provider-check.ts)、[ai-reconcile.test.ts](src/apps/web/src/server/services/ai-reconcile.test.ts)、[render-review.test.ts](src/apps/web/src/server/ai/p1/render-review.test.ts)、[browser-reviewer.test.ts](src/apps/web/src/server/ai/p1/browser-reviewer.test.ts)、[pricing.test.ts](src/apps/web/src/server/ai/pricing.test.ts)、[rubric.test.ts](src/apps/web/src/server/ai/eval/rubric.test.ts)（L1–200）、[freeze.test.ts](src/apps/web/src/server/ai/eval/freeze.test.ts)、[ai-p1.test.ts](src/apps/web/src/server/services/ai-p1.test.ts)（L1–800）、[contract.r10.test.ts](src/apps/web/src/server/ai/p1/contract.r10.test.ts)（L1–120）、[p1-render-review.spec.ts](src/apps/web/e2e/p1-render-review.spec.ts)

### 未検証の範囲
- **実行を伴う検証全般（未検証）**：`pnpm verify`、PostgreSQL 上のマイグレーション適用・RLS 動作・結合試験、実 Chromium を起動しての `browser-reviewer.test.ts`・`p1-render-review.spec.ts`、CI 結果の外部参照は実行できないため未検証。
- **読んでいない主なファイル（未検証）**：API ルートやフロントエンド UI（管理画面が `requestAiRun` へ `contentLocale` や `scope` を実際にどう渡すか）、`services/ai-p1-contract.test.ts`・`contract.r6〜r9.test.ts`・`ai-p1.test.ts` L801 以降、`reviews.ts` L801 以降（復元承認の詳細）、`OPERATIONS.md` 10 章後半〜16 章、`P1-ai.md` の r4〜r8 の中間履歴、評価補助スクリプト群（`ai-rescore.ts`・`ai-token-bound.ts`・`p1-render-check.ts` 等）、M01〜M10・VX の既存領域。
- **資料から意図的に除外された領域（未検証）**：`rubric-scope.ts` L69 以降（`inFieldScope` 実装本体および `heldout-2` のスコープ表）、`set-heldout-2.ts`・`fixtures-heldout-2.ts` 等。

---

## 3. P1-A-001〜005

| ID | 判定 | 所見（コード確認の範囲と根拠） |
|---|---|---|
| **P1-A-001** | **コードで確認した** | [ai-reconcile.ts](src/apps/web/src/server/services/ai-reconcile.ts#L132-L295) で、全レコードの `requestId` を先に `ai_run_calls.id`・`provider_request_id` へ解決し、`call.id` 単位に集約してから精算・衝突（`ambiguous_id`・`usage_mismatch`）を判断している。行の並び順への依存はなく、`dryRun` と本実行で同じ判定を通り、衝突・不正行・単価不明時は [admin.ts](src/apps/web/src/server/admin.ts#L151-L163) が終了コード 1 を返す。実行検証は未検証。 |
| **P1-A-002** | **コードで確認した** | [config.ts](src/apps/web/src/server/config.ts#L18-L21) で空文字・未設定を `undefined` とし明示の `0` と分離。[ai/index.ts](src/apps/web/src/server/ai/index.ts#L33-L53) と [services/ai.ts](src/apps/web/src/server/services/ai.ts#L1012-L1029) で単価未設定の実推論を要求前に `ai_pricing_unknown` で遮断（押さえも作成しない）。押さえ時に [ai-metering.ts](src/apps/web/src/server/services/ai-metering.ts#L95-L96) が推論時点の単価を [0023_voxigon_ai_call_pricing.sql](src/apps/web/drizzle/0023_voxigon_ai_call_pricing.sql#L1-L2) の `double precision` 列へ保存し、照合時にその単価を使用、欠損行は `pricingUnknown` で押さえたまま残す。実行検証は未検証。 |
| **P1-A-003** | **コードで確認した**（※一部未検証） | [rubric.ts](src/apps/web/src/server/ai/eval/rubric.ts#L320-L595) で値の単位の `unrelatedChanges`、`mobileFirst`（スマホ表示・先頭・他部品の相対順序と PC 側不変）、`itemsAdded`／`[+]`（既存要素の内容・順序保持）を確認。[freeze.ts](src/apps/web/src/server/ai/eval/freeze.ts#L1-L118) で事業情報ハッシュと退役集合の分離も確認。ただし資料から除外された `rubric-scope.ts` L69 以降の `inFieldScope` 実装本体と `heldout-2` 対応表および実行検証は未検証。 |
| **P1-A-004** | **新しい指摘あり** | ChatGPT 11 回目の判定（合意した有限表の範囲）は残しつつ、通常入口・`section:` 選択・`contentLocale` 省略・0 ボタンの `hero` への追加で契約の制約が脱落する 3 件の具体的なすり抜けを確認した（`P1-C-001`・`P1-C-002`・`P1-C-004`）。 |
| **P1-A-005** | **新しい指摘あり** | 1 つの `AbortController` 期限で最初の描画・修正・描き直しを打ち切る構成と、[browser-reviewer.ts](src/apps/web/src/server/ai/p1/browser-reviewer.ts#L235-L263) の文脈・ページ後片付けは確認した。しかし [render-review.ts](src/apps/web/src/server/ai/p1/render-review.ts#L251-L295) に `userAborted()` 確認漏れがあり、`lock_lost`・ジョブ `timeout` 時に検証済み初稿を `applied` として返して保存へ進み得る点、および [services/ai.ts](src/apps/web/src/server/services/ai.ts#L520-L522) の `jobTimeoutMs()` が P1 初稿＋`AI_RENDER_REVIEW_MS` より短くなり得る点を `P1-C-003` として指摘する。実 Chromium 動作は未検証。 |

---

## 4. 指摘

### P1-C-001
- **重大度**：高
- **ファイルと行**：
  - [edit.ts](src/apps/web/src/server/ai/p1/edit.ts#L436-L440)、[edit.ts](src/apps/web/src/server/ai/p1/edit.ts#L116-L126)
  - [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L1329-L1333)、[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L1829-L1843)、[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L2948-L2986)、[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L3506-L3526)、[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L3552-L3558)、[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L4092-L4135)
  - [intent.ts](src/apps/web/src/server/ai/p1/intent.ts#L577-L581)、[scope.ts](src/apps/web/src/server/ai/scope.ts#L35-L92)
- **再現の入力と経路**：
  - **経路 A（種別指定のない追加契約になり、別種別の部品追加が通る）**：
    1. `editFixtureDoc()` のサイトに対し、`requestAiRun`（`kind: 'edit'`, `mode: 'apply'` または `'propose'`, `scope: ['section:sec_hero000001']`, `allowedPaths` 省略, `instruction: 'Add a FAQ section'` または `'よくある質問の部品を追加して'`）を実行する。
    2. `runEditP1`（[edit.ts](src/apps/web/src/server/ai/p1/edit.ts#L434)）で `read = editIntent(...)` は `sectionTypes: ['faq']`, `structure: ['add']`, `modify: []`, `clauses: []` を返す。
    3. `selectionConflict`（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L3514)）は `intent.structure.includes('add')` のため `null` を返す。
    4. 直後の [edit.ts](src/apps/web/src/server/ai/p1/edit.ts#L438-L440) が `opts.scope?.some((r) => r.startsWith('section:'))` だけを見て無条件に **`intent = { ...read, sectionTypes: [] }`** へ上書きする。
    5. `resolveEditContract` → `structurePaths`（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L2952-L2985)）で `types` が空になり、`SECTION_WORD.test(intent.changeText)` が真のため `membership` に `{ path: 'pages[pg_home000001].sections[]', mode: 'add', create: { count: { min: 1, max: 1 } } }` が生成され、**`byType` が消失する**。
    6. `memberInScope`（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L3552-L3558)）と `allowedOps`（[edit.ts](src/apps/web/src/server/ai/p1/edit.ts#L126)）は `section:` 選択でも同ページへの `add_section` を許可する。
    7. モデルが誤って `type: 'text'`（`faq` ではない）を `add_section` で出力し、`targets: ['section:sec_hero000001']` とする。
    8. すり抜ける検査：`opProblems`（`add_section` on `pg_home000001` 許可済み）、`intentProblems`（[intent.ts](src/apps/web/src/server/ai/p1/intent.ts#L577) は `intent.sectionTypes` が空のため検査を飛ばす）、`contractProblems`・`contractViolations`（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L4099) で `c.byType` が `undefined`）、`withinUserScope`（[scope.ts](src/apps/web/src/server/ai/scope.ts#L78)）、`outOfScope`（[scope.ts](src/apps/web/src/server/ai/scope.ts#L47-L69) で新規追加部品は `createdIds`、並び変化は `page:pg_home000001#sections` として許可）。
  - **経路 B（説明項目付き追加が、既存部品の改変契約に化ける）**：
    1. 任意の `props.heading` が未設定（`undefined`）の既存 `text`／`features`／`faq` 部品を選択し（`scope: ['section:<id>']`）、`instruction: 'Add a FAQ section with heading "Alpha"'`（または `'見出しが「アルファ」のよくある質問の部品を追加して'`）を送る。
    2. [edit.ts](src/apps/web/src/server/ai/p1/edit.ts#L439) が `sectionTypes: []` に上書きするため、`dropDescriptors`（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L1829-L1832)）の `creating` が空になり、`intent.modify` から `'heading'` が外れない。
    3. ステップ 5（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L1329-L1333)）で `addingText`（`'heading'`）が選択中部品の未設定 `props.heading` に当たり、`presence: [{ path: 'pages[P].sections[<id>].props.heading', mode: 'add' }]` が生成され、ステップ 7（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L1458)）は `!intent.modify.length` が偽のため実行されず `add_section` の `membership` 自体が消える。
    4. モデルが選択中既存部品に `props.heading = 'Alpha'` を書き込む `update_section` を返すと、すべての契約・範囲検査を通過する（なお見出しを持つ `hero` 選択時は「見出しはもうあります」と誤った確認質問になる）。
- **実際に起こること**：
  - 経路 A では、頼まれていない種別（例：`text`）の部品を追加する出力が、直しなしで 1 回目の推論から直接保存（`apply`）または提案（`propose`）される。
  - 経路 B では、新しい FAQ 部品を 1 つも追加せず、選択中の既存部品の見出しを勝手に書き換える出力が保存・提案される。
- **期待する挙動**：
  - `section:` 選択時の部品追加であっても、依頼が名指しした追加部品の種別（`byType`）および説明項目の結び付け（`CreateSpec.fields`）を保持し、種別違いや既存部品の改変を契約検査で拒否する（または部品選択と追加依頼の扱いとして仕様どおり明示的に確かめる）。
- **反している基準**：R02（依頼箇所以外の勝手な改変を許さない）、R03（部分編集の指示充足・無関係な変更 0）、P1-A-004（`OPERATION_INVENTORY.section.add` の種別制約と追加要素の文言義務）。
- **確信の度合い**：確実（該当関数の全分岐を行番号単位で追跡確認済み）。

---

### P1-C-002
- **重大度**：高
- **ファイルと行**：
  - [services/ai.ts](src/apps/web/src/server/services/ai.ts#L100)、[services/ai.ts](src/apps/web/src/server/services/ai.ts#L1081-L1084)、[services/ai.ts](src/apps/web/src/server/services/ai.ts#L1107-L1114)
  - [edit.ts](src/apps/web/src/server/ai/p1/edit.ts#L429)、[edit.ts](src/apps/web/src/server/ai/p1/edit.ts#L399)、[edit.ts](src/apps/web/src/server/ai/p1/edit.ts#L499-L507)
  - [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L3140)、[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L3162-L3166)、[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L3775-L3780)
  - [sites.ts](src/apps/web/src/server/services/sites.ts#L32-L35)
- **再現の入力と経路**：
  1. 既定言語が韓国語のサイト（`createSite` で `lang: 'ko'` により作成、`doc.meta.locale === 'ko-KR'`、`defaultLang(doc) === 'ko'`）を用意する。
  2. `requestAiRun` に `kind: 'edit'`, `mode: 'apply'`（または `'propose'`）, `scope: ['page:pg_home000001']`（または `['section:sec_hero000001']`）, `instruction: '제목을 "새로운 빛"으로 바꿔 주세요'` を、`contentLocale` 省略（[AiRunInput](src/apps/web/src/server/services/ai.ts#L100) では `edit` 時に任意）で送る。
  3. [services/ai.ts](src/apps/web/src/server/services/ai.ts#L1058-L1061) では `editLang = undefined`、`translating = null` となる。`draft`（[L1084](src/apps/web/src/server/services/ai.ts#L1084)）は `defaultLang(doc)` を渡しているのに対し、`edit`（[L1113](src/apps/web/src/server/services/ai.ts#L1113)）は `contentLocale: asLocale(run.contentLocale)`（＝`undefined`）をそのまま `runEditP1` へ渡す。
  4. [edit.ts](src/apps/web/src/server/ai/p1/edit.ts#L429) が `const contentLocale = opts.contentLocale ?? 'ja';` とハードコードしているため、`contentLocale` が **`'ja'`** になる。
  5. `resolveEditContract` → `literalChecks`（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L3140)）が `fitsLocale('새로운 빛', 'ja')` を評価する。[fitsLocale](src/apps/web/src/server/ai/p1/contract.ts#L3162-L3166) はハングルに対して `locale === 'ko'` を要求するため `false` を返し、`continue` によって **`contract.literals` が空配列 `[]` になる**（確認質問にもならない）。
  6. さらに [focusedMessages](src/apps/web/src/server/ai/p1/edit.ts#L399) がモデルへ「サイトの文章：日本語」と指示する。
  7. モデルが依頼と無関係な見出し（例：`props.heading: '全く別の見出し'` や `'전혀 다른 제목'`）を出力すると、`contractViolations`（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L3775-L3780)）は `contract.literals` が空のため検査をすり抜け、パス許可・範囲検査もすべて通過する。
- **実際に起こること**：
  - 韓国語既定サイトで `contentLocale` を省略した部分編集を行うと、指定した新しい文言の契約検査（`contract.literals`）が黙って脱落し、モデルが全く別の文言（あるいはプロンプトの誤指示どおり日本語）へ書き換えた出力が 1 回目の推論でそのまま保存・提案される。
  - 英語既定サイト（`en-US`）でも `contentLocale` 省略時はプロンプトの文章言語が日本語になり、自由文の編集で日本語出力を誘発する。
- **期待する挙動**：
  - `contentLocale` が省略された部分編集では、初稿と同じく編集対象文書の既定言語（`defaultLang(doc)`）を `contentLocale` として採用し、プロンプトと `literalChecks`／`fitsLocale` の両方で一貫してその言語を使うこと。
- **反している基準**：R02・R03（多言語サイトの正確な部分編集・指定文言の遵守）、P1-A-004（新しい文言の契約検査を黙って落とさない）。
- **確信の度合い**：確実（`services/ai.ts`・`edit.ts`・`contract.ts` の全経路を行番号単位で追跡確認済み。なおフロントエンド UI が常に `contentLocale` を付与するかは UI 未読のため未検証だが、公開 API 入力スキーマ `AiRunInput` および `runEditP1` 単体経路で確実に成立する）。

---

### P1-C-003
- **重大度**：中
- **ファイルと行**：
  - [render-review.ts](src/apps/web/src/server/ai/p1/render-review.ts#L251-L295)、[render-review.ts](src/apps/web/src/server/ai/p1/render-review.ts#L329)
  - [services/ai.ts](src/apps/web/src/server/services/ai.ts#L520-L522)、[services/ai.ts](src/apps/web/src/server/services/ai.ts#L1077-L1099)、[services/ai.ts](src/apps/web/src/server/services/ai.ts#L1265-L1295)
  - [worker.ts](src/apps/web/src/server/jobs/worker.ts#L156-L192)、[config.ts](src/apps/web/src/server/config.ts#L152)、[config.ts](src/apps/web/src/server/config.ts#L166)
- **再現の入力と経路**：
  - **不具合 A（`userAborted()` の取りこぼしによるロック喪失・タイムアウト後の保存）**：
    1. `AI_PIPELINE=p1`・`AI_RENDER_REVIEW=on` で初稿ジョブを実行し、`reviewAndRepair` が `render(best.doc)` を完了した直後（[L251](src/apps/web/src/server/ai/p1/render-review.ts#L251)〜[L255](src/apps/web/src/server/ai/p1/render-review.ts#L255)）、または 1 件目の修正が `needs_input` 等で `repaired` が空のまま 2 件目へ進む境界（[L259](src/apps/web/src/server/ai/p1/render-review.ts#L259)〜[L295](src/apps/web/src/server/ai/p1/render-review.ts#L295)）で、外側の `args.opts.signal` が中断（`lock_lost`・ジョブ `timeout`・利用者 `cancelled`）になる。
    2. [render-review.ts](src/apps/web/src/server/ai/p1/render-review.ts#L252) の `if (signal.aborted)` は `userAborted()` を確認せず `trace.expired = 'repair'; break;` を実行し、[L329](src/apps/web/src/server/ai/p1/render-review.ts#L329) で `done(best.doc, best.ops, ...)`（`status: 'applied'`）を返す（[L259](src/apps/web/src/server/ai/p1/render-review.ts#L259)→[L292](src/apps/web/src/server/ai/p1/render-review.ts#L292) も同様に `deadline.signal.aborted` が偽・`!repaired.length` が真で `break` し `status: 'applied'` を返す。また `todo.length === 0` の [L251](src/apps/web/src/server/ai/p1/render-review.ts#L251) や描き直し完了後 [L325](src/apps/web/src/server/ai/p1/render-review.ts#L325) でも `userAborted()` は確認されない）。
    3. [worker.ts](src/apps/web/src/server/jobs/worker.ts#L173-L192) は `Promise.race([handler.run(...), aborted])` で中断を検知するが、`handler.run(...)` 自体はバックグラウンドで走り続ける。`lock_lost` では `ai_runs` は更新されず、`timeout` では `failJob(..., retryable: true)` がジョブのみ再投入するため、どちらも **`ai_runs.status` は `'running'` のまま**である。
    4. [services/ai.ts](src/apps/web/src/server/services/ai.ts#L1271-L1279) は `signal.aborted` を確認せず `applyEdit` に進み、`within` は `locked?.status !== 'running'` しか見ないため、`lock_lost`・`timeout` 後であっても下書きの新版コミットと `ai_runs.status = 'succeeded'` 更新が通ってしまう（利用者の中止だけは `cancelAiRun` が先に `status='cancelled'` にしているため `within` で止まるが、`reviewAndRepair` 単体の契約は破られる）。
  - **不具合 B（`jobTimeoutMs()` と `AI_RENDER_REVIEW_MS` の不整合）**：
    - [services/ai.ts](src/apps/web/src/server/services/ai.ts#L520-L522) の `jobTimeoutMs()` は P0 時代と同じ `AI_TIMEOUT_MS * 2 + 30_000` のまま固定されている。一方、[config.ts](src/apps/web/src/server/config.ts#L152-L166) では `AI_TIMEOUT_MS`（最小 1 秒・既定 120 秒）と `AI_RENDER_REVIEW_MS`（既定 90 秒・最大 600 秒）が独立設定できる。
    - P1 初稿（計画＋最大 6 ページ）＋描画確認の合計時間が `jobTimeoutMs()` を超えると、`AI_RENDER_REVIEW_MS` の期限内であっても `JobWorker` がジョブ `timeout` で強制中断し、[services/ai.ts](src/apps/web/src/server/services/ai.ts#L1131-L1140) が `ai_timeout` 失敗にして**検証済み初稿を破棄し初稿全体を再試行（推論費を倍増）**してしまう。
- **実際に起こること**：
  - `reviewAndRepair` が外側の中断シグナルを期限切れと誤分類して `status: 'applied'` を返し、`lock_lost` やジョブ `timeout` の後にも下書き版が保存され得る。
  - また `AI_RENDER_REVIEW=on` 運用時に `jobTimeoutMs()` が描画確認の期限より先に発火し、P1-A-005 の「期限が来たら検証済み初稿を保存する」保証を損なう。
- **期待する挙動**：
  - `reviewAndRepair` のすべての終了・分岐境界で `userAborted()` を `deadline` より優先して中断例外を投げ、`services/ai.ts` の保存直前でも `signal.aborted` を確認して `lock_lost`・`timeout` 後の書き込みを防ぐこと。
  - P1 初稿（および `AI_RENDER_REVIEW=on`）では、ジョブ制限時間が初稿推論＋描画確認期限を不当に打ち切らない設計（または描画確認の期限をジョブ残時間内に収める設計）にすること。
- **反している基準**：P1-A-005（描画確認の期限と利用者／ジョブ中断の厳密な区別、期限超過時の検証済み初稿の保存保証）、P0 ジョブ制御不変条件（ロック喪失・タイムアウト後の状態変更を行わない）。
- **確信の度合い**：コード経路・計算式は確実（該当行で直接確認済み）。ただし不具合 A のジョブ上での発生は非同期タイミングに依存するため、ユニット／結合試験による再現確認が必要。

---

### P1-C-004
- **重大度**：中
- **ファイルと行**：
  - [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L331)（`OPERATION_INVENTORY.cta.add`：`presence add of a missing button object (count 1)`）
  - [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L1322-L1330)、[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L2127-L2135)
  - [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L3580-L3582)、[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L3691-L3698)、[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L3883-L3889)
- **再現の入力と経路**：
  1. `primaryCta`・`secondaryCta` をどちらも持たない `hero` 部品（スキーマ上どちらも任意）を含むサイトを用意する。
  2. `requestAiRun`（`kind: 'edit'`, `scope: ['section:<heroId>']` または `['page:<pageId>']`, `instruction: 'Add a button'` または `'ボタンを1つ追加して'`）を実行する。
  3. [contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L1322-L1330) で `ctaAddable` が `['primaryCta', 'secondaryCta']` の 2 つを返し、`contract.presence` に同じ `group: '...cta'` を持つ 2 エントリ（`props.primaryCta` と `props.secondaryCta`、ともに `mode: 'add'`）が入る。
  4. モデルが 1 回の `update_section` で `primaryCta` と `secondaryCta` の**両方（2 ボタン）**を追加する出力を返す。
  5. すり抜ける検査：[contractViolations](src/apps/web/src/server/ai/p1/contract.ts#L3580-L3582) は各変更葉を `presenceOk`（[L3883](src/apps/web/src/server/ai/p1/contract.ts#L3883)：`was === undefined` のみ）で個別に許可し、[L3696](src/apps/web/src/server/ai/p1/contract.ts#L3696) は `group.some((r) => presenceDone(r, after))`（1 個**以上**）しか見ないため、2 ボタン同時追加が違反 0 件で通過する。
- **実際に起こること**：1 つのボタン追加を頼んだ依頼で、2 つのボタン（主・副）を同時に追加する出力が直しなしでそのまま保存・提案される。
- **期待する挙動**：`OPERATION_INVENTORY.cta.add`（`count 1`）および実装コメント（[L1326](src/apps/web/src/server/ai/p1/contract.ts#L1326)：「どちらか 1 つ」）どおり、同一 `group` の `presence` 追加で 2 個以上が同時に追加された場合は契約違反として拒否すること。
- **反している基準**：R02・R03（依頼外の要素追加を許さない）、P1-A-004（`OPERATION_INVENTORY.cta.add` の `count 1` 不変条件）。
- **確信の度合い**：確実（該当コードの全分岐を行番号単位で追跡確認済み）。

---

### P1-C-005
- **重大度**：低
- **ファイルと行**：
  - [DELIVERY_STATUS.md](src/docs/DELIVERY_STATUS.md#L55)（D-13 行）、[DELIVERY_STATUS.md](src/docs/DELIVERY_STATUS.md#L39)（現在の引き継ぎ行）
  - [DEVELOPMENT_PLAN.md](src/docs/DEVELOPMENT_PLAN.md#L49)
  - [BENCHMARK.md](src/docs/evaluations/p1/BENCHMARK.md#L20)、[BENCHMARK.md](src/docs/evaluations/p1/BENCHMARK.md#L34)
- **再現の入力と経路（文書間の矛盾）**：
  1. [DELIVERY_STATUS.md](src/docs/DELIVERY_STATUS.md#L55) の D-13「再開条件」列に `P1 の進み（2026-12-09。独立監査 1 回目で差し戻し、修正の再監査待ち）` が残っており、同ファイルの [L3](src/docs/DELIVERY_STATUS.md#L3)・[L28](src/docs/DELIVERY_STATUS.md#L28)・[L41](src/docs/DELIVERY_STATUS.md#L41)（11 回目合格・終了）と矛盾する（P1-A-002 の 2 回目修正 `ecfcd0b` も未記載）。また [L39](src/docs/DELIVERY_STATUS.md#L39) の引き継ぎ担当欄は `M01〜M10・VX・P0` のままで P1 が反映されていない。
  2. [DEVELOPMENT_PLAN.md](src/docs/DEVELOPMENT_PLAN.md#L49) は P1 を `未着手` のままとしている。
  3. [BENCHMARK.md](src/docs/evaluations/p1/BENCHMARK.md#L20) は退役した `heldout-2026-12-09.1` の課題 ID（`HD01..HE12`）を指定しているが、同 [L34](src/docs/evaluations/p1/BENCHMARK.md#L34) の実行例は `--suite heldout` であり、現在の [suites.ts](src/apps/web/src/server/ai/eval/suites.ts#L50-L78) では `heldout-2026-12-10.1` に解決されるため課題 ID が一致しない。
- **実際に起こること**：台帳・計画書・他社比較手順書の間で P1 の現在地および対象課題セットに食い違いが生じている。
- **期待する挙動**：P1 の最新状態（今回の監査結果反映後）に合わせて台帳の全該当行・計画書・ベンチマーク手順書（退役集合を診断に使うのか判定集合を使うのか）を一致させること。
- **反している基準**：監査対象 A（文書どうしの食い違いがないこと）。
- **確信の度合い**：確実（該当ファイルの行番号で直接確認済み）。

---

## 5. フィードバック（C）

### 5.1 契約の仕組み（`contract.ts`・`edit-request.ts`）の保守性と分割・簡素化の価値

現状の [contract.ts](src/apps/web/src/server/ai/p1/contract.ts)（約 4,378 行）と [edit-request.ts](src/apps/web/src/server/ai/p1/edit-request.ts)（約 2,035 行）は、10 回の修正の積み上げによって「自然文の語彙・構文解析」「文書対象解決」「契約代数（合成・絞り込み・矛盾検知）」「事後検証」「3 言語の質問・直しテンプレート」の 5 責務が密結合しており、モジュールグローバルな可変フラグ `positionSatisfiedOk`（[contract.ts](src/apps/web/src/server/ai/p1/contract.ts#L640)）まで混在している。実際、今回の `P1-C-001`（呼び出し元の `edit.ts` が `sectionTypes` を消したことによる契約破損）や `P1-C-002`（`services/ai.ts` からの `contentLocale` 欠落）は、入口と契約の責務境界が暗黙化していることから起きている。

- **分割する価値が高い境界（最小 5 分割）**：
  1. **契約 IR と検証エンジン（`contract-verify.ts`）**：`EditContract` 型と `contractViolations`・`changedPaths`・`membershipOk`・`createOk`・`presenceOk`・`valueOk` を自然文解析から完全分離する。検証器は純粋関数として独立保守できる。
  2. **契約代数（`contract-algebra.ts`）**：`mergeContracts`・`allowedPaths` 絞り込み・`obligationConflict`・`createBindingLost`・`droppedWording` を切り出し、`positionSatisfiedOk` のようなグローバル状態は引数で明示する。
  3. **言語別語彙とパーサ本体（`edit-request.ts` の分離）**：日本語・英語・韓国語の正規表現辞書を分離し、節分割・極性決定のアルゴリズムを見通しよくする。
  4. **3 言語メッセージテンプレート（`contract-messages.ts`）**：確認質問・直し指示の文面を分離するだけでも `contract.ts` の見通しが大幅に改善し、不自然な英語・日本語の推敲も安全に行える。
- **簡素化の方向性**：
  - 正規表現による自然文理解をこれ以上拡張しても、保守コスト増と過剰な「確かめ（`needs_input`）」増加のトレードオフが悪化する一方である。
  - **画面で部品・項目を選んだ操作（`propose` 等）では、操作種別（編集／追加／削除／移動／表示切替）や追加セクション種別を構造化入力で受け取れる経路**を優先し、複雑な自然文契約は「範囲未指定の自由文」へ閉じ込めるのが合理的である。
  - また、[services/ai.ts](src/apps/web/src/server/services/ai.ts#L604-L607) で確認質問への回答（`parentRunId`）が `${parent.instruction}\n\n【確認への回答】${answer}` と単純連結されている点は、契約が厳格化した現在、元の曖昧文・矛盾文が再パースされて無限に同じ確認質問へ戻る構造的弱点になりやすい。確認応答は文字列連結ではなく、確定した選択（対象・操作・文言）を構造化して渡す設計への簡素化が有効である。

### 5.2 `D05-PILOT.md` は R03 を判定できるか・足りない測定

[D05-PILOT.md](src/docs/evaluations/p1/D05-PILOT.md) は、模擬・手元・hosted の結果分離、凍結済み判定集合 `heldout-2026-12-10.1` の未使用維持、失敗の分母算入、予算上限・停止条件、契約確認事項（[MODELS.md](src/docs/evaluations/p1/MODELS.md#L156-L179)）の整理が丁寧であり、R03 の品質評価の骨格として十分に妥当である。ただし、**R03 の完全な判定と本番切替判断に向けて、次の 6 点の測定・確認が不足している**：

1. **① の `ai-provider-check.ts` で実 `json_schema` が検証されない**：[D05-PILOT.md](src/docs/evaluations/p1/D05-PILOT.md#L97) の実行例は `AI_RESPONSE_FORMAT=json_schema` を前提としているが、[ai-provider-check.ts](src/apps/web/scripts/ai-provider-check.ts#L61-L66) は `schema` を渡さずに `complete` を呼ぶため、推論サービスが実際のスキーマ制約や `max_tokens`（OpenAI 系参照モデルでは `max_completion_tokens` 要否を含む）を受け入れるかを ① で検知できない。
2. **R03 の障害・異常系と `ai reconcile` の実サービス結合確認が欠けている**：[RELEASE_ACCEPTANCE.md](src/docs/RELEASE_ACCEPTANCE.md#L11) の R03 には「不正な形式・タイムアウト・上限超過・再送でも文書が壊れず下書きを保つ」が含まれるが、`D05-PILOT.md` は `pnpm ai:eval`（直接呼び出し）中心で、`JobWorker`＋DB＋`MeteredProvider` 経由での実プロバイダ結合、および DeepInfra が実際に書き出す利用明細（CSV/JSON）の形式が [ai-reconcile.ts](src/apps/web/src/server/services/ai-reconcile.ts#L95-L127) のパーサ（例：引用符付き CSV や列名揺れ）でそのまま精算できるかの実証が手順に入っていない。
3. **r4〜r10 厳格化後の「過剰な確認質問（`needs_input` 率）」と回答後完了率の測定**：手元実モデルの最終測定が `eb22a9a` で止まっており、現行の厳格な契約（`cb615cc`）で現実的な自然文依頼がどの程度 `needs_input` に倒れるか、さらに回答後に完了できるかが未測定である。
4. **`heldout` の `repeat 1` に伴う分散リスク**：初稿 12 件・部分編集 16 件の 1 回実行では、わずか 2 件の確率的揺らぎで 90% 基準（初稿 11/12=91.7% vs 10/12=83.3%、部分編集 15/16=93.8% vs 14/16=87.5%）を跨ぐ。② の開発用 3 回実行で課題別のばらつき（再現安定度）を必ず確認し、温度設定と判定時の扱いを明確にしておくべきである。
5. **`AI_RENDER_REVIEW=on` の実ジョブ制限時間・コストの実測**：[eval/pipelines.ts](src/apps/web/src/server/ai/eval/pipelines.ts#L154-L162) は `AI_RENDER_REVIEW_MS` を渡さず既定 90 秒で動き、かつ `JobWorker` の `jobTimeoutMs()` も通らない。④ の結果だけでは実ワーカー上で `jobTimeoutMs()` に収まるか、および失敗・再試行を含む最悪コストが D-13 提案額（`AI_FREE_RUN_MAX_YEN=25 円`）に収まるかを直接確認できない。
6. **AI 作成判定集合のバイアス補完**：`heldout-2026-12-10.1` は実装担当と同系統の AI が作成しているため、契約パーサが読みやすい定型表現に寄っている可能性がある。⑦ の人手レビューに、人が自由に書いた実務的な編集依頼 5〜10 件のスポット検証（R03 判定とは別枠）を加えると現場導入前の盲点を検出できる。

### 5.3 次に行うべきこと（優先順）

1. **今回の指摘 `P1-C-001`〜`P1-C-005` の修正と回帰試験の追加**：特に `P1-C-001`・`P1-C-002`（契約バイパス）と `P1-C-003`（描画確認中断とジョブタイムアウト整合）は、D-05 試行および `AI_PIPELINE=p1` 有効化前に必ず閉じる。
2. **D-05 試行手順の補強のうえ、製品責任者の承認を得て実モデル評価・R03 判定を実施**：`ai-provider-check.ts` での実 `json_schema` 確認、DeepInfra 実明細での `ai reconcile` 実証、過剰 `needs_input` 率の計測を ①〜② に組み込んでから ⑤ の判定集合を実行する。
3. **D-05 実測値に基づく D-13 無料枠金額の確定と `jobTimeoutMs`／`AI_RENDER_REVIEW_MS` 整合の検証**：実モデルの遅延・トークン分布をもとに `AI_FREE_ALLOWANCE_YEN`・`AI_FREE_RUN_MAX_YEN`・ジョブ制限時間を根拠付きで確定する。
4. **`contract.ts`・`edit-request.ts` の責務分割と、`parentRunId` 確認応答の構造化**：R03 試行で新たな課題が見つかった際に安全に改修できるよう、検証器・契約代数・言語辞書・メッセージテンプレートを分離する。
5. **P0（PR #1）のマージ承認と、未監査工程（M01〜M10・VX）の独立監査の計画着手**：正式リリース判定に向けた未監査領域の解消を進める。

---

## 6. Claude Code に渡す依頼文

```text
独立監査（Antigravity、読み取り監査、対象 cb615cc / 8059c2e）の結果、A（8059c2e の判定記録）は合格（周辺文書の軽微な同期漏れあり）、B（P1 実装）は差し戻し（新規指摘 P1-C-001〜005）、R03 は未達・保留（NOT MET / BLOCKED）となった。以下の 5 件を修正し、再現試験・回帰試験・自己検証を揃えて再監査に回してほしい。

## 指摘と求める結果

1. P1-C-001（高・P1-A-004 / R02・R03）
   - 箇所：`apps/web/src/server/ai/p1/edit.ts`（L436-440 周辺）、`contract.ts`（`dropDescriptors`・`structurePaths`・`selectionConflict`）
   - 事象：`scope` に `section:<id>` を含む依頼で部品追加（例：`Add a FAQ section`／`よくある質問の部品を追加して`、`Add a FAQ section with heading "Alpha"`）を行うと、`edit.ts` が `sectionTypes` を空配列に上書きするため、`byType` が消失して別種別（例：`text`）の追加が通り、また `props.heading` が未設定の既存部品を選択している場合は FAQ 追加ではなく既存部品の見出し書き換え契約になって保存・提案が通る。
   - 求める結果：`section:` 選択時の部品追加でも、名指しした追加部品の種別制約と説明項目の結び付けが失われず、種別違いの追加や既存部品への誤改変が契約検査で確実に拒否されること（または仕様上の対象不整合として推論前に確かめること）。既存の `section:` 選択時の通常編集（見出し変更等）と `selectionConflict` の挙動を壊さないこと。

2. P1-C-002（高・P1-A-004 / R02・R03）
   - 箇所：`apps/web/src/server/services/ai.ts`（L1107-1114）、`apps/web/src/server/ai/p1/edit.ts`（L429）、`contract.ts`（`literalChecks`・`fitsLocale`）
   - 事象：`edit` 依頼で任意の `contentLocale` を省略すると、`services/ai.ts` が文書の既定言語（`defaultLang(doc)`）を渡さず、`runEditP1` が `'ja'` に固定するため、韓国語既定サイト（`meta.locale = 'ko-KR'`）で `fitsLocale` がハングル文言の `contract.literals` 検査を黙って脱落させ、無関係な見出し（や日本語）がそのまま保存・提案される。英語既定サイトでもプロンプト言語が日本語になる。
   - 求める結果：`contentLocale` 省略時の部分編集では、`draft` と同様に文書の既定言語（`defaultLang(doc)`）が `runEditP1`・プロンプト・契約検査（`literalChecks`）まで一貫して使われ、韓国語・英語の既定サイトでも文言契約と言語指示が保たれること。翻訳版編集（`translating` が非 null の経路）は現行どおり維持すること。

3. P1-C-003（中・P1-A-005 / P0 ジョブ制御不変条件）
   - 箇所：`apps/web/src/server/ai/p1/render-review.ts`（L251-295, L329）、`apps/web/src/server/services/ai.ts`（L520-522, L1265-1295）
   - 事象：(a) `reviewAndRepair` のループ入口・修正ループ内・終了経路で `userAborted()` を確認しない分岐があり、`render()` や修正完了の境界で外側シグナル（`lock_lost`・`timeout`・`cancelled`）が発火すると `status: 'applied'` を返してしまう。`services/ai.ts` 側も保存直前に `signal.aborted` を確認しないため、`ai_runs.status` が `'running'` のまま残る `lock_lost`・ジョブ `timeout` 後に下書き版を保存し得る。(b) `jobTimeoutMs()` が `AI_TIMEOUT_MS * 2 + 30_000` のままで、P1 初稿＋`AI_RENDER_REVIEW_MS` の合計より短くなり、描画確認の期限より先にジョブ `timeout` が検証済み初稿を破棄し得る。
   - 求める結果：(a) 外側シグナル中断時はどの境界でも `deadline` と誤認せず中断を伝え、`lock_lost`・`timeout`・`cancelled` 後に下書き版を保存しないこと。(b) `AI_RENDER_REVIEW=on` 時にも描画確認期限がジョブ制限時間に不当に先取りされて検証済み初稿が失われないよう、ジョブ制限時間と描画確認期限の関係を整合させること（併せて `eval/pipelines.ts` の `AI_RENDER_REVIEW_MS` 受け渡しも確認すること）。

4. P1-C-004（中・P1-A-004 / R02・R03）
   - 箇所：`apps/web/src/server/ai/p1/contract.ts`（L1322-1330, L3580-3582, L3691-3698）
   - 事象：`primaryCta`・`secondaryCta` をどちらも持たない `hero` への「ボタンを1つ追加して／`Add a button`」で、`presence` に同一 `group` の 2 スロットが入り、`contractViolations` が `group.some(...)`（1 個以上）しか見ないため、2 ボタン同時追加が通る。
   - 求める結果：`OPERATION_INVENTORY.cta.add`（`count 1`）どおり、1 ボタン追加の依頼で 2 ボタン同時追加する出力が契約違反として拒否されること。

5. P1-C-005（低・文書整合性）
   - 箇所：`docs/DELIVERY_STATUS.md`（L39, L55）、`docs/DEVELOPMENT_PLAN.md`（L49）、`docs/evaluations/p1/BENCHMARK.md`（L20, L34）
   - 求める結果：各文書の P1 状態・D-13 の P1 進捗（P1-A-002 修正 `ecfcd0b` を含む）・`BENCHMARK.md` の課題集合参照とコマンド（`--suite heldout` と退役集合の整合）を最新状態へ同期すること。

## 必要な試験
- 修正前に P1-C-001〜004 が現行 `cb615cc` で再現する（失敗する）ことを示す試験を追加し、修正後に合格することを確認すること。
- P1-C-001・002・004 は契約単体試験だけでなく、通常のサービス入口（`requestAiRun` → `JobWorker` → `runEditP1` → 保存／提案、PostgreSQL）でも検証すること（`apply`・`propose` の両経路、誤出力→直し→成功、および誤出力×2→版 0・提案なし）。
- P1-C-003 は `render-review.test.ts`（各境界での外側シグナル中断が必ず中断例外になること）および `services/ai-p1.test.ts`（`lock_lost`／`timeout` 後に版が保存されないこと、ジョブ制限時間と描画確認期限の整合）で検証すること。
- 既存の `pnpm verify`、P1 の手順の E2E（`E2E_AI_PIPELINE=p1`）、および P1-A-001〜005・P0 不変条件・r6〜r10 の契約行列回帰試験がすべて合格すること。

## 守る境界
- 凍結した判定の集合 `heldout-2026-12-10.1` は開かない・変更しない・実行しない。
- 本番の既定（`AI_PIPELINE=p0`・`AI_RENDER_REVIEW=off`・無料枠 0）は変えない。
- 有料の推論の実行、PR #1・PR #2 のマージ、配備は行わない。
- 自然文の言い方をむやみに広げず、既存の P1-A-001〜005 および P0 不変条件を維持する。
- 直し方の詳細は設計判断に任せるが、入口と契約の責務境界が曖昧にならない実装を選ぶこと。
```

---

## 7. 次回への引き継ぎメモ

- 前回監査対象：P1 実装 `cb615cc`／判定記録 `8059c2e`（比較元 `03bb296`）。読み取りのみで実施（コマンド・試験・実 Chromium は未実行）。
- 判定：**A（8059c2e の記録）＝合格**（軽微な周辺文書同期漏れ `P1-C-005` あり）、**B（P1 実装）＝差し戻し**、**R03＝未達・保留（NOT MET / BLOCKED）**。
- P1-A-001・P1-A-002 はコード確認済み、P1-A-003 は `rubric.ts` 確認済み（除外ファイル部分は未検証）、P1-A-004 と P1-A-005 に新規指摘あり。
- 未解決の新規指摘 5 件：`P1-C-001`（高：`edit.ts:439` の `sectionTypes: []` 上書きによる `byType` 消失・既存部品誤改変）、`P1-C-002`（高：`services/ai.ts:1113`・`edit.ts:429` の `contentLocale` 欠落による韓国語サイト文言契約脱落）、`P1-C-003`（中：`render-review.ts` の `userAborted()` 漏れ・`jobTimeoutMs()` 不整合）、`P1-C-004`（中：0 ボタン `hero` への 2 ボタン同時追加通過）、`P1-C-005`（低：台帳 D-13 行・計画書・`BENCHMARK.md` 不整合）。
- 次回再監査の重点：`P1-C-001`〜`005` の修正差分、通常入口（PostgreSQL 結合）と単体での修正前後再現記録、および既存回帰・CI 合格の確認。
- 並行して D-05 試行前の課題：`ai-provider-check.ts` の実 `json_schema` 確認、実利用明細での `ai reconcile` 実証、過剰 `needs_input` 率の計測。
- 凍結集合 `heldout-2026-12-10.1` は未使用維持、本番既定（`AI_PIPELINE=p0`・`AI_RENDER_REVIEW=off`）と PR #1・#2 未マージは継続確認対象。

