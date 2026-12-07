# 運用手順（環境・鍵・配備・切り戻し・バックアップ）

この文書はリポジトリだけで再現できる手順を扱う。本番の値（鍵・接続文字列・顧客情報）は書かない。M10 で監視・通知・災害復旧演習の手順を追記する。

## 1. 環境の分離

| 環境 | `APP_ENV` | DB | ストレージ | 鍵の置き場所 |
|---|---|---|---|---|
| 開発 | development | ローカル `mirai_dev` | local（`.data/storage`） | `apps/web/.env`（例示値） |
| 自動試験 | test | 試験ごとに一時DBを作成・削除 | local（一時ディレクトリ） | CI の環境変数（例示値） |
| ステージング | staging | ステージング専用DB | S3互換（専用バケット） | 配備先の秘密管理 |
| 本番 | production | 本番専用DB | S3互換（専用バケット） | 配備先の秘密管理 |

ステージングと本番は鍵・DB・バケット・請求設定を共有しない。

## 2. 環境変数

一覧と既定値は `apps/web/.env.example` と `apps/web/src/server/config.ts`。ステージング・本番で必須の値:

| 変数 | 内容 |
|---|---|
| `APP_ENV` | `staging` / `production` |
| `APP_BASE_URL` | 管理画面の公開URL（https 必須） |
| `APP_VERSION` | 配備したコミットSHA（CIが設定。`/api/health` で確認できる） |
| `DATABASE_URL` | PostgreSQL 接続文字列。接続ロールは superuser でも BYPASSRLS でもないこと（下記「DBロール」） |
| `SESSION_SECRET` | 32文字以上の乱数。例: `openssl rand -base64 48` |
| `STORAGE_DRIVER=s3`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_ENDPOINT`, `S3_REGION` | S3互換ストレージ |
| `MAIL_DRIVER=smtp`, `SMTP_URL`, `MAIL_FROM` | 招待・パスワード再設定・メール確認の送信（`log` は送信しない模擬で、ステージング・本番では起動を拒否）。送信事業者は D-03 |
| `CLIENT_IP_HEADER` | 回数制限に使う利用者IPのヘッダー。Fly.io は `fly-client-ip`（`infra/fly/fly.staging.toml` で設定済み）。既定の `x-forwarded-for` は右端の値を使う |

起動時の検査（`src/instrumentation.ts`）に不合格なら、web は終了コード1で停止し、問題点をログに列挙する。

### DBロール（組織間の分離）

組織のデータは PostgreSQL の行単位セキュリティ（RLS、全テナント表で FORCE）で分離する。superuser と BYPASSRLS 属性のロールは RLS を迂回するため、アプリの接続には使わない。

- 作成例（管理ロールで実行）: `infra/db/init-app-role.sql`（ローカル・CIはこのファイルで `mirai` ロールを作る）。マネージドDBでは、事業者の管理ロールで `CREATE ROLE <app> LOGIN NOSUPERUSER NOBYPASSRLS` を作り、DBの所有者にする。
- 検出: `/api/health` の `checks.tenantIsolation` が `error` になり、HTTP 503 を返す（配備の稼働確認で止まる）。`pnpm setup:local` も停止する。
- M01時点の docker compose ボリュームは `mirai` が superuser のため、`docker compose down -v && docker compose up -d --wait db` で作り直す（ローカルの開発データは消える）。

## 3. 配備

イメージは1つで、起動コマンドで役割を切り替える。

| 役割 | コマンド |
|---|---|
| web | `node apps/web/server.js`（既定） |
| worker | `node apps/web/dist/worker.mjs` |
| マイグレーション | `node apps/web/dist/migrate.mjs` |

手順（どの配備先でも同じ順序）:

1. CI に合格したコミットのイメージを `APP_VERSION=<SHA>` でビルドする。
2. マイグレーションを実行する（Fly.io は `release_command` が自動実行。失敗時は配備が中止され、旧版が稼働し続ける）。
3. web と worker を新しいイメージに入れ替える。
4. `GET /api/health` が `status: ok` かつ `version` が対象SHAであることを確認する。

ステージング（推奨案: Fly.io 東京）は `.github/workflows/deploy-staging.yml` が上記を行う。有効化には製品責任者による事業者確定と、`STAGING_DEPLOY_ENABLED` 変数・`FLY_API_TOKEN` シークレットの設定が必要。Fly 側の初期設定:

```bash
fly apps create <app名>
fly secrets set -a <app名> DATABASE_URL=... SESSION_SECRET=... APP_BASE_URL=https://... \
  S3_BUCKET=... S3_ACCESS_KEY_ID=... S3_SECRET_ACCESS_KEY=... S3_ENDPOINT=...
```

### ステージング相当のローカル確認（配備先がなくても同じイメージを検証する）

```bash
docker build -t mirai-cms:local --build-arg APP_VERSION=$(git rev-parse --short HEAD) .
# staging.env に APP_ENV=staging と S3互換ストレージ（MinIO 等）・専用DB（非特権ロール）・SMTP（Mailpit 等の受信箱）を設定
docker run --rm --network host --env-file staging.env mirai-cms:local node apps/web/dist/migrate.mjs
docker run -d --network host --env-file staging.env mirai-cms:local
docker run -d --network host --env-file staging.env mirai-cms:local node apps/web/dist/worker.mjs
curl localhost:3000/api/health
```

## 4. 切り戻し

- アプリの切り戻し: 直前に稼働していたイメージ（SHA タグ）を再配備する。Fly.io: `fly deploy --image ghcr.io/<owner>/mirai-cms:<直前のSHA>`、または `fly releases` で版を確認する。
- マイグレーションは前進のみ。列の削除・型変更は「追加 → 移行 → 旧列の参照停止 → 次の版で削除」の2段階で行い、1版前のアプリが新しいスキーマで動く状態を保つ。これにより切り戻しでDBを戻す必要をなくす。
- ジョブは少なくとも1回実行される。旧版ワーカーが処理中だったジョブはリース切れ後に新版が再実行する。

## 5. バックアップと復元（M01 時点の最小手順。M10 で RPO/RTO の演習記録を追加）

```bash
# 取得
pg_dump --format=custom --no-owner "$DATABASE_URL" > backup-$(date +%Y%m%d%H%M).dump
# 空の環境へ復元
createdb <新DB名>
pg_restore --no-owner --dbname "<新DBの接続文字列>" backup-XXXX.dump
# アプリ側の整合確認（未適用のマイグレーションがあれば適用される）
DATABASE_URL=<新DB> node apps/web/dist/migrate.mjs
```

オブジェクトストレージはバケットのバージョニングと別リージョン複製を有効にする（事業者決定後に設定）。

## 6. ジョブの運用

- 状態: `queued` → `running` → `succeeded` / `failed` / `cancelled`。
- 失敗の再試行は指数バックオフ（1秒・2秒・4秒…上限5分）で `max_attempts` まで。
- 停止したワーカーのジョブはリース（既定30秒）切れ後に別ワーカーが再取得する。
- 調査: `select id, type, status, attempts, last_error from jobs where status in ('failed','running') order by updated_at desc limit 50;`
