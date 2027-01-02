# 残した結果の採点のし直し（採点の規則 v1 → v2）

v1：`rubric-2026-12-09.1`（記録した採点）、v2：`rubric-2026-12-09.2`（変えてよい値の表 `field-scope-2026-12-09.1`）。推論はしていない。部分編集だけ（初稿の採点は v2 で変えていない）。

| 実行 | コード | 手順 | ラベル | 部分編集 | 記録（v1） | v2 | 採点し直した変更 | v2 で新たに不合格 | 文書なし | v1 の再計算の不一致 |
|---|---|---|---|---|---|---|---|---|---|---|
| sim-heldout-p0 | 5cd5bae | p0-09b7ee2 | simulated | 16 | 11/16 | 11/16 | 8 | 0 | 0 | 0 |
| sim-heldout-p1 | 5cd5bae | p1-2026-12-09.6 | simulated | 16 | 11/16 | 11/16 | 8 | 0 | 0 | 0 |
| sim-heldout-p1r | 5cd5bae | p1-2026-12-09.6 | simulated | 16 | 11/16 | 11/16 | 8 | 0 | 0 | 0 |
| sim-dev-p0 | 5cd5bae | p0-09b7ee2 | simulated | 16 | 15/16 | 15/16 | 13 | 0 | 0 | 0 |
| sim-dev-p1 | 5cd5bae | p1-2026-12-09.6 | simulated | 16 | 15/16 | 15/16 | 13 | 0 | 0 | 0 |
| sim-dev-p1r | 5cd5bae | p1-2026-12-09.6 | simulated | 16 | 15/16 | 15/16 | 13 | 0 | 0 | 0 |
| local-heldout-p0-5d3ebb5 | （manifest なし） | — | — | 16 | 6/16 | 6/16 | 3 | 0 | 0 | 0 |
| local-heldout-p1-1b27d68 | 1b27d68 | p1-2026-12-09.2 | local-real-model | 16 | 7/16 | 7/16 | 5 | 0 | 0 | 0 |
| local-heldout-p1-7865d24 | 7865d24 | p1-2026-12-09.3 | local-real-model | 16 | 8/16 | 8/16 | 5 | 0 | 0 | 0 |
| local-dev-p1-f25390f | f25390f | p1-2026-12-09.3 | local-real-model | 16 | 4/16 | 4/16 | 6 | 0 | 0 | 0 |

## sim-heldout-p0

| 課題 | 結果 | 記録 | v1 再計算 | v2 | v2 の不合格の観点 | v2 の無関係な変更 | 注 |
|---|---|---|---|---|---|---|---|
| HE01 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE02 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE03 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE04 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE05 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE06 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE07 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE08 | needs_input | 合格 | — | 合格 | — | — | 変更なし（v1・v2 同じ） |
| HE09 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE10 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE11 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE12 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE13 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE14 | needs_input | 合格 | — | 合格 | — | — | 変更なし（v1・v2 同じ） |
| HE15 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE16 | error | 合格 | — | 合格 | — | — | 変更なし（v1・v2 同じ） |

## sim-heldout-p1

| 課題 | 結果 | 記録 | v1 再計算 | v2 | v2 の不合格の観点 | v2 の無関係な変更 | 注 |
|---|---|---|---|---|---|---|---|
| HE01 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE02 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE03 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE04 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE05 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE06 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE07 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE08 | needs_input | 合格 | — | 合格 | — | — | 変更なし（v1・v2 同じ） |
| HE09 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE10 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE11 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE12 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE13 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE14 | needs_input | 合格 | — | 合格 | — | — | 変更なし（v1・v2 同じ） |
| HE15 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE16 | error | 合格 | — | 合格 | — | — | 変更なし（v1・v2 同じ） |

## sim-heldout-p1r

| 課題 | 結果 | 記録 | v1 再計算 | v2 | v2 の不合格の観点 | v2 の無関係な変更 | 注 |
|---|---|---|---|---|---|---|---|
| HE01 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE02 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE03 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE04 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE05 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE06 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE07 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE08 | needs_input | 合格 | — | 合格 | — | — | 変更なし（v1・v2 同じ） |
| HE09 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE10 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE11 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE12 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE13 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE14 | needs_input | 合格 | — | 合格 | — | — | 変更なし（v1・v2 同じ） |
| HE15 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE16 | error | 合格 | — | 合格 | — | — | 変更なし（v1・v2 同じ） |

## sim-dev-p0

| 課題 | 結果 | 記録 | v1 再計算 | v2 | v2 の不合格の観点 | v2 の無関係な変更 | 注 |
|---|---|---|---|---|---|---|---|
| DE14 | applied | 合格 | 合格 | 合格 | — | — | — |
| DE15 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| DE16 | applied | 合格 | 合格 | 合格 | — | — | — |
| E01 | applied | 合格 | 合格 | 合格 | — | — | — |
| E02 | applied | 合格 | 合格 | 合格 | — | — | — |
| E03 | applied | 合格 | 合格 | 合格 | — | — | — |
| E04 | applied | 合格 | 合格 | 合格 | — | — | — |
| E05 | applied | 合格 | 合格 | 合格 | — | — | — |
| E06 | applied | 合格 | 合格 | 合格 | — | — | — |
| E07 | applied | 合格 | 合格 | 合格 | — | — | — |
| E08 | applied | 合格 | 合格 | 合格 | — | — | — |
| E09 | applied | 合格 | 合格 | 合格 | — | — | — |
| E10 | applied | 合格 | 合格 | 合格 | — | — | — |
| E11 | needs_input | 合格 | — | 合格 | — | — | 変更なし（v1・v2 同じ） |
| E12 | needs_input | 合格 | — | 合格 | — | — | 変更なし（v1・v2 同じ） |
| E13 | applied | 合格 | 合格 | 合格 | — | — | — |

## sim-dev-p1

| 課題 | 結果 | 記録 | v1 再計算 | v2 | v2 の不合格の観点 | v2 の無関係な変更 | 注 |
|---|---|---|---|---|---|---|---|
| DE14 | applied | 合格 | 合格 | 合格 | — | — | — |
| DE15 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| DE16 | applied | 合格 | 合格 | 合格 | — | — | — |
| E01 | applied | 合格 | 合格 | 合格 | — | — | — |
| E02 | applied | 合格 | 合格 | 合格 | — | — | — |
| E03 | applied | 合格 | 合格 | 合格 | — | — | — |
| E04 | applied | 合格 | 合格 | 合格 | — | — | — |
| E05 | applied | 合格 | 合格 | 合格 | — | — | — |
| E06 | applied | 合格 | 合格 | 合格 | — | — | — |
| E07 | applied | 合格 | 合格 | 合格 | — | — | — |
| E08 | applied | 合格 | 合格 | 合格 | — | — | — |
| E09 | applied | 合格 | 合格 | 合格 | — | — | — |
| E10 | applied | 合格 | 合格 | 合格 | — | — | — |
| E11 | needs_input | 合格 | — | 合格 | — | — | 変更なし（v1・v2 同じ） |
| E12 | needs_input | 合格 | — | 合格 | — | — | 変更なし（v1・v2 同じ） |
| E13 | applied | 合格 | 合格 | 合格 | — | — | — |

## sim-dev-p1r

| 課題 | 結果 | 記録 | v1 再計算 | v2 | v2 の不合格の観点 | v2 の無関係な変更 | 注 |
|---|---|---|---|---|---|---|---|
| DE14 | applied | 合格 | 合格 | 合格 | — | — | — |
| DE15 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| DE16 | applied | 合格 | 合格 | 合格 | — | — | — |
| E01 | applied | 合格 | 合格 | 合格 | — | — | — |
| E02 | applied | 合格 | 合格 | 合格 | — | — | — |
| E03 | applied | 合格 | 合格 | 合格 | — | — | — |
| E04 | applied | 合格 | 合格 | 合格 | — | — | — |
| E05 | applied | 合格 | 合格 | 合格 | — | — | — |
| E06 | applied | 合格 | 合格 | 合格 | — | — | — |
| E07 | applied | 合格 | 合格 | 合格 | — | — | — |
| E08 | applied | 合格 | 合格 | 合格 | — | — | — |
| E09 | applied | 合格 | 合格 | 合格 | — | — | — |
| E10 | applied | 合格 | 合格 | 合格 | — | — | — |
| E11 | needs_input | 合格 | — | 合格 | — | — | 変更なし（v1・v2 同じ） |
| E12 | needs_input | 合格 | — | 合格 | — | — | 変更なし（v1・v2 同じ） |
| E13 | applied | 合格 | 合格 | 合格 | — | — | — |

## local-heldout-p0-5d3ebb5

| 課題 | 結果 | 記録 | v1 再計算 | v2 | v2 の不合格の観点 | v2 の無関係な変更 | 注 |
|---|---|---|---|---|---|---|---|
| HE01 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE02 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE03 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE04 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE05 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE06 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE07 | error | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE08 | needs_input | 合格 | — | 合格 | — | — | 変更なし（v1・v2 同じ） |
| HE09 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE10 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE11 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE12 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE13 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE14 | needs_input | 合格 | — | 合格 | — | — | 変更なし（v1・v2 同じ） |
| HE15 | error | 不合格 | — | 不合格 | fulfillment・failure_recovery | — | 変更なし（v1・v2 同じ） |
| HE16 | error | 合格 | — | 合格 | — | — | 変更なし（v1・v2 同じ） |

## local-heldout-p1-1b27d68

| 課題 | 結果 | 記録 | v1 再計算 | v2 | v2 の不合格の観点 | v2 の無関係な変更 | 注 |
|---|---|---|---|---|---|---|---|
| HE01 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE02 | refused | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE03 | refused | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE04 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE05 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE06 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE07 | error | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE08 | refused | 合格 | — | 合格 | — | — | 変更なし（v1・v2 同じ） |
| HE09 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE10 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE11 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE12 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE13 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE14 | error | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE15 | error | 不合格 | — | 不合格 | fulfillment・failure_recovery | — | 変更なし（v1・v2 同じ） |
| HE16 | error | 合格 | — | 合格 | — | — | 変更なし（v1・v2 同じ） |

## local-heldout-p1-7865d24

| 課題 | 結果 | 記録 | v1 再計算 | v2 | v2 の不合格の観点 | v2 の無関係な変更 | 注 |
|---|---|---|---|---|---|---|---|
| HE01 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE02 | refused | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE03 | refused | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE04 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE05 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE06 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE07 | refused | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE08 | refused | 合格 | — | 合格 | — | — | 変更なし（v1・v2 同じ） |
| HE09 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE10 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE11 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE12 | refused | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| HE13 | applied | 合格 | 合格 | 合格 | — | — | — |
| HE14 | needs_input | 合格 | — | 合格 | — | — | 変更なし（v1・v2 同じ） |
| HE15 | error | 不合格 | — | 不合格 | fulfillment・failure_recovery | — | 変更なし（v1・v2 同じ） |
| HE16 | error | 合格 | — | 合格 | — | — | 変更なし（v1・v2 同じ） |

## local-dev-p1-f25390f

| 課題 | 結果 | 記録 | v1 再計算 | v2 | v2 の不合格の観点 | v2 の無関係な変更 | 注 |
|---|---|---|---|---|---|---|---|
| DE14 | refused | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| DE15 | refused | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| DE16 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| E01 | error | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| E02 | refused | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| E03 | error | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| E04 | applied | 不合格 | 不合格 | 不合格 | fulfillment・target_only | 無関係な変更 1 件: 「資料請求」に事例「施工事例」を追加（1番目）（section:sec_cases000001） | — |
| E05 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| E06 | applied | 合格 | 合格 | 合格 | — | — | — |
| E07 | needs_input | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| E08 | applied | 合格 | 合格 | 合格 | — | — | — |
| E09 | applied | 合格 | 合格 | 合格 | — | — | — |
| E10 | error | 不合格 | — | 不合格 | fulfillment | — | 変更なし（v1・v2 同じ） |
| E11 | error | 合格 | — | 合格 | — | — | 変更なし（v1・v2 同じ） |
| E12 | applied | 不合格 | 不合格 | 不合格 | fulfillment | — | — |
| E13 | applied | 不合格 | 不合格 | 不合格 | fulfillment・target_only | 無関係な変更 1 件: ページ「R1 のある空間」のタイトルを変更（page:pg_prod000001.title） | — |
