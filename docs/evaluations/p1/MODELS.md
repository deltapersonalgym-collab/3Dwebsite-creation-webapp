# P1 の推論のモデルの候補（D-05 の判断の材料）

- **調べた日**：2026-12-09（各ページは同日 05:44〜06:40 UTC に読んだ）。アカウントの作成・鍵の利用・支払いはしていない。価格は公開の定価で、実際の請求では確かめていない。
- **用途**：日本語・英語・韓国語の依頼から、サイトの計画（JSON）を作る生成と、部品の JSON の部分編集。
- **記号**：**[確]** 出典のページ・ファイルで確かめた／**[他]** 確かめたが、第三者の測定か別の（兄弟・前の版の）モデルの値／**[見]** こちらの見積り・仮定（根拠を書く）／**[未]** 確かめられなかった。
- **為替**：1 USD = **160.66 円**（欧州中央銀行の参照レート 2026-12-08：EUR/USD 1.0846、EUR/JPY 174.25 から算出）[確]。
- **版（SHA）**：Hugging Face Hub API（`https://huggingface.co/api/models/<id>`・`/commits/main`）の `main` の先頭のコミット。推論サービスが実際に配信している重み・量子化はこの SHA と一致する保証がない（下の 8 節）。
- **生成・審査の分離**：CLAUDE.md の履歴で監査に指定された「gemini4 carbon」は、生成の参照にも、評価のモデルによる採点にも使わない（監査の独立性のため）。

## 1. 推奨（試行の順位）

| 順位 | モデル | 理由 | 主な注意 |
|---|---|---|---|
| **1（オープン）** | `google/gemma-4-31B-it` | Apache 2.0 そのまま。独立の Swallow の日本語の評価でオープンの候補の中で最も高い（日本語平均 0.675、日本語 MT-Bench 0.815）、MMMLU 88.4%（開発元）。思考（thinking）が既定で off なので出力トークンが増えにくい。FP8 か公式の W4A16 QAT で 80GB の GPU 1枚に載る。推論サービスが安い（100万トークン 入力 $0.20／出力 $0.40） | 韓国語の公開の評価がない |
| **2（オープン）** | `Qwen/Qwen3.8-27B` | Apache 2.0。指示への従い方の値が中型で最も高い（IFBench 79.5、開発元）。日本語・韓国語のトークンの効率が最もよい（7 節）。公式の FP8 で 80GB 1枚。推論サービス 24 か所 | **思考が既定で on（`reasoning_effort=xhigh`）**、要求ごとに切る必要がある（8 節）。出力の単価が高い（DeepInfra 定価 $2.50）。3.8 自体の日本語・韓国語の値は未公開（兄弟の Qwen3.5-27B は日本語平均 0.621） |
| **参照（クローズド）** | OpenAI `gpt-6.2-sol` | `/chat/completions` と構造化出力。API のデータは既定で学習に使わない。$2／$10 | 日本の地域処理は `gpt-6-luna` だけ（`gpt-6.2-sol` は米国・EU）。推論（reasoning）を `none` にできない。1回あたりオープンの候補の約 7〜30 倍 |
| 3 | `openai/gpt-oss-120b` | 最安（DeepInfra $0.037／$0.17）。構造化出力が成熟（harmony 形式）。80GB 1枚 | 日本語が候補の中で最も弱い（Swallow 日本語平均 0.566）。推論を切れない。日本語のトークンが Qwen・Gemma の約 1.4 倍 |
| 4 | `mistralai/Mistral-Small-4-119B-2603` | Apache 2.0、EU の開発元、日本語・韓国語を明記、Mistral の API にデータを保持しない（zdr）配信がある | 日本語・韓国語の評価が見つからない。FP8 で H100 2枚。推論サービスは Mistral のみ。日本語のトークンの効率が最も悪い（Qwen の約 1.5 倍） |
| 5 | `deepseek-ai/DeepSeek-V4.1-Flash-1017` | MIT。オープンの重みで最上位級。前の版の韓国語が強い（第三者）。推論サービス多数（約 $0.10〜0.30／$0.30〜1.20） | 重み約 510GB、自前の配信は H200 8枚。推論サービス専用と考える。日本語の値なし |
| 6 | `Qwen/Qwen4-35B-A3B`（注視） | Apache 2.0。開発の文書の既定（3B が動く MoE）の直系。最安級（$0.06／$0.36）、100万トークンの文脈 | **2026-12-03 公開（6 日前）**。参照のトークナイザーが `trust_remote_code` を要し、互換の Jinja の書式ではトークン ID が変わりうる。MTP の重みが 12-07・12-08 に更新された。2027 年初めに再評価 |

開発の文書の既定 `Qwen/Qwen3-Coder-30B-A3B-Instruct`（SHA `b2cff646eb4bb1d68355c01b18ae02e7cf42d120`、最終更新 2025-12-03）[確] は、その後の Qwen3.5／3.6／3.8／4 に置き換わっている。試行の既定にしない。

## 2. 一覧

Sw JA = Swallow の日本語平均、JA MTB = 日本語 MT-Bench。

| | Gemma 4 31B-it | Qwen3.8-27B | gpt-oss-120b | Mistral Small 4 | DeepSeek-V4.1-Flash-1017 | Qwen4-35B-A3B |
|---|---|---|---|---|---|---|
| 版（main の先頭） | `842da3794eaa0b77d5f08bae87a17459d91ff475` | `37561816e66b5b9153b1b64c10968c18c1e6f4a0` | `b5c939de8f754692c1647ca79fbf85e8c1e70f8a` | `7ecb947bde3885a67436a956c76681660eb32456` | `08c8657f02291e11b6f6b63e0e16014f8e748518` | `c93e56b88723044caa5fb44d752795e41f7a0cc8` |
| コミットの日（UTC） | 2026-07-20 | 2026-11-07 | 2025-08-26 | 2026-11-24 | 2026-11-10 | 2026-12-08 |
| ライセンス | Apache 2.0 | Apache 2.0 | Apache 2.0＋利用方針 | Apache 2.0（リポジトリに LICENSE なし） | MIT | Apache 2.0 |
| 構造・規模 | 密 30.7B（＋画像 約 0.55B） | 密 27B（DeltaNet と注意の混成、画像） | MoE 116.8B／5.1B が動く | MoE 119B／6.5B | MoE 552B＋Engram 196B、8〜16B が動く | MoE 35B／3B＋n-gram 埋め込み 20B＋MTP 2B |
| 文脈 | 256K | 262K（YaRN で 1M） | 131,072 | 256K | 1M | 1,048,576 |
| 重みの大きさ | BF16 62.5GB、W4A16 QAT 23.3GB | BF16 55.6GB、FP8 30.9GB | MXFP4 65.2GB | FP8 120.9GB、NVFP4 70.8GB | 約 510GB | BF16 113.6GB、FP8 60.2GB |
| 最小の GPU [見] | H100 80GB ×1（FP8／W4A16） | H100 ×1（FP8） | H100 ×1 | H100 ×2（FP8）か Blackwell ×1（NVFP4） | H200 ×8 | H100 ×1（FP8、余裕少）か H200 ×1 |
| vLLM の登録（main `2ef14f9`） | あり | あり | あり | あり | あり | あり |
| 日本語・韓国語の根拠 | Sw JA 0.675、JA MTB 0.815、MMMLU 88.4 | Qwen3.5-27B：Sw JA 0.621、MMMLU 85.9 [他] | MMMLU 日本語 83.5／韓国語 82.9、Sw JA 0.566 | 対応の明記のみ | 前の版の韓国語 KMMLU-Pro 78.8 [他] | 未公開 |
| 構造化出力の根拠 | 関数呼び出し対応、Tau2 76.9% | Qwen3.5-27B BFCL-V4 68.5 [他]、IFBench 79.5 | Structured Outputs、Tau-Bench Retail 67.8 | 「関数呼び出しと JSON 出力」 | DeepSeek API の JSON・ツール呼び出し | Qwen Cloud の構造化出力 |
| 推論サービスの単価 $/100万（入/出） | DeepInfra 0.20／0.40 | DeepInfra 0.20／2.50（現在 −25%）、Qwen Cloud 0.50／3.00 | DeepInfra 0.037／0.17、Together 0.15／0.60 | Mistral 0.15／0.60 | DeepInfra 0.20／0.60（現在 −51%）、DeepSeek 0.30／1.20（混雑時） | Qwen Cloud 0.06／0.36 |
| 思考の既定 | off | **on（xhigh）** | 常に on（low/med/high） | 選べる（`none`/`high`） | on（DeepSeek API） | **on（high）** |

## 3. 各候補の要点

### 3.1 google/gemma-4-31B-it
- 版 `842da379…`（2026-07-20「tokenizer_config.json に response_template を追加」）。量子化の公式版 `google/gemma-4-31B-it-qat-w4a16-ct`（`52f3f65bc7a02d555763bc923bd1d9094898219d`）。制限（gated）なし [確]。
- ライセンス：カードは `license: apache-2.0`、`license_link` は Apache 2.0 の本文（Gemma 独自の条件なし。商用・再配布・改変可、MAU の制限・出力の制限なし）。Gemma 1〜3 の利用規約とは違う [確]。**サイト内の「Prohibited use」の頁が Gemma 4 に及ぶかは未確認**（9 節の法務の確認）。
- 配信：FP8（vLLM の動的量子化、約 31GB）か W4A16 で H100 1枚 [見]。vLLM に登録あり [確]。SGLang は未確認。
- 日本語：Swallow（事後学習モデル）日本語平均 0.675（オープンで最高。GPT-5 0.685）、JA MT-Bench 0.815、M-IFEval（ja）0.898、英→日の翻訳 0.285 [確]。韓国語の公開の評価は見つからない [未]。
- 構造化出力：関数呼び出し、Tau2 76.9%、system の役割に対応 [確]。OpenRouter の 18 の配信のうち 16 が `structured_outputs` を示す [確]。思考は `enable_thinking=True` のときだけ [確]。
- 費用：DeepInfra $0.20／$0.40（fp8）＝ 32.1 円／64.3 円 [確]。自前：H100 SXM $4.39/時（RunPod）[確] → 常時 1 台で月 $3,205（514,862 円）[見]。

### 3.2 Qwen/Qwen3.8-27B
- 版 `37561816…`（2026-11-07）。FP8 版 `Qwen/Qwen3.8-27B-FP8`（`c3a462cc3d38cf351f3b26cbd763469eeb74ef81`）[確]。
- ライセンス：Apache 2.0（LICENSE あり）。MAU・表示・利用方針の追加なし [確]。**同じ 3.8 の別リポジトリと混同しない**：`Qwen3.8-Flash-Next` は Qwen Community License 1.0（「サービスとしてのモデル」の事業は別の許諾、月 1 億 MAU か月 2,000 万ドルの売上を超えるとモデル名の表示）。
- 配信：FP8 で H100 1枚（線形注意の層で KV が小さい）[見]。vLLM のレシピと SGLang の手順がカードにある [確]。
- 日本語・韓国語：Qwen3.5 の系列は 201 言語 [確]。Qwen3.5-27B の Swallow 日本語平均 0.621、JA MT-Bench 0.784、M-IFEval（ja）0.735 [他]。3.8 自体の値はない。presence_penalty を上げると言語が混ざることがあるとカードが注意 [確]。
- 構造化出力：IFBench 79.5 [確]、Qwen3.5-27B の BFCL-V4 68.5、IFEval 95.0 [他]。**思考が既定で on（xhigh）**：JSON の生成には `chat_template_kwargs: {"enable_thinking": false}` を送る [確]。vLLM の構造化出力は思考の境界の後に効く [確]。
- 費用：DeepInfra 定価 $0.20／$2.50（現在 −25% で $0.15／$1.875）、Qwen Cloud $0.50／$3.00 [確]。OpenRouter の 24 の配信は量子化が fp4・fp8・fp16 と混在。

### 3.3 openai/gpt-oss-120b
- 版 `b5c939de…`（2025-08-26）。それ以降、同じ組織の新しい一般のオープンモデルはない（`gpt-oss-safeguard-*` のみ）[確]。
- ライセンス：Apache 2.0＋`USAGE_POLICY`（法令の遵守）。MAU・表示の条件なし [確]。
- 配信：MXFP4 の 60.8GiB で 80GB 1枚、文脈 131,072 [確]。
- 日本語・韓国語：MMMLU（高い推論）日本語 83.5、韓国語 82.9 [確]。Swallow 日本語平均 0.566（Gemma 4・Qwen3.5 より明らかに低い）[確]。日本語の追加学習版 `tokyotech-llm/GPT-OSS-Swallow-120B-RL-v0.1` は 0.600 だが、ツールの利用に向けて訓練されておらず 32K 以下の文脈を推奨（5 節）。
- 構造化出力：harmony 形式が必須、推論は常に on（low/medium/high）で出力として課金 [確]。

### 3.4 mistralai/Mistral-Small-4-119B-2603
- 版 `7ecb947b…`（2026-11-24）。NVFP4 版 `084d6258f872f17ebb2e0cd77bed0f1d5c1c1a73` [確]。
- ライセンス：カードと文書は Apache 2.0、**リポジトリに LICENSE がない**（Apache の本文を配備物に添える）[確]。Mistral Medium 3.5（月の売上 2,000 万ドル超は権利なし）・Large 4（サービスとしてのモデルは別の許諾）と混同しない。
- 配信：vLLM で `--tensor-parallel-size 2`、H100 ×2（FP8）[確／見]。
- 日本語・韓国語：対応言語に ja・ko を明記、評価は見つからない [確／未]。
- 費用：Mistral API $0.15／$0.60、バッチは −50% [確]。

### 3.5 deepseek-ai/DeepSeek-V4.1-Flash-1017
- 版 `08c8657f…`（2026-11-10「chat template を追加」）。2026-10-17 公開の小改訂 [確]。
- ライセンス：MIT [確]。
- 配信：重み約 510GB（FP8＋INT8）[確]、自前は H200 ×8 [見]。試行は推論サービスで（重みが公開なので特定の事業者に縛られない）。
- 韓国語：前の版 V4-Flash が KMMLU-Pro 78.8（SKT の A.X K2 のカード）[他]。日本語の値なし。
- 構造化出力：DeepSeek の API は JSON モード（スキーマの強制なし）、DeepInfra・Together などは `structured_outputs` を示す [確]。
- 費用：DeepSeek API は混雑時 $0.30／$1.20、空き時間 $0.15／$0.60 [確]。**混雑時は日本時間 10〜13 時・15〜19 時（営業時間）**。

### 3.6 Qwen/Qwen4-35B-A3B（注視）
- 版 `c93e56b8…`（2026-12-08「MTP の重みを更新」）、2026-12-03 公開 [確]。Apache 2.0 [確]。
- 参照のトークナイザーは `tiktoken` と `trust_remote_code=True` を要し、`tokenizer-compat/` の Jinja は「同じ文字列を作るがトークン ID は異なりうる」[確] → 配信先によってトークン数（請求）がずれうる [見]。

## 4. 参照のクローズドモデル：OpenAI `gpt-6.2-sol`

- 価格 [確]：入力 $2.00、キャッシュ $0.10、出力 $10.00（100万トークン、272K 以下）。バッチ半額。地域処理（データの所在）は +10%。
- 機能 [確]：文脈 1,050,000、最大出力 128,000、`v1/chat/completions` と構造化出力・関数呼び出し。「推論の努力を `none` にする要求は拒否」→ 推論のトークンは常に出力として課金。
- データ [確]：API のデータは既定で学習に使わない。不正の監視の記録は最長 30 日。ゼロ保持は営業の承認が要る。
- 所在 [確]：日本の地域処理は `gpt-6-luna` のみ。`gpt-6.2-sol` は米国・EU。**合成の試験データだけを送る**ので許容。

## 5. 調べたが候補にしなかったもの

| リポジトリ（SHA） | ライセンスの要点 | 理由 |
|---|---|---|
| `Qwen/Qwen3.6-35B-A3B`（`345d467b117d1fd5eda9b879a5988de9ae5f47a7`） | Apache 2.0 | Qwen4 が未成熟なときの 3B 枠の安定した代替（DeepInfra $0.10／$0.95） |
| `Qwen/Qwen3.8-Flash-Next`（`812d96e1…`） | Qwen Community License 1.0（サービスとしてのモデルは別の許諾） | 法務の確認が要る |
| `meta-llama/Llama-4-Maverick-17B-128E-Instruct`（`73d14711…`） | Llama 4 Community License（7 億 MAU 超は許諾、「Built with Llama」の表示） | 古い（2025-04） |
| `meta-models/Muse-Glimmer-30B`（`1297fd7d…`） | Apache 2.0 | 使えるが Qwen3.8-27B に劣る（開発元の表）。日本語・韓国語の値なし |
| `meta-models/Muse-Spark-Open-816B-A42B`（`a604fa75…`） | 「Built with Muse Spark Open」の表示の義務、サービスとしてのモデル＋売上 2,000 万ドル超は契約 | 表示の義務・規模 |
| `moonshotai/Kimi-K3`（`0352df43…`） | 売上・MAU による別契約・表示 | 2.78T |
| `zai-org/GLM-5.3`（`ba32f8c1…`）／`GLM-5.3-Flash`（`46a050be…`） | 独自（安全審査）／MIT | 753B／カードの言語は英中のみ（Flash は DeepSeek の代替になりうる） |
| `mistralai/Mistral-Medium-3.5-128B`（`ff62230e…`） | 修正 MIT：月の売上 2,000 万ドル超は権利なし | 売上の上限 |
| `mistralai/Mistral-Large-4-1T-A52B`（`6c0166e1…`） | サービスとしてのモデルは別の商用許諾 | ライセンス・1T |
| `LGAI-EXAONE/EXAONE-4.5-33B`（`570aa4b1…`） | **NC：出力を含め商用の利用を明示的に禁止** | **使えない** |
| `LGAI-EXAONE/K-EXAONE-2.0-750B-A37B`（`fec0c8dd…`） | Apache 2.0 | 750B、推論サービスが見つからない |
| `skt/A.X-K2`（`52db6630…`） | Apache 2.0（タグのみ） | 688B。韓国語の値は最高（KMMLU-Pro 80.5） |
| `kakaocorp/kanana-2-30b-a3b-instruct-2601`（`4a781fe5…`） | API で第三者に提供するには別の商用許諾、「Powered by Kanana」の表示 | SaaS では Kakao との契約が要りそう |
| `upstage/Solar-Open2-250B`（`9190fbe6…`） | 派生物の名前と「Built with Solar」の表示 | 法務の確認が要る |
| `naver-hyperclovax/HyperCLOVAX-SEED-Think-32B`（`3c2b6338…`） | NAVER と競合する製品は許諾が要る | 競合の条項 |
| `tokyotech-llm/GPT-OSS-Swallow-120B-RL-v0.1`（`abcea5ca…`） | Apache 2.0 | ツールの利用に未訓練、32K 以下、推論サービスなし（後の自前配信の候補） |
| `llm-jp/llm-jp-4.1-32b-a3b-thinking`（`cda26070…`） | Apache 2.0 | 日英のみ（韓国語なし） |
| `microsoft/phi-4`（`2db69c1c…`） | MIT | 英語のみ |

## 6. 1回あたりの費用の見積り

### 6.1 下調べのときの仮定（P0 の大きさ）[見]

初稿 1 回＝入力 6k・出力 4k（修正の再依頼は最大 2 回）、部分編集 1 回＝入力 4k・出力 1k。最小＝初稿 1＋編集 1（入力 10k／出力 5k）、最大＝初稿 3＋編集 1（入力 22k／出力 13k）。定価、キャッシュ・バッチの割引なし。**推論（思考）のトークンを含まない。**

| モデル＠推論サービス（$/100万 入/出） | 最小 | 最大 |
|---|---|---|
| Gemma-4-31B-it＠DeepInfra（0.20／0.40） | 0.64 円 | 1.54 円 |
| Qwen3.8-27B＠DeepInfra 定価（0.20／2.50） | 2.33 円 | 5.93 円 |
| Qwen3.8-27B＠Qwen Cloud（0.50／3.00） | 3.21 円 | 8.03 円 |
| gpt-oss-120b＠DeepInfra（0.037／0.17） | 0.20 円 | 0.49 円 |
| Mistral Small 4＠Mistral（0.15／0.60） | 0.72 円 | 1.78 円 |
| DeepSeek-V4.1-Flash-1017＠DeepSeek 混雑時（0.30／1.20） | 1.45 円 | 3.57 円 |
| Qwen4-35B-A3B＠Qwen Cloud（0.06／0.36） | 0.39 円 | 0.96 円 |
| **参照 gpt-6.2-sol＠OpenAI（2.00／10.00）** | 11.25 円 | 27.96 円 |

P1 の手順の実際のトークン数による見積りは [P1 の証跡](../../evidence/P1-ai.md) の「原価の見積り」（P1-D13-1）。

### 6.2 自前の配信と推論サービス（常時 1 台、月 730 時間、冗長化なし）[確 価格／見 規模]

| 構成 | $/時 | 月額 | 推論サービスの最大の場合と並ぶ月の回数 |
|---|---|---|---|
| Qwen3.8-27B FP8、H100 SXM ×1（RunPod） | 4.39 | $3,205（514,862 円） | 約 86,800 回（DeepInfra 定価比） |
| Gemma-4-31B、H100 SXM ×1 | 4.39 | $3,205 | 約 334,000 回 |
| Mistral Small 4 FP8、H100 SXM ×2 | 8.78 | $6,409 | 約 577,000 回 |
| DeepSeek-V4.1-Flash、H200 ×8 | 42.32 | $30,894 | 約 2,530,000 回 |

試行は推論サービスのトークン課金が圧倒的に安い。自前の配信は費用でなく、版の固定とデータの管理のために選ぶもの（月 10 万回程度まで）[見]。

## 7. トークナイザーと利用量の記録

- 下調べの小さな見本（同じ合成のパン屋の依頼の英日韓の各 1 段落と日本語の値の JSON、tokenizers 0.22.2）[見]：日本語の 1 トークンあたりの文字数 Qwen3.8 1.89、Gemma 4 1.86、DeepSeek 1.45、gpt-oss 1.36、Mistral 1.24。韓国語 Qwen 1.97、Gemma 1.71、gpt-oss 1.67、Mistral 1.60、DeepSeek 1.40。
- **評価の課題の実際の要求（P0・P1 の 234 件）での測定**は [P1 の証跡](../../evidence/P1-ai.md) の P1-D13-2（各モデルの会話の書式で数え、見込みの上限を超えた要求 0 件）。
- 利用量の報告 [確]：OpenRouter の `usage` はモデル自身のトークナイザーで数え、応答の `id` で後から `/generation` から取れる。「ストリームが途中で失敗したときに使用量がないことは、課金されなかった証拠ではない」と明記。vLLM は `--enable-request-id-headers` で `X-Request-Id`、`--reasoning-parser` で推論のトークンを `completion_tokens_details` に数える。DeepSeek は「費用＝トークン数×単価」で、失敗・推論のトークンの扱いは書かれていない。

## 8. 今のアダプター（`apps/web/src/server/ai/provider.ts`）への影響

- **推論（思考）の制御を送っていなかった** → P1 で `AI_REQUEST_EXTRA`（許可した名前だけの JSON。例 `{"chat_template_kwargs":{"enable_thinking":false}}`）を追加（[P1 の証跡](../../evidence/P1-ai.md)）。思考が on のままだと `max_tokens` を消費し、出力として課金され、vLLM に `--reasoning-parser` がないと `<think>` が本文に入って JSON が壊れる。
- `response_format.json_schema` に `strict: true` を付けていない。vLLM はスキーマを強制するが、OpenAI で非 strict のスキーマが強制されるか、`gpt-6.2-sol` が `max_tokens`・`temperature` を受け付けるかは未確認 [未]（`max_completion_tokens` が要る推論モデルがあった）。
- **推論サービスでは版の固定を確かめられない**：本番は `AI_MODEL_REVISION` を必須にしている（T-22）が、推論サービスは HF の SHA も量子化も示さない。推論サービス名・モデル名・量子化の表示を SHA と並べて記録し、SHA は「元の重み」であって「配信中の重み」ではないと扱う。

## 9. 契約・推論サービスにしか答えられない質問（D-05 で確かめる）

1. **失敗の課金**：4xx・5xx、時間切れ、利用者の中止、ストリームの途中の切断は課金されるか（入力だけ・途中までの出力・なし）。
2. **要求の ID による利用量の書き出し**：こちらの要求の ID か推論サービスの応答の ID で、要求ごとの利用量・費用を書き出せるか、いつまで。推論のトークンは別に出るか。
3. **配信の重み**：特定の HF の版と量子化を約束し、変更の前に知らせるか。
4. **データの利用と保持**：学習への利用、保持の期間、記録、委託先、サーバーの地域（日本）、個人情報保護法の越境移転の条件。
5. **スキーマの強制**：`response_format: json_schema` は文法で強制か、ベストエフォートか、使えない JSON Schema の語。
6. **割引の継続**：DeepInfra の現在の割引の期間、DeepSeek の空き時間の価格は契約上のものか。
7. **OpenAI**：ゼロ保持の承認、`gpt-6.2-sol` の日本の地域処理の予定。
8. **ライセンス（法務）**：Gemma の「Prohibited use」の頁が Apache 2.0 の Gemma 4 に及ぶか。「サービスとしてのモデル」の条項のあるモデルで、CMS に組み込んだ生成の機能はそれに当たらないか。
9. **処理量と SLA**：速度の制限、同時の数、稼働率、日本の営業時間の混雑の時の容量。

## 10. 出典（2026-12-09 に読んだ）

- Hugging Face Hub API とモデルのファイル：`https://huggingface.co/api/models/<repo>`・`/commits/main`、`https://huggingface.co/<repo>/resolve/main/{README.md,LICENSE}`。組織の一覧 `https://huggingface.co/api/models?author=<org>&sort=createdAt`（Qwen、openai、meta-llama、meta-models、google、mistralai、deepseek-ai、zai-org、moonshotai、microsoft、LGAI-EXAONE、kakaocorp、llm-jp、tokyotech-llm、sbintuitions、naver-hyperclovax、upstage、skt、pfnet、elyza、cyberagent、nvidia、ibm-granite）。
- ライセンス・文書：https://ai.google.dev/gemma/docs/gemma_4_license（→ https://gemma.ai/resources/apache-2/）、https://arxiv.org/html/2508.10925
- 価格：https://openrouter.ai/api/v1/models と `https://openrouter.ai/api/v1/models/<slug>/endpoints`、https://api.deepinfra.com/models/list、https://www.qwencloud.com/models/qwen4-35b-a3b、https://www.qwencloud.com/models/qwen3.8-27b、https://docs.mistral.ai/models/mistral-small-4-0-26-03、https://mistral.ai/pricing、https://api-docs.deepseek.com/quick_start/pricing、https://developers.openai.com/api/docs/pricing・`/models/gpt-6.2-sol`・`/guides/your-data`・`/guides/data-residency`
- GPU・為替：https://lambda.com/pricing、https://www.runpod.io/pricing、https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml
- 配信のソフト：https://docs.vllm.ai/en/latest/features/structured_outputs.html、https://docs.vllm.ai/en/latest/serving/online_serving/openai_compatible_server/、vLLM の登録 https://raw.githubusercontent.com/vllm-project/vllm/main/vllm/model_executor/models/registry.py（main = `2ef14f90f01ff9db39141c957f6935e6480ea898`）、https://pypi.org/pypi/vllm/json（0.35.0、2026-12-08）、https://pypi.org/pypi/sglang/json（1.0.0、2026-12-01）
- 評価：https://swallow-llm.github.io/leaderboard/index-post.ja.html、https://gorilla.cs.berkeley.edu/leaderboard.html（2026-04-12 更新。候補の版は載っていない）、https://huggingface.co/skt/A.X-K2、https://huggingface.co/upstage/Solar-Open2-250B
- 読んでいない・未確認：SGLang のモデルごとの対応、Google Vertex の価格の頁（OpenRouter の値を引用）、Anthropic・Google のクローズドモデルの公式の価格、オープンモデルの推論サービスのプライバシー・保持の条件、Qwen3.8・Qwen4・Mistral Small 4・DeepSeek-V4.1 自体の日本語・韓国語の評価。
