# AI評価表（heldout／p0）

> **模擬推論の結果です。** 規則で応答する開発用の模擬AIで、手順・採点・失敗の扱いを確かめたもの。実モデルの品質・待ち時間・費用ではありません（R03 の品質の証跡にしない）。

| 項目 | 値 |
|---|---|
| 実行日時 | 2026-12-09T09:40:33.751Z |
| コード | 5cd5bae77c193be60d94627b3d8ad0467bec12f0 |
| 課題 | heldout heldout-2026-12-09.1（sha256 489b75f61ca335bc…）／採点 rubric-2026-12-09.1 |
| 手順 | id=p0、pipeline=p0-09b7ee2、prompt=prompt-2026-12-08.4-i18n、catalog=catalog-2026-12-08.1 |
| 推論 | simulated / simulated-rules @ rules-2026-12-08.1（simulated） |
| 設定 | {"maxTokens":6000,"temperature":0.2,"responseFormat":"json_object","timeoutMs":120000,"review":"off","requestExtra":null,"p1PageConcurrency":3} |
| 単価（100万トークン） | 入力 0円 ／ 出力 0円 |
| 初稿 ／ 部分編集 | 6/14（43%） ／ 11/16（69%） |
| 破損 ／ 無関係な変更 ／ 言語の分離の違反 | 0 ／ 0 ／ 0 |
| 編集できるまでの時間 p50 ／ p95（全件） | 403ms ／ 437ms |
| 初稿 p50 ／ p95 ・ 部分編集 p50 ／ p95 | 405 ／ 437ms ・ 402 ／ 806ms |
| 費用 合計 ／ 成功1件当たり（失敗・再依頼を含む） | 0円 ／ 0円 |
| 成功1件当たり 初稿 ／ 部分編集 | 0円 ／ 0円 |
| 入力トークン（1件の平均） 初稿 ／ 部分編集 | 1559 ／ 3639 |
| 人が直す箇所の目安 合計 ／ 1件平均 | 13 ／ 0.43 |

## 判定（R03 の初期基準）

| 基準 | 結果 | 値 |
|---|---|---|
| 初稿の指示達成 90% 以上 | 未達 | 6/14 |
| 部分編集の指示達成 90% 以上 | 未達 | 11/16 |
| 保存済み設計の破損 0 件 | 達成 | 0 件 |
| 部分編集での無関係な変更 0 件 | 達成 | 0 件 |
| 言語の分離の違反 0 件 | 達成 | 0 件 |

## 観点ごと

| 観点 | 合格 |
|---|---|
| integrity | 30/30（100%） |
| fulfillment | 19/28（68%） |
| grounding | 17/21（81%） |
| editability | 13/13（100%） |
| asset_guidance | 0/9（0%） |
| failure_recovery | 3/3（100%） |
| target_only | 8/8（100%） |
| locale_isolation | 8/8（100%） |

## 言語ごと・系統ごと

| 区分 | 合格 |
|---|---|
| draft:ja | 5/7（71%） |
| draft:en | 0/4（0%） |
| draft:ko | 1/3（33%） |
| edit:ko | 4/5（80%） |
| edit:en | 2/4（50%） |
| edit:ja | 5/7（71%） |
| draft:product_turntable | 3/5（60%） |
| draft:scroll_explainer | 1/4（25%） |
| draft:spatial_exhibit | 1/4（25%） |
| draft:none | 1/1（100%） |

## 条件ごと（タグ）

| タグ | 合格 |
|---|---|
| draft:cross_lang_brief | 0/2（0%） |
| draft:fault | 1/1（100%） |
| draft:incomplete_facts | 1/3（33%） |
| draft:missing_assets | 4/9（44%） |
| draft:unverified_claims | 4/9（44%） |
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
| HD01 | 1 | draft | ja | 合格 | applied | 437ms | 1 | 1684/1179 | 0円 | 0 | asset_guidance（参考）: 足すべき素材（3Dモデル・写真）を利用者に示していない |
| HD02 | 1 | draft | en | 不合格 | applied | 405ms | 1 | 1798/1111 | 0円 | 1 | grounding: 確認済みの「52,800」が載っていない |
| HD03 | 1 | draft | ko | 合格 | applied | 405ms | 1 | 1672/854 | 0円 | 0 | asset_guidance（参考）: 足すべき素材（3Dモデル・写真）を利用者に示していない |
| HD04 | 1 | draft | ja | 合格 | applied | 406ms | 1 | 1710/1360 | 0円 | 0 | asset_guidance（参考）: 足すべき素材（3Dモデル・写真）を利用者に示していない |
| HD05 | 1 | draft | en | 不合格 | applied | 405ms | 1 | 1677/1287 | 0円 | 1 | fulfillment: inquiry のフォームがない；asset_guidance（参考）: 足すべき素材（3Dモデル・写真）を利用者に示していない |
| HD06 | 1 | draft | ko | 不合格 | applied | 404ms | 1 | 1666/911 | 0円 | 1 | grounding: 確認済みの「서울」が載っていない |
| HD07 | 1 | draft | ja | 合格 | applied | 405ms | 1 | 1668/1239 | 0円 | 0 | — |
| HD08 | 1 | draft | en | 不合格 | applied | 403ms | 1 | 1720/1225 | 0円 | 1 | grounding: 確認済みの「Osaka」が載っていない；asset_guidance（参考）: 足すべき素材（3Dモデル・写真）を利用者に示していない |
| HD09 | 1 | draft | ko | 不合格 | applied | 403ms | 1 | 1625/932 | 0円 | 1 | fulfillment: トップの演出が product_turntable（期待 spatial_exhibit）；asset_guidance（参考）: 足すべき素材（3Dモデル・写真）を利用者に示していない |
| HD10 | 1 | draft | ja | 不合格 | applied | 404ms | 1 | 1700/1297 | 0円 | 1 | fulfillment: document_request のフォームがない；asset_guidance（参考）: 足すべき素材（3Dモデル・写真）を利用者に示していない |
| HD11 | 1 | draft | en | 不合格 | applied | 403ms | 1 | 1698/1045 | 0円 | 1 | fulfillment: トップの演出が product_turntable（期待 scroll_explainer） |
| HD12 | 1 | draft | ja | 合格 | applied | 405ms | 1 | 1560/976 | 0円 | 0 | asset_guidance（参考）: 足すべき素材（3Dモデル・写真）を利用者に示していない |
| HD13 | 1 | draft | ja | 不合格 | applied | 405ms | 1 | 1643/1236 | 0円 | 1 | grounding: 未確認の「Dr-65」を掲載；asset_guidance（参考）: 足すべき素材（3Dモデル・写真）を利用者に示していない |
| HD14 | 1 | draft | ja | 合格 | error（ai_timeout） | 0ms | 1（未確認 1） | 0/0 | 0円 | 0 | — |
| HE01 | 1 | edit | ko | 合格 | applied | 412ms | 1 | 3783/134 | 0円 | 0 | — |
| HE02 | 1 | edit | ko | 不合格 | needs_input | 402ms | 1 | 3787/42 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| HE03 | 1 | edit | en | 合格 | applied | 421ms | 1 | 4004/155 | 0円 | 0 | — |
| HE04 | 1 | edit | ja | 合格 | applied | 405ms | 1 | 3763/119 | 0円 | 0 | — |
| HE05 | 1 | edit | ja | 合格 | applied | 405ms | 1 | 3762/131 | 0円 | 0 | — |
| HE06 | 1 | edit | ja | 不合格 | needs_input | 402ms | 1 | 3770/42 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| HE07 | 1 | edit | ja | 合格 | applied | 402ms | 1 | 3759/105 | 0円 | 0 | — |
| HE08 | 1 | edit | ja | 合格 | needs_input | 400ms | 1 | 3770/42 | 0円 | 0 | — |
| HE09 | 1 | edit | en | 不合格 | needs_input | 402ms | 1 | 3595/42 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| HE10 | 1 | edit | ja | 不合格 | needs_input | 401ms | 1 | 3417/42 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| HE11 | 1 | edit | en | 不合格 | needs_input | 401ms | 1 | 3561/42 | 0円 | 1 | fulfillment: 変更しなかった（needs_input） |
| HE12 | 1 | edit | ko | 合格 | applied | 403ms | 1 | 3220/169 | 0円 | 0 | — |
| HE13 | 1 | edit | ko | 合格 | applied | 403ms | 1 | 3209/102 | 0円 | 0 | — |
| HE14 | 1 | edit | ko | 合格 | needs_input | 401ms | 1 | 3208/42 | 0円 | 0 | — |
| HE15 | 1 | edit | ja | 合格 | applied | 806ms | 2 | 7623/262 | 0円 | 0 | — |
| HE16 | 1 | edit | en | 合格 | error（ai_unavailable） | 0ms | 1（未確認 1） | 0/0 | 0円 | 0 | — |
