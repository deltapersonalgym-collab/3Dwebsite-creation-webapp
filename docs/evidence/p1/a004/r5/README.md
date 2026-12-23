# P1-A-004（独立監査 5 回目の指摘）：守る値を文書の値で確かめ、限定した依頼を閉じる

> これは実装者（Claude Code）の自己検証の記録で、独立監査の合格ではない。
>
> - 修正の試験の推論は、すべて模擬の推論の口（決まった応答）で行った。推論サービスへの推論、手元の実モデルでの再実行はしていない。
> - 判定の集合 `heldout-2026-12-10.1` は開いていないし、流してもいない。例外は `pnpm verify` と狙いの回帰の中の `heldout-2.test.ts`（判定の形の試験）で、件数だけを見た。
> - この修正は、開発用の固定のサイト（M04 の照明の会社）と、この回に作った文だけで決めた。
>
> **最後のコードは `7c18811`**。`e9be624`（監査の 4 件の修正）に、その後の組み合わせの試験で見つけた同じ向きの誤り 3 つの修正 `7c18811`（[6 節](#6-e9be624-の後に見つけた同じ向きの誤りと修正7c18811)）を積んだ。

## 1. 監査の指摘（対象 `d0392c5`、証跡の先頭 `775787f`）

監査者は、`d0392c5` の依頼の文の読み取り・契約の決め方・契約の検査・操作の規則・利用者の範囲の検査と開発用の固定のサイトを関数の単位で動かし、操作の前後の文書の変化で次を再現した（PostgreSQL を通す試験ではない）。

| | 依頼（範囲、`allowedPaths` なし） | 契約 | 通った出力 |
|---|---|---|---|
| 1（高） | `Change everything except the heading`（トップ） | `permit: null`、`protect: [heading]` | メインビジュアルの部品の削除（`remove_section`）。見出しごと消えるのに、変わったパス `pages[pg_home000001].sections[]` は見出しに分類されない |
| 2（高） | `Keep the form unchanged and redesign everything else`（製品のページ） | `permit: null`、`protect: [form]` | フォームの送信後の文（`successMessage`）の変更。`fieldsOfPath` がフォームの項目を覆っていない |
| 3A（高） | `Only make it brighter`（トップ） | `permit: null`（限定の言葉が項目に付かず消えた） | 見出しとボタンの文言の変更 |
| 3B（高） | `Change only the 3D rotation speed`（製品のページ） | `pages[pg_prod000001].scene` 全体 | 回転の速さとカメラの距離の変更 |
| 4（中） | `Change only the heading to Design and Color`（トップ） | 見出しだけ（正しい）。新しい文言の候補が `Design and Color` と `Design` の 2 つ | 見出しを `Design` だけにした出力 |

## 2. 修正前の再現（通常の入口と PostgreSQL）

修正の前に、4 件を通常の入口（`requestAiRun` → `JobWorker` → `runEditP1` → 保存・提案）と PostgreSQL で流す試験（`services/ai-p1-contract.test.ts` の「5 回目：監査で示された 4 件の再現」）を書き、`d0392c5` のコードで流した：**11 件が失敗、1 件が合格**（[repro-d0392c5.txt](repro-d0392c5.txt)）。

- 失敗した 11 件：指摘 1（直接保存・提案）・2・3B・4 で、頼まれていない変化を含む出力が直しの依頼なしに `succeeded` で保存（提案は作成）された。指摘 3A は推論 1 回で見出しとボタンの文言の変化を保存した。
- 合格した 1 件：**監査の文のままの指摘 2**（製品のページを選び、フォームの部品 `sec_form000001` を製品のページの部品として変える操作）。この固定のサイトではフォームの部品は問い合わせのページ（`pg_cont000001`）にあるので、`applyOps` が失敗し、`d0392c5` でも直しの後に `ai_out_of_scope` で終わった。同じ欠陥（守るフォームの値の変更が通る）は、フォームのページを選んだ試験（失敗した 11 件の 1 つ）で再現した。

## 3. 根の原因

4 件はどれも、「守る」「限定する」を、**変わった葉のパスの分類**や**項目の名前**で扱っていたために、読めない・分類できないときに範囲が広がる向き（fail-open）に倒れていた。

| 所 | `d0392c5` | 起きたこと |
|---|---|---|
| 守る項目の検査 | 変わった葉のパスを項目の種類に逆に分類し（`fieldsOfPath`）、守る項目の名前と照らした | 親（部品・ページ）の削除・置き換え・並びの変化（`sections[]`）は葉のパスにならず、守る値が消えても見つからない（指摘 1） |
| 守る項目の覆い | `fieldsOfPath` の表にない項目（送信後の文・入力欄・目的など）は、どの項目でもない | 表にない項目の変更が、守る項目の変更として見つからない（指摘 2） |
| 依頼の単位の限定 | 限定（only・だけ・만）は、項目の言葉に付いたときだけ持った | 項目の言葉のない限定の依頼が、限定のない依頼（範囲を狭めない契約）になった（指摘 3A） |
| 項目の中の具体的な項目 | 3D・テーマ・フォームは、項目の場所（`scene`・`theme`）全体を許した | 「回転の速さだけ」でカメラも変えてよかった（指摘 3B） |
| 新しい文言 | かっこのない文言の区切りの候補を、すべて正しい値として受け入れた | 一部（`Design`）だけの値が成功になった（指摘 4） |

## 4. 修正（`e9be624`）：推論の前に決めた値で、操作の後の文書を確かめる

編集の契約の作り（推論の前に決め、モデルの出力・宣言した対象・直しの出力では広がらない）は保ち、守る・限定するの扱いを「名前」から「文書の値」に移した。

### 4.1 守る値（`p1/contract.ts` の `protectGuards`）

推論の前に、変えないように頼まれた項目・部品を、文書の**具体的なパスと今の値**に決める。

| 持つもの | 内容 | 操作の後の文書での確かめ（`contractViolations`） |
|---|---|---|
| `guards` | 守る項目の具体的なパス（例：すべての部品の `props.heading`）と今の値（`stableJson`） | 同じパスの値が同じか。親の削除・置き換えで値がなくなれば違う |
| `visible` | 守る値のある部品 | 部品が残っているか、端末ごとの表示（隠す）が変わっていないか |
| `orderGuards` | 並びを守るとき、ページの部品の並び | 残った部品の相対の順が同じか |
| `translationGuards` | 守る値の、既存の言語ごとの翻訳 | 翻訳の値が同じか（ほかの言語での変更） |

- **すべての項目の種類に守り方を決めた**（`switch` の網羅。新しい種類を足すと型の検査で止まる）。フォームは入力欄・目的・送信ボタン・送信後の文、ボタンの文言は主ボタン・副ボタン・送信ボタン、画像は部品の画像・項目の画像・ロゴ・3D の代わりの画像、並びは部品の表示と並び、3D・テーマ・メニュー・ページのタイトルはその場所全体。
- **守り方のない項目（価格など、文書に場所のない項目）は確かめる**（`protect_unsupported`）。守れない約束で推論しない。
- **守る値は、変えてよいパス・項目の指定（`allowedPaths`）より強い**：変えてよいパスのうち守る値の中のパスは外す。外して何も残らない、または名指しして削除する部品に守る値があれば確かめる（`protect_conflict`）。
- 項目を守るときは、サイト全体の同じ項目をすべて守る（どの部品の見出しかを決めない。多く守る向きにしか働かない）。新しく足した部品の値は守る値ではない（「見出しは変えないで」で、見出しのある部品の追加は止めない）。

### 4.2 限定の言葉を依頼の単位で持つ（`p1/edit-request.ts` の `exclusiveCue`）

only・just・solely・だけ・のみ・만・뿐を、項目の言葉に付かなくても依頼の単位で持つ（否定の「not only」「だけでなく」「뿐만 아니라」などは除く）。**限定した依頼で変える項目が決まらなければ確かめる**（`unresolved_exclusive`）。全体の変更の言葉があっても、範囲を狭めない契約にはしない。

### 4.3 項目の中の具体的な項目（`familyDetail`）

3D・テーマ・フォームの一部を頼まれたら、具体的な項目に絞る：

| 依頼 | 変えてよいパス |
|---|---|
| 3D の回転の速さ・回転を遅く | `scene.motion.rotateSpeed` |
| カメラの距離・ズーム | `scene.camera.distance`、`scene.mobile.distance` |
| 照明の明るさ | `scene.lighting.intensity` |
| 見出しのフォント | `theme.typography.headingFont` |
| 背景色 | `theme.colors.background` |
| 送信後の文 | フォームの `props.successMessage` |

- 具体的な言葉（カメラの距離）が総称（カメラ）より先に当たれば、総称の行は使わない（「カメラの距離」でカメラ全体を許さない）。
- **限定した依頼で、場所のない修飾**（「3D の光り方」「3D glow」「3D 빛」）は、親の項目全体を許さずに確かめる（`subfield_unresolved`）。
- 限定のない総称の依頼（「Make the 3D more dramatic」）は、これまでどおり 3D 全体。

### 4.4 新しい文言は 1 つ

1 つの置き換えに認める値は 1 つ。かっこのない値が 2 通りに区切れるとき（`Design and Color` と `Design`）、限定（only・ほかは変えない）があれば全体の値に決め、決め手がなければ**かっこで囲むように頼む**（`ambiguous_literal`）。新しい文言の検査は、見出し・小見出し・本文・ボタンの文言に加えて、文言の葉（送信後の文・送信ボタン・タイトル・代わりの文・メニューの名前）にも働く（色などの値には働かない）。

### 4.5 変えていないもの

利用者の選んだ範囲の検査（`withinUserScope`）・項目の指定との重なり・P0 と共有の検査（`outOfScope`・`partEditViolations`・ブランドの固定・版の衝突・提案の鮮度・言語の分離・公開版の扱い・請求）・描画の確認の型の付いた修正の依頼（F24 の修正）・プロンプトの版（`p1-edit-2026-12-10.7`）は変えていない。本番の既定は `AI_PIPELINE=p0`・`AI_RENDER_REVIEW=off` のまま。

## 5. 修正の前後

### 5.1 通常の入口と PostgreSQL：実際に保存された変化

決まった応答で、1 回目に契約の外の変化を含む出力（wrong）を返し、2 回目に wrong のまま（wrong,wrong）か、正しい出力（wrong,right）を返した。記録：[deltas-d0392c5.jsonl](deltas-d0392c5.jsonl)・[deltas-7c18811.jsonl](deltas-7c18811.jsonl)（`hero.` はトップのメインビジュアル、`form.` は問い合わせのページのフォーム、`prod.` は製品のページ）。

| 依頼 | 出力 | `d0392c5` | `7c18811` |
|---|---|---|---|
| 指摘 1（直接保存）`Change everything except the heading` | 部品の削除 ×2 | `succeeded`、版 +1、`pages[pg_home000001].sections[]`（見出しごと消える） | `failed`（`ai_out_of_scope`）、推論 2、版 0 |
| 指摘 1（提案） | 同じ | `succeeded`、提案を作成 | `failed`、提案なし |
| 指摘 2（フォームのページ）`Keep the form unchanged…` | 送信後の文 ×2 | `succeeded`、`form.props.successMessage` | `failed`、版 0 |
| 指摘 3B `Change only the 3D rotation speed` | 回転の速さ＋カメラの距離 ×2 | `succeeded`、`prod.scene.camera.distance`・`motion.rotateSpeed` | `failed`、版 0 |
| 指摘 4 `Change only the heading to Design and Color` | 見出し `Design` ×2 | `succeeded`、見出し `Design` | `failed`、版 0 |
| 指摘 1 | 削除 → 小見出しだけ | `succeeded`（1 回目の削除を保存） | `succeeded`、推論 2、`hero.props.subheading` だけ |
| 指摘 2 | 送信後の文 → ページのタイトル | `succeeded`（送信後の文を保存） | `succeeded`、`pages[pg_cont000001].title` だけ |
| 指摘 3B | → 回転の速さだけ | `succeeded`（カメラも保存） | `succeeded`、`prod.scene.motion.rotateSpeed` だけ |
| 指摘 4 | → `Design and Color` | `succeeded`（`Design` を保存） | `succeeded`、推論 2、見出し `Design and Color` |
| 指摘 3A `Only make it brighter` | 見出し＋ボタンの文言 | `succeeded`、2 つを保存 | **`needs_input`、推論 0**、版 0（質問は「only」を示す） |
| 見出しを守る依頼で、見出しのある部品をスマホで隠す（直接保存・提案） | 隠す ×2 | `succeeded`、`hero.layout`・提案を作成 | `failed`、版 0・提案なし |
| 送信後の文だけ（かっこの文言）で、送信ボタンも変え、文言も違う | ×2 | `succeeded`、2 つを保存 | `failed`、版 0 |
| ボタンの項目ごと外す（韓国語）・3D を外す・特長の項目を消す・同じ id の別の部品に置き換え・韓国語の見出しの変更 | ×2 | `failed`（`d0392c5` の検査でも止まった。回帰の試験として足した） | `failed`、版 0 |
| 確かめる依頼 7 つ（`Change only the 3D glow`・`Change the heading to Design and Color`・`価格は変えないで…`・`밝게만 해 주세요`・`Redesign everything. The button is sacred.`・`전부 바꿔 주세요. 제목은 중요해요.`・`全体を作り直して。特長は聖域です。`） | （推論しない） | 推論を始めた（試験に決まった応答がなく `queued` のまま） | `needs_input`、推論 0、版 0 |

- 失敗した依頼は、どれも**版を作らず、提案も作らない**（`revisionsAdded: 0`、`proposal: null`）。直しの出力が契約に合えば、**その変化だけを 1 つの版**（または提案）にする。
- 同じ試験で、保存しない依頼は下書き・版の履歴・提案・公開中の版の id・日本語と韓国語の公開ページが変わらないこと（`expectNothingSaved`）、保存する依頼は文書全体の変わった葉のパスが契約の中だけで（ほかのページ・ほかの部品・ほかの言語・メニューは変わらない）、公開中の版と公開ページが変わらないことを確かめた。権限・組織の分離などの P0 の不変条件は狙いの回帰（[P1-ai.md の 00000.1](../../../P1-ai.md)）で見た。

### 5.2 契約の前後

[contracts-d0392c5.jsonl](contracts-d0392c5.jsonl)・[contracts-7c18811.jsonl](contracts-7c18811.jsonl)（トップ・製品・問い合わせのページを選び、`allowedPaths` なし）。

| 依頼 | `d0392c5` | `7c18811` |
|---|---|---|
| `Change everything except the heading` | open、protect `[heading]`（名前だけ） | open、protect `[heading]` ＋ **守る値 6**（すべての見出しのパスと値）・その部品 6 |
| `Keep the form unchanged and redesign everything else` | open、protect `[form]` | open、**守る値 4**（入力欄・目的・送信ボタン・送信後の文） |
| `Only make it brighter`（3 言語） | open（範囲を狭めない） | **確かめる**（`unresolved_exclusive`） |
| `Change only the 3D rotation speed`（3 言語） | `pages[pg_prod000001].scene` | `pages[pg_prod000001].scene.motion.rotateSpeed` |
| `カメラの距離だけ変えて` | `scene` 全体 | `scene.camera.distance`・`scene.mobile.distance` |
| `Change only the 3D glow` | `scene` 全体 | **確かめる**（`subfield_unresolved`） |
| `Change only the heading to Design and Color` | 見出し、値 `[Design and Color, Design]` | 見出し、値 `[Design and Color]` |
| `Change the heading to Design and Color`（限定なし） | 見出し、値 2 つ | **確かめる**（`ambiguous_literal`、かっこで囲むように頼む） |
| `送信後のメッセージだけを「ありがとうございました」にして` | open | 送信後の文だけ、値 `ありがとうございました` |
| `価格は変えないで、見出しを「新しい光」にして` | 見出し、protect `[price]`（守れない） | **確かめる**（`protect_unsupported`） |
| `Change the submit button label to "Send" but keep the form unchanged` | 送信ボタン、protect `[form]`（重なる） | **確かめる**（`protect_conflict`） |
| `Redesign everything. The button is sacred.`・`全体を作り直して。特長は聖域です。` | open（ボタン・特長も変えてよい） | **確かめる**（`unresolved_field`。6 節） |
| `전부 바꿔 주세요. 제목은 중요해요.` | トップのすべての見出し（중요해요 を「変える」と読んだ） | **確かめる**（`unresolved_field`。6 節） |
| `Change only the order of the feature items` | トップのすべての部品の表示・並び＋特長の項目 | **確かめる**（`ambiguous_target`。6 節） |
| `いい感じにして`・`Make the 3D more dramatic`（限定しない） | open・3D 全体 | 同じ（陽性の対照） |

### 5.3 構造と項目の組み合わせ（操作の後の文書で確かめる）

`p1/contract.protect.test.ts`：守る 14 種類（見出し・小見出し・本文・ボタンの文言・リンク先・項目・画像・テーマ・並び・3D・フォーム・ページのタイトル・メニュー・特長の部品）× 3 言語 × 3 つの言い方（`Keep the X unchanged…`・`Change everything except the X`・`Don't touch the X…`／`Xは変えないで…`・`X以外を全部変えて`・`Xはそのままにして…`／`X은 그대로 두고…`・`X 말고 전부…`・`X은 수정 금지입니다…`）× 34 の変異（葉の変更・親の置き換え・部品の削除・ページの削除・項目の増減・隠す・並び・ほかの部品・ほかの言語）＝ **4,284 の組**。

性質は「**守る値（試験の独立の読み取り）が操作の後の文書で変わった ⇔ 契約の `protected` の違反**」。読み取りは契約のコードを使わず、項目ごとに文書から値を集める（前からある部品だけ）。

| | 値が変わって違反（見つけた） | 値が変わって違反なし（見逃し） | 値が同じで違反（誤検出） | 値が同じで違反なし |
|---|---|---|---|---|
| `d0392c5` | 306 | **297** | 0 | 3,681 |
| `7c18811` | 603 | **0** | 0 | 3,681 |

`d0392c5` の見逃し 297 の内訳（[matrix-summary.json](matrix-summary.json)、全件 [matrix-missed-d0392c5.jsonl](matrix-missed-d0392c5.jsonl)）：

| 変異の種類 | 見逃し | | 項目 | 見逃し |
|---|---|---|---|---|
| 部品の削除 | 99 | | 見出し | 54 |
| 隠す | 54 | | ボタンの文言・フォーム | 各 45 |
| ページの削除 | 54 | | リンク先・画像 | 各 27 |
| ほかの言語 | 45 | | 小見出し・本文・項目・3D | 各 18 |
| 葉の変更（表にない項目） | 27 | | 並び・ページのタイトル・メニュー | 各 9 |
| 並び・項目の増減 | 各 9 | | テーマ・特長の部品 | 0 |

組み合わせの試験のファイル（264 件）は `d0392c5` で **235 件が失敗・29 件が合格**（[matrix-on-d0392c5.txt](matrix-on-d0392c5.txt)）、`7c18811` で **264 件すべて合格**（[matrix-7c18811.txt](matrix-7c18811.txt)）。同じファイルに、確かめる依頼（14）・限定しない広い依頼の対照・具体的な項目（3D の回転の速さ・カメラの距離・照明の明るさ・見出しのフォント・背景色・送信後の文の各 3 言語で、その項目は通り、隣の項目は `outside`）・新しい文言（正しい値は通り、違う値・一部の値は `literal`）・`allowedPaths` と守る値の試験を含む。

### 5.4 通常の入口の試験の前後

`services/ai-p1-contract.test.ts` の 5 回目の試験 37 件（4 件の再現・構造の変更と翻訳版・確かめ・陽性の対照）を `d0392c5` の `p1/edit-request.ts`・`intent.ts`・`contract.ts` に戻して流すと、**26 件が失敗・11 件が合格**（[integration-on-d0392c5.txt](integration-on-d0392c5.txt)）。

- 失敗のうち 24 件は欠陥による（5.1 の表）。
- 残る 2 件（陽性の対照「本当に広い依頼」「部品の追加」）は、前の失敗で推論を始めたまま残った作業（`queued`）が後の試験に影響したもので、この 2 件だけを流すと `d0392c5` でも合格する（[controls-alone-on-d0392c5.txt](controls-alone-on-d0392c5.txt)）。
- `7c18811` では 5 回目の試験 37 件すべて合格（[integration-7c18811.txt](integration-7c18811.txt)）。

## 6. `e9be624` の後に見つけた同じ向きの誤りと修正（`7c18811`）

`e9be624` を push した後、言い方を足さない組み合わせの試験（14 種類 × 3 言語 × 「変えるとも変えないとも読めない」言い方 2 つ）を書いたところ、同じ向きの誤り（読めない言葉で範囲が広がる）が 3 つ残っていた。`7c18811` で直した。`e9be624` の CI は次の push で打ち切られ、`pnpm verify` も途中で止めたので、`e9be624` は再監査の対象にしない。

| 誤り | `e9be624` | `7c18811` |
|---|---|---|
| 向きの読めない項目の名指し（`Redesign everything. The button is sacred.`・`全体を作り直して。見出しは聖域です`） | 広い依頼で範囲を狭めない契約になり、その項目も変えてよかった | 読めない名指しの項目は、変えてよい根拠にも守る根拠にもしない。範囲を狭めない契約にせず確かめる（`unresolved_field`）。範囲が決まった契約でも、その項目の値が変えてよいパスの中・削除する部品の中にあれば確かめる |
| 向きの読めない部品の名指し（`The features section is sacred.`・`特長は聖域です`） | 部品の名指しを持たず、範囲を狭めない契約になった | `unresolvedSections` として持ち、同じに扱う |
| 韓国語の「해요」（`전부 바꿔 주세요. 제목은 중요해요.`） | 하다 の形容詞（중요해요＝大事です）を「変える」と読み、見出しを変えてよかった | 「해요」「해」は単独と「…게/도록 해요」だけを変える言葉にする。読めない向きは確かめる側に倒れる |
| 限定した並び・表示の依頼（`Change only the order of the feature items`・`メニューの並びだけ変えて`） | 選んだ範囲のすべての部品の表示・並びを許した | 部品が名指しで 1 つに決まらなければ確かめる（`ambiguous_target`）。名指しした部品（`Change only the layout of the features section`）はその部品だけ。限定しない「並びを変えて」はこれまでどおりページの部品の並び・表示 |

試験：`contract.protect.test.ts` に「確かめる、または、その項目の値を変える変異をすべて違反にする契約」の組み合わせ 84 件（14 種類 × 3 言語 × 2）と並びの試験 5 件、`ai-p1-contract.test.ts`（PostgreSQL）に読めない名指し 3 件（推論 0 回・版なし）。

読めない名指しの組み合わせ 84 件の契約（[matrix-summary.json](matrix-summary.json) の `unclear`）：`d0392c5` は **84 件すべて**、その項目の値を変える変異のどれかを違反なしで通す契約になった。`7c18811` は **84 件すべて確かめる**（`unresolved_field`）。

## 7. なぜ範囲が広がらないか（言い方の表に頼らない部分）

1. **守る約束は、推論の前に文書の値として固定する**。検査は「変わったパスが何の項目か」を推し量らず、「固定した値が操作の後の文書で同じか」を見る。どんな操作（葉・親・削除・並び・隠す・ほかの言語）で値が変わっても同じ検査で見つかる。操作の種類を足しても、守る値の検査は変わらない。
2. **守り方は項目の種類ごとに網羅する**（型の検査で漏れを止める）。場所の決まらない項目は守る約束を作らず確かめる。
3. **読めないものは、変えてよい根拠にしない**：項目のない限定（4.2）、場所のない修飾（4.3）、2 通りに読める文言（4.4）、向きの読めない名指し（6 節）、部品の決まらない限定した並び（6 節）は、どれも確かめる。範囲を狭めない契約（`permit: null`）になるのは、限定・保持・読めない名指しのない、本当に広い依頼だけ。
4. **契約は推論の前に決まり、モデルの出力・宣言した対象・直しの出力では変わらない**。保存・提案の直前に、実際の文書の変化を契約と照らす。直しの機会の後も外れていれば、版も提案も作らない。
5. **守る値は、変えてよいパス・項目の指定（`allowedPaths`）より強い**。重なれば外し、何も残らなければ確かめる。

言い方の表（否定・限定・項目の言葉）は、依頼を**どれだけ狭く読めるか**を決める。表にない言い方は「読めない」になり、上の 3 で確かめる側に倒れる。範囲を広げる向きには働かない。

## 8. 残る限界と、そのときの安全な振る舞い

| 場合 | 振る舞い |
|---|---|
| 守り方のない項目（価格など） | 確かめる（`protect_unsupported`） |
| 項目の中のさらに細かい項目（「最初の特長の名前だけ」） | 限定した依頼は確かめる。限定しない依頼は部品の項目全体（項目の一覧）を許す |
| 部品の中の一覧の並び（「フォームの入力欄の順番だけ」） | 「並び」をその部品の表示・並びと読む（名指しした部品だけ）。入力欄の並べ替えは契約の外で、直しの後も外れていれば保存しない |
| 「just」「少しだけ」「조금만」など、限定でない「だけ」 | 限定として読み、項目がなければ確かめる（保守的な誤り：`Just make everything look better` も確かめる） |
| 向きの読めない言い方（聖域・大事など）、表にない否定 | 項目・部品を名指ししていれば確かめる（`unresolved_field`）。名指しがなく、限定もない言い方は、本当に広い依頼として範囲を狭めない契約になる（利用者の選んだ範囲の検査は働く） |
| 守る項目 | サイト全体の同じ項目をすべて守る（どの部品の見出しかを決めない）。ほかの部品のその項目を変える出力は直させる |
| 翻訳の守る値 | 依頼の時に文書にある言語だけ。モデルは翻訳を直接書けない（`set_translations` は使えない） |
| 新しく足した部品の値 | 守る値ではない（「見出しは変えないで」で、見出しのある部品の追加は止めない） |
| 確かめの割合 | 確かめに変わる依頼が増えた。本番の候補のモデル・人で、確かめの割合と質問の分かりやすさを測る必要がある（D-05・D-06） |

## 9. 記録のファイル

| ファイル | 内容 |
|---|---|
| [repro-d0392c5.txt](repro-d0392c5.txt) | 修正の前に書いた再現の試験を `d0392c5` で流した結果（11 失敗・1 合格） |
| [integration-on-d0392c5.txt](integration-on-d0392c5.txt)・[controls-alone-on-d0392c5.txt](controls-alone-on-d0392c5.txt) | この回の通常の入口の試験を `d0392c5` で流した結果（23 失敗・11 合格）と、陽性の対照 2 件だけの結果（合格） |
| [integration-7c18811.txt](integration-7c18811.txt) | 同じ試験の `7c18811` の結果 |
| [deltas-d0392c5.jsonl](deltas-d0392c5.jsonl)・[deltas-7c18811.jsonl](deltas-7c18811.jsonl) | 依頼ごとの状態・推論の回数・増えた版・保存された変化・提案 |
| [contracts-d0392c5.jsonl](contracts-d0392c5.jsonl)・[contracts-7c18811.jsonl](contracts-7c18811.jsonl) | 依頼ごとの読み取りと契約（または確かめの理由と質問） |
| [matrix-on-d0392c5.txt](matrix-on-d0392c5.txt)・[matrix-7c18811.txt](matrix-7c18811.txt) | 構造と項目の組み合わせの試験の結果 |
| [matrix-summary.json](matrix-summary.json)・[matrix-missed-d0392c5.jsonl](matrix-missed-d0392c5.jsonl) | 4,284 の組の集計と、`d0392c5` の見逃し 297 の一覧 |

再現：`P1_EVIDENCE_OUT=<file> pnpm --filter @mirai/web exec vitest run src/server/services/ai-p1-contract.test.ts -t "5 回目|構造の変更"`（保存された変化）、`P1_EVIDENCE_OUT=<file> … vitest run src/server/ai/p1/contract.protect.test.ts`（組み合わせ）。修正前のコードは `apps/web/src/server/ai/p1/{edit-request,intent,contract}.ts` を `git show d0392c5:<path>` で戻して流し、`git checkout` で戻す。
