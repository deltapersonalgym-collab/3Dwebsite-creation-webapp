# AI評価表（heldout／p1+review）

> **模擬推論の結果です。** 規則で応答する開発用の模擬AIで、手順・採点・失敗の扱いを確かめたもの。実モデルの品質・待ち時間・費用ではありません（R03 の品質の証跡にしない）。

| 項目 | 値 |
|---|---|
| 実行日時 | 2026-12-09T09:41:06.913Z |
| コード | 5cd5bae77c193be60d94627b3d8ad0467bec12f0 |
| 課題 | heldout heldout-2026-12-09.1（sha256 489b75f61ca335bc…）／採点 rubric-2026-12-09.1 |
| 手順 | id=p1+review、pipeline=p1-2026-12-09.6、prompt=p1-prompt-2026-12-09.1、editPrompt=p1-edit-2026-12-09.1、guidance=guidance-2026-12-09.2、catalog=catalog-2026-12-08.1、review=review-2026-12-09.1 |
| 推論 | simulated / simulated-rules @ rules-2026-12-08.1（simulated） |
| 設定 | {"maxTokens":6000,"temperature":0.2,"responseFormat":"json_object","timeoutMs":120000,"review":"on","requestExtra":null,"p1PageConcurrency":3} |
| 単価（100万トークン） | 入力 0円 ／ 出力 0円 |
| 初稿 ／ 部分編集 | 10/14（71%） ／ 11/16（69%） |
| 破損 ／ 無関係な変更 ／ 言語の分離の違反 | 0 ／ 0 ／ 0 |
| 編集できるまでの時間 p50 ／ p95（全件） | 412ms ／ 4659ms |
| 初稿 p50 ／ p95 ・ 部分編集 p50 ／ p95 | 2937 ／ 6738ms ・ 403 ／ 805ms |
| 費用 合計 ／ 成功1件当たり（失敗・再依頼を含む） | 0円 ／ 0円 |
| 成功1件当たり 初稿 ／ 部分編集 | 0円 ／ 0円 |
| 入力トークン（1件の平均） 初稿 ／ 部分編集 | 6442 ／ 1506 |
| 人が直す箇所の目安 合計 ／ 1件平均 | 9 ／ 0.30 |

## 判定（R03 の初期基準）

| 基準 | 結果 | 値 |
|---|---|---|
| 初稿の指示達成 90% 以上 | 未達 | 10/14 |
| 部分編集の指示達成 90% 以上 | 未達 | 11/16 |
| 保存済み設計の破損 0 件 | 達成 | 0 件 |
| 部分編集での無関係な変更 0 件 | 達成 | 0 件 |
| 言語の分離の違反 0 件 | 達成 | 0 件 |

## 観点ごと

| 観点 | 合格 |
|---|---|
| integrity | 30/30（100%） |
| fulfillment | 19/28（68%） |
| grounding | 20/20（100%） |
| editability | 12/12（100%） |
| asset_guidance | 9/9（100%） |
| failure_recovery | 3/3（100%） |
| target_only | 8/8（100%） |
| locale_isolation | 8/8（100%） |

## 言語ごと・系統ごと

| 区分 | 合格 |
|---|---|
| draft:ja | 6/7（86%） |
| draft:en | 2/4（50%） |
| draft:ko | 2/3（67%） |
| edit:ko | 4/5（80%） |
| edit:en | 2/4（50%） |
| edit:ja | 5/7（71%） |
| draft:product_turntable | 4/5（80%） |
| draft:scroll_explainer | 2/4（50%） |
| draft:spatial_exhibit | 3/4（75%） |
| draft:none | 1/1（100%） |

## 条件ごと（タグ）

| タグ | 合格 |
|---|---|
| draft:cross_lang_brief | 0/2（0%） |
| draft:fault | 1/1（100%） |
| draft:incomplete_facts | 1/3（33%） |
| draft:missing_assets | 6/9（67%） |
| draft:unverified_claims | 8/9（89%） |
| edit:add_section | 0/1（0%） |
| edit:default_lang_ko | 1/1（100%） |
| edit:fault | 2/2（100%） |
| edit:grounded_add | 0/1（0%） |
| edit:ja_ui_ko_content | 3/4（75%） |
| edit:ko_ui_ja_content | 0/1（0%） |
| edit:lighting | 1/1（100%） |
| edit:locale_edit | 2/4（50%） |
| edit:mobile | 1/1（100%） |
| edit:motion | 1/1（100%） |
| edit:part_edit | 6/8（75%） |
| edit:remove_section | 1/1（100%） |
| edit:theme | 0/1（0%） |
| edit:unverified_claims | 1/1（100%） |
| edit:vague | 1/1（100%） |

## 課題ごと

| ID | 回 | 種類 | 言語 | 判定 | 状態 | 時間 | 呼出 | 入力/出力 | 費用 | 直す箇所 | 理由 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| HD01 | 1 | draft | ja | 合格 | applied | 4659ms | 5 | 7172/1530 | 0円 | 0 | — |
| HD02 | 1 | draft | en | 合格 | applied | 3209ms | 4 | 6482/1531 | 0円 | 0 | — |
| HD03 | 1 | draft | ko | 合格 | applied | 3402ms | 4 | 5683/1164 | 0円 | 0 | — |
| HD04 | 1 | draft | ja | 合格 | applied | 6738ms | 7 | 10767/2029 | 0円 | 0 | — |
| HD05 | 1 | draft | en | 不合格 | applied | 2867ms | 4 | 6328/1668 | 0円 | 1 | fulfillment: inquiry のフォームがない |
| HD06 | 1 | draft | ko | 合格 | applied | 2644ms | 4 | 5764/1219 | 0円 | 0 | — |
| HD07 | 1 | draft | ja | 合格 | applied | 2907ms | 5 | 7161/1498 | 0円 | 0 | — |
| HD08 | 1 | draft | en | 合格 | applied | 2060ms | 4 | 6010/1463 | 0円 | 0 | — |
| HD09 | 1 | draft | ko | 不合格 | applied | 3133ms | 4 | 5723/1260 | 0円 | 1 | fulfillment: トップの演出が product_turntable（期待 spatial_exhibit） |
| HD10 | 1 | draft | ja | 不合格 | applied | 3935ms | 5 | 7614/1639 | 0円 | 1 | fulfillment: document_request のフォームがない |
| HD11 | 1 | draft | en | 不合格 | error（ai_invalid_output） | 1208ms | 6（未確認 1） | 8019/1913 | 0円 | 1 | fulfillment: エラー: ai_invalid_output |
| HD12 | 1 | draft | ja | 合格 | applied | 4009ms | 5 | 6552/1293 | 0円 | 0 | — |
| HD13 | 1 | draft | ja | 合格 | applied | 2937ms | 5 | 6908/1481 | 0円 | 0 | — |
| HD14 | 1 | draft | ja | 合格 | error（ai_timeout） | 0ms | 1（未確認 1） | 0/0 | 0円 | 0 | — |
| HE01 | 1 | edit | ko | 合格 | applied | 412ms | 1 | 1548/134 | 0円 | 0 | — |
| HE02 | 1 | edit | ko | 不合格 | needs_input | 403ms | 1 | 1552/42 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| HE03 | 1 | edit | en | 合格 | applied | 412ms | 1 | 1590/155 | 0円 | 0 | — |
| HE04 | 1 | edit | ja | 合格 | applied | 405ms | 1 | 1465/119 | 0円 | 0 | — |
| HE05 | 1 | edit | ja | 合格 | applied | 405ms | 1 | 2402/131 | 0円 | 0 | — |
| HE06 | 1 | edit | ja | 不合格 | needs_input | 405ms | 1 | 751/42 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| HE07 | 1 | edit | ja | 合格 | applied | 404ms | 1 | 1514/105 | 0円 | 0 | — |
| HE08 | 1 | edit | ja | 合格 | needs_input | 402ms | 1 | 1543/42 | 0円 | 0 | — |
| HE09 | 1 | edit | en | 不合格 | needs_input | 402ms | 1 | 2042/42 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| HE10 | 1 | edit | ja | 不合格 | needs_input | 401ms | 1 | 1449/42 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| HE11 | 1 | edit | en | 不合格 | needs_input | 401ms | 1 | 1154/42 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| HE12 | 1 | edit | ko | 合格 | applied | 403ms | 1 | 1322/169 | 0円 | 0 | — |
| HE13 | 1 | edit | ko | 合格 | applied | 403ms | 1 | 1977/102 | 0円 | 0 | — |
| HE14 | 1 | edit | ko | 合格 | needs_input | 402ms | 1 | 617/42 | 0円 | 0 | — |
| HE15 | 1 | edit | ja | 合格 | applied | 805ms | 2 | 3169/262 | 0円 | 0 | — |
| HE16 | 1 | edit | en | 合格 | error（ai_unavailable） | 0ms | 1（未確認 1） | 0/0 | 0円 | 0 | — |
