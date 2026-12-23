# AI評価表（dev／p1）

> **手元の実モデルの結果です。** この環境の CPU で動かした小さなオープンウェイトのモデルで、同じモデルでの手順の比較（P0 と P1）に使う。待ち時間は CPU の速さで決まり、製品の待ち時間・品質の見込みではありません。

| 項目 | 値 |
|---|---|
| 実行日時 | 2026-12-09T07:39:18.632Z |
| コード | f25390fccada14f3b9202966032c2138771e2bac |
| 課題 | dev dev-2026-12-09.1（sha256 4ad5c68b072c2e08…）／採点 rubric-2026-12-09.1 |
| 手順 | id=p1、pipeline=p1-2026-12-09.3、prompt=p1-prompt-2026-12-09.1、editPrompt=p1-edit-2026-12-09.1、guidance=guidance-2026-12-09.2、catalog=catalog-2026-12-08.1 |
| 推論 | openai_compatible / Qwen3-1.7B-Q8_0 @ 90862c4b9d2787eaed51d12237eafdfe7c5f6077（local-real-model） |
| 設定 | {"maxTokens":2048,"temperature":0.2,"responseFormat":"json_object","timeoutMs":290000,"review":"off","requestExtra":null,"p1PageConcurrency":1} |
| 単価（100万トークン） | 入力 0円 ／ 出力 0円 |
| 初稿 ／ 部分編集 | — ／ 4/16（25%） |
| 破損 ／ 無関係な変更 ／ 言語の分離の違反 | 0 ／ 2 ／ 0 |
| 編集できるまでの時間 p50 ／ p95（全件） | 58671ms ／ 166825ms |
| 初稿 p50 ／ p95 ・ 部分編集 p50 ／ p95 | 0 ／ 0ms ・ 58671 ／ 166825ms |
| 費用 合計 ／ 成功1件当たり（失敗・再依頼を含む） | 0円 ／ 0円 |
| 成功1件当たり 初稿 ／ 部分編集 | — ／ 0円 |
| 入力トークン（1件の平均） 初稿 ／ 部分編集 | 0 ／ 2929 |
| 人が直す箇所の目安 合計 ／ 1件平均 | 14 ／ 0.88 |

## 判定（R03 の初期基準）

| 基準 | 結果 | 値 |
|---|---|---|
| 初稿の指示達成 90% 以上 | 未達 | 0/0 |
| 部分編集の指示達成 90% 以上 | 未達 | 4/16 |
| 保存済み設計の破損 0 件 | 達成 | 0 件 |
| 部分編集での無関係な変更 0 件 | 未達 | 2 件 |
| 言語の分離の違反 0 件 | 達成 | 0 件 |

## 観点ごと

| 観点 | 合格 |
|---|---|
| integrity | 16/16（100%） |
| fulfillment | 4/16（25%） |
| target_only | 4/6（67%） |
| locale_isolation | 5/5（100%） |
| grounding | 5/5（100%） |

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
| edit:add_section | 1/1（100%） |
| edit:legacy_m04 | 4/13（31%） |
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
| E01 | 1 | edit | ja | 不合格 | error（ai_invalid_output） | 166825ms | 4 | 5600/471 | 0円 | 1 | fulfillment: エラー: ai_invalid_output |
| E02 | 1 | edit | ja | 不合格 | refused | 79262ms | 4 | 3920/220 | 0円 | 1 | fulfillment: 変更しなかった（refused） |
| E03 | 1 | edit | ja | 不合格 | error（ai_invalid_output） | 22147ms | 2 | 1152/70 | 0円 | 1 | fulfillment: エラー: ai_invalid_output |
| E04 | 1 | edit | ja | 不合格 | applied | 58671ms | 2 | 2104/104 | 0円 | 2 | fulfillment: 追加されたページが 0 件；target_only: 無関係な変更 1 件: 「資料請求」に事例「施工事例」を追加（1番目） |
| E05 | 1 | edit | ja | 不合格 | needs_input | 88847ms | 3 | 4500/142 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| E06 | 1 | edit | ja | 合格 | applied | 78486ms | 3 | 4111/194 | 0円 | 0 | — |
| E07 | 1 | edit | ja | 不合格 | needs_input | 18014ms | 2 | 1138/38 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| E08 | 1 | edit | ja | 合格 | applied | 75992ms | 2 | 2378/193 | 0円 | 0 | — |
| E09 | 1 | edit | ja | 合格 | applied | 40885ms | 2 | 1540/61 | 0円 | 0 | — |
| E10 | 1 | edit | ja | 不合格 | error（ai_invalid_output） | 86290ms | 3 | 4249/168 | 0円 | 1 | fulfillment: エラー: ai_invalid_output |
| E11 | 1 | edit | ja | 合格 | error（ai_invalid_output） | 157295ms | 3 | 4890/563 | 0円 | 0 | — |
| E12 | 1 | edit | ja | 不合格 | applied | 76784ms | 2 | 2490/120 | 0円 | 1 | fulfillment: 確認せずに applied |
| E13 | 1 | edit | ja | 不合格 | applied | 39650ms | 1 | 1713/65 | 0円 | 2 | fulfillment: section:sec_phero00001.props.heading が "リングライト R1"（期待 "R1 のある空間"）；target_only: 無関係な変更 1 件: ページ「R1 のある空間」のタイトルを変更 |
| DE14 | 1 | edit | en | 不合格 | refused | 38207ms | 2 | 2583/114 | 0円 | 1 | fulfillment: 変更しなかった（refused） |
| DE15 | 1 | edit | en | 不合格 | refused | 29772ms | 2 | 2298/101 | 0円 | 1 | fulfillment: 変更しなかった（refused） |
| DE16 | 1 | edit | ko | 不合格 | needs_input | 31602ms | 2 | 2193/111 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
