# 描画の確認と修正：あり・なしの対の比較（docs-sim-dev-p1r）

同じ初稿（確認の前の候補）で、確認なし（AI_RENDER_REVIEW=off）と確認あり（on）を同じ採点で比べる。

| 項目 | 確認なし | 確認あり |
|---|---|---|
| 初稿の指示達成（採点） | 14/14 | 14/14 |
| 表示の欠陥の数（合計） | 0 | 0 |
| 修正の推論の回数（合計） | 0 | 0 |
| 確認の段の時間 p50 ／ p95（ms） | 0 | 2189 ／ 3057 |

| 課題 | 言語 | 系統 | 確認なし | 確認あり | 欠陥（前 → 後） | 見つけた欠陥 | 修正の推論 | 確認の時間（ms） |
|---|---|---|---|---|---|---|---|---|
| D01 | ja | product_turntable | 合格 | 合格 | 0 → 0 | なし | 0 | 3057 |
| D02 | ja | product_turntable | 合格 | 合格 | 0 → 0 | なし | 0 | 2583 |
| D03 | ja | product_turntable | 合格 | 合格 | 0 → 0 | なし | 0 | 2614 |
| D04 | ja | scroll_explainer | 合格 | 合格 | 0 → 0 | なし | 0 | 2189 |
| D05 | ja | scroll_explainer | 合格 | 合格 | 0 → 0 | なし | 0 | 2163 |
| D06 | ja | scroll_explainer | 合格 | 合格 | 0 → 0 | なし | 0 | 2280 |
| D07 | ja | spatial_exhibit | 合格 | 合格 | 0 → 0 | なし | 0 | 1685 |
| D08 | ja | spatial_exhibit | 合格 | 合格 | 0 → 0 | なし | 0 | 1800 |
| D09 | ja | spatial_exhibit | 合格 | 合格 | 0 → 0 | なし | 0 | 1652 |
| D10 | ja | product_turntable | 合格 | 合格 | 0 → 0 | なし | 0 | 2665 |
| D11 | en | product_turntable | 合格 | 合格 | 0 → 0 | なし | 0 | 2564 |
| D12 | ko | scroll_explainer | 合格 | 合格 | 0 → 0 | なし | 0 | 1859 |
| D13 | ko | spatial_exhibit | 合格 | 合格 | 0 → 0 | なし | 0 | 1415 |
| DD14 | ja | product_turntable | 合格 | 合格 | 0 → 0 | なし | 0 | 2575 |
