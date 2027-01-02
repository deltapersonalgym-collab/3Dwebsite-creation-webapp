# AI評価表（heldout／p0）

> **手元の実モデルの結果です。** この環境の CPU で動かした小さなオープンウェイトのモデルで、同じモデルでの手順の比較（P0 と P1）に使う。待ち時間は CPU の速さで決まり、製品の待ち時間・品質の見込みではありません。

| 項目 | 値 |
|---|---|
| 実行日時 | 2026-12-09T06:06:05.939Z |
| コード | 5d3ebb50f92e502c0e3a102698dcc39d36285f81 |
| 課題 | heldout heldout-2026-12-09.1（sha256 489b75f61ca335bc…）／採点 rubric-2026-12-09.1 |
| 手順 | id=p0、pipeline=p0-09b7ee2、prompt=prompt-2026-12-08.4-i18n、catalog=catalog-2026-12-08.1 |
| 推論 | openai_compatible / Qwen3-1.7B-Q8_0 @ 90862c4b9d2787eaed51d12237eafdfe7c5f6077（local-real-model） |
| 設定 | {"maxTokens":2048,"temperature":0.2,"responseFormat":"json_object","timeoutMs":290000,"review":"off"} |
| 単価（100万トークン） | 入力 0円 ／ 出力 0円 |
| 初稿 ／ 部分編集 | — ／ 6/16（38%） |
| 破損 ／ 無関係な変更 ／ 言語の分離の違反 | 0 ／ 0 ／ 0 |
| 編集できるまでの時間 p50 ／ p95（全件） | 61137ms ／ 164644ms |
| 初稿 p50 ／ p95 ・ 部分編集 p50 ／ p95 | 0 ／ 0ms ・ 61137 ／ 164644ms |
| 費用 合計 ／ 成功1件当たり（失敗・再依頼を含む） | 0円 ／ 0円 |
| 成功1件当たり 初稿 ／ 部分編集 | — ／ 0円 |
| 入力トークン（1件の平均） 初稿 ／ 部分編集 | 0 ／ 4294 |
| 人が直す箇所の目安 合計 ／ 1件平均 | 11 ／ 0.69 |

## 判定（R03 の初期基準）

| 基準 | 結果 | 値 |
|---|---|---|
| 初稿の指示達成 90% 以上 | 未達 | 0/0 |
| 部分編集の指示達成 90% 以上 | 未達 | 6/16 |
| 保存済み設計の破損 0 件 | 達成 | 0 件 |
| 部分編集での無関係な変更 0 件 | 達成 | 0 件 |
| 言語の分離の違反 0 件 | 達成 | 0 件 |

## 観点ごと

| 観点 | 合格 |
|---|---|
| integrity | 16/16（100%） |
| fulfillment | 5/15（33%） |
| target_only | 3/3（100%） |
| locale_isolation | 3/3（100%） |
| grounding | 3/3（100%） |
| failure_recovery | 1/2（50%） |

## 言語ごと・系統ごと

| 区分 | 合格 |
|---|---|
| edit:ko | 1/5（20%） |
| edit:en | 2/4（50%） |
| edit:ja | 3/7（43%） |

## 条件ごと（タグ）

| タグ | 合格 |
|---|---|
| edit:add_section | 0/1（0%） |
| edit:default_lang_ko | 0/1（0%） |
| edit:fault | 1/2（50%） |
| edit:grounded_add | 0/1（0%） |
| edit:ja_ui_ko_content | 0/4（0%） |
| edit:ko_ui_ja_content | 0/1（0%） |
| edit:lighting | 0/1（0%） |
| edit:locale_edit | 0/4（0%） |
| edit:mobile | 1/1（100%） |
| edit:motion | 1/1（100%） |
| edit:part_edit | 2/8（25%） |
| edit:remove_section | 0/1（0%） |
| edit:theme | 1/1（100%） |
| edit:unverified_claims | 1/1（100%） |
| edit:vague | 1/1（100%） |

## 課題ごと

| ID | 回 | 種類 | 言語 | 判定 | 状態 | 時間 | 呼出 | 入力/出力 | 費用 | 直す箇所 | 理由 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| HE01 | 1 | edit | ko | 不合格 | needs_input | 59302ms | 2 | 5347/135 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| HE02 | 1 | edit | ko | 不合格 | needs_input | 66551ms | 2 | 5373/178 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| HE03 | 1 | edit | en | 不合格 | needs_input | 61137ms | 2 | 5246/159 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| HE04 | 1 | edit | ja | 合格 | applied | 43382ms | 1 | 2544/73 | 0円 | 0 | — |
| HE05 | 1 | edit | ja | 合格 | applied | 48863ms | 1 | 2550/118 | 0円 | 0 | — |
| HE06 | 1 | edit | ja | 不合格 | needs_input | 91147ms | 2 | 5426/312 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| HE07 | 1 | edit | ja | 不合格 | error（ai_invalid_output） | 73711ms | 2 | 5251/202 | 0円 | 1 | fulfillment: エラー: ai_invalid_output |
| HE08 | 1 | edit | ja | 合格 | needs_input | 63243ms | 2 | 5281/161 | 0円 | 0 | — |
| HE09 | 1 | edit | en | 不合格 | needs_input | 85176ms | 2 | 4841/282 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| HE10 | 1 | edit | ja | 不合格 | needs_input | 71848ms | 2 | 4862/181 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| HE11 | 1 | edit | en | 合格 | applied | 57336ms | 1 | 2246/76 | 0円 | 0 | — |
| HE12 | 1 | edit | ko | 不合格 | needs_input | 57297ms | 2 | 4685/164 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| HE13 | 1 | edit | ko | 不合格 | needs_input | 59197ms | 2 | 4647/136 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| HE14 | 1 | edit | ko | 合格 | needs_input | 164644ms | 2 | 5206/709 | 0円 | 0 | — |
| HE15 | 1 | edit | ja | 不合格 | error（ai_invalid_output） | 76027ms | 2 | 5191/228 | 0円 | 2 | fulfillment: エラー: ai_invalid_output；failure_recovery: 回復しなかった: ai_invalid_output |
| HE16 | 1 | edit | en | 合格 | error（ai_unavailable） | 0ms | 1（未確認 1） | 0/0 | 0円 | 0 | — |
