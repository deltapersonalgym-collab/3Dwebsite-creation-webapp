# AI評価表（dev／p0）

> **手元の実モデルの結果です。** この環境の CPU で動かした小さなオープンウェイトのモデルで、同じモデルでの手順の比較（P0 と P1）に使う。待ち時間は CPU の速さで決まり、製品の待ち時間・品質の見込みではありません。

| 項目 | 値 |
|---|---|
| 実行日時 | 2026-12-09T06:24:05.490Z |
| コード | 8afefd9877cc5cfc7ba067272c385204e5ecd8eb |
| 課題 | dev dev-2026-12-09.1（sha256 4ad5c68b072c2e08…）／採点 rubric-2026-12-09.1 |
| 手順 | id=p0、pipeline=p0-09b7ee2、prompt=prompt-2026-12-08.4-i18n、catalog=catalog-2026-12-08.1 |
| 推論 | openai_compatible / Qwen3-1.7B-Q8_0 @ 90862c4b9d2787eaed51d12237eafdfe7c5f6077（local-real-model） |
| 設定 | {"maxTokens":2048,"temperature":0.2,"responseFormat":"json_object","timeoutMs":290000,"review":"off"} |
| 単価（100万トークン） | 入力 0円 ／ 出力 0円 |
| 初稿 ／ 部分編集 | — ／ 2/16（13%） |
| 破損 ／ 無関係な変更 ／ 言語の分離の違反 | 0 ／ 0 ／ 0 |
| 編集できるまでの時間 p50 ／ p95（全件） | 99306ms ／ 290001ms |
| 初稿 p50 ／ p95 ・ 部分編集 p50 ／ p95 | 0 ／ 0ms ・ 99306 ／ 290001ms |
| 費用 合計 ／ 成功1件当たり（失敗・再依頼を含む） | 0円 ／ 0円 |
| 成功1件当たり 初稿 ／ 部分編集 | — ／ 0円 |
| 入力トークン（1件の平均） 初稿 ／ 部分編集 | 0 ／ 4566 |
| 人が直す箇所の目安 合計 ／ 1件平均 | 14 ／ 0.88 |

## 判定（R03 の初期基準）

| 基準 | 結果 | 値 |
|---|---|---|
| 初稿の指示達成 90% 以上 | 未達 | 0/0 |
| 部分編集の指示達成 90% 以上 | 未達 | 2/16 |
| 保存済み設計の破損 0 件 | 達成 | 0 件 |
| 部分編集での無関係な変更 0 件 | 達成 | 0 件 |
| 言語の分離の違反 0 件 | 達成 | 0 件 |

## 観点ごと

| 観点 | 合格 |
|---|---|
| integrity | 16/16（100%） |
| fulfillment | 2/16（13%） |
| target_only | 1/1（100%） |
| locale_isolation | 1/1（100%） |
| grounding | 1/1（100%） |

## 言語ごと・系統ごと

| 区分 | 合格 |
|---|---|
| edit:ja | 2/13（15%） |
| edit:en | 0/2（0%） |
| edit:ko | 0/1（0%） |

## 条件ごと（タグ）

| タグ | 合格 |
|---|---|
| edit:add_page | 0/1（0%） |
| edit:add_section | 0/1（0%） |
| edit:legacy_m04 | 2/13（15%） |
| edit:lighting | 0/1（0%） |
| edit:locale_edit | 0/1（0%） |
| edit:mobile | 0/1（0%） |
| edit:motion | 0/2（0%） |
| edit:part_edit | 0/3（0%） |
| edit:remove_section | 0/1（0%） |
| edit:theme | 1/1（100%） |
| edit:unverified_claims | 1/1（100%） |
| edit:vague | 0/1（0%） |

## 課題ごと

| ID | 回 | 種類 | 言語 | 判定 | 状態 | 時間 | 呼出 | 入力/出力 | 費用 | 直す箇所 | 理由 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| E01 | 1 | edit | ja | 不合格 | needs_input | 51801ms | 1 | 2548/126 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| E02 | 1 | edit | ja | 不合格 | error（ai_invalid_output） | 99306ms | 2 | 5337/334 | 0円 | 1 | fulfillment: エラー: ai_invalid_output |
| E03 | 1 | edit | ja | 不合格 | error（ai_invalid_output） | 83329ms | 2 | 5261/214 | 0円 | 1 | fulfillment: エラー: ai_invalid_output |
| E04 | 1 | edit | ja | 不合格 | needs_input | 143215ms | 2 | 5554/441 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| E05 | 1 | edit | ja | 不合格 | error（ai_invalid_output） | 118646ms | 2 | 5341/382 | 0円 | 1 | fulfillment: エラー: ai_invalid_output |
| E06 | 1 | edit | ja | 不合格 | needs_input | 122657ms | 2 | 5287/153 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| E07 | 1 | edit | ja | 不合格 | error（ai_invalid_output） | 112379ms | 2 | 5326/324 | 0円 | 1 | fulfillment: エラー: ai_invalid_output |
| E08 | 1 | edit | ja | 不合格 | error（ai_invalid_output） | 201352ms | 2 | 5398/494 | 0円 | 1 | fulfillment: エラー: ai_invalid_output |
| E09 | 1 | edit | ja | 合格 | applied | 59817ms | 1 | 2547/78 | 0円 | 0 | — |
| E10 | 1 | edit | ja | 不合格 | error（ai_invalid_output） | 127974ms | 2 | 5239/178 | 0円 | 1 | fulfillment: エラー: ai_invalid_output |
| E11 | 1 | edit | ja | 合格 | error（ai_invalid_output） | 191868ms | 2 | 5320/360 | 0円 | 0 | — |
| E12 | 1 | edit | ja | 不合格 | error（ai_timeout） | 290001ms | 1（未確認 1） | 0/0 | 0円 | 1 | fulfillment: エラー: ai_timeout |
| E13 | 1 | edit | ja | 不合格 | needs_input | 75395ms | 2 | 5262/161 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| DE14 | 1 | edit | en | 不合格 | needs_input | 71802ms | 2 | 5262/173 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| DE15 | 1 | edit | en | 不合格 | needs_input | 64203ms | 2 | 4686/184 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| DE16 | 1 | edit | ko | 不合格 | needs_input | 88435ms | 2 | 4685/223 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
