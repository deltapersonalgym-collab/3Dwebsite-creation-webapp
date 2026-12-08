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
| `AI_DRIVER=openai_compatible`, `AI_BASE_URL`, `AI_MODEL`, `AI_MODEL_REVISION`, `AI_API_KEY` | 顧客サイト生成の推論（`simulated` は模擬で、ステージング・本番では起動を拒否）。モデル・配信方法は D-05。鍵は秘密管理に置く |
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

## 7. AI生成の運用（M04）

### 構成

- 画面・API（`POST /api/v1/orgs/{orgId}/sites/{siteId}/ai/runs`）が依頼を `ai_runs` に記録し、ジョブ `ai.run` を積む。ワーカーが推論を呼び、検証済みの結果だけを新しい版（`source=ai`）として保存する。結果の版は通常の「取り消し」「この版に戻す」で戻せる。
- 推論は OpenAI 互換の chat/completions（vLLM・推論サービス等）。`AI_RESPONSE_FORMAT` は配信側の対応に合わせる（vLLM の構造化出力は `json_schema`、JSON モードのみは `json_object`）。
- ワーカーの稼働確認: `WORKER_HEALTH_PORT` を設定すると `GET /health` が 200（停止処理中は 503）を返す。

### モデルの入れ替え（D-05 の決定後も同じ手順）

1. 候補の `AI_MODEL`・`AI_MODEL_REVISION`・単価を評価用の環境変数に設定し、`pnpm ai:eval --repeat 3 --out <評価表.md> --json <結果.json>` を実行する（鍵は秘密管理から読み込む。評価表に鍵は出ない）。
2. 評価表の判定（初稿・部分編集 9/10 以上、破損・無関係な変更・裏付けのない主張 0 件）と、待ち時間 p50/p95・成功1件当たり費用を前の版と比べる。同じ課題セット版（`evalset-…`）どうしだけを比べる。
3. 上回った場合だけ、配備先の環境変数を更新して配備する。実行記録の `model`・`model_revision`・`prompt_version` で切り替え時点を確認できる。
4. 模擬（`simulated`）の評価表は採点手順の確認用で、品質・費用の根拠にしない。

### 上限・停止・障害時

- 組織の月間上限（円）: 既定は `AI_MONTHLY_BUDGET_YEN`。組織ごとの変更は M08 で画面を用意するまで、管理ロールで `update organizations set ai_monthly_budget_yen = <円> where id = '<組織ID>';`（`null` で既定に戻す）。上限に達した依頼は 402（`ai_budget_exceeded`）。
- 一時停止: `AI_ENABLED=false` で新しい依頼を 503（`ai_disabled`）で断り、待機中の依頼は保存せずに終える。手動の編集・公開は影響を受けない。
- 推論の障害: 接続失敗・429・5xx・時間切れはジョブの再試行（最大3回、1秒・2秒…）。最終的に失敗した依頼は「失敗」と表示され、下書きは変わらない。
- 調査:
  ```sql
  -- 直近の失敗
  select id, site_id, status, error->>'code' as code, attempts, model, created_at from ai_runs
   where status = 'failed' order by created_at desc limit 50;
  -- 組織ごとの今月の原価（円）と件数・模擬の件数
  select org_id, sum(cost_micro_yen) / 1e6 as yen, count(*), count(*) filter (where simulated)
    from ai_runs where created_at >= date_trunc('month', now() at time zone 'Asia/Tokyo') at time zone 'Asia/Tokyo'
   group by org_id order by yen desc;
  -- 待ち時間（成功した依頼の推論時間の合計）の分布
  select percentile_cont(array[0.5, 0.95]) within group (order by latency_ms) from ai_runs
   where status = 'succeeded' and not simulated and created_at > now() - interval '7 days';
  ```

