# 描画の確認と修正：あり・なしの対の比較（docs-sim-heldout-p1r）

同じ初稿（確認の前の候補）で、確認なし（AI_RENDER_REVIEW=off）と確認あり（on）を同じ採点で比べる。

| 項目 | 確認なし | 確認あり |
|---|---|---|
| 初稿の指示達成（採点） | 9/12 | 9/12 |
| 表示の欠陥の数（合計） | 4 | 0 |
| 修正の推論の回数（合計） | 0 | 2 |
| 確認の段の時間 p50 ／ p95（ms） | 0 | 2326 ／ 5527 |

| 課題 | 言語 | 系統 | 確認なし | 確認あり | 欠陥（前 → 後） | 見つけた欠陥 | 修正の推論 | 確認の時間（ms） |
|---|---|---|---|---|---|---|---|---|
| HD01 | ja | product_turntable | 合格 | 合格 | 0 → 0 | なし | 0 | 3420 |
| HD02 | en | product_turntable | 合格 | 合格 | 0 → 0 | なし | 0 | 2398 |
| HD03 | ko | product_turntable | 合格 | 合格 | 0 → 0 | なし | 0 | 2592 |
| HD04 | ja | scroll_explainer | 合格 | 合格 | 4 → 0 | heading_lines/desktop, heading_lines/desktop, heading_lines/mobile, heading_lines/mobile | 2 | 5527 |
| HD05 | en | scroll_explainer | 不合格 | 不合格 | 0 → 0 | なし | 0 | 2056 |
| HD06 | ko | scroll_explainer | 合格 | 合格 | 0 → 0 | なし | 0 | 1838 |
| HD07 | ja | spatial_exhibit | 合格 | 合格 | 0 → 0 | なし | 0 | 1696 |
| HD08 | en | spatial_exhibit | 合格 | 合格 | 0 → 0 | なし | 0 | 1254 |
| HD09 | ko | spatial_exhibit | 不合格 | 不合格 | 0 → 0 | なし | 0 | 2326 |
| HD10 | ja | product_turntable | 不合格 | 不合格 | 0 → 0 | なし | 0 | 2730 |
| HD11 | en | scroll_explainer | （確認の前に失敗：error） | | | | | |
| HD12 | ja | — | 合格 | 合格 | 0 → 0 | なし | 0 | 2802 |
| HD13 | ja | spatial_exhibit | 合格 | 合格 | 0 → 0 | なし | 0 | 1727 |
| HD14 | ja | product_turntable | （確認の前に失敗：error） | | | | | |
