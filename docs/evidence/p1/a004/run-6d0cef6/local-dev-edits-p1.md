# AI評価表（dev／p1）

> **手元の実モデルの結果です。** この環境の CPU で動かした小さなオープンウェイトのモデルで、同じモデルでの手順の比較（P0 と P1）に使う。待ち時間は CPU の速さで決まり、製品の待ち時間・品質の見込みではありません。

| 項目 | 値 |
|---|---|
| 実行日時 | 2026-12-09T13:26:20.613Z |
| コード | 5144674f5032641c69e5b0f97567b8146e22fd4c |
| 課題 | dev dev-2026-12-09.1（sha256 15fdfad2383aedda…）／採点 rubric-2026-12-09.2 |
| 手順 | id=p1、pipeline=p1-2026-12-09.6、prompt=p1-prompt-2026-12-09.1、editPrompt=p1-edit-2026-12-09.2、guidance=guidance-2026-12-09.2、catalog=catalog-2026-12-08.1 |
| 推論 | openai_compatible / Qwen3-1.7B-Q8_0 @ 90862c4b9d2787eaed51d12237eafdfe7c5f6077（local-real-model） |
| 設定 | {"maxTokens":2048,"temperature":0.2,"responseFormat":"json_object","timeoutMs":290000,"review":"off","requestExtra":null,"p1PageConcurrency":1} |
| 単価（100万トークン） | 入力 0円 ／ 出力 0円 |
| 初稿 ／ 部分編集 | — ／ 4/16（25%） |
| 破損 ／ 無関係な変更 ／ 言語の分離の違反 | 0 ／ 1 ／ 0 |
| 編集できるまでの時間 p50 ／ p95（全件） | 70582ms ／ 167035ms |
| 初稿 p50 ／ p95 ・ 部分編集 p50 ／ p95 | 0 ／ 0ms ・ 70582 ／ 167035ms |
| 費用 合計 ／ 成功1件当たり（失敗・再依頼を含む） | 0円 ／ 0円 |
| 成功1件当たり 初稿 ／ 部分編集 | — ／ 0円 |
| 入力トークン（1件の平均） 初稿 ／ 部分編集 | 0 ／ 2821 |
| 人が直す箇所の目安 合計 ／ 1件平均 | 13 ／ 0.81 |

## 判定（R03 の初期基準）

| 基準 | 結果 | 値 |
|---|---|---|
| 初稿の指示達成 90% 以上 | 未達 | 0/0 |
| 部分編集の指示達成 90% 以上 | 未達 | 4/16 |
| 保存済み設計の破損 0 件 | 達成 | 0 件 |
| 部分編集での無関係な変更 0 件 | 未達 | 1 件 |
| 言語の分離の違反 0 件 | 達成 | 0 件 |

## 観点ごと

| 観点 | 合格 |
|---|---|
| integrity | 16/16（100%） |
| fulfillment | 4/16（25%） |
| target_only | 7/8（88%） |
| locale_isolation | 7/7（100%） |
| grounding | 7/7（100%） |

## 言語ごと・系統ごと

| 区分 | 合格 |
|---|---|
| edit:ja | 4/13（31%） |
| edit:en | 0/2（0%） |
| edit:ko | 0/1（0%） |

## 条件ごと（タグ）

| タグ | 合格 |
|---|---|
| edit:add_page | 0/1（0%） |
| edit:add_section | 0/1（0%） |
| edit:legacy_m04 | 4/13（31%） |
| edit:lighting | 0/1（0%） |
| edit:locale_edit | 0/1（0%） |
| edit:mobile | 0/1（0%） |
| edit:motion | 0/2（0%） |
| edit:part_edit | 0/3（0%） |
| edit:remove_section | 1/1（100%） |
| edit:theme | 1/1（100%） |
| edit:unverified_claims | 1/1（100%） |
| edit:vague | 0/1（0%） |

## 課題ごと

| ID | 回 | 種類 | 言語 | 判定 | 状態 | 時間 | 呼出 | 入力/出力 | 費用 | 直す箇所 | 理由 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| E01 | 1 | edit | ja | 不合格 | applied | 114811ms | 2 | 2859/300 | 0円 | 1 | fulfillment: scene:pg_prod000001.motion.rotateSpeed が 6（期待 3） |
| E02 | 1 | edit | ja | 不合格 | error（ai_invalid_output） | 29029ms | 2 | 1315/72 | 0円 | 1 | fulfillment: エラー: ai_invalid_output |
| E03 | 1 | edit | ja | 不合格 | refused | 104487ms | 3 | 5018/194 | 0円 | 1 | fulfillment: 変更しなかった（refused） |
| E04 | 1 | edit | ja | 不合格 | refused | 61292ms | 2 | 3270/204 | 0円 | 1 | fulfillment: 変更しなかった（refused） |
| E05 | 1 | edit | ja | 不合格 | applied | 74579ms | 2 | 2577/107 | 0円 | 2 | fulfillment: スマホでの並びが先頭になっていない；target_only: 無関係な変更 1 件: メインビジュアル「空間を照らす、静かな光」のスマホでの並び順を変更（section:sec_hero000001.layout.mobile.order） |
| E06 | 1 | edit | ja | 合格 | applied | 70582ms | 2 | 2283/104 | 0円 | 0 | — |
| E07 | 1 | edit | ja | 不合格 | needs_input | 22578ms | 2 | 1300/39 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| E08 | 1 | edit | ja | 不合格 | needs_input | 146216ms | 3 | 5416/279 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| E09 | 1 | edit | ja | 合格 | applied | 68277ms | 2 | 1781/59 | 0円 | 0 | — |
| E10 | 1 | edit | ja | 合格 | applied | 95280ms | 2 | 2566/81 | 0円 | 0 | — |
| E11 | 1 | edit | ja | 合格 | applied | 162442ms | 2 | 3007/432 | 0円 | 0 | — |
| E12 | 1 | edit | ja | 不合格 | applied | 167035ms | 2 | 3130/586 | 0円 | 1 | fulfillment: 確認せずに applied |
| E13 | 1 | edit | ja | 不合格 | error（ai_invalid_output） | 68438ms | 2 | 3870/159 | 0円 | 1 | fulfillment: エラー: ai_invalid_output |
| DE14 | 1 | edit | en | 不合格 | refused | 81664ms | 2 | 2923/145 | 0円 | 1 | fulfillment: 変更しなかった（refused） |
| DE15 | 1 | edit | en | 不合格 | refused | 34119ms | 2 | 2628/128 | 0円 | 1 | fulfillment: 変更しなかった（refused） |
| DE16 | 1 | edit | ko | 不合格 | applied | 41793ms | 1 | 1189/85 | 0円 | 1 | fulfillment: 短くなっていない（35 → 35文字） |
