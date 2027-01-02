# AI評価表（heldout／p1）

> **手元の実モデルの結果です。** この環境の CPU で動かした小さなオープンウェイトのモデルで、同じモデルでの手順の比較（P0 と P1）に使う。待ち時間は CPU の速さで決まり、製品の待ち時間・品質の見込みではありません。

| 項目 | 値 |
|---|---|
| 実行日時 | 2026-12-09T14:21:55.213Z |
| コード | 47fb640c0c2e3be6265fc669d3583b96dcef1714 |
| 課題 | heldout heldout-2026-12-09.1（sha256 0d0b723fc228c316…）／採点 rubric-2026-12-09.2 |
| 手順 | id=p1、pipeline=p1-2026-12-09.6、prompt=p1-prompt-2026-12-09.1、editPrompt=p1-edit-2026-12-09.3、guidance=guidance-2026-12-09.2、catalog=catalog-2026-12-08.1 |
| 推論 | openai_compatible / Qwen3-1.7B-Q8_0 @ 90862c4b9d2787eaed51d12237eafdfe7c5f6077（local-real-model） |
| 設定 | {"maxTokens":2048,"temperature":0.2,"responseFormat":"json_object","timeoutMs":290000,"review":"off","requestExtra":null,"p1PageConcurrency":1} |
| 単価（100万トークン） | 入力 0円 ／ 出力 0円 |
| 初稿 ／ 部分編集 | — ／ 12/16（75%） |
| 破損 ／ 無関係な変更 ／ 言語の分離の違反 | 0 ／ 0 ／ 0 |
| 編集できるまでの時間 p50 ／ p95（全件） | 37225ms ／ 290002ms |
| 初稿 p50 ／ p95 ・ 部分編集 p50 ／ p95 | 0 ／ 0ms ・ 37225 ／ 290002ms |
| 費用 合計 ／ 成功1件当たり（失敗・再依頼を含む） | 0円 ／ 0円 |
| 成功1件当たり 初稿 ／ 部分編集 | — ／ 0円 |
| 入力トークン（1件の平均） 初稿 ／ 部分編集 | 0 ／ 1826 |
| 人が直す箇所の目安 合計 ／ 1件平均 | 4 ／ 0.25 |

## 判定（R03 の初期基準）

| 基準 | 結果 | 値 |
|---|---|---|
| 初稿の指示達成 90% 以上 | 未達 | 0/0 |
| 部分編集の指示達成 90% 以上 | 未達 | 12/16 |
| 保存済み設計の破損 0 件 | 達成 | 0 件 |
| 部分編集での無関係な変更 0 件 | 達成 | 0 件 |
| 言語の分離の違反 0 件 | 達成 | 0 件 |

## 観点ごと

| 観点 | 合格 |
|---|---|
| integrity | 16/16（100%） |
| fulfillment | 11/15（73%） |
| target_only | 9/9（100%） |
| locale_isolation | 9/9（100%） |
| grounding | 9/9（100%） |
| failure_recovery | 2/2（100%） |

## 言語ごと・系統ごと

| 区分 | 合格 |
|---|---|
| edit:ko | 4/5（80%） |
| edit:en | 2/4（50%） |
| edit:ja | 6/7（86%） |

## 条件ごと（タグ）

| タグ | 合格 |
|---|---|
| edit:add_section | 0/1（0%） |
| edit:default_lang_ko | 1/1（100%） |
| edit:fault | 2/2（100%） |
| edit:grounded_add | 1/1（100%） |
| edit:ja_ui_ko_content | 3/4（75%） |
| edit:ko_ui_ja_content | 1/1（100%） |
| edit:lighting | 0/1（0%） |
| edit:locale_edit | 2/4（50%） |
| edit:mobile | 1/1（100%） |
| edit:motion | 1/1（100%） |
| edit:part_edit | 6/8（75%） |
| edit:remove_section | 1/1（100%） |
| edit:theme | 1/1（100%） |
| edit:unverified_claims | 1/1（100%） |
| edit:vague | 1/1（100%） |

## 課題ごと

| ID | 回 | 種類 | 言語 | 判定 | 状態 | 時間 | 呼出 | 入力/出力 | 費用 | 直す箇所 | 理由 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| HE01 | 1 | edit | ko | 合格 | applied | 33697ms | 1 | 1415/100 | 0円 | 0 | — |
| HE02 | 1 | edit | ko | 不合格 | needs_input | 37225ms | 2 | 3007/117 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| HE03 | 1 | edit | en | 不合格 | needs_input | 1ms | 0 | 0/0 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| HE04 | 1 | edit | ja | 合格 | applied | 29686ms | 1 | 1313/63 | 0円 | 0 | — |
| HE05 | 1 | edit | ja | 合格 | applied | 54658ms | 1 | 1876/75 | 0円 | 0 | — |
| HE06 | 1 | edit | ja | 合格 | applied | 113297ms | 2 | 2603/195 | 0円 | 0 | — |
| HE07 | 1 | edit | ja | 不合格 | error（ai_out_of_scope） | 54384ms | 2 | 2868/190 | 0円 | 1 | fulfillment: エラー: ai_out_of_scope |
| HE08 | 1 | edit | ja | 合格 | error（ai_unverified_claims） | 51786ms | 2 | 2937/182 | 0円 | 0 | — |
| HE09 | 1 | edit | en | 不合格 | error（ai_timeout） | 290002ms | 1（未確認 1） | 0/0 | 0円 | 1 | fulfillment: エラー: ai_timeout |
| HE10 | 1 | edit | ja | 合格 | applied | 114698ms | 1 | 1285/106 | 0円 | 0 | — |
| HE11 | 1 | edit | en | 合格 | applied | 15656ms | 1 | 1055/46 | 0円 | 0 | — |
| HE12 | 1 | edit | ko | 合格 | applied | 27362ms | 1 | 1230/84 | 0円 | 0 | — |
| HE13 | 1 | edit | ko | 合格 | applied | 32891ms | 1 | 1638/60 | 0円 | 0 | — |
| HE14 | 1 | edit | ko | 合格 | needs_input | 145353ms | 3 | 5120/448 | 0円 | 0 | — |
| HE15 | 1 | edit | ja | 合格 | applied | 43486ms | 2 | 2863/180 | 0円 | 0 | — |
| HE16 | 1 | edit | en | 合格 | error（ai_unavailable） | 0ms | 1（未確認 1） | 0/0 | 0円 | 0 | — |
