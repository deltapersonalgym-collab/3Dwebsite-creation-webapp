# P1-A-004（独立監査 6 回目の指摘）：契約を、対象・項目・端末・操作の向き・並び・文言の組で精密にする

> これは実装者（Claude Code）の自己検証の記録で、独立監査の合格ではない。
>
> - 修正の試験の推論は、すべて模擬の推論の口（決まった応答）で行った。推論サービスへの推論、手元の実モデルでの再実行はしていない。
> - 判定の集合 `heldout-2026-12-10.1` は開いていないし、流してもいない。例外は `pnpm verify` と狙いの回帰の中の `heldout-2.test.ts`（判定の形の試験）で、件数だけを見た。
> - この修正は、開発用の固定のサイト（M04 の照明の会社）に CTA の部品を足した文書と、この回に作った文だけで決めた。
>
> **最後のコードは `f353ca7`**。`aad0bda`（監査の 3 件と食い違いの修正）に、英語の「on my phone」「for the computer」を端末として読む小さな修正 `f353ca7` を積んだ（4.1）。

## 1. 監査の指摘（対象 `7c18811`、証跡の先頭 `2afeb38`）

監査者は、`7c18811` の依頼の文の読み取り・契約・契約の検査・操作の規則・利用者の範囲の検査を、開発用の固定のサイトで動かし、次を再現した。契約が、頼まれた操作より広い権限を与えている。

| | 依頼（トップを選び、`allowedPaths` なし） | `7c18811` の契約 | 通った出力 |
|---|---|---|---|
| 1（高） | `Change only the hero's mobile layout` | メインビジュアルの `layout` 全体と、ページの部品の並べ替え | スマホの並びを変え、PC で隠す。スマホを変えずに PC で隠すだけ |
| 2（高） | `Move only the hero`・`Change only the order of the hero` | ページの部品の並べ替え（部品の集合が同じかだけを見る） | メインビジュアルを動かさず、CTA の部品を本文の前へ動かす |
| 3（高） | `Remove only the button label` | ボタン（`primaryCta`）全体 | 文言を残し、リンク先（`primaryCta.action.pageId`）を製品のページからトップに変える |
| 食い違い | `Change only the heading to 'New Light' and all other fields` | 広い見出しの契約（新しい文言を確かめない） | — |

## 2. 修正前の再現（通常の入口と PostgreSQL）

修正の前に、`services/ai-p1-contract.test.ts` に「6 回目：監査で示された 3 件と食い違いの再現」を書いた。通常の入口（`requestAiRun` → `JobWorker` → `runEditP1` → 保存・提案）と PostgreSQL を使い、推論は決まった応答にした。`7c18811` で流すと **29 件が失敗・5 件が合格**（[repro-7c18811.txt](repro-7c18811.txt)）。

- 指摘 1（英語の直接保存 2 件・提案）・指摘 2（4 つの言い方と提案）・指摘 3 の隣（ボタンの削除・追加の依頼）：契約の外の変化が、直しの依頼なしに 1 回の推論で保存（提案は作成）された。
- 指摘 3（英語・日本語・韓国語）：リンク先の変更（`primaryCta.action.pageId`）が保存された。
- 指摘 1 の日本語・韓国語（「メインビジュアルのスマホでの配置だけ」）：端末の言葉が部品の名前に付き、部品が決まらないとして確かめた（正しい出力も保存できない）。
- 「Hide the hero on desktop only」：正しい出力（PC で隠すだけ）も保存できなかった。
- 食い違いの英語：推論を 2 回してから `ai_out_of_scope` で終わった（確かめずに推論した）。

## 3. 根の原因

3 件は、契約が「項目の種類」と「部品の集合」の単位でしか許可を持たなかったことによる。頼まれた操作の端末・向き・対象を、許可の形に表せなかった。

| 所 | `7c18811` | 起きたこと |
|---|---|---|
| 並び・表示の項目の許可（`familyPaths` の layout） | 部品の `layout` 全体と、ページの部品の並べ替えを許した。端末を持たない | スマホだけの依頼で、PC の表示・共通の並びも変えてよかった（指摘 1） |
| 並びの検査（`membershipOk` の reorder） | 前後の部品の集合が同じかだけを見た | 対象でない部品の相対の順を変えても通った（指摘 2） |
| ボタンの構造の変更（`structuralCta`・`pathsFor`） | 追加・削除の依頼は、ボタンの項目全体（`props.primaryCta`）を変えてよいパスにした | 文言の削除の依頼で、隣の項目（リンク先）を変えてよかった（指摘 3） |
| 限定と「ほかもすべて」 | 限定（only）と、ほかの項目すべての変更を併せて持った | 食い違いを確かめずに推論した |

## 4. 修正（`aad0bda`・`f353ca7`）：許可を「対象 × 葉 × 端末 × 操作の向き × 並び × 守る値 × 新しい文言」の組で持つ

編集の契約の作り（推論の前に決める・モデルの出力では広がらない・保存と提案の前に文書の変化を照らす）は保った。許可の単位を細かくし、表せない組み合わせは確かめるようにした。

| 許可の要素 | 契約での持ち方 | 操作の後の文書での確かめ（`contractViolations`） |
|---|---|---|
| 対象 | 名指しで決まった部品の id（葉のパスに含む） | 対象でない部品の葉は外れ |
| 葉 | 変えてよい葉のパス（例：`…sections[sec_hero000001].layout.mobile.order`） | 変わった葉（親が今ない・なくなったときは、その下の葉に広げる）がすべて許可の中 |
| 端末 | `devices`（`mobile`・`desktop`）。端末の依頼は、その端末の葉だけ | 許可にない端末の葉は外れ |
| 操作の向き | 項目の変更（葉）、項目・ボタンの削除（`presence: remove`）、ボタンの追加（`presence: add`） | 削除は「あった値がなくなった」、追加は「なかった値ができた」だけ。隣の項目の変更は外れ |
| 並び | `membership` の `reorder`。対象を決めた移動は動かす部品の `ids` を持つ | 部品の集合が同じで、`ids` 以外の部品の相対の順が同じ |
| 守る値 | 5 回目のまま（推論の前に決めた文書のパスと値） | 値が同じか |
| 新しい文言 | 1 つの値。複数のパスに同じ値を許すのは、かっこで囲んだ文言だけ | 値がその文言か |

### 4.1 端末（指摘 1）

- 依頼の文から、変える端末（`devices`）と変えない端末（`keepDevices`）を読む（`p1/edit-request.ts` の `DEVICE_WORDS`。スマホ・モバイル・PC・デスクトップ・mobile・desktop・모바일・데스크톱 など。「phone」「computer」は「on my phone」「for the computer」のように前置詞の付いた形だけ。`f353ca7`）。「スマホでの」「모바일에서」などの助詞が付いた端末の言葉は、部品の名前に含めない（日本語・韓国語で部品が決まらなかった誤りを直した）。
- 端末の依頼の並び・表示は、対象の部品 × 端末 × 並び／表示の葉だけを許す（`layoutGrant`）。並びだけ・表示だけの依頼はその葉だけ。
- ページの部品の並べ替え（共通の並び）は、両方の端末が対象で並びを含むときだけ許す。
- 端末の依頼で、部品の追加・削除・ページの並べ替えなど端末の契約で表せない操作が要るときは、推論せずに確かめる（`device_unrepresentable`）。文言・テーマなど端末を持たない項目と端末の組み合わせも確かめる。
- 同じ端末を変える・変えない、両方の端末を変えないの食い違いは確かめる（`device_conflict`）。「PC はそのまま」だけの依頼は、スマホの葉だけを許す。
- 限定しない、範囲を狭めない依頼で端末が 1 つなら、選んだ範囲のその端末の葉だけを許す。

### 4.2 対象を決めた移動（指摘 2）

- 「メインビジュアルだけ動かして」は、推論の前に動かす部品の id を決め、並べ替えの許可に `ids` を持たせる。検査は、部品の集合が同じことに加え、**`ids` 以外の部品の相対の順が同じこと**を見る（`membershipOk`）。
- 限定しない並べ替え（「Rearrange the sections on this page」「このページの部品の並びを変えて」）だけが、ページの部品の並びを自由に変えられる。
- 名指しした部品の種類が選んだ範囲になければ、ほかの部品で代えずに確かめる（`section_not_found`）。部品を足すだけの依頼の種類は、これから足す部品なので除く。

### 4.3 ボタンの項目の変更・削除・追加（指摘 3）

- 1 つの依頼の中で、ボタンの言葉と同じ節にある操作（変える・消す・足す）を項目ごとに持つ（`fieldOps`）。
- **項目の変更**：その葉だけ（文言だけなら `primaryCta.label`、リンク先だけなら `primaryCta.action`）。
- **ボタンの削除**：`presence: remove`（ボタンの有無だけ）。ボタンを残して隣の項目を変える出力は外れ。
- **ボタンの追加**：今ないボタンの `presence: add`（例：副ボタン `secondaryCta`）。今あるボタンの変更は外れ。「…へつながるボタンを追加」の「つながる」は追加するボタンの中身として読み、今のボタンのリンク先の変更にしない。
- **スキーマで必須の項目だけの削除**（ボタンの文言・リンク先。ボタンには文言とリンク先が要る）は、契約で表せないので推論せずに確かめる（`field_required`）。ボタンごと消すか、文言を変えるかを尋ねる。CTA の部品の主ボタン（部品に必須）の削除も確かめる。
- 追加と削除を併せた依頼は確かめる（`cta_conflict`）。

### 4.4 食い違い

- 限定（only・だけ・만）と、ほかの項目すべての変更（`and all other fields`・ほかの項目もすべて・나머지 항목도 모두）を併せた依頼は、推論せずに確かめる（`exclusive_broad_conflict`。日本語・韓国語は前からの `exclusive_conflict` で確かめる）。

### 4.5 1 つの凍結した契約を、すべての段で使う

- 契約は推論の前に 1 回だけ決め、`deepFreeze` で凍結する（試験：凍結した契約の配列・値を書き換えられない）。
- 初めの推論の出力と直しの出力：`interpretEditOutput` の中で `contractProblems`（操作を当てた文書の変化を契約と照らす）。直接保存・提案の両方。
- 直接保存の最後：保存の直前に `contractViolations` を実際の文書で照らす。
- 提案：作る前に同じ `contractProblems` を通る。提案の適用は P0 の鮮度の検査（基にした版が今の下書きと同じ）を通るので、照らした文書と同じ文書に当たる。
- モデルの宣言した対象・直しの出力・修正の依頼の文は、契約を変えない。

### 4.6 変えていないもの

5 回目の守る値・限定・具体的な項目・新しい文言の検査、利用者の選んだ範囲（`withinUserScope`）と `allowedPaths` の重なり、P0 と共有の検査（`outOfScope`・`partEditViolations`・ブランドの固定・版の衝突・提案の鮮度・言語の分離・公開版・請求）、描画の確認の型の付いた修正の依頼（F24 の修正）、プロンプトの版（`p1-edit-2026-12-10.7`）。本番の既定は `AI_PIPELINE=p0`・`AI_RENDER_REVIEW=off` のまま。手順の版は `p1-2026-12-10.12` → `p1-2026-12-10.13`（`aad0bda`）→ `p1-2026-12-10.14`（`f353ca7`）。

## 5. 修正の前後

### 5.1 通常の入口と PostgreSQL：実際に保存された変化

決まった応答で、1 回目に契約の外の変化を含む出力（wrong）を返し、2 回目に wrong のまま（wrong,wrong）か、正しい出力（wrong,right）を返した。記録：修正の前に書いた再現 [repro-7c18811.jsonl](repro-7c18811.jsonl)、同じ試験の最後のコード [integration-f353ca7.jsonl](integration-f353ca7.jsonl)（`hero.` はトップのメインビジュアル、`home.` はトップ）。

| 依頼 | 出力 | `7c18811` | `f353ca7` |
|---|---|---|---|
| 指摘 1 `Change only the hero's mobile layout`（直接保存） | スマホの並び＋PC で隠す ×2 | `succeeded`、推論 1、版 +1、`hero.layout` | `failed`（`ai_out_of_scope`）、推論 2、版 0 |
| 同じ依頼（直接保存） | PC で隠すだけ ×2 | `succeeded`、推論 1、版 +1 | `failed`、版 0 |
| 同じ依頼（提案） | スマホの並び＋PC で隠す ×2 | `succeeded`、提案を作成 | `failed`、提案なし |
| 指摘 1 の日本語・韓国語 | PC で隠す ×2 | `needs_input`（部品が決まらない） | `failed`、版 0 |
| 同じ（日本語・韓国語） | → スマホの並びだけ | `needs_input`（正しい出力も保存できない） | `succeeded`、推論 2、版 +1、スマホの並びだけ |
| `Hide the hero on desktop only` | → PC で隠すだけ | `failed`（正しい出力も保存できない） | `succeeded`、推論 2、版 +1 |
| 指摘 2 `Move only the hero`・`Change only the order of the hero`・日本語・韓国語（直接保存） | CTA を本文の前へ ×2 | `succeeded`、推論 1、版 +1、`home.sections[]` | `failed`、版 0 |
| 指摘 2（提案） | 同じ | `succeeded`、提案を作成 | `failed`、提案なし |
| 指摘 2（すべて） | → メインビジュアルだけを末尾へ | `succeeded`（1 回目の誤りを保存） | `succeeded`、推論 2、版 +1（提案は適用で版 +1） |
| 指摘 3（英語・日本語・韓国語）`Remove only the button label` | リンク先をトップに ×2 | `succeeded`、推論 1、版 +1、`hero.props.primaryCta.action.pageId` | **`needs_input`、推論 0**、版 0 |
| 指摘 3 の隣 `Remove the button from the hero` | ボタンを残してリンク先を変える ×2 | `succeeded`、`hero.props.primaryCta.action.pageId` | `failed`、版 0 |
| 同じ | → ボタンを消す | `succeeded`（リンク先の変更を保存） | `succeeded`、推論 2、`hero.props.primaryCta` の削除だけ |
| 指摘 3 の隣（韓国語のボタンの追加） | 今のボタンのリンク先を変える ×2 | `succeeded`、`hero.props.primaryCta.action.pageId` | `failed`、版 0 |
| 同じ | → 副ボタンを足す | `succeeded`（リンク先の変更を保存） | `succeeded`、推論 2、`hero.props.secondaryCta` の追加だけ |
| 指摘 3 の隣（日本語のリンク先だけ） | 文言も変える ×2 → リンク先だけ | `failed`／`succeeded`（前から止まっていた） | 同じ |
| 食い違い（英語） | 見出し＋ボタン ×2 | `failed`、推論 2 | **`needs_input`、推論 0** |
| 食い違い（日本語・韓国語） | 同じ | `needs_input`、推論 0 | 同じ |

- 失敗した依頼は、どれも**版を作らず、提案も作らない**（`revisionsAdded: 0`、`proposal: null`）。直しの出力が契約に合えば、**その変化だけを 1 つの版**（または提案）にする。
- 保存しない依頼は、下書き・版の履歴・提案・公開中の版の id・日本語と韓国語の公開ページが変わらないこと（`expectNothingSaved`）を確かめた。保存する依頼は、文書全体の変わった葉のパスがその変化だけで（ほかの部品・ほかのページ・ほかの言語・メニューは変わらない）、公開中の版と公開ページが変わらないことを確かめた。権限・組織の分離などの P0 の不変条件は狙いの回帰（[P1-ai.md の 000000.1](../../../P1-ai.md)）で見た。

### 5.2 契約の前後

[contracts-7c18811.jsonl](contracts-7c18811.jsonl)・[contracts-f353ca7.jsonl](contracts-f353ca7.jsonl)（トップを選び、`allowedPaths` なし。最後の行だけメインビジュアルを選び `allowedPaths: ["layout"]`）。

| 依頼 | `7c18811` | `f353ca7` |
|---|---|---|
| 指摘 1 `Change only the hero's mobile layout` | `hero.layout` 全体＋ページの部品の並べ替え | `hero.layout.mobile.order`・`hero.layout.mobile.hidden`（端末 `mobile`）。並べ替えなし |
| 指摘 1 の日本語・韓国語 | 確かめる（`unresolved_field`：端末の言葉で部品が決まらない） | 英語と同じ |
| `Hide the hero on desktop only` | `hero.layout` 全体 | `hero.layout.desktop.hidden`（端末 `desktop`） |
| 指摘 2 `Move only the hero`・`Change only the order of the hero`・日本語・韓国語 | `hero.layout` 全体＋並べ替え（集合だけ） | `hero.layout.{mobile,desktop}.order`＋並べ替え `ids: [sec_hero000001]`（ほかの部品の相対の順を守る） |
| 指摘 3 `Remove only the button label`（3 言語） | `hero.props.primaryCta` 全体 | **確かめる**（`field_required`：ボタンには文言が要る） |
| `Remove the button from the hero` | `hero.props.primaryCta` 全体 | 変えてよい葉なし、`presence`：`hero.props.primaryCta` の削除だけ |
| 韓国語のボタンの追加（`메인 비주얼에 제품 페이지로 연결되는 버튼을 하나 추가해 주세요`） | `hero.props.primaryCta` 全体 | 変えてよい葉なし、`presence`：`hero.props.secondaryCta` の追加だけ |
| リンク先だけ（日本語） | `hero.props.primaryCta.action` | 同じ |
| 食い違い `Change only the heading to 'New Light' and all other fields` | トップの 4 つの部品の見出しすべて、**新しい文言の検査なし** | **確かめる**（`exclusive_broad_conflict`） |
| 食い違い（日本語・韓国語） | 確かめる（`exclusive_conflict`） | 同じ |
| 対照：R02（日本語・韓国語） | `feat.layout` 全体＋並べ替え | `feat.layout.mobile.order`（端末 `mobile`） |
| 対照：R02（英語 `On mobile, show the features section first`） | 範囲を狭めない（`permit: null`） | `feat.layout.mobile.order`（端末 `mobile`） |
| 対照：`Hide the features on desktop only` | `feat.layout` 全体 | `feat.layout.desktop.hidden` |
| 対照：限定しない並べ替え（英語） | 範囲を狭めない | 同じ |
| 対照：限定しない並べ替え（日本語・韓国語） | 4 つの部品の `layout` 全体＋並べ替え | 4 つの部品の `layout.{mobile,desktop}.order`＋並べ替え（`ids` なし＝自由） |
| 対照：メインビジュアルと `allowedPaths: ["layout"]` を選び、スマホだけ | `hero.layout` 全体 | `hero.layout.mobile.order`・`hero.layout.mobile.hidden` |
| 対照：`Change only the hero button label to "Contact us"` | `hero.props.primaryCta.label`、文言 `Contact us` | 同じ |

### 5.3 操作の種類 × 契約の行列（操作を当てた後の文書で確かめる）

`p1/contract.r6.test.ts`：依頼の種類 15 × 文書 2（並び・表示の項目がない・ある）× 3 言語 × 2 つの言い方 × 対象（メインビジュアル・特長）× 19 の変化と、許される変化と許されない変化の組。

- 依頼の種類：スマホだけの配置・PC だけの非表示・スマホだけの移動・対象を決めた移動・ボタンの文言だけ・ボタンのリンク先だけ・ボタンの削除・ボタンの追加・限定しない並べ替え（対照）・見出しの文言だけ（対照）・見出しとボタンの文言（複数の項目の対照）、確かめる依頼 4（ボタンの文言だけの削除・リンク先の削除・限定と「ほかもすべて」・端末を付けた文言の変更）。
- 変化：対象・対象でない部品の スマホ／PC の 並び／表示、対象だけの移動・ほかの部品の移動、ボタンの文言（新しい文言・違う文言）・リンク先・削除・副ボタンの追加、見出し（新しい文言・違う文言）・小見出し・ほかの部品の見出し・ほかの部品の削除・メニュー。
- 「許される変化」は、この試験の中で契約のコードと別に書いた（オラクル）。性質は「**許される変化だけ ⇔ 契約の検査（`contractViolations`・`contractProblems`）が違反を返さない**」。許される変化と許されない変化の組は、必ず違反になること。

| | 組 | 期待どおり | 許されない変化が通った | 許される変化を止めた | 確かめなかった |
|---|---|---|---|---|---|
| `7c18811` | 7,376 | 6,168 | **1,152** | 12 | 44 |
| `f353ca7` | 7,776 | **7,776** | 0 | 0 | 0 |

`7c18811` の組が少ないのは、日本語・韓国語の「…のスマホでの配置だけ」などで契約が決まらず（部品が決まらない）、変化の行を作らなかったため。依頼の種類ごと（[matrix-summary.json](matrix-summary.json)、`7c18811` の誤りの一覧 [matrix-wrong-7c18811.jsonl](matrix-wrong-7c18811.jsonl)）：

| 依頼の種類 | `7c18811` の許されない変化が通った組 | `f353ca7` |
|---|---|---|
| スマホだけの配置 | 192 | 0 |
| PC だけの非表示 | 144 | 0 |
| スマホだけの移動 | 240 | 0 |
| 対象を決めた移動 | 288 | 0 |
| ボタンの削除 | 36 | 0 |
| ボタンの追加 | 36（ほかに許される変化を止めた 12） | 0 |
| 限定しない並べ替え（対照） | 216（並べ替えの依頼で隠すことも通った） | 0 |
| ボタンの文言だけ・リンク先だけ・見出しの文言だけ・複数の項目 | 0 | 0 |
| 確かめる依頼 4 | 44 の組で確かめなかった | 0 |

同じファイルに、利用者の選んだ範囲と `allowedPaths` の試験 9 件（部品と「並び・表示」を選び、依頼でスマホだけに絞る・指定と依頼が重ならなければ確かめる・ボタンの削除と指定・範囲の外・CTA の部品の主ボタン・「PC はそのまま」・端末の食い違い・契約の凍結）を含む。`f353ca7` で英語の「on my phone」「on the computer」の試験 1 件を足した（10 件）。この回の新しい試験を `7c18811` で流すと：行列 30 件中 **22 件が失敗**、範囲の試験 9 件すべて失敗（[compare.txt](compare.txt)）。`f353ca7` ではすべて合格。

### 5.4 正しい編集の対照（通常の入口と PostgreSQL）

精密にした契約で、正しい編集が 1 回の推論でそのまま保存・提案できることを確かめた（`ai-p1-contract.test.ts` の「6 回目：正しい編集の対照」9 件。`f353ca7` ですべて合格）。

| 依頼 | 出力 | `7c18811`（1 件ずつ流した） | `f353ca7` |
|---|---|---|---|
| R02：スマホで特長を先頭に（日本語・英語・韓国語） | 特長のスマホの並び `order: -1` | `succeeded`、推論 1、版 +1 | `succeeded`、推論 1、版 +1、`feat.layout` が `{mobile: {order: -1}}` だけ |
| `Hide the features on desktop only` | 特長を PC で隠す | **正しい出力を直させた**（推論 2 回目を求め、決まった応答が尽きて `queued`） | `succeeded`、推論 1、`feat.layout` が `{desktop: {hidden: true}}` だけ |
| 限定しない並べ替え（英語・日本語・韓国語） | CTA を本文の前へ | `succeeded`、推論 1 | `succeeded`、推論 1、並びが メインビジュアル・特長・CTA・本文 |
| メインビジュアルと `allowedPaths: ["layout"]` を選んだ提案、`Change only the hero's mobile layout` | スマホの並び | **正しい出力を直させた**（同じ） | `succeeded`、推論 1、版を作らずに提案、適用で版 +1、`hero.layout` だけ |
| `Change only the hero button label to "Contact us"` | ボタンの文言 | `succeeded`、推論 1 | `succeeded`、推論 1、`hero.props.primaryCta.label` だけ |

`7c18811` の欄は 1 件ずつ流した結果（[positive-alone-7c18811.txt](positive-alone-7c18811.txt)・[positive-alone-7c18811.jsonl](positive-alone-7c18811.jsonl)。R02 の日本語・韓国語は一括の結果）。一括で流すと、前の試験で残った作業（`queued`）が後の試験の決まった応答を使い、並べ替え・ボタンの文言の対照も失敗に見えるので、一括の対照の結果は使わない。

### 5.5 開発用の部分編集（模擬）

`pnpm ai:eval --suite dev --pipeline p1`（手順の版 `p1-2026-12-10.14`）：初稿 14/14・部分編集 15/17・破損 0・無関係な変更 0・言語の分離の違反 0。`7c18811` と同じ（不合格は前からの DE15・DE17 の確認の質問）。記録：[dev-eval-f353ca7.txt](dev-eval-f353ca7.txt)。

## 6. なぜ範囲が広がらないか（言い方の表に頼らない部分）

1. **許可は、頼まれた操作の組（対象・葉・端末・向き・並び）でしか作らない**。親の項目（`layout`・`primaryCta`）や、ページの部品の並べ替えを、子の項目・1 つの部品の代わりに許さない。表せない組（端末の依頼での部品の追加・並べ替え、必須の項目だけの削除、端末を持たない項目と端末）は確かめる。
2. **検査は、操作の後の文書の変化を許可の組と照らす**。親が今ない・なくなった変化も、その下の葉に広げて照らす。削除・追加は有無の変化だけで、隣の項目の変化は別に許可が要る。並べ替えは、動かしてよい部品以外の相対の順を比べる。
3. **読めないもの・食い違うものは、変えてよい根拠にしない**：5 回目の規則（項目のない限定・場所のない修飾・2 通りの文言・向きの読めない名指し・部品の決まらない限定した並び）に加え、端末の食い違い・限定と「ほかもすべて」・追加と削除の併用・範囲にない名指しの部品は、どれも推論せずに確かめる。
4. **契約は推論の前に決めて凍結し**、初めの推論・直し・保存の直前・提案で同じものを使う。モデルの出力・宣言した対象・直しの出力では変わらない。直しの機会の後も外れていれば、版も提案も作らない。
5. **利用者の選んだ範囲と `allowedPaths` は、契約の許可（葉と有無）の両方に重ねる**。依頼の方が狭ければ依頼の許可、重ならなければ確かめる。

言い方の表（端末・並び・表示・ボタンの言葉）は、依頼を**どれだけ狭く読めるか**を決める。表にない言い方では許可の組を作れず、端末・並びの許可は出ない。範囲を狭めない契約になるのは、限定・保持・読めない名指しのない、本当に広い依頼だけで、そのときも端末が 1 つならその端末の葉に絞る。

## 7. 残る限界と、そのときの安全な振る舞い

| 場合 | 振る舞い |
|---|---|
| 端末と、文言・テーマ・部品の追加削除などを併せた依頼（「スマホだけ見出しを短く」） | 端末ごとの値がないので確かめる（`device_unrepresentable`） |
| 「ボタンにリンクを付けて」「Add a link to the hero button」 | 今のボタンのリンク先（`primaryCta.action`）だけの変更として読む（文言・ほかの項目は変えない） |
| 「特長をメインビジュアルの下へ」のように、ほかの部品を基準にした移動 | 名指しした 2 つの部品を動かしてよい（ほかの部品の相対の順は守る） |
| 「特長を本文の後ろへ」のように、基準の部品を項目の言葉（本文）で呼んだ移動 | 本文の項目の依頼と読み、特長に本文がないので確かめる（`field_not_found`。推論しない）。質問が部品の名前を求めない点は分かりにくい |
| 端末だけを言う限定しない依頼（「スマホの見た目を整えて」） | 選んだ範囲のその端末の葉（並び・表示・3D のスマホの設定）だけを許す |
| 英語の「phone」「computer」 | 「on my phone」「for the computer」のように前置詞の付いた形だけを端末として読む（「phone number」と区別するため）。前置詞のない形は端末の許可を作らず、範囲を狭めない依頼なら両方の端末の葉を許す |
| 依頼の文の読み取り | 規則による。表にない言い方は許可の組を作らず、確かめるか、5 回目までの検査（守る値・利用者の範囲）が働く |
| 確かめの割合 | 確かめに変わる依頼がさらに増えた。本番の候補のモデル・人で、確かめの割合と質問の分かりやすさを測る必要がある（D-05・D-06） |

## 8. 記録のファイル

| ファイル | 内容 |
|---|---|
| [repro-7c18811.txt](repro-7c18811.txt) | 修正の前に書いた再現の試験を `7c18811` で流した結果（29 失敗・5 合格） |
| [repro-7c18811.jsonl](repro-7c18811.jsonl)・[integration-f353ca7.jsonl](integration-f353ca7.jsonl) | 通常の入口の試験（再現 34。`f353ca7` は正しい編集の対照 9 を加えた 43）の依頼ごとの状態・推論の回数・増えた版・保存された変化・提案の変化 |
| [integration-7c18811.jsonl](integration-7c18811.jsonl) | 同じ 43 件を `7c18811` で一括で流した記録（対照の行は前の試験の残った作業の影響を受ける。5.4） |
| [positive-alone-7c18811.txt](positive-alone-7c18811.txt)・[positive-alone-7c18811.jsonl](positive-alone-7c18811.jsonl) | 正しい編集の対照 7 件を `7c18811` で 1 件ずつ流した結果 |
| [contracts-7c18811.jsonl](contracts-7c18811.jsonl)・[contracts-f353ca7.jsonl](contracts-f353ca7.jsonl) | 依頼ごとの契約（または確かめの理由と質問） |
| [matrix-summary.json](matrix-summary.json)・[matrix-wrong-7c18811.jsonl](matrix-wrong-7c18811.jsonl) | 行列の集計と、`7c18811` の誤りの組（依頼の種類・変化・数・例） |
| [compare.txt](compare.txt) | この回の新しい試験の、`7c18811` と `f353ca7` の件数 |
| [dev-eval-f353ca7.txt](dev-eval-f353ca7.txt) | 開発用の評価（模擬）の結果 |

再現：`P1_EVIDENCE_OUT=<file> pnpm --filter @mirai/web exec vitest run src/server/services/ai-p1-contract.test.ts src/server/ai/p1/contract.r6.test.ts -t "6 回目"`。修正前のコードは `apps/web/src/server/ai/p1/{edit-request,intent,contract,edit}.ts` と `apps/web/src/server/ai/eval/pipelines.ts` を `git show 7c18811:<path>` で戻して流し、`git checkout` で戻す。
