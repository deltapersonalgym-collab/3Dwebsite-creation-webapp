# AI評価表（dev／p1）

> **手元の実モデルの結果です。** この環境の CPU で動かした小さなオープンウェイトのモデルで、同じモデルでの手順の比較（P0 と P1）に使う。待ち時間は CPU の速さで決まり、製品の待ち時間・品質の見込みではありません。

| 項目 | 値 |
|---|---|
| 実行日時 | 2026-12-09T13:49:50.377Z |
| コード | 6e8148a1c43f93db0f052b838b48bdf12d734ebc |
| 課題 | dev dev-2026-12-09.1（sha256 15fdfad2383aedda…）／採点 rubric-2026-12-09.2 |
| 手順 | id=p1、pipeline=p1-2026-12-09.6、prompt=p1-prompt-2026-12-09.1、editPrompt=p1-edit-2026-12-09.3、guidance=guidance-2026-12-09.2、catalog=catalog-2026-12-08.1 |
| 推論 | openai_compatible / Qwen3-1.7B-Q8_0 @ 90862c4b9d2787eaed51d12237eafdfe7c5f6077（local-real-model） |
| 設定 | {"maxTokens":2048,"temperature":0.2,"responseFormat":"json_object","timeoutMs":290000,"review":"off","requestExtra":null,"p1PageConcurrency":1} |
| 単価（100万トークン） | 入力 0円 ／ 出力 0円 |
| 初稿 ／ 部分編集 | — ／ 7/16（44%） |
| 破損 ／ 無関係な変更 ／ 言語の分離の違反 | 0 ／ 0 ／ 0 |
| 編集できるまでの時間 p50 ／ p95（全件） | 75688ms ／ 290002ms |
| 初稿 p50 ／ p95 ・ 部分編集 p50 ／ p95 | 0 ／ 0ms ・ 75688 ／ 290002ms |
| 費用 合計 ／ 成功1件当たり（失敗・再依頼を含む） | 0円 ／ 0円 |
| 成功1件当たり 初稿 ／ 部分編集 | — ／ 0円 |
| 入力トークン（1件の平均） 初稿 ／ 部分編集 | 0 ／ 3571 |
| 人が直す箇所の目安 合計 ／ 1件平均 | 9 ／ 0.56 |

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
| fulfillment | 7/16（44%） |
| target_only | 5/5（100%） |
| locale_isolation | 5/5（100%） |
| grounding | 5/5（100%） |

## 言語ごと・系統ごと

| 区分 | 合格 |
|---|---|
| edit:ja | 6/13（46%） |
| edit:en | 1/2（50%） |
| edit:ko | 0/1（0%） |

## 条件ごと（タグ）

| タグ | 合格 |
|---|---|
| edit:add_page | 0/1（0%） |
| edit:add_section | 0/1（0%） |
| edit:legacy_m04 | 6/13（46%） |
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
| E01 | 1 | edit | ja | 不合格 | refused | 128449ms | 3 | 5360/321 | 0円 | 1 | fulfillment: 変更しなかった（refused） |
| E02 | 1 | edit | ja | 不合格 | error（ai_out_of_scope） | 98193ms | 3 | 4739/199 | 0円 | 1 | fulfillment: エラー: ai_out_of_scope |
| E03 | 1 | edit | ja | 不合格 | refused | 98860ms | 3 | 4993/141 | 0円 | 1 | fulfillment: 変更しなかった（refused） |
| E04 | 1 | edit | ja | 不合格 | error（ai_timeout） | 290002ms | 1（未確認 1） | 0/0 | 0円 | 1 | fulfillment: エラー: ai_timeout |
| E05 | 1 | edit | ja | 不合格 | needs_input | 203274ms | 3 | 4723/140 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| E06 | 1 | edit | ja | 合格 | applied | 74911ms | 2 | 2283/104 | 0円 | 0 | — |
| E07 | 1 | edit | ja | 合格 | applied | 70610ms | 2 | 2285/107 | 0円 | 0 | — |
| E08 | 1 | edit | ja | 不合格 | needs_input | 155298ms | 3 | 5511/409 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| E09 | 1 | edit | ja | 合格 | applied | 51354ms | 2 | 1781/59 | 0円 | 0 | — |
| E10 | 1 | edit | ja | 合格 | applied | 75688ms | 2 | 2566/81 | 0円 | 0 | — |
| E11 | 1 | edit | ja | 合格 | error（ai_unverified_claims） | 271691ms | 3 | 5952/1015 | 0円 | 0 | — |
| E12 | 1 | edit | ja | 合格 | needs_input | 206198ms | 3 | 6270/652 | 0円 | 0 | — |
| E13 | 1 | edit | ja | 不合格 | error（ai_out_of_scope） | 64115ms | 2 | 3929/159 | 0円 | 1 | fulfillment: エラー: ai_out_of_scope |
| DE14 | 1 | edit | en | 不合格 | refused | 49513ms | 2 | 2947/164 | 0円 | 1 | fulfillment: 変更しなかった（refused） |
| DE15 | 1 | edit | en | 合格 | applied | 22246ms | 1 | 1240/78 | 0円 | 0 | — |
| DE16 | 1 | edit | ko | 不合格 | needs_input | 32530ms | 2 | 2558/109 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
