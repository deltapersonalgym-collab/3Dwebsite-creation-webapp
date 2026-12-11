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

## v3（`rubric-2026-12-09.3`、P1-A-003 の 2 回目）

採点の規則を v3 に上げた。依頼が求める利用者に見える結果と巻き添えの変更を見る。

- **スマホで先頭に出す**：スマホで見えていて、先頭にあること。ほかの部品の見え方と相対の順序、PC の並びと表示は変えないこと。v2 までは `mobile.order` が負かだけを見ていたので、先頭にしたうえでスマホで隠す結果も合格にしていた。
- **項目を足す**：新しい項目の数を確かめる。既存の項目が残り、中身と相対の順序も変わらないこと。判定 `itemsAdded` と、配列に要素を足すだけを許す印 `[+]` で見る。v2 では、項目を足す依頼（保留の HE06）に配列を丸ごと許していたので、既存の項目の削除や書き換えを数えなかった。

凍結した課題の JSON と v2 の表は変えていない。v3 の判定の追加（HE06）と表の上書きは、採点の規則の側（`rubric-scope.ts` の `ASSERTIONS_V3`・`FIELD_SCOPES_V3`）に置いた。v1 と v2 は `scoreEdit(…, 'v1' | 'v2')` で再計算できる。

- [rescore-v3.md](rescore-v3.md)・[rescore-v3.json](rescore-v3.json)：実行ごとの記録、v1・v2・v3 の点。
  - 記録した版で再計算した結果は、すべての実行で記録と一致した。記録した版は manifest の `rubric` で、manifest がない実行は v1 とした（`run-31725ac-partial` だけは v2 を指定）。
  - v3 で新たに不合格になった結果は 0 件。残した文書には、隠して先頭にする結果も、既存の項目を消す・書き換える結果もなかった。
  - 採点し直した文書：
    - 上の `retained-edit-docs.tar.xz`
    - P1-A-004 の再評価で残した `../a004/{run-6d0cef6,run-6e8148a,run-31725ac-partial,heldout-6e8148a}/docs.tar.xz`
- 前の採点（[rescore.md](rescore.md)・[rescore.json](rescore.json)、v1 → v2）はそのまま残した。
- 文書を残していない実行は、上の記載のとおり採点し直せない。
- 開発用の課題に DE17 を足した（`dev-2026-12-09.2`。特長の最後に項目を足す依頼）。DE17 の結果を残した実行はまだない。

再現（v3）：

```bash
R=retained && mkdir -p $R && tar -xJf docs/evidence/p1/rescore/retained-edit-docs.tar.xz -C $R
for d in run-6d0cef6 run-6e8148a heldout-6e8148a run-31725ac-partial; do
  mkdir -p $R/a004-$d && tar -xJf docs/evidence/p1/a004/$d/docs.tar.xz -C $R/a004-$d
done
cd apps/web && R=../../retained && npx tsx scripts/ai-rescore.ts \
  --run sim-heldout-p0=$R/sim-heldout-p0 --run sim-heldout-p1=$R/sim-heldout-p1 --run sim-heldout-p1r=$R/sim-heldout-p1r \
  --run sim-dev-p0=$R/sim-dev-p0 --run sim-dev-p1=$R/sim-dev-p1 --run sim-dev-p1r=$R/sim-dev-p1r \
  --run local-heldout-p0-5d3ebb5=$R/local-heldout-p0-5d3ebb5 --run local-heldout-p1-1b27d68=$R/local-heldout-p1-1b27d68 \
  --run local-heldout-p1-7865d24=$R/local-heldout-p1-7865d24 --run local-dev-p1-f25390f=$R/local-dev-p1-f25390f \
  --run a004-dev-p1-6d0cef6=$R/a004-run-6d0cef6 --run a004-dev-p1-6e8148a=$R/a004-run-6e8148a \
  --run a004-dev-p1-31725ac-partial=$R/a004-run-31725ac-partial@v2 --run a004-heldout-p1-6e8148a=$R/a004-heldout-6e8148a \
  --out rescore-v3.md --json rescore-v3.json
```

この版の出力では、ディレクトリを `retained/` に置き換えて保存した。
