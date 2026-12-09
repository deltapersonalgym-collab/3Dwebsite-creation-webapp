# 残した結果の採点のし直し（P1-A-003）

採点の規則を `rubric-2026-12-09.1`（v1）から `rubric-2026-12-09.2`（v2、変えてよい値の表 `field-scope-2026-12-09.1`）に上げたため、残した部分編集の結果の文書を両方の版で採点し直した。推論はしていない。

- [rescore.md](rescore.md)・[rescore.json](rescore.json)：実行ごとの結果（記録の点・v1 の再計算・v2）。v1 の再計算はすべての実行で記録と一致した。v2 で新たに不合格になった結果は 0 件（残した結果には、許した部品の中の無関係な値の変更がなかった）。
- `retained-edit-docs.tar.xz`（sha256 `04446c38927780b3511e2d9f5c246e90cc2f8c71c4a282defba43d1f60226c07`）：採点し直した文書（部分編集の課題ごとの `before.json`・`after.json`（変更した結果だけ）・`result.json`、実行の `manifest.json`）。架空の評価の課題と固定のサイトだけ。
- **文書を残していない実行**：手元の実モデルの開発用の部分編集の P0（コード `8afefd9`、[local-dev-edits-p0.md](../runs/local-dev-edits-p0.md)）は `--docs-dir` なしで実行したため、採点し直せない（記録の v1 の点 2/16 のまま。変更した結果は 1 件）。手元の実モデルの保留の P0（`5d3ebb5`）は manifest を残していない（コードは [local-heldout-edits-p0.md](../runs/local-heldout-edits-p0.md) の記録）。
- 初稿の採点は v2 で変えていないので、採点し直していない。

再現：

```bash
mkdir retained && tar -xJf docs/evidence/p1/rescore/retained-edit-docs.tar.xz -C retained
cd apps/web && npx tsx scripts/ai-rescore.ts \
  --run sim-heldout-p0=../../retained/sim-heldout-p0 --run sim-heldout-p1=../../retained/sim-heldout-p1 \
  --run sim-heldout-p1r=../../retained/sim-heldout-p1r --run sim-dev-p0=../../retained/sim-dev-p0 \
  --run sim-dev-p1=../../retained/sim-dev-p1 --run sim-dev-p1r=../../retained/sim-dev-p1r \
  --run local-heldout-p0-5d3ebb5=../../retained/local-heldout-p0-5d3ebb5 \
  --run local-heldout-p1-1b27d68=../../retained/local-heldout-p1-1b27d68 \
  --run local-heldout-p1-7865d24=../../retained/local-heldout-p1-7865d24 \
  --run local-dev-p1-f25390f=../../retained/local-dev-p1-f25390f --out rescore.md --json rescore.json
```
