# AI評価表（dev／p1+review）

> **手元の実モデルの結果です。** この環境の CPU で動かした小さなオープンウェイトのモデルで、同じモデルでの手順の比較（P0 と P1）に使う。待ち時間は CPU の速さで決まり、製品の待ち時間・品質の見込みではありません。

| 項目 | 値 |
|---|---|
| 実行日時 | 2026-12-09T08:07:57.520Z |
| コード | 7865d247bb3ab82088eb7b0146003ba1d48a9cc0 |
| 課題 | dev dev-2026-12-09.1（sha256 4ad5c68b072c2e08…）／採点 rubric-2026-12-09.1 |
| 手順 | id=p1+review、pipeline=p1-2026-12-09.3、prompt=p1-prompt-2026-12-09.1、editPrompt=p1-edit-2026-12-09.1、guidance=guidance-2026-12-09.2、catalog=catalog-2026-12-08.1、review=review-2026-12-09.1 |
| 推論 | openai_compatible / Qwen3-1.7B-Q8_0 @ 90862c4b9d2787eaed51d12237eafdfe7c5f6077（local-real-model） |
| 設定 | {"maxTokens":2048,"temperature":0.2,"responseFormat":"json_object","timeoutMs":290000,"review":"on","requestExtra":null,"p1PageConcurrency":1} |
| 単価（100万トークン） | 入力 0円 ／ 出力 0円 |
| 初稿 ／ 部分編集 | 1/3（33%） ／ — |
| 破損 ／ 無関係な変更 ／ 言語の分離の違反 | 0 ／ 0 ／ 0 |
| 編集できるまでの時間 p50 ／ p95（全件） | 414503ms ／ 566949ms |
| 初稿 p50 ／ p95 ・ 部分編集 p50 ／ p95 | 414503 ／ 566949ms ・ 0 ／ 0ms |
| 費用 合計 ／ 成功1件当たり（失敗・再依頼を含む） | 0円 ／ 0円 |
| 成功1件当たり 初稿 ／ 部分編集 | 0円 ／ — |
| 入力トークン（1件の平均） 初稿 ／ 部分編集 | 6875 ／ 0 |
| 人が直す箇所の目安 合計 ／ 1件平均 | 2 ／ 0.67 |

## 判定（R03 の初期基準）

| 基準 | 結果 | 値 |
|---|---|---|
| 初稿の指示達成 90% 以上 | 未達 | 1/3 |
| 部分編集の指示達成 90% 以上 | 未達 | 0/0 |
| 保存済み設計の破損 0 件 | 達成 | 0 件 |
| 部分編集での無関係な変更 0 件 | 達成 | 0 件 |
| 言語の分離の違反 0 件 | 達成 | 0 件 |

## 観点ごと

| 観点 | 合格 |
|---|---|
| integrity | 3/3（100%） |
| fulfillment | 1/3（33%） |
| grounding | 1/1（100%） |
| editability | 1/1（100%） |

## 言語ごと・系統ごと

| 区分 | 合格 |
|---|---|
| draft:ja | 0/1（0%） |
| draft:en | 0/1（0%） |
| draft:ko | 1/1（100%） |
| draft:product_turntable | 0/2（0%） |
| draft:scroll_explainer | 1/1（100%） |

## 条件ごと（タグ）

| タグ | 合格 |
|---|---|
| draft:legacy_m04 | 1/3（33%） |

## 課題ごと

| ID | 回 | 種類 | 言語 | 判定 | 状態 | 時間 | 呼出 | 入力/出力 | 費用 | 直す箇所 | 理由 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| D01 | 1 | draft | ja | 不合格 | error（ai_unverified_claims） | 566949ms | 6 | 9743/2582 | 0円 | 1 | fulfillment: エラー: ai_unverified_claims |
| D11 | 1 | draft | en | 不合格 | error（ai_invalid_output） | 285348ms | 3 | 4360/1274 | 0円 | 1 | fulfillment: エラー: ai_invalid_output |
| D12 | 1 | draft | ko | 合格 | applied | 414503ms | 5 | 6523/1822 | 0円 | 0 | — |
