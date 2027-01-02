# AI評価表（dev／p1）

> **手元の実モデルの結果です。** この環境の CPU で動かした小さなオープンウェイトのモデルで、同じモデルでの手順の比較（P0 と P1）に使う。待ち時間は CPU の速さで決まり、製品の待ち時間・品質の見込みではありません。

> **R03 の判定に使えない課題の集合です**（dev-2026-12-09.2）。開発用の課題（調整に使う。R03 の判定に使わない）

| 項目 | 値 |
|---|---|
| 実行日時 | 2026-12-10T06:00:36.963Z |
| コード | eb22a9a7f1f307245b933ae1afc49528256f88ff |
| 課題 | dev dev-2026-12-09.2（sha256 8e5ea5e63542ef22…）／採点 rubric-2026-12-09.3 |
| 手順 | id=p1、pipeline=p1-2026-12-10.8、prompt=p1-prompt-2026-12-09.1、editPrompt=p1-edit-2026-12-10.6、guidance=guidance-2026-12-09.2、catalog=catalog-2026-12-08.1 |
| 推論 | openai_compatible / Qwen3-1.7B-Q8_0 @ 90862c4b9d2787eaed51d12237eafdfe7c5f6077（local-real-model） |
| 設定 | {"maxTokens":2048,"temperature":0.2,"responseFormat":"json_object","timeoutMs":290000,"review":"off","requestExtra":null,"p1PageConcurrency":1} |
| 単価（100万トークン） | 入力 0円 ／ 出力 0円 |
| 初稿 ／ 部分編集 | — ／ 10/17（59%） |
| 破損 ／ 無関係な変更 ／ 言語の分離の違反 | 0 ／ 0 ／ 0 |
| 編集できるまでの時間 p50 ／ p95（全件） | 83204ms ／ 225038ms |
| 初稿 p50 ／ p95 ・ 部分編集 p50 ／ p95 | 0 ／ 0ms ・ 83204 ／ 225038ms |
| 費用 合計 ／ 成功1件当たり（失敗・再依頼を含む） | 0円 ／ 0円 |
| 成功1件当たり 初稿 ／ 部分編集 | — ／ 0円 |
| 入力トークン（1件の平均） 初稿 ／ 部分編集 | 0 ／ 3399 |
| 人が直す箇所の目安 合計 ／ 1件平均 | 7 ／ 0.41 |

## 判定（R03 の初期基準。参考：この集合は R03 の判定に使えない）

| 基準 | 結果 | 値 |
|---|---|---|
| 初稿の指示達成 90% 以上 | 未達 | 0/0 |
| 部分編集の指示達成 90% 以上 | 未達 | 10/17 |
| 保存済み設計の破損 0 件 | 達成 | 0 件 |
| 部分編集での無関係な変更 0 件 | 達成 | 0 件 |
| 言語の分離の違反 0 件 | 達成 | 0 件 |

## 観点ごと

| 観点 | 合格 |
|---|---|
| integrity | 17/17（100%） |
| fulfillment | 10/17（59%） |
| target_only | 9/9（100%） |
| locale_isolation | 9/9（100%） |
| grounding | 9/9（100%） |

## 言語ごと・系統ごと

| 区分 | 合格 |
|---|---|
| edit:ja | 9/14（64%） |
| edit:en | 1/2（50%） |
| edit:ko | 0/1（0%） |

## 条件ごと（タグ）

| タグ | 合格 |
|---|---|
| edit:add_page | 0/1（0%） |
| edit:add_section | 1/1（100%） |
| edit:append_item | 1/1（100%） |
| edit:grounded_add | 1/1（100%） |
| edit:legacy_m04 | 8/13（62%） |
| edit:lighting | 0/1（0%） |
| edit:locale_edit | 0/1（0%） |
| edit:mobile | 0/1（0%） |
| edit:motion | 0/2（0%） |
| edit:part_edit | 1/3（33%） |
| edit:remove_section | 1/1（100%） |
| edit:theme | 1/1（100%） |
| edit:unverified_claims | 1/1（100%） |
| edit:vague | 1/1（100%） |

## 課題ごと

| ID | 回 | 種類 | 言語 | 判定 | 状態 | 時間 | 呼出 | 入力/出力 | 費用 | 直す箇所 | 理由 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| E01 | 1 | edit | ja | 不合格 | refused | 118289ms | 3 | 5360/277 | 0円 | 1 | fulfillment: 変更しなかった（refused） |
| E02 | 1 | edit | ja | 不合格 | error（ai_out_of_scope） | 102401ms | 3 | 4739/199 | 0円 | 1 | fulfillment: エラー: ai_out_of_scope |
| E03 | 1 | edit | ja | 不合格 | refused | 90818ms | 3 | 4993/134 | 0円 | 1 | fulfillment: 変更しなかった（refused） |
| E04 | 1 | edit | ja | 不合格 | needs_input | 66961ms | 2 | 3269/209 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| E05 | 1 | edit | ja | 不合格 | needs_input | 94838ms | 3 | 4723/140 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| E06 | 1 | edit | ja | 合格 | applied | 59079ms | 2 | 1962/105 | 0円 | 0 | — |
| E07 | 1 | edit | ja | 合格 | applied | 73407ms | 2 | 2285/107 | 0円 | 0 | — |
| E08 | 1 | edit | ja | 合格 | applied | 117595ms | 2 | 2907/242 | 0円 | 0 | — |
| E09 | 1 | edit | ja | 合格 | applied | 57731ms | 2 | 1781/59 | 0円 | 0 | — |
| E10 | 1 | edit | ja | 合格 | applied | 83204ms | 2 | 2566/81 | 0円 | 0 | — |
| E11 | 1 | edit | ja | 合格 | applied | 215768ms | 3 | 5886/832 | 0円 | 0 | — |
| E12 | 1 | edit | ja | 合格 | needs_input | 225038ms | 3 | 6270/703 | 0円 | 0 | — |
| E13 | 1 | edit | ja | 合格 | applied | 31861ms | 1 | 1307/71 | 0円 | 0 | — |
| DE14 | 1 | edit | en | 不合格 | refused | 57442ms | 2 | 2949/168 | 0円 | 1 | fulfillment: 変更しなかった（refused） |
| DE15 | 1 | edit | en | 合格 | applied | 24129ms | 1 | 1240/78 | 0円 | 0 | — |
| DE16 | 1 | edit | ko | 不合格 | needs_input | 36342ms | 2 | 2558/109 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| DE17 | 1 | edit | ja | 合格 | applied | 115590ms | 2 | 2988/224 | 0円 | 0 | — |
