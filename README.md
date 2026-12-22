# 近未来のWordPress（仮称）

事業者が日本語で3Dサイトを制作・更新・公開できる商用CMS。製品仕様と工程は [docs/DEVELOPMENT_PLAN.md](docs/DEVELOPMENT_PLAN.md)、完成判定は [docs/RELEASE_ACCEPTANCE.md](docs/RELEASE_ACCEPTANCE.md)、現在地は [docs/DELIVERY_STATUS.md](docs/DELIVERY_STATUS.md) を参照。

## 必要なもの

- Node.js 22.12 以上、pnpm 10（`corepack enable`）
- PostgreSQL 16（`docker compose up -d db` で起動できる）
- E2E 試験: Playwright の Chromium（`pnpm --filter @mirai/web exec playwright install chromium`）

## 新規チェックアウトからの起動

```bash
pnpm setup:local      # 依存導入・apps/web/.env 作成・DB確認・マイグレーション
pnpm dev              # 管理画面と API: http://localhost:3000
pnpm dev:worker       # 非同期ジョブ（生成・公開ビルド等）
```

稼働確認: `curl localhost:3000/api/health` → `{"status":"ok", "checks": {...}}`

使い始め: http://localhost:3000/signup で利用者と組織を作成 → サイトを作成 → 制作スタジオでページ・セクションを編集。
開発環境ではメールを送らず、ワーカーのログに記録する（`MAIL_DRIVER=log`）。招待・パスワード再設定のURLを見るときは `apps/web/.env` を `LOG_LEVEL=debug` にして `pnpm dev:worker` を起動する。

## よく使うコマンド

| コマンド | 内容 |
|---|---|
| `pnpm verify` | CI と同じ検査一式（整形・lint・型・移行差分・単体/結合・ビルド・E2E） |
| `pnpm test` | 単体・結合試験。毎回空のDBを作り、マイグレーションを最初から適用する |
| `pnpm test:e2e` | 本番ビルドを standalone で起動し、デスクトップと幅390pxで操作する |
| `pnpm db:generate --name <変更名>` | `schema.ts` の変更から SQL マイグレーションを生成（生成物をコミットする） |
| `pnpm db:migrate` | マイグレーション適用 |
| `pnpm db:check` | `schema.ts` とコミット済みマイグレーションの一致を検査 |
| `pnpm db:doctor` | データベースの接続・権限・組織の分離・マイグレーションを診断する（読むだけ） |
| `pnpm build && pnpm start` | 本番ビルドと起動（`apps/web/.next/standalone`） |

## 構成

```
packages/site-schema/     サイト設計スキーマ（要素ID・型付き編集操作・逆操作・差分・旧版の移行）
apps/web/                 Next.js（管理画面・API・公開サイト描画）とワーカー
  src/app/                画面とAPIルート（/api/v1、/app/[組織] 管理画面、制作スタジオ）
  src/server/services/    業務処理（アカウント・組織・メンバー・サイトと版・事業情報・素材）。権限と組織分離をここで判定
  src/server/db/tenant.ts 組織単位のトランザクション（PostgreSQL の行単位セキュリティで分離）
  src/site-renderer/      公開ページとプレビュー共通の描画
  src/server/config.ts    環境変数の検証。ステージング・本番で模擬アダプターや例示鍵を拒否
  src/server/db/          スキーマ（Drizzle）・接続・マイグレーション
  src/server/jobs/        PostgreSQL のジョブキューとワーカー（冪等キー・リース・再試行・中止・時間制限）
  src/server/storage/     オブジェクトストレージ（local / S3互換）
  src/worker/main.ts      ワーカーの起動口
  drizzle/                コミット済み SQL マイグレーション
  e2e/                    Playwright 試験
Dockerfile                web / worker / migrate を1つのイメージで提供
infra/fly/                ステージング配備設定（推奨案。採用は製品責任者の判断）
infra/db/                 アプリ用の非特権DBロールの作成SQL（ローカル・Neon）、プールを通す試験
docs/OPERATIONS.md        環境・鍵・配備・切り戻し・バックアップ手順
docs/DATABASE.md          データベース（Neon）の設定・マイグレーションの予行・復元・費用・監視
docs/DECISIONS.md         技術判断の記録
```

## 環境

`APP_ENV` = `development` | `test` | `staging` | `production`。環境ごとに DB・ストレージ・鍵を分ける。ステージングと本番では起動時に設定を検査し、不備（ローカル保存、例示用の鍵、http の公開URL など）があれば起動しない。詳細は [docs/OPERATIONS.md](docs/OPERATIONS.md)。
