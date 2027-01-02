# D-05 推論サービスの試行（パイロット）— 製品責任者の承認の依頼

- **取り下げ（2027-01-02）**：この承認の依頼は取り下げた。製品責任者の求めるサイトの質には、ここに挙げたモデルでも、いまの一覧から選ぶ作りでも届かないため（[記録](../../evidence/launch/free-form.md)、T-185）。下の内容は控えとして残す。
- **作成**：2026-12-10（Claude Code）。この文書は準備で、試行は**未実施**。アカウントの作成、API キーの利用、支払いはしていない。
- **決めるのは製品責任者**：有料の推論、外部のアカウント、推論サービスとモデルの選定、支出。マージ、本番への公開、本番の無料枠の金額も製品責任者が決める。
- **材料**：モデルの候補は [MODELS.md](MODELS.md)、比較の決まりは [PROTOCOL.md](PROTOCOL.md)。判定の集合は `heldout-2026-12-10.1` で、凍結の記録は [heldout-2026-12-10.1.freeze.json](heldout-2026-12-10.1.freeze.json)。原価の見積りは [P1 の証跡](../../evidence/P1-ai.md) の 6 節。

- **2027-01-01 の追記**：はじめての下書きの作り方を `design` に変えた（[T-183](../../DECISIONS.md)）。試行では、P0・P1 に加えて `design` も測る。公開で使うのは `design` なので、R03 の判定も `design` で行う。課題・採点・合格の線は変えない。推論の回数は P1 の下書きと同じくらいかそれより少ないので、費用の見込みと上限は変えない。

## 1. 決めていただくこと（1 件）

**推奨の試行を承認するか。** 推奨は DeepInfra の OpenAI 互換の配信で、トークンごとに課金されます。送るのは合成の評価の課題だけです。

| | 内容 |
|---|---|
| 推奨 | DeepInfra で **`google/gemma-4-31B-it`（第 1 候補）** と **`Qwen/Qwen3.8-27B`（第 2 候補）** を比べる。良い方のモデルで次を行う。<br>・P0 と P1 を比べる。<br>・描画の確認のあり・なしを比べる。<br>・判定の集合で R03 を判定する。 |
| 費用の見込み | 約 **500 円**（下の 4 節の ①〜⑥ の合計） |
| 費用の最大 | 約 **3,600 円**（すべての推論が最悪の押さえで、すべて 1 回再試行した場合） |
| 支払いの上限（推奨） | 推論サービスの支払いの上限を **合計 5,000 円** に設定する（DeepInfra 2,500 円、任意の参照モデル 2,500 円） |
| 期間 | 承認と設定の後、1〜2 日（実行の時間の大半は推論の待ち時間） |
| 承認の文の例 | 「D-05：DeepInfra で gemma-4-31B-it と Qwen3.8-27B の試行を承認する。上限は 5,000 円。送るのは合成の評価の課題だけ。参照モデルは（使う／使わない）」 |

**代わりの案**

- (a) gemma-4-31B-it だけ。最も安く、最も短い。韓国語の公開の評価がないので、試行で確かめる。
- (b) Mistral Small 4。EU の開発元で、データを保持しない配信がある。日本語のトークンが多い。
- (c) DeepSeek-V4.1-Flash。推論サービス専用。混雑する時間は日本の営業時間に当たる。
- (d) 自前の配信（vLLM、H100 1 台、約 4.39 ドル／時）。試行 1 日で約 17,000 円。配信する重みの版の固定やデータの管理が必要なときだけ選ぶ。

## 2. 製品責任者に用意していただくもの

| 入力 | 置き場所 | 台帳に書くこと |
|---|---|---|
| DeepInfra のアカウントと API キー | 秘密管理の `AI_API_KEY`（公開のリポジトリ・チャットに書かない） | 設定の有無と参照名だけ |
| 支払いの上限（推奨 2,500 円）の設定 | DeepInfra の管理画面 | 設定したこと、上限の額 |
| 試行の日の単価（入力・出力、100 万トークンあたり） | 設定 `AI_PRICE_INPUT_YEN_PER_MTOK`・`AI_PRICE_OUTPUT_YEN_PER_MTOK`（秘密ではない） | 値と確かめた日 |
| 合成の課題だけを送ることの承認 | 上の承認の文 | 承認の日 |
| （任意）参照モデルのキー | 秘密管理（別の名前） | 有無と参照名だけ |

- **P1-A-002 の後は単価が 2 つとも必須**：単価が分からない実推論は、推論サービスに送らずに `ai_pricing_unknown` で止まります。
- **単価の目安**：2026-12-09 の定価に、為替 1 USD＝160.66 円を掛けたもの。試行の日に定価を確かめ、切り上げて設定します。

| モデル | 定価（ドル／100 万トークン） | 円の目安（入力／出力） |
|---|---|---|
| Gemma 4 31B-it | 0.20／0.40 | 33／65 |
| Qwen3.8-27B | 0.20／2.50 | 33／402 |

  Qwen3.8 は値引き中ですが、値引きの継続は未確認なので定価で数えます。

## 3. 送るもの・送らないもの

- **送るもの**：P1 の評価のために作った課題、事業情報、固定のサイトだけ。
  - 開発用：`dev-2026-12-09.2`。初稿 14 件、部分編集 17 件。
  - 判定の集合：`heldout-2026-12-10.1`。初稿 12 件、部分編集 16 件、固定のサイト 3。
  - どちらも架空の事業者で、出所は [PROTOCOL.md](PROTOCOL.md) に書いてあります。
- **送らないもの**：顧客のデータ、本番のサイト、利用者の入力、本番の鍵。試行は手元の評価の道具（`pnpm ai:eval`）から行い、本番の環境は使いません。
- **本番の既定は変えない**：`AI_PIPELINE=p0`、`AI_RENDER_REVIEW=off`、本番の無料の AI は 0 のまま。

## 4. 手順・費用・止める条件

結果はすべて `hosted-real-model` と書き、模擬の結果・手元の実モデルの結果と混ぜません。失敗も分母に入れます。

| 段 | 内容 | 見込みの費用 |
|---|---|---|
| ① 推論サービスの確かめ | `scripts/ai-provider-check.ts` で次を確かめる（P1-D13-2・P1-D13-5）。<br>・報告されるトークン数<br>・`max_tokens` と `finish_reason`<br>・要求の ID<br>・失敗の応答<br>・利用の記録の書き出し | 数円 |
| ② モデルの比較 | 開発用の課題 31 件。P1 の手順で、2 つのモデルを各 3 回 | Gemma 約 6 円×3、Qwen 約 21 円×3 |
| ③ P0 と P1 の比較 | 良い方のモデルで、開発用の課題を P0 の手順で 3 回 | 約 26 円×3 |
| ④ 描画の確認のあり・なし | 開発用の初稿 14 件（Chromium が必要） | 約 10〜30 円 |
| ⑤ R03 の判定 | 判定の集合 `heldout-2026-12-10.1` を、同じモデルで P1 と P0 で 1 回ずつ | 約 20〜50 円 |
| ⑥（任意）参照モデル | 判定の集合を P1 で 1 回 | 約 100〜180 円 |
| ⑦ 人によるレビュー | 実モデルの見本（3 系統 × 3 言語）を盲検で見る（D-04。推論なし） | — |

見込みの金額は、手元で測った P1 の要求のトークン数から計算しました（[P1 の証跡](../../evidence/P1-ai.md) の 6 節）。計算に使ったのは、30 件だった退役の集合です。今の判定の集合は 28 件なので、見込みはこれ以下です。

**止める条件**：次のどれかに当たったら、その段で止めて報告します。

- 段の実際の費用が、見込みの 2 倍を超えた。
- 推論サービスの利用の記録と、手元の推論の記録のトークン数が合わない。差は精算の照合（`ai reconcile`）で確かめる。
- 構造化出力（JSON）の失敗が 3 割を超えた。
- 推論サービスの規約・データの扱いに、承認の範囲を超える点が見つかった。

**判定の集合の扱い**（PROTOCOL.md）：

- ⑤ は凍結した課題での最初の評価です。結果を見た後に P1 の手順を変えたら、その集合は退役させ、作り直します。
- ②〜④ の調整には開発用の課題だけを使います。

**実行のコマンド**：鍵は秘密管理から読み込みます。値はここに書きません。

```bash
export AI_DRIVER=openai_compatible AI_BASE_URL=<DeepInfra の OpenAI 互換の URL。設定の時に文書で確かめる> \
  AI_MODEL=google/gemma-4-31B-it AI_MODEL_REVISION=842da3794eaa0b77d5f08bae87a17459d91ff475 \
  AI_RESPONSE_FORMAT=json_schema AI_PRICE_INPUT_YEN_PER_MTOK=33 AI_PRICE_OUTPUT_YEN_PER_MTOK=65
# Qwen3.8-27B は AI_MODEL=Qwen/Qwen3.8-27B AI_MODEL_REVISION=37561816e66b5b9153b1b64c10968c18c1e6f4a0
#   AI_REQUEST_EXTRA='{"chat_template_kwargs":{"enable_thinking":false}}' AI_PRICE_OUTPUT_YEN_PER_MTOK=402
pnpm --filter @voxigon/web exec tsx scripts/ai-token-bound.ts --out requests.jsonl
pnpm --filter @voxigon/web exec tsx scripts/ai-provider-check.ts --requests requests.jsonl --out provider-check.md   # ①
pnpm ai:eval --suite dev --pipeline p1 --label hosted-real-model --repeat 3 --out dev-p1.md --json dev-p1.json --docs-dir out-dev-p1   # ②
pnpm ai:eval --suite dev --pipeline p0 --label hosted-real-model --repeat 3 --out dev-p0.md --json dev-p0.json --docs-dir out-dev-p0   # ③
pnpm ai:eval --suite dev --pipeline design --label hosted-real-model --repeat 3 --out dev-design.md --json dev-design.json --docs-dir out-dev-design   # ③（2027-01-01 に追加。公開で使う作り方）
pnpm ai:eval --suite dev --pipeline p1 --review on --label hosted-real-model --only D01,D02,D03,D04,D05,D06,D07,D08,D09,D10,D11,D12,D13,DD14 --docs-dir out-dev-p1r   # ④
pnpm ai:eval --suite heldout --pipeline design --label hosted-real-model --out r03-design.md --json r03-design.json --docs-dir out-r03-design   # ⑤（公開で使う作り方。R03 はこれで判定する）
pnpm ai:eval --suite heldout --pipeline p1 --label hosted-real-model --out r03-p1.md --json r03-p1.json --docs-dir out-r03-p1   # ⑤
pnpm ai:eval --suite heldout --pipeline p0 --label hosted-real-model --out r03-p0.md --json r03-p0.json --docs-dir out-r03-p0   # ⑤
```

- 推論サービスが実際に配信している重みの版・量子化は、元の重みの SHA（`AI_MODEL_REVISION`）と一致する保証がありません（MODELS.md の 8 節）。
- 推論サービス名・モデル名・量子化の表示を、SHA と並べて記録します。

## 5. 得られる証跡と、その後の判断

- 推論サービスの報告・課金の確かめ（P1-D13-2）と、利用の記録の形式での照合（P1-D13-5）。
- 同じ手順で比べたモデルの比較表（成功率、編集できるまでの時間の p50/p95、成功 1 件あたりの費用＝失敗と再試行を含む、手直しの数）。
- 同じモデルでの P0 と P1 の比較。描画の確認の効果。
- **判定の集合での R03 の判定**。
  - 初稿の依頼の充足が 90％以上。
  - 部分編集の依頼の充足が 90％以上。
  - 無関係な変更 0、保存した文書の破損 0。
  - P0 と P1 を同じモデルで比べる。
- 実モデルの見本と人によるレビュー（D-04）。
- **初稿 1 回＋部分修正 1 回の実際の原価**。この値から D-13 の金額を提案し、製品責任者が決めます。
  - `AI_FREE_ALLOWANCE_YEN`（提案の目安は 1 人・月 100 円）
  - `AI_FREE_RUN_MAX_YEN`（提案の目安は 1 回 25 円）
  - 決まるまで、本番の無料の AI は 0 のままです。
- 他社との比較は別の承認です（[BENCHMARK.md](BENCHMARK.md)）。この試行には含みません。

## 6. 推論サービスに確かめること

[MODELS.md の 9 節](MODELS.md#9-契約推論サービスにしか答えられない質問d-05-で確かめる)：

- 失敗の課金
- 利用の記録の書き出し
- 配信の重みの版
- データの保持と地域
- スキーマの強制
- 割引の継続
- ライセンスの条項
- 処理量
