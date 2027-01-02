# 監査の受け渡し

## 現在の手順：Antigravity（Gemini 4 Neon）による独立監査（2026-12-22 から）

役割は [CLAUDE.md](../CLAUDE.md) の「役割」：Claude Code が実装・試験・コミット・証跡・指摘の修正、Antigravity の Gemini 4 Neon が独立監査・製品品質のレビュー・修正の確認、製品責任者が優先順位・外部サービス・予算・正式リリースの承認。監査は利用者の Mac にある Antigravity の公式のコマンド版（`agy`）で動かす。画面操作は使わない。

**独立性の限界**：監査の資料を選んで渡し、監査を起動するのは、監査を受ける側の Claude Code。依頼文にそのことを書き、範囲を監査者が自分で広げてよいとする。依頼文・報告の全文を証跡に残し、指摘は実装者の判断で取り下げない。監査者はコードを読むだけで、試験は流さない（流した試験は実装者と CI の結果として区別する）。

1. **対象を固定する**：Claude Code が台帳（[DELIVERY_STATUS.md](DELIVERY_STATUS.md)）にブランチ・比較元・対象 SHA（最後のコードと、文書だけの先頭を分ける）・CI・証跡・再現手順を書いて push する。
2. **承認と空き容量**：監査を始めることと、写しを Google に送ることの承認を利用者から得る。Mac の空き容量と、voxigon の clone に未保存の変更がないことを確かめる。利用者の clone は、取り出し・マージをしない。
3. **資料を作る**：Mac の監査用のフォルダー（`~/dev/voxigon-audit` と、記録用の `~/dev/voxigon-audit-run`）に、対象のコミットの写し・差分・依頼文を置き、チェックサムを取る。次のものは入れない：
   - 凍結した判定の集合に触れるもの：`apps/web/src/server/ai/eval/*heldout-2*`、`rubric-scope.ts` の 69 行目から後、証跡の中で判定の集合の課題の ID（`H2D…`・`H2E…`）がある行
   - 指示として読まれるファイル（`CLAUDE.md`・`AGENTS.md`・`.claude/`）、画像・動画・JSON Lines
   - 秘密の値・顧客のデータ（公開リポジトリにはないが、入れる前に確かめる）
4. **起動する**：モデルは `gemini-4-neon-xhigh`（Neon で選べる最大のエフォート。`max` はない）。計画モード（`--mode plan`）と制限付きの環境（`--sandbox`）で、読むだけにする。確認を省く設定（`--dangerously-skip-permissions`）や許可の規則の追加は使わない。

   ```bash
   cd ~/dev/voxigon-audit && caffeinate -i agy --model gemini-4-neon-xhigh --mode plan --sandbox --output-format stream-json --print "<依頼>" < /dev/null > ~/dev/voxigon-audit-run/stream.jsonl
   ```

   依頼には [CLAUDE.md](../CLAUDE.md) の「監査者に渡す文」、対象の SHA、守ること（読むだけ・フォルダーの外を読まない・判定の集合を探さない）を入れる。使う道具は一覧・検索・閲覧だけと書く（コマンドの実行は計画モードで止まる）。
5. **持ち帰る**：`jq -r 'select(.event=="result")|.result.response'` で報告を取り出し、チェックサムを照合して `docs/evidence/` に全文を残す。資料が監査の間に変わっていないことも確かめる。
6. **片付ける（毎回）**：監査用の 2 つのフォルダーと、この監査の会話・作業記録だけを消す（`agy conversations clean --yes <この監査の ID>` と `~/.gemini/antigravity-cli/brain/<同じ ID>`）。利用者の会話・clone・Antigravity の本体や更新には触れない。片付けの後の空き容量を利用者に伝える。
7. **直して再監査へ**：Claude Code が指摘を再現・修正・再検証し、新しいコミットと証跡を積んで、1 から繰り返す。台帳には監査者が出した判定だけを記録する（Claude Code の自己検証は「自己検証済み」と書き、合格とは書かない）。

---

## 履歴：ChatGPT による独立監査（2026-12-08〜2026-12-12）

以下は 2026-12-22 までの手順の記録で、書き換えない（見出しだけを履歴に移した）。P0 と P1 の独立監査 1〜11 回目はこの手順で行った。判定（P0 合格、P1-A-001〜005 合格・終了）は ChatGPT のものとして台帳と証跡に残す。文中の「ChatGPTに渡す文」は、今の CLAUDE.md の「監査者に渡す文」。

役割は [CLAUDE.md](../CLAUDE.md) の「役割」：Claude Code が実装・試験・コミット・証跡・指摘の修正、ChatGPT が独立監査・製品品質のレビュー・修正の確認、製品責任者が優先順位・外部サービス・予算・正式リリースの承認。

1. Claude Code が対象を台帳（[DELIVERY_STATUS.md](DELIVERY_STATUS.md)）に記入する：ブランチ・比較元・対象SHA（最後のコードの SHA と、文書だけの SHA を分ける）・プルリクエスト・CI の実行・証跡（`docs/evidence/`）・再現手順。
2. 利用者が ChatGPT に、[CLAUDE.md](../CLAUDE.md) の「ChatGPTに渡す文」と、台帳の該当行・証跡（P0 は [P0-engineering-integrity.md](evidence/P0-engineering-integrity.md) の「監査の再現手順」）を渡す。
3. ChatGPT の指摘（重大度・再現手順・期待する挙動）を利用者が Claude Code に渡す。Claude Code が再現・修正・再検証し、修正コミット・回帰試験・結果を台帳と証跡に追記する（監査中の対象SHAは書き換えず、新しいコミットで積む）。
4. ChatGPT が修正を確認し、合格／差し戻し／未検証を判定する。台帳には ChatGPT が出した判定だけを記録する（Claude Code の自己検証は「自己検証済み」と書き、合格とは書かない）。

---

## 履歴：Antigravity への監査の受け渡し（2026-12-08 までの手順。利用者の PC の Claude が操作する）

以下は 2026-12-08 までの手順の記録で、書き換えない。M01〜M10・VX はこの手順で Antigravity（指定モデル「gemini4 carbon」）に渡す予定だったが、監査は実施されていない（台帳の記録どおり未監査）。


利用者の PC で動く Claude（Claude デスクトップアプリの画面操作、または手元の Claude Code）が Antigravity を操作し、監査を指定モデルに渡すための手順。クラウドのセッションからは Antigravity を操作できないため、2026-12-08 に利用者の指示でこの方法にした。監査の対象・比較元・対象SHA・証跡は [台帳](DELIVERY_STATUS.md) の「現在の引き継ぎ」にある。

### 役割

| 担当 | すること | しないこと |
|---|---|---|
| 利用者の PC の Claude（受け渡しの操作） | Antigravity を開く、モデルの表示名を確かめて控える、監査の指示文を渡す、進み具合を見る、受け渡しを台帳に記録する | 監査・指摘の修正・合否の判定。自分の確認で監査済みにすること。Antigravity が作業中のブランチの編集 |
| Antigravity（指定モデル「gemini4 carbon」） | 監査、指摘の再現・修正・再検証、結果の台帳への記録（[CLAUDE.md](../CLAUDE.md) の「Antigravityに渡す文」） | — |
| 利用者 | Antigravity へのログイン、Antigravity が求める実行の許可（コマンド・push など）の判断、指定モデルが見つからないときの判断 | — |

### 始める前に（利用者が用意する）

1. Claude デスクトップアプリで画面操作（computer use）を使えるようにする。
2. Antigravity をインストールしてログインする。
3. このリポジトリを PC に clone する（済みならそのまま）。

### 手順

1. 手元の clone で `git fetch origin ccr-46a97f8d-ofrumo` を実行し、`git log -1 origin/ccr-46a97f8d-ofrumo` が台帳の最終の引き継ぎ（`2dc29ca` 以降）と合うことを確かめる。手元に作業中の変更があれば消さずに利用者に知らせる。
2. Antigravity でその clone のフォルダを開き、ブランチ `ccr-46a97f8d-ofrumo` を取り出す。
3. モデルの選択で、表示名が「gemini4 carbon」であることを確かめ、画面の表示名をそのまま控える。見つからないとき、別の名前しかないときは、別のモデルを選ばずに止めて利用者に伝え、台帳の該当の監査を「待機（指定モデルを確認できない）」と記録する。
4. Antigravity のエージェントに、CLAUDE.md の「Antigravityに渡す文（毎回共通）」をそのまま渡す。工程を分けて頼むときは、文の後に「対象は M0x（比較元 `…` → 対象 `…`）」と1行足す（値は台帳の引き継ぎの表）。順番は M01 → M10。並行するときは工程ごとに別の会話にし、修正は工程ごとの作業ブランチ（`audit/m01`〜`audit/m10`）で行うよう頼む。
5. 進み具合を見る。
   - Antigravity が実行の許可を求めたら、内容を利用者に伝えて判断を仰ぐ（利用者が Antigravity の設定で任せている範囲を除く）。
   - Antigravity の質問のうち、台帳・文書から答えられるものは根拠の場所を示して答える。機能を減らす・受け入れ基準を緩める・費用がかかる判断は利用者に回す。
6. 受け渡しを台帳に記録する。「Antigravityのモデル表示名・指摘・修正SHA・判定」の欄に、渡した日時・工程・控えたモデルの表示名を書き、その工程を「監査中」にする。監査の結果（指摘・修正コミット・合格／差し戻し／未検証）は Antigravity が書く。書かれていなければ Antigravity に書くよう頼み、代わりに書かない。
7. 全工程の監査が台帳に記録されたら利用者に知らせる。監査合格版の統合と統合後の試験は Claude Code の担当なので、利用者から Claude Code に「CLAUDE.mdを適用して再開」と頼んでもらう。

### 画面操作の注意

- Antigravity と、手順に要る端末・エディタ以外のアプリは操作しない。ブラウザのログイン情報・鍵・個人情報には触れず、チャット・台帳・コミットに書かない。
- Antigravity のアカウント・課金・共有の設定は変えない。

### 追加実装 VX（voxigon）の監査を頼むとき

M01〜M10 とは別のブランチ `feat/voxigon-visual-editor` にある（比較元 `4f9b602`）。M01〜M10 の監査の対象（`ccr-46a97f8d-ofrumo`）とは混ぜない。

1. 手元の clone で `git fetch origin feat/voxigon-visual-editor` を実行し、`git log -1 origin/feat/voxigon-visual-editor` が [VX の証跡](evidence/VX-voxigon.md) の「試験の結果」の SHA 以降であることを確かめる。M01〜M10 の監査で作業中のフォルダ・ブランチ（`audit/m01`〜`m10`）は動かさない。別のフォルダ（`git worktree add`）で開くとよい。
2. 上の手順 3〜5 と同じ（モデルの表示名「gemini4 carbon」を確かめて控える）。指示文の後に「対象は VX（比較元 `4f9b602` → 対象 `<SHA>`）。docs/evidence/VX-voxigon.md の『監査への引き継ぎ』の再監査の対象を含める」と1行足す。
3. 指摘の修正は `audit/vx` で行う。M01〜M10 の監査の修正と同じ箇所（移行の番号・制作スタジオ・設計スキーマ・公開ビルド・AI・文言）は衝突しやすいので、統合の順番を台帳に書く。
