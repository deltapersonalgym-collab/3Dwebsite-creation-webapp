# AI評価表（heldout／p1）

> **手元の実モデルの結果です。** この環境の CPU で動かした小さなオープンウェイトのモデルで、同じモデルでの手順の比較（P0 と P1）に使う。待ち時間は CPU の速さで決まり、製品の待ち時間・品質の見込みではありません。

| 項目 | 値 |
|---|---|
| 実行日時 | 2026-12-09T06:57:00.288Z |
| コード | 1b27d68c5ed87c7c61b6aaa002acaec54dad49b0 |
| 課題 | heldout heldout-2026-12-09.1（sha256 489b75f61ca335bc…）／採点 rubric-2026-12-09.1 |
| 手順 | id=p1、pipeline=p1-2026-12-09.2、prompt=p1-prompt-2026-12-09.1、editPrompt=p1-edit-2026-12-09.1、guidance=guidance-2026-12-09.2、catalog=catalog-2026-12-08.1 |
| 推論 | openai_compatible / Qwen3-1.7B-Q8_0 @ 90862c4b9d2787eaed51d12237eafdfe7c5f6077（local-real-model） |
| 設定 | {"maxTokens":2048,"temperature":0.2,"responseFormat":"json_object","timeoutMs":290000,"review":"off","pipeline":"p0","p1PageConcurrency":1} |
| 単価（100万トークン） | 入力 0円 ／ 出力 0円 |
| 初稿 ／ 部分編集 | — ／ 7/16（44%） |
| 破損 ／ 無関係な変更 ／ 言語の分離の違反 | 0 ／ 0 ／ 0 |
| 編集できるまでの時間 p50 ／ p95（全件） | 44460ms ／ 113739ms |
| 初稿 p50 ／ p95 ・ 部分編集 p50 ／ p95 | 0 ／ 0ms ・ 44460 ／ 113739ms |
| 費用 合計 ／ 成功1件当たり（失敗・再依頼を含む） | 0円 ／ 0円 |
| 成功1件当たり 初稿 ／ 部分編集 | — ／ 0円 |
| 入力トークン（1件の平均） 初稿 ／ 部分編集 | 0 ／ 1815 |
| 人が直す箇所の目安 合計 ／ 1件平均 | 10 ／ 0.63 |

## 判定（R03 の初期基準）

| 基準 | 結果 | 値 |
|---|---|---|
| 初稿の指示達成 90% 以上 | 未達 | 0/0 |
| 部分編集の指示達成 90% 以上 | 未達 | 7/16 |
| 保存済み設計の破損 0 件 | 達成 | 0 件 |
| 部分編集での無関係な変更 0 件 | 達成 | 0 件 |
| 言語の分離の違反 0 件 | 達成 | 0 件 |

## 観点ごと

| 観点 | 合格 |
|---|---|
| integrity | 16/16（100%） |
| fulfillment | 6/15（40%） |
| target_only | 5/5（100%） |
| locale_isolation | 5/5（100%） |
| grounding | 5/5（100%） |
| failure_recovery | 1/2（50%） |

## 言語ごと・系統ごと

| 区分 | 合格 |
|---|---|
| edit:ko | 1/5（20%） |
| edit:en | 3/4（75%） |
| edit:ja | 3/7（43%） |

## 条件ごと（タグ）

| タグ | 合格 |
|---|---|
| edit:add_section | 1/1（100%） |
| edit:default_lang_ko | 0/1（0%） |
| edit:fault | 1/2（50%） |
| edit:grounded_add | 0/1（0%） |
| edit:ja_ui_ko_content | 1/4（25%） |
| edit:ko_ui_ja_content | 0/1（0%） |
| edit:lighting | 0/1（0%） |
| edit:locale_edit | 0/4（0%） |
| edit:mobile | 1/1（100%） |
| edit:motion | 1/1（100%） |
| edit:part_edit | 2/8（25%） |
| edit:remove_section | 1/1（100%） |
| edit:theme | 1/1（100%） |
| edit:unverified_claims | 1/1（100%） |
| edit:vague | 0/1（0%） |

## 課題ごと

| ID | 回 | 種類 | 言語 | 判定 | 状態 | 時間 | 呼出 | 入力/出力 | 費用 | 直す箇所 | 理由 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| HE01 | 1 | edit | ko | 不合格 | needs_input | 54763ms | 2 | 2662/126 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| HE02 | 1 | edit | ko | 不合格 | refused | 45884ms | 2 | 2651/108 | 0円 | 1 | fulfillment: 変更しなかった（refused） |
| HE03 | 1 | edit | en | 不合格 | refused | 38597ms | 2 | 2538/111 | 0円 | 1 | fulfillment: 変更しなかった（refused） |
| HE04 | 1 | edit | ja | 合格 | applied | 35562ms | 1 | 1153/64 | 0円 | 0 | — |
| HE05 | 1 | edit | ja | 合格 | applied | 44460ms | 1 | 1716/77 | 0円 | 0 | — |
| HE06 | 1 | edit | ja | 不合格 | needs_input | 28143ms | 2 | 1185/72 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| HE07 | 1 | edit | ja | 不合格 | error（ai_invalid_output） | 66846ms | 2 | 2501/147 | 0円 | 1 | fulfillment: エラー: ai_invalid_output |
| HE08 | 1 | edit | ja | 合格 | refused | 44345ms | 2 | 2611/124 | 0円 | 0 | — |
| HE09 | 1 | edit | en | 合格 | applied | 81407ms | 1 | 1403/161 | 0円 | 0 | — |
| HE10 | 1 | edit | ja | 不合格 | needs_input | 71534ms | 2 | 2410/134 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| HE11 | 1 | edit | en | 合格 | applied | 37392ms | 1 | 895/46 | 0円 | 0 | — |
| HE12 | 1 | edit | ko | 不合格 | needs_input | 68272ms | 2 | 2275/109 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| HE13 | 1 | edit | ko | 合格 | applied | 53089ms | 1 | 1478/65 | 0円 | 0 | — |
| HE14 | 1 | edit | ko | 不合格 | error（ai_invalid_output） | 36583ms | 2 | 1019/62 | 0円 | 1 | fulfillment: エラー: ai_invalid_output |
| HE15 | 1 | edit | ja | 不合格 | error（ai_invalid_output） | 113739ms | 2 | 2543/180 | 0円 | 2 | fulfillment: エラー: ai_invalid_output；failure_recovery: 回復しなかった: ai_invalid_output |
| HE16 | 1 | edit | en | 合格 | error（ai_unavailable） | 0ms | 1（未確認 1） | 0/0 | 0円 | 0 | — |
