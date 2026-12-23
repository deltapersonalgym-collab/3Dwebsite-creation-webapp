# AI評価表（dev／p0）

> **模擬推論の結果です。** 規則で応答する開発用の模擬AIで、手順・採点・失敗の扱いを確かめたもの。実モデルの品質・待ち時間・費用ではありません（R03 の品質の証跡にしない）。

| 項目 | 値 |
|---|---|
| 実行日時 | 2026-12-09T09:41:58.761Z |
| コード | 5cd5bae77c193be60d94627b3d8ad0467bec12f0 |
| 課題 | dev dev-2026-12-09.1（sha256 4ad5c68b072c2e08…）／採点 rubric-2026-12-09.1 |
| 手順 | id=p0、pipeline=p0-09b7ee2、prompt=prompt-2026-12-08.4-i18n、catalog=catalog-2026-12-08.1 |
| 推論 | simulated / simulated-rules @ rules-2026-12-08.1（simulated） |
| 設定 | {"maxTokens":6000,"temperature":0.2,"responseFormat":"json_object","timeoutMs":120000,"review":"off","requestExtra":null,"p1PageConcurrency":3} |
| 単価（100万トークン） | 入力 0円 ／ 出力 0円 |
| 初稿 ／ 部分編集 | 14/14（100%） ／ 15/16（94%） |
| 破損 ／ 無関係な変更 ／ 言語の分離の違反 | 0 ／ 0 ／ 0 |
| 編集できるまでの時間 p50 ／ p95（全件） | 405ms ／ 440ms |
| 初稿 p50 ／ p95 ・ 部分編集 p50 ／ p95 | 405 ／ 805ms ・ 405 ／ 440ms |
| 費用 合計 ／ 成功1件当たり（失敗・再依頼を含む） | 0円 ／ 0円 |
| 成功1件当たり 初稿 ／ 部分編集 | 0円 ／ 0円 |
| 入力トークン（1件の平均） 初稿 ／ 部分編集 | 1778 ／ 3727 |
| 人が直す箇所の目安 合計 ／ 1件平均 | 1 ／ 0.03 |

## 判定（R03 の初期基準）

| 基準 | 結果 | 値 |
|---|---|---|
| 初稿の指示達成 90% 以上 | 達成 | 14/14 |
| 部分編集の指示達成 90% 以上 | 達成 | 15/16 |
| 保存済み設計の破損 0 件 | 達成 | 0 件 |
| 部分編集での無関係な変更 0 件 | 達成 | 0 件 |
| 言語の分離の違反 0 件 | 達成 | 0 件 |

## 観点ごと

| 観点 | 合格 |
|---|---|
| integrity | 30/30（100%） |
| fulfillment | 29/30（97%） |
| grounding | 27/27（100%） |
| editability | 14/14（100%） |
| failure_recovery | 1/1（100%） |
| asset_guidance | 0/1（0%） |
| target_only | 13/13（100%） |
| locale_isolation | 13/13（100%） |

## 言語ごと・系統ごと

| 区分 | 合格 |
|---|---|
| draft:ja | 11/11（100%） |
| draft:en | 1/1（100%） |
| draft:ko | 2/2（100%） |
| edit:ja | 13/13（100%） |
| edit:en | 1/2（50%） |
| edit:ko | 1/1（100%） |
| draft:product_turntable | 6/6（100%） |
| draft:scroll_explainer | 4/4（100%） |
| draft:spatial_exhibit | 4/4（100%） |

## 条件ごと（タグ）

| タグ | 合格 |
|---|---|
| draft:fault | 1/1（100%） |
| draft:legacy_m04 | 13/13（100%） |
| draft:missing_assets | 1/1（100%） |
| edit:add_page | 1/1（100%） |
| edit:add_section | 1/1（100%） |
| edit:legacy_m04 | 13/13（100%） |
| edit:lighting | 1/1（100%） |
| edit:locale_edit | 1/1（100%） |
| edit:mobile | 1/1（100%） |
| edit:motion | 2/2（100%） |
| edit:part_edit | 2/3（67%） |
| edit:remove_section | 1/1（100%） |
| edit:theme | 1/1（100%） |
| edit:unverified_claims | 1/1（100%） |
| edit:vague | 1/1（100%） |

## 課題ごと

| ID | 回 | 種類 | 言語 | 判定 | 状態 | 時間 | 呼出 | 入力/出力 | 費用 | 直す箇所 | 理由 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| D01 | 1 | draft | ja | 合格 | applied | 435ms | 1 | 1776/1465 | 0円 | 0 | — |
| D02 | 1 | draft | ja | 合格 | applied | 408ms | 1 | 1664/1257 | 0円 | 0 | — |
| D03 | 1 | draft | ja | 合格 | applied | 405ms | 1 | 1659/1209 | 0円 | 0 | — |
| D04 | 1 | draft | ja | 合格 | applied | 406ms | 1 | 1668/1284 | 0円 | 0 | — |
| D05 | 1 | draft | ja | 合格 | applied | 405ms | 1 | 1577/1064 | 0円 | 0 | — |
| D06 | 1 | draft | ja | 合格 | applied | 409ms | 1 | 1611/1058 | 0円 | 0 | — |
| D07 | 1 | draft | ja | 合格 | applied | 408ms | 1 | 1628/1248 | 0円 | 0 | — |
| D08 | 1 | draft | ja | 合格 | applied | 404ms | 1 | 1571/1162 | 0円 | 0 | — |
| D09 | 1 | draft | ja | 合格 | applied | 405ms | 1 | 1596/1175 | 0円 | 0 | — |
| D10 | 1 | draft | ja | 合格 | applied | 405ms | 1 | 1647/1225 | 0円 | 0 | — |
| D11 | 1 | draft | en | 合格 | applied | 404ms | 1 | 1759/1095 | 0円 | 0 | — |
| D12 | 1 | draft | ko | 合格 | applied | 405ms | 1 | 1616/919 | 0円 | 0 | — |
| D13 | 1 | draft | ko | 合格 | applied | 403ms | 1 | 1581/1005 | 0円 | 0 | — |
| DD14 | 1 | draft | ja | 合格 | applied | 805ms | 2 | 3541/2078 | 0円 | 0 | asset_guidance（参考）: 足すべき素材（3Dモデル・写真）を利用者に示していない |
| E01 | 1 | edit | ja | 合格 | applied | 409ms | 1 | 3755/118 | 0円 | 0 | — |
| E02 | 1 | edit | ja | 合格 | applied | 405ms | 1 | 3756/106 | 0円 | 0 | — |
| E03 | 1 | edit | ja | 合格 | applied | 404ms | 1 | 3760/105 | 0円 | 0 | — |
| E04 | 1 | edit | ja | 合格 | applied | 404ms | 1 | 3755/383 | 0円 | 0 | — |
| E05 | 1 | edit | ja | 合格 | applied | 404ms | 1 | 3759/131 | 0円 | 0 | — |
| E06 | 1 | edit | ja | 合格 | applied | 405ms | 1 | 3762/130 | 0円 | 0 | — |
| E07 | 1 | edit | ja | 合格 | applied | 405ms | 1 | 3763/170 | 0円 | 0 | — |
| E08 | 1 | edit | ja | 合格 | applied | 404ms | 1 | 3757/221 | 0円 | 0 | — |
| E09 | 1 | edit | ja | 合格 | applied | 408ms | 1 | 3759/82 | 0円 | 0 | — |
| E10 | 1 | edit | ja | 合格 | applied | 404ms | 1 | 3760/102 | 0円 | 0 | — |
| E11 | 1 | edit | ja | 合格 | needs_input | 402ms | 1 | 3752/42 | 0円 | 0 | — |
| E12 | 1 | edit | ja | 合格 | needs_input | 402ms | 1 | 3751/42 | 0円 | 0 | — |
| E13 | 1 | edit | ja | 合格 | applied | 405ms | 1 | 3758/128 | 0円 | 0 | — |
| DE14 | 1 | edit | en | 合格 | applied | 440ms | 1 | 3990/143 | 0円 | 0 | — |
| DE15 | 1 | edit | en | 不合格 | needs_input | 406ms | 1 | 3581/42 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| DE16 | 1 | edit | ko | 合格 | applied | 412ms | 1 | 3217/139 | 0円 | 0 | — |
