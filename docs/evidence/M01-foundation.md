# M01 基盤 — 自己検証の証跡（Claude Code）

この記録は実装者による自己検証であり、監査済みではない。独立監査は Antigravity（指定モデル「gemini4 carbon」）が行う。

| 項目 | 値 |
|---|---|
| 工程・対象試験 | M01 基盤／R12 の前提（空の環境での起動・移行・配備・復元手順） |
| 比較元 → 対象SHA | `6a4c748` → `1f1d6e7` |
| ブランチ | `ccr-46a97f8d-ofrumo` |
| 実施日 | 2026-12-07 |
| 環境 | Linux（クラウド実行環境）、Node.js 22.23.5、pnpm 10.28.0、PostgreSQL 16.15、Chromium（Playwright 1.63.0）、Docker 29.9.3 |
| 模擬の有無 | ステージング相当の確認は S3互換の模擬サーバー（moto）と同一ホストの PostgreSQL を使用。実ステージング事業者への配備は未実施（外部入力待ち D-01） |

## 実演と結果

| # | 操作 | 期待値 | 実測値 | 合否 |
|---|---|---|---|---|
| 1 | 新規クローンで `pnpm setup:local`（空DB `mirai_fresh`） | 依存導入・.env 作成・移行が完了 | 移行 30ms で完了 | 合格 |
| 2 | 新規クローンで `pnpm verify` | 整形・lint・型・移行差分・単体/結合・ビルド・E2E がすべて合格 | 単体/結合 25/25、E2E 4/4（デスクトップ・幅390px）、移行差分なし | 合格 |
| 3 | 単体/結合試験の内容 | 設定検査（本番で例示鍵・http・ローカル保存を拒否）、ストレージ（保存・取得・削除・パス外キー拒否）、ジョブ（冪等キー・並行取得で二重取得なし・優先度・リース切れ再取得と旧ワーカーの完了破棄・再試行と上限・即時失敗・時間制限・実行中中止・常駐ループ停止）、移行の再実行が冪等、稼働確認 | すべて合格 | 合格 |
| 4 | `docker build`（APP_VERSION=1f1d6e7） | web/worker/migrate を含むイメージを作成 | 作成成功（※） | 合格 |
| 5 | イメージを `APP_ENV=staging`、S3互換ストレージ、専用DBで起動：migrate → web → worker | `/api/health` が ok、version が対象SHA、ワーカーがジョブを完了 | `{"status":"ok","version":"1f1d6e7","env":"staging",...}`、`system.ping` が succeeded | 合格 |
| 6 | 本番設定に例示鍵・http・ローカル保存を与えて起動 | 起動を拒否し問題点を列挙 | 終了コード1、3件の問題を出力 | 合格 |
| 7 | ステージング相当DBを `pg_dump` → 空DBへ `pg_restore` → migrate | 復元後に移行が冪等、データ保持 | 移行は追加適用なし、ジョブ1件を保持 | 合格 |
| 8 | 実ステージングへの配備（`.github/workflows/deploy-staging.yml`） | 同じ版を配備し稼働確認 | 未実施：事業者と認証が未決定（D-01） | 外部入力待ち |
| 9 | GitHub Actions 上での CI 実行 | `.github/workflows/ci.yml` が合格 | run 47939391296（`718afb2`、コードは `1f1d6e7` と同一）で verify・image とも success | 合格 |
| 10 | `deploy-staging.yml` の構文 | GitHub が読み込める | `718afb2` で YAML 構文エラー（説明文の「: 」）。後続コミットで修正し、CI に actionlint を追加 | 修正済み（M02 の対象SHAに含む） |

※ この実行環境は Docker Hub の取得制限とプロキシがあるため、ベースイメージを `mirror.gcr.io` から取得し、ビルド時のみプロキシ用CA証明書を注入した派生 Dockerfile（リポジトリ外）で検証した。リポジトリの `Dockerfile` 自体の手順は同一。

## 再現手順

```bash
git checkout 1f1d6e7
pnpm setup:local
pnpm verify
docker build -t mirai-cms:1f1d6e7 --build-arg APP_VERSION=1f1d6e7 .
# ステージング相当の起動は docs/OPERATIONS.md 3章
```

## 監査で重点的に見てほしい点

- `apps/web/src/server/jobs/queue.ts` の取得SQL（`FOR UPDATE SKIP LOCKED`、リース切れ再取得、中止要求の除外）と `failJob` のロック確認
- `apps/web/src/server/jobs/worker.ts` の時間制限・中止・ロック喪失時の扱い（ハンドラーが signal を無視した場合も待ちを打ち切る）
- `apps/web/src/server/config.ts` の本番検査の網羅性
- `apps/web/src/server/storage/local.ts` のパス外アクセス防止
