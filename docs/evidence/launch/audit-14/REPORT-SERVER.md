## 1. 結論

- **判定：差し戻し**（なお、本監査はコマンド実行不可の読み取り専用監査であり、実環境・外部サービスの動作および試験実行は未検証です）
- 全体として、RLS（全35テナント表での `ENABLE` / `FORCE ROW LEVEL SECURITY` と `tenant_isolation` ポリシー、`sales_inquiries` の `system_only` ポリシー）、2段階認証と既知端末管理、Stripe Webhook の署名検証と API 再取得、公開サイトの CSP・SSRF 対策、Neon プール接続対応は高い水準で設計されています。
- 一方で、**削除取り消し・競合時にデータを恒久破壊し得る重大度「高」の欠陥（`LA-C-101`）**、および 3D 静止画の 10 MB 超アップロード切断・ヘッダー無効化、本番デプロイワークフローの CI ゲート欠陥、課金ロック中外部 HTTP 呼び出し、`asSystemWithin` のエラー隠蔽という **重大度「中」の欠陥 5 件（`LA-C-102`〜`LA-C-106`）** がコード上で確認されました。

### 公開前に直すべきもの
- **[高] `LA-C-101`**：退会・組織削除ジョブにおける検証前データ破壊（TOCTOU）と削除ブロッカー再確認漏れ
- **[中] `LA-C-102`**：`proxy.ts` の 10 MB ボディ切り詰め対象から 3D 静止画 `PUT`（上限 16 MB）が漏れている
- **[中] `LA-C-103`**：`security-headers.ts` の `FILE_ROUTES` から 3D 静止画 `GET` 2 経路が漏れ、`cache-control` と `UPLOADED_FILE_CSP` が無効化される
- **[中] `LA-C-104`**：`deploy-production.yml` の CI ゲートが `e2e` を未検査であり、かつ同一 SHA の過去失敗チェックランにより本番配備・ロールバックが恒久ブロックされる
- **[中] `LA-C-105`**：課金処理で `FOR UPDATE` 行ロックを保持したまま複数の同期 Stripe API 呼び出しを行っており、遅延時に DB タイムアウトによる状態不整合・二重 Checkout 発行を招く
- **[中] `LA-C-106`**：`asSystemWithin` の `finally` 節の `set_config` が PostgreSQL エラー時の `25P02` で元エラーを上書き・隠蔽する

### 公開後でよいもの
- **[低] `LA-C-107`**：アーカイブ済みサイトに対する編集・フォーム設定・事業情報・拡張導入・計測設定・静止画保存 API の状態検査漏れ

---

## 2. 確かめた範囲

### 実際に読んだファイル一覧
- **監査依頼・差分一覧**
  - [AUDIT_PROMPT_SERVER.md](AUDIT_PROMPT_SERVER.md)
  - [commits.txt](diff/commits.txt)、[changed-files.txt](diff/changed-files.txt)
- **設計・運用・DB・公開文書・証跡**
  - [LAUNCH.md](src/docs/LAUNCH.md)、[DATABASE.md](src/docs/DATABASE.md)、[OPERATIONS.md](src/docs/OPERATIONS.md)（全章）、[DECISIONS.md](src/docs/DECISIONS.md)、[RELEASE_ACCEPTANCE.md](src/docs/RELEASE_ACCEPTANCE.md)
  - [README.md](src/docs/evidence/launch/README.md)、[rehearsal.md](src/docs/evidence/launch/rehearsal.md)、[db/README.md](src/docs/evidence/launch/db/README.md)
- **インフラ・配備・ビルド・CI**
  - [Dockerfile](src/Dockerfile)、[package.json](src/apps/web/package.json)、[next.config.ts](src/apps/web/next.config.ts)、[tsconfig.json](src/apps/web/tsconfig.json)、[.env.example](src/apps/web/.env.example)
  - [prepare-standalone.mjs](src/apps/web/scripts/prepare-standalone.mjs)、[build-node.mjs](src/apps/web/scripts/build-node.mjs)
  - [ci.yml](src/.github/workflows/ci.yml)、[deploy.yml](src/.github/workflows/deploy.yml)、[deploy-staging.yml](src/.github/workflows/deploy-staging.yml)、[deploy-production.yml](src/.github/workflows/deploy-production.yml)
  - [fly.production.toml](src/infra/fly/fly.production.toml)、[fly.staging.toml](src/infra/fly/fly.staging.toml)、[settings.env.example](src/infra/fly/settings.env.example)、[neon-setup.sql](src/infra/db/neon-setup.sql)、[pgbouncer-test.sh](src/infra/db/pgbouncer-test.sh)
- **データベース・マイグレーション・接続・診断**
  - [_journal.json](src/apps/web/drizzle/meta/_journal.json)、[0002_tenant_rls.sql](src/apps/web/drizzle/0002_tenant_rls.sql)、[0004_ai_runs.sql](src/apps/web/drizzle/0004_ai_runs.sql)、[0005_publishing.sql](src/apps/web/drizzle/0005_publishing.sql)、[0006_fact_sync.sql](src/apps/web/drizzle/0006_fact_sync.sql)、[0007_forms.sql](src/apps/web/drizzle/0007_forms.sql)、[0008_insights.sql](src/apps/web/drizzle/0008_insights.sql)、[0009_extensions.sql](src/apps/web/drizzle/0009_extensions.sql)、[0010_billing.sql](src/apps/web/drizzle/0010_billing.sql)、[0011_enterprise.sql](src/apps/web/drizzle/0011_enterprise.sql)、[0021_voxigon_ai_run_calls.sql](src/apps/web/drizzle/0021_voxigon_ai_run_calls.sql)、[0024_two_factor_login.sql](src/apps/web/drizzle/0024_two_factor_login.sql)、[0025_voxigon_plans.sql](src/apps/web/drizzle/0025_voxigon_plans.sql)、[0026_voxigon_query_indexes.sql](src/apps/web/drizzle/0026_voxigon_query_indexes.sql)、[0027_voxigon_scene_stills.sql](src/apps/web/drizzle/0027_voxigon_scene_stills.sql)、[0028_voxigon_notification_addresses.sql](src/apps/web/drizzle/0028_voxigon_notification_addresses.sql)
  - [schema.ts](src/apps/web/src/server/db/schema.ts)、[tenant.ts](src/apps/web/src/server/db/tenant.ts)、[client.ts](src/apps/web/src/server/db/client.ts)、[pool.ts](src/apps/web/src/server/db/pool.ts)、[connection.ts](src/apps/web/src/server/db/connection.ts)、[errors.ts](src/apps/web/src/server/db/errors.ts)、[query-error.ts](src/apps/web/src/server/db/query-error.ts)、[migrate.ts](src/apps/web/src/server/db/migrate.ts)、[migrations.ts](src/apps/web/src/server/db/migrations.ts)、[migrate-cli.ts](src/apps/web/src/server/db/migrate-cli.ts)、[doctor.ts](src/apps/web/src/server/db/doctor.ts)
- **プロキシ・セキュリティヘッダー・設定・認証・認可・暗号**
  - [proxy.ts](src/apps/web/src/proxy.ts)、[instrumentation.ts](src/apps/web/src/instrumentation.ts)、[instrumentation-node.ts](src/apps/web/src/instrumentation-node.ts)
  - [config.ts](src/apps/web/src/server/config.ts)、[http.ts](src/apps/web/src/server/http.ts)、[authz.ts](src/apps/web/src/server/authz.ts)、[page-auth.ts](src/apps/web/src/server/page-auth.ts)、[security-headers.ts](src/apps/web/src/server/security-headers.ts)、[security-headers.test.ts](src/apps/web/src/server/security-headers.test.ts)、[response-headers.ts](src/apps/web/src/server/response-headers.ts)、[body-limit.ts](src/apps/web/src/server/body-limit.ts)、[own.ts](src/apps/web/src/server/own.ts)、[upload.ts](src/apps/web/src/server/upload.ts)、[health.ts](src/apps/web/src/server/health.ts)、[log.ts](src/apps/web/src/server/log.ts)、[csp-report.ts](src/apps/web/src/server/csp-report.ts)、[route-access.test.ts](src/apps/web/src/server/route-access.test.ts)、[deploy-files.test.ts](src/apps/web/src/server/deploy-files.test.ts)
  - [crypto.ts](src/apps/web/src/server/auth/crypto.ts)、[totp.ts](src/apps/web/src/server/auth/totp.ts)、[recovery-codes.ts](src/apps/web/src/server/auth/recovery-codes.ts)、[known-device.ts](src/apps/web/src/server/auth/known-device.ts)、[rate-limit.ts](src/apps/web/src/server/auth/rate-limit.ts)、[device-name.ts](src/apps/web/src/server/auth/device-name.ts)
  - [secrets.ts](src/apps/web/src/server/crypto/secrets.ts)、[reseal.ts](src/apps/web/src/server/crypto/reseal.ts)
  - [public-pages.ts](src/apps/web/src/lib/public-pages.ts)、[safe-next.ts](src/apps/web/src/lib/safe-next.ts)、[return-path.ts](src/apps/web/src/lib/return-path.ts)、[legal.ts](src/apps/web/src/lib/legal.ts)
- **課金・プラン・Stripe**
  - [plans.ts](src/apps/web/src/server/billing/plans.ts)、[entitlements.ts](src/apps/web/src/server/billing/entitlements.ts)、[usage.ts](src/apps/web/src/server/billing/usage.ts)、[prices.ts](src/apps/web/src/server/billing/prices.ts)、[public-plans.ts](src/apps/web/src/server/billing/public-plans.ts)、[events.ts](src/apps/web/src/server/billing/events.ts)、[connection.ts](src/apps/web/src/server/billing/connection.ts)、[list-prices.ts](src/apps/web/src/server/billing/list-prices.ts)、[stripe.ts](src/apps/web/src/server/billing/stripe.ts)、[setup.ts](src/apps/web/src/server/billing/setup.ts)、[stripe.test.ts](src/apps/web/src/server/billing/stripe.test.ts)、[plan-changes.test.ts](src/apps/web/src/server/billing/plan-changes.test.ts)（一部）、[fake-stripe.ts](src/apps/web/test/fake-stripe.ts)、[services/billing.ts](src/apps/web/src/server/services/billing.ts)
- **サービス層・ワーカー・ジョブ・公開・フォーム・拡張・ストレージ・管理 CLI / Doctor**
  - [sessions.ts](src/apps/web/src/server/services/sessions.ts)、[login.ts](src/apps/web/src/server/services/login.ts)、[two-factor.ts](src/apps/web/src/server/services/two-factor.ts)、[two-factor-policy.ts](src/apps/web/src/server/services/two-factor-policy.ts)、[accounts.ts](src/apps/web/src/server/services/accounts.ts)、[context.ts](src/apps/web/src/server/services/context.ts)、[members.ts](src/apps/web/src/server/services/members.ts)、[lifecycle.ts](src/apps/web/src/server/services/lifecycle.ts)、[org-data.ts](src/apps/web/src/server/services/org-data.ts)、[ops-customers.ts](src/apps/web/src/server/services/ops-customers.ts)、[sales.ts](src/apps/web/src/server/services/sales.ts)、[extension-review.ts](src/apps/web/src/server/services/extension-review.ts)、[audit.ts](src/apps/web/src/server/services/audit.ts)、[audit-log.ts](src/apps/web/src/server/services/audit-log.ts)、[support.ts](src/apps/web/src/server/services/support.ts)、[reviews.ts](src/apps/web/src/server/services/reviews.ts)、[review-eligibility.ts](src/apps/web/src/server/services/review-eligibility.ts)、[sites.ts](src/apps/web/src/server/services/sites.ts)、[assets.ts](src/apps/web/src/server/services/assets.ts)、[stills.ts](src/apps/web/src/server/services/stills.ts)、[shares.ts](src/apps/web/src/server/services/shares.ts)、[publications.ts](src/apps/web/src/server/services/publications.ts)、[publish-build.ts](src/apps/web/src/server/services/publish-build.ts)、[domains.ts](src/apps/web/src/server/services/domains.ts)、[forms.ts](src/apps/web/src/server/services/forms.ts)、[extensions.ts](src/apps/web/src/server/services/extensions.ts)、[facts.ts](src/apps/web/src/server/services/facts.ts)、[fact-sync.ts](src/apps/web/src/server/services/fact-sync.ts)、[insights.ts](src/apps/web/src/server/services/insights.ts)、[search-console.ts](src/apps/web/src/server/services/search-console.ts)、[ai.ts](src/apps/web/src/server/services/ai.ts)、[ai-metering.ts](src/apps/web/src/server/services/ai-metering.ts)、[ai-reconcile.ts](src/apps/web/src/server/services/ai-reconcile.ts)、[maintenance.ts](src/apps/web/src/server/services/maintenance.ts)
  - [worker/main.ts](src/apps/web/src/worker/main.ts)、[jobs/worker.ts](src/apps/web/src/server/jobs/worker.ts)、[jobs/handlers.ts](src/apps/web/src/server/jobs/handlers.ts)、[jobs/queue.ts](src/apps/web/src/server/jobs/queue.ts)、[ops/alerts.ts](src/apps/web/src/server/ops/alerts.ts)
  - [hosts.ts](src/apps/web/src/server/publish/hosts.ts)、[serve.ts](src/apps/web/src/server/publish/serve.ts)、[csp.ts](src/apps/web/src/server/publish/csp.ts)、[render.tsx](src/apps/web/src/server/publish/render.tsx)、[badge.ts](src/apps/web/src/server/publish/badge.ts)、[seo.ts](src/apps/web/src/server/publish/seo.ts)、[checks.ts](src/apps/web/src/server/publish/checks.ts)、[icon.ts](src/apps/web/src/server/publish/icon.ts)、[icon.test.ts](src/apps/web/src/server/publish/icon.test.ts)、[images.ts](src/apps/web/src/server/publish/images.ts)、[fonts.ts](src/apps/web/src/server/publish/fonts.ts)、[runtime.ts](src/apps/web/src/server/publish/runtime.ts)
  - [certs.ts](src/apps/web/src/server/domains/certs.ts)、[dns.ts](src/apps/web/src/server/domains/dns.ts)、[public-request.ts](src/apps/web/src/server/net/public-request.ts)、[media.ts](src/apps/web/src/lib/files/media.ts)、[media.test.ts](src/apps/web/src/server/services/media.test.ts)、[glb.ts](src/apps/web/src/lib/files/glb.ts)
  - [submit.ts](src/apps/web/src/server/forms/submit.ts)、[deliver.ts](src/apps/web/src/server/forms/deliver.ts)、[webhook.ts](src/apps/web/src/server/forms/webhook.ts)、[addresses.ts](src/apps/web/src/server/forms/addresses.ts)、[forms/queue.ts](src/apps/web/src/server/forms/queue.ts)、[collect.ts](src/apps/web/src/server/analytics/collect.ts)
  - [extensions/api.ts](src/apps/web/src/server/extensions/api.ts)、[extensions/blocks.ts](src/apps/web/src/server/extensions/blocks.ts)、[extensions/deliver.ts](src/apps/web/src/server/extensions/deliver.ts)、[extensions/events.ts](src/apps/web/src/server/extensions/events.ts)、[extensions/platform.ts](src/apps/web/src/server/extensions/platform.ts)、[extensions.test.ts](src/apps/web/src/server/extensions/extensions.test.ts)（一部）
  - [mail/index.ts](src/apps/web/src/server/mail/index.ts)、[search/provider.ts](src/apps/web/src/server/search/provider.ts)、[storage/types.ts](src/apps/web/src/server/storage/types.ts)、[storage/index.ts](src/apps/web/src/server/storage/index.ts)、[storage/local.ts](src/apps/web/src/server/storage/local.ts)、[storage/s3.ts](src/apps/web/src/server/storage/s3.ts)、[storage/history.ts](src/apps/web/src/server/storage/history.ts)、[storage/history.test.ts](src/apps/web/src/server/storage/history.test.ts)
  - [fonts/index.ts](src/apps/web/src/server/fonts/index.ts)、[fonts/library.ts](src/apps/web/src/server/fonts/library.ts)、[fonts/woff2.ts](src/apps/web/src/server/fonts/woff2.ts)
  - [admin.ts](src/apps/web/src/server/admin.ts)、[admin-cli.ts](src/apps/web/src/server/admin-cli.ts)、[doctor/index.ts](src/apps/web/src/server/doctor/index.ts)、[doctor/addresses.ts](src/apps/web/src/server/doctor/addresses.ts)、[doctor/billing.ts](src/apps/web/src/server/doctor/billing.ts)、[doctor/operation.ts](src/apps/web/src/server/doctor/operation.ts)、[doctor/services.ts](src/apps/web/src/server/doctor/services.ts)、[doctor/report.ts](src/apps/web/src/server/doctor/report.ts)
- **API ルート・レンダラー・スキーマ**
  - 認証・2FA・セッション・退会：`api/v1/auth/` 配下各ルート（[login/route.ts](src/apps/web/src/app/api/v1/auth/login/route.ts)、[second-factor/route.ts](src/apps/web/src/app/api/v1/auth/login/second-factor/route.ts)、[logout/route.ts](src/apps/web/src/app/api/v1/auth/logout/route.ts)、[signup/route.ts](src/apps/web/src/app/api/v1/auth/signup/route.ts)、[verify-email/route.ts](src/apps/web/src/app/api/v1/auth/verify-email/route.ts)、[password-reset/route.ts](src/apps/web/src/app/api/v1/auth/password-reset/route.ts)、[password-reset/confirm/route.ts](src/apps/web/src/app/api/v1/auth/password-reset/confirm/route.ts)、[password/route.ts](src/apps/web/src/app/api/v1/auth/password/route.ts)、[two-factor/setup/route.ts](src/apps/web/src/app/api/v1/auth/two-factor/setup/route.ts)、[two-factor/confirm/route.ts](src/apps/web/src/app/api/v1/auth/two-factor/confirm/route.ts)、[two-factor/disable/route.ts](src/apps/web/src/app/api/v1/auth/two-factor/disable/route.ts)、[two-factor/recovery-codes/route.ts](src/apps/web/src/app/api/v1/auth/two-factor/recovery-codes/route.ts)、[withdraw/route.ts](src/apps/web/src/app/api/v1/auth/withdraw/route.ts)、[sessions/[sessionId]/route.ts](src/apps/web/src/app/api/v1/auth/sessions/[sessionId]/route.ts)、[sessions/end-others/route.ts](src/apps/web/src/app/api/v1/auth/sessions/end-others/route.ts)）
  - 課金・Webhook：[webhook/route.ts](src/apps/web/src/app/api/v1/billing/stripe/webhook/route.ts)、[checkout/route.ts](src/apps/web/src/app/api/v1/orgs/[orgId]/billing/checkout/route.ts)、[plan/route.ts](src/apps/web/src/app/api/v1/orgs/[orgId]/billing/plan/route.ts)、[plan/preview/route.ts](src/apps/web/src/app/api/v1/orgs/[orgId]/billing/plan/preview/route.ts)、[cancel/route.ts](src/apps/web/src/app/api/v1/orgs/[orgId]/billing/cancel/route.ts)、[free/route.ts](src/apps/web/src/app/api/v1/orgs/[orgId]/billing/free/route.ts)、[portal/route.ts](src/apps/web/src/app/api/v1/orgs/[orgId]/billing/portal/route.ts)、[refresh/route.ts](src/apps/web/src/app/api/v1/orgs/[orgId]/billing/refresh/route.ts)
  - 組織・素材・静止画・共有・外部・ヘルス・公開配信：[two-factor/route.ts](src/apps/web/src/app/api/v1/orgs/[orgId]/two-factor/route.ts)、[deletion/route.ts](src/apps/web/src/app/api/v1/orgs/[orgId]/deletion/route.ts)、[assets/route.ts](src/apps/web/src/app/api/v1/orgs/[orgId]/assets/route.ts)、[assets/[assetId]/versions/route.ts](src/apps/web/src/app/api/v1/orgs/[orgId]/assets/[assetId]/versions/route.ts)、[assets/[assetId]/file/route.ts](src/apps/web/src/app/api/v1/orgs/[orgId]/assets/[assetId]/file/route.ts)、[stills/route.ts](src/apps/web/src/app/api/v1/orgs/[orgId]/sites/[siteId]/stills/route.ts)、[stills/[stillId]/route.ts](src/apps/web/src/app/api/v1/orgs/[orgId]/sites/[siteId]/stills/[stillId]/route.ts)、[share/[token]/assets/[assetId]/route.ts](src/apps/web/src/app/api/v1/share/[token]/assets/[assetId]/route.ts)、[share/[token]/stills/[stillId]/route.ts](src/apps/web/src/app/api/v1/share/[token]/stills/[stillId]/route.ts)、[share/[token]/code/route.ts](src/apps/web/src/app/api/v1/share/[token]/code/route.ts)、[share/[token]/verify/route.ts](src/apps/web/src/app/api/v1/share/[token]/verify/route.ts)、[notification-addresses/route.ts](src/apps/web/src/app/api/v1/notification-addresses/route.ts)、[sales/inquiries/route.ts](src/apps/web/src/app/api/v1/sales/inquiries/route.ts)、[ops/inquiries/route.ts](src/apps/web/src/app/api/v1/ops/inquiries/route.ts)、[ops/inquiries/[inquiryId]/route.ts](src/apps/web/src/app/api/v1/ops/inquiries/[inquiryId]/route.ts)、[search-console/callback/route.ts](src/apps/web/src/app/api/v1/integrations/search-console/callback/route.ts)、[ext/v1/token/route.ts](src/apps/web/src/app/api/ext/v1/token/route.ts)、[internal/tls/ask/route.ts](src/apps/web/src/app/api/internal/tls/ask/route.ts)、[csp-report/route.ts](src/apps/web/src/app/api/csp-report/route.ts)、[ui-locale/route.ts](src/apps/web/src/app/api/v1/ui-locale/route.ts)、[health/route.ts](src/apps/web/src/app/api/health/route.ts)、[health/live/route.ts](src/apps/web/src/app/api/health/live/route.ts)、[fonts/[version]/[file]/route.ts](src/apps/web/src/app/fonts/[version]/[file]/route.ts)、[site-host/[host]/[[...path]]/route.ts](src/apps/web/src/app/site-host/[host]/[[...path]]/route.ts)
  - [SitePage.tsx](src/apps/web/src/site-renderer/SitePage.tsx)、[links.ts](src/apps/web/src/site-renderer/links.ts)、[site-schema/src/index.ts](src/packages/site-schema/src/index.ts)、[site-schema/src/document.ts](src/packages/site-schema/src/document.ts)

### 読んでいない範囲
- UI コンポーネント・ページ群（`apps/web/src/app/**` の画面 `.tsx`、`apps/web/src/components/**`、`apps/web/src/marketing/**`、`apps/web/src/studio/**`、`apps/web/src/i18n/messages/**`）および 3D エンジン（`site-renderer/scene/**`）— 本監査は 3 分割のうちサーバー・データ・課金・配備担当のため対象外。
- AI パイプライン本体（`server/ai/p1/**`、`server/ai/pipeline.ts` 等。`AI_DRIVER=none` での遮断と計量・照合は確認済み）。
- マイグレーションの中間ファイル一部（`0000`、`0001`、`0003`、`0012`〜`0020`、`0022`、`0023`）— 最終スキーマは [schema.ts](src/apps/web/src/server/db/schema.ts) と RLS 対象マイグレーションおよび `db/doctor.ts` で確認。
- 残りの個別ルートハンドラーの一部（`orgs/[orgId]` 配下の薄いサービス呼び出しラッパー群は [route-access.test.ts](src/apps/web/src/server/route-access.test.ts) の検査設計で網羅性を確認）、およびメール文面テンプレート（`server/mail/*.ts`）・テストファイル大半。

### 実行不可のため未検証の点
- 型検査・リント・ビルド・単体／結合試験・E2E 試験・PgBouncer 試験・Docker イメージ起動・`pnpm audit` は一切実行しておらず、すべて **未検証** です（[README.md](src/docs/evidence/launch/README.md) 記載の試験結果は実装者の自己申告として扱いました）。
- 実アカウント（Neon・Fly.io・Tigris・Resend・Stripe）での動作、`fly config validate`、GitHub Actions ワークフローの実実行、および `sharp@0.35.6` 内蔵 `librsvg` の実際の SVG 処理挙動も **未検証** です。

---

## 3. 指摘

### `LA-C-101`
- **重大度**：高
- **ファイルと行**：
  - [lifecycle.ts](src/apps/web/src/server/services/lifecycle.ts#L103-L123)（`purgeOrgContent`）、[lifecycle.ts](src/apps/web/src/server/services/lifecycle.ts#L274-L305)（`withdrawAccount`）
  - [org-data.ts](src/apps/web/src/server/services/org-data.ts#L920-L980)（`createOrgDeleteHandler`）
- **再現の入力と経路**：
  1. **組織削除の取り消し競合**：削除予定時刻に達した組織に対しワーカーの `org.delete` ジョブが開始し、`org-data.ts:926-934` のトランザクション 1 を通過して `org-data.ts:964` の `purgeOrgContent(db, orgId, storage)`（複数オブジェクトの S3 削除＋`sites`/`assets`/`invitations` の DB 削除コミット）を実行している間に、所有者が `DELETE /api/v1/orgs/<orgId>/deletion`（`cancelOrgDeletion`）を実行する。
  2. **退会の競合**：単独メンバーの組織を持つ利用者が `POST /api/v1/auth/withdraw`（`withdrawAccount`）を実行し、`lifecycle.ts:274` の `planWithdrawal` を通過して `lifecycle.ts:292` の `purgeOrgContent` が走る前後に、招待済みユーザーが招待を受諾する、あるいは同組織の拡張を他組織が導入する／有料契約を開始する。
- **実際に起こること**：
  - `org-data.ts:964` および `lifecycle.ts:292` は、最終トランザクションでの再確認（取り消し有無の `FOR UPDATE` 確認や他メンバー参加の確認）を行う**前に** `purgeOrgContent` を実行し、S3 オブジェクト全削除と DB の `sites`・`assets`・`invitations` 削除を別トランザクションでコミットしてしまいます。
  - その結果、組織削除の取り消し API は `200 OK` で成功しジョブも `cancelled` で組織を残すにもかかわらず、**その組織の全サイト・全素材・全ストレージファイル・全招待が恒久的に消失**します。
  - 退会でも、他メンバーが参加していれば `lifecycle.ts:302` で `409 withdraw_changed` を返して退会を中止しますが、**共有組織の全サイト・全素材・全ファイルは既に削除済み**となります。
  - さらに、両処理とも最終トランザクション（`lifecycle.ts:293-305`、`org-data.ts:965-975`）で `orgDeletionBlocker` を再検証していないため、判定後に他組織が当該組織の拡張を導入した場合（`extension_installations` は `extensions` に `ON DELETE CASCADE`）は**他組織の導入済み拡張を巻き込んで消去**し、有料契約が開始された場合は Stripe 契約が残ったまま組織行を削除して請求が宙に浮きます。
- **期待する挙動**：
  - 取り消しや他メンバー参加・契約開始・拡張導入と競合し得る間は破壊処理（ファイル削除・`sites`/`assets` 削除）を実行せず、最終トランザクション内で排他ロックと全削除条件（取り消し状態・単独メンバー・契約・他組織の拡張導入）を確定してから不可逆なデータ削除を行うこと。取り消し成功時および 409 拒否時に既存データが一切欠損しないこと。
- **反している基準**：
  - データ消失防止、および [OPERATIONS.md](src/docs/OPERATIONS.md) §13「退会と削除」・§14「組織の削除」（「所有者は猶予の間に取り消せる」「予定が取り消し・変更されていれば何もしない。猶予の間に削除できない理由ができていれば、削除を中止して所有者に知らせる」）。
- **確信の度合い**：高（コードのトランザクション境界と実行順序から直接確定）。

---

### `LA-C-102`
- **重大度**：中
- **ファイルと行**：
  - [proxy.ts](src/apps/web/src/proxy.ts#L15-L21)
  - [stills.ts](src/apps/web/src/server/services/stills.ts#L43-L44)
  - [stills/route.ts](src/apps/web/src/app/api/v1/orgs/[orgId]/sites/[siteId]/stills/route.ts#L15-L25)
  - [next.config.ts](src/apps/web/next.config.ts#L1-L14)
- **再現の入力と経路**：
  - WebP エンコード非対応ブラウザ（PNG フォールバック時）等から、10 MB 超〜16 MB 以下の PNG 3D 静止画を `PUT /api/v1/orgs/<orgId>/sites/<siteId>/stills?hash=<64hex>&kind=wide` へ送信する。
- **実際に起こること**：
  - `stills.ts:44` は PNG フォールバックを想定して上限を `STILL_MAX_BYTES = 16 * 1024 * 1024`（16 MB）に設定し、`stills/route.ts:24` も `readBytesLimited(req, STILL_MAX_BYTES)` で読み取っています。
  - しかし [proxy.ts](src/apps/web/src/proxy.ts#L15-L21) の `config.matcher` が Next.js の 10 MB ボディ切り詰めを回避するため除外しているのは `api/v1/orgs/[^/]+/assets(?:/[^/]+/versions)?$` の 2 経路のみで、`stills` の `PUT` 経路が漏れており、[next.config.ts](src/apps/web/next.config.ts) にも上限引き上げ設定がありません。
  - このため、10 MB を超える PNG 静止画はルート到達前に 10 MB でエラーなしに切り詰められ、`stills.ts:173` の `sharp(body)` が壊れた画像として失敗し、`400 bad_request`（「3Dの静止画を読み取れません」）となります。
- **期待する挙動**：
  - 16 MB までの静止画アップロードが `proxy.ts` によって 10 MB で途中切断されず正常に保存できること（かつホスト名検証・CSRF・セキュリティヘッダーが維持されること）。
- **反している基準**：
  - [proxy.ts](src/apps/web/src/proxy.ts#L15-L18) と [stills.ts](src/apps/web/src/server/services/stills.ts#L43-L44) の設計仕様間の不整合。
- **確信の度合い**：高（正規表現と上限値の不一致は確定。なお Next.js 16.5.1 実プロセスでの 10 MB 切り詰め実行は未検証であり、同ファイル内コメントおよび既存除外実装の前提に基づく）。

---

### `LA-C-103`
- **重大度**：中
- **ファイルと行**：
  - [security-headers.ts](src/apps/web/src/server/security-headers.ts#L8-L11)、[security-headers.ts](src/apps/web/src/server/security-headers.ts#L26-L29)、[security-headers.ts](src/apps/web/src/server/security-headers.ts#L56-L60)、[security-headers.ts](src/apps/web/src/server/security-headers.ts#L242-L245)
  - [orgs/[orgId]/sites/[siteId]/stills/[stillId]/route.ts](src/apps/web/src/app/api/v1/orgs/[orgId]/sites/[siteId]/stills/[stillId]/route.ts#L6-L20)
  - [share/[token]/stills/[stillId]/route.ts](src/apps/web/src/app/api/v1/share/[token]/stills/[stillId]/route.ts#L9-L32)
- **再現の入力と経路**：
  - 管理画面・プレビューから `GET /api/v1/orgs/<orgId>/sites/<siteId>/stills/<stillId>` を取得する、または限定共有画面から `GET /api/v1/share/<token>/stills/<stillId>` を取得する、もしくはこれらを別タブで直接開く。
- **実際に起こること**：
  - `FILE_ROUTES`（`security-headers.ts:26-29`）に登録されているのは `/assets/.../file` と `/share/.../assets/...` の 2 経路のみで、後から追加された静止画 2 経路が含まれていません。
  - そのため `routeClass()` は両経路を `'api'` と判定し、`proxy.ts` がレスポンスへ `cache-control: no-store` と `content-security-policy: default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`（`API_CSP`）を先に付与します。
  - [security-headers.ts](src/apps/web/src/server/security-headers.ts#L8-L11) 自身が明記しているとおり、Next.js は `proxy.ts` が付けたヘッダーを優先しルートハンドラー側で同名ヘッダーを上書きできないため、両ルートが設定している `cache-control: private, max-age=31536000, immutable`／`private, no-cache` および `content-security-policy: UPLOADED_FILE_CSP`（`img-src 'self' data:` と `sandbox`）が黙って無効化されます。結果として 3D 静止画が毎回キャッシュされず再取得され、タブ直開き時も意図した CSP になりません。
- **期待する挙動**：
  - 静止画取得 API の 2 経路も `file` 分類とされ、ルート側で指定した `cache-control` と `UPLOADED_FILE_CSP` が実際のレスポンスに反映されること。
- **反している基準**：
  - [security-headers.ts](src/apps/web/src/server/security-headers.ts#L8-L11) のセキュリティヘッダー一元管理方針、および両ルートハンドラー自身の設計意図。
- **確信の度合い**：高（`FILE_ROUTES` と [security-headers.test.ts](src/apps/web/src/server/security-headers.test.ts#L78-L80) からの漏れを直接確認）。

---

### `LA-C-104`
- **重大度**：中
- **ファイルと行**：
  - [deploy-production.yml](src/.github/workflows/deploy-production.yml#L37-L43)
  - [ci.yml](src/.github/workflows/ci.yml#L55-L116)
  - 参考：[evidence/launch/README.md](src/docs/evidence/launch/README.md#L42-L46)
- **再現の入力と経路**：
  1. `main` のあるコミット SHA に対し、`verify`・`pooler`・`image` は成功したが `e2e (1/3)`〜`(3/3)` のいずれかが失敗した状態で `Deploy production` ワークフローを実行する。
  2. 同一コミット SHA に対し、`push` または `pull_request` の CI で `verify`・`pooler`・`image` のいずれかが一度タイムアウトや一時障害で失敗（またはキャンセル）し、その後に再実行や別トリガーで成功した状態で `Deploy production`（または障害時の過去 SHA へのロールバック）を実行する。
- **実際に起こること**：
  1. `deploy-production.yml:38-40` の `jq` 式は `verify`・`pooler`・`image` の 3 ジョブしか見ておらず、`ci.yml` に定義された `e2e (1/3)`・`e2e (2/3)`・`e2e (3/3)` が失敗していても本番配備ゲートを通過してしまいます。
  2. `group_by(.name) | map(all(.conclusion == "success"))` としているため、GitHub の `commits/$SHA/check-runs` API が返す履歴の中に**過去の失敗・キャンセル試行が 1 件でも残っていると、その後 CI が成功しても `all(...)` が永遠に `false` になり、そのコミットを本番配備（およびそこへのロールバック）できなくなります**（`README.md:42-46` にも同一 SHA `d268bc3` で `push` が合格・`pull_request` が時間切れになった実例が記されています）。また `per_page=100` の単一ページ取得のみのため、チェックランが多い SHA では取りこぼすおそれもあります。
- **期待する挙動**：
  - 本番配備ゲートが `e2e` を含む必須 CI ジョブ群の合格を検証し、かつ同一ジョブ名に複数の check-run がある場合は最新または有効な成功ランを適切に判定して、一時失敗後の再実行成功や緊急ロールバックを誤ってブロックしないこと。
- **反している基準**：
  - [LAUNCH.md](src/docs/LAUNCH.md#L276-L280) §4・§15「前の版に戻す」、および本番デプロイゲートの安全性・運用性要件。
- **確信の度合い**：高（`jq` 式と `ci.yml` のジョブ名定義から確定。GitHub 上での実ワークフロー実行自体は未検証）。

---

### `LA-C-105`
- **重大度**：中
- **ファイルと行**：
  - [billing.ts](src/apps/web/src/server/services/billing.ts#L331-L437)（`startCheckout`）、[billing.ts](src/apps/web/src/server/services/billing.ts#L632-L695)（`changePlan`）、[billing.ts](src/apps/web/src/server/services/billing.ts#L746-L794)（`setCancellation`）、[billing.ts](src/apps/web/src/server/services/billing.ts#L960-L1034)（`syncCustomer`）
  - [stripe.ts](src/apps/web/src/server/billing/stripe.ts#L242-L281)
  - [client.ts](src/apps/web/src/server/db/client.ts#L23-L26)
- **再現の入力と経路**：
  - web プロセスから実行される `startCheckout`・`changePlan`・`setCancellation`・`refreshBilling`・`confirmCheckout`（後者 2 つおよび変更・解約の末尾で `syncCustomer` を web プロセスから直接呼ぶ）において、Stripe API の遅延や 5xx/通信エラーによる再試行が発生し、1 トランザクション内の Stripe HTTP 合計時間が 60 秒（または他リクエストのロック待ち 15 秒）を超える。
- **実際に起こること**：
  - いずれの関数も `lockAccount`（`billing_accounts` への `SELECT ... FOR UPDATE`）を取得した**同じ PostgreSQL トランザクションの内側で**、最大 4〜10 回程度の同期 Stripe API 呼び出し（[stripe.ts](src/apps/web/src/server/billing/stripe.ts#L244-L253) は 1 呼び出し `timeoutMs = 20_000` × 最大 2 回試行 = 最大 40 秒）を順次実行しています。
  - web プロセスのトランザクション制限は `idle_in_transaction_session_timeout = 60_000 ms`、`lock_timeout = 15_000 ms`（`client.ts:23-26`）です。
  - Stripe 遅延時に 60 秒を超えると PostgreSQL がトランザクションを強制ロールバック（`25P03`）しますが、**Stripe 側ですでに完了した副作用（顧客作成・Checkout Session 作成・プラン変更・請求・返金・解約）は巻き戻らず、ローカル DB 側の記録（`stripeCustomerId`・`checkoutSessionId`・請求書写し・監査ログ・メール）だけが失われます**。
  - 特に `startCheckout` で `createCheckoutSession` 成功後に DB 側がロールバックされると、`checkoutSessionId` が未記録のままとなり、再試行時に**同一組織で 2 つ目のオープンな Checkout Session が生成**され、「申込中の決済画面は組織に1つ」の前提が崩れます（後に `syncCustomer` の `cancelDuplicate` で自動返金・解約する防御はあるものの、一時的な二重決済・カード与信消費が起こり得ます）。また Stripe 障害時に web の DB 接続プール（既定 10 本）を長時間占有します。
- **期待する挙動**：
  - 外部 Stripe API 呼び出しの間に PostgreSQL のトランザクションと行ロックを長時間握り続けないこと。Stripe 遅延時にもローカル DB との不整合（`checkoutSessionId`・`stripeCustomerId` 欠落）や接続プール枯渇を起こさないこと。
- **反している基準**：
  - 二重申込・状態不整合の防止（[billing.ts](src/apps/web/src/server/services/billing.ts#L1-L12) の設計方針）、および [DATABASE.md](src/docs/DATABASE.md) の接続・トランザクション管理方針。
- **確信の度合い**：高（タイムアウト値 40 秒/呼び出し vs 60 秒/トランザクションおよびトランザクション境界はコード上で確定。実環境での発生頻度は Stripe 側の応答遅延に依存するため**推測**）。

---

### `LA-C-106`
- **重大度**：中
- **ファイルと行**：
  - [tenant.ts](src/apps/web/src/server/db/tenant.ts#L85-L99)（`asSystemWithin`）
- **再現の入力と経路**：
  - `asSystemWithin(tx, fn)` を呼ぶ処理（独自ドメイン確認 [domains.ts](src/apps/web/src/server/services/domains.ts)、拡張の登録・一覧・導入・配信 [extensions.ts](src/apps/web/src/server/services/extensions.ts)・[blocks.ts](src/apps/web/src/server/extensions/blocks.ts)、AI 無料枠・全体上限判定 [ai.ts](src/apps/web/src/server/services/ai.ts)、承認資格判定 [review-eligibility.ts](src/apps/web/src/server/services/review-eligibility.ts) 等）の内部 `fn()` で、PostgreSQL の SQL エラー（ロックタイムアウト `55P03`、クエリタイムアウト `57014`、デッドロック `40P01`、値エラー `22P02` 等）が発生する。
- **実際に起こること**：
  - PostgreSQL ではトランザクション内で SQL エラーが発生するとトランザクション全体がアボート状態になります。
  - その直後に `asSystemWithin` の `finally` 節（`tenant.ts:96-98`）が無条件に `await tx.execute(sql\`select set_config('app.bypass_rls', ${restore}, true)\`)` を実行するため、PostgreSQL が `25P02: current transaction is aborted, commands ignored until end of transaction block` を投げます。
  - JavaScript の仕様上、`finally` 内で発生した例外が `try` 側の元の例外を完全に上書きして捨ててしまうため、呼び出し元のエラー分類（[http.ts](src/apps/web/src/server/http.ts#L225-L246) の `isWrongValue`→400 や `isDatabaseUnavailable`→503 等）が機能せず一律 `500 internal` になり、運用ログからも本来の SQL エラー原因が失われます。
- **期待する挙動**：
  - `fn()` が SQL エラーで失敗してトランザクションがアボートされた場合、`finally` の復元クエリによる `25P02` で元のエラーを上書きせず、本来のエラーを呼び出し元・ログへ正確に伝播すること（なお正常終了時やアプリ例外のみでトランザクションが継続可能な場合は従来どおり `app.bypass_rls` を元へ戻すこと）。
- **反している基準**：
  - DB エラー分類・可観測性（[DATABASE.md](src/docs/DATABASE.md) §1・§7、[http.ts](src/apps/web/src/server/http.ts#L225-L250)）。
- **確信の度合い**：高（PostgreSQL のアボートトランザクション仕様と JavaScript の `try/finally` 例外上書き仕様から直接確定）。

---

### `LA-C-107`
- **重大度**：低
- **ファイルと行**：
  - [sites.ts](src/apps/web/src/server/services/sites.ts#L492-L586)（`applyEdit`）、[sites.ts](src/apps/web/src/server/services/sites.ts#L690-L806)（`restoreRevision`・`undoRevision`）、[sites.ts](src/apps/web/src/server/services/sites.ts#L844-L878)（`setBrandLock`）
  - [forms.ts](src/apps/web/src/server/services/forms.ts#L248-L410)、[facts.ts](src/apps/web/src/server/services/facts.ts#L62-L197)、[extensions.ts](src/apps/web/src/server/services/extensions.ts#L671-L917)、[insights.ts](src/apps/web/src/server/services/insights.ts#L335-L377)、[stills.ts](src/apps/web/src/server/services/stills.ts#L254-L280)
- **再現の入力と経路**：
  - 組織の編集・管理権限を持つメンバーが、アーカイブ済みの `siteId` を指定して編集 API（`POST /api/v1/orgs/<orgId>/sites/<siteId>/edits`）、版復元・取り消し、フォーム設定・通知先追加、事業情報更新、拡張導入、計測設定更新、静止画保存 API を直接呼び出す。
- **実際に起こること**：
  - 公開（`publications.ts`）・承認（`reviews.ts`）・独自ドメイン（`domains.ts`）・限定共有（`shares.ts`）・AI（`ai.ts`）では一貫して `if (site.archivedAt) throw refusal(409, 'site_archived')` で変更を拒否している一方、上記の更新系サービスには `archivedAt` の検査がありません。
  - その結果、アーカイブ済みサイトに対して下書きの更新、外部メールアドレスへの通知確認メール送信（`addRecipient`）、外部拡張サーバーへの `installation.created` Webhook 送信（`installExtension`）等が API 経由で実行できてしまいます。
- **期待する挙動**：
  - アーカイブ解除（`updateSite` の `archived: false`）および閲覧系（問い合わせ・成果の閲覧など [evidence/launch/README.md](src/docs/evidence/launch/README.md#L150) で意図された操作）を除き、アーカイブ済みサイトへの変更系 API も一貫して `409 site_archived` で拒否すること（意図的に許可する操作がある場合は仕様として明示すること）。
- **反している基準**：
  - 他のサイト系サービス群の `site_archived` ガードおよび [evidence/launch/README.md](src/docs/evidence/launch/README.md#L150) のアーカイブ仕様との一貫性。
- **確信の度合い**：高（各サービス関数のコード比較から直接確定）。

---

## 4. フィードバック

判定条件ではない改善提案を優先順に挙げます。

1. **公開サイトアイコン生成時のユーザー SVG サーバー側ラスタライズ（[icon.ts](src/apps/web/src/server/publish/icon.ts#L91-L110)・[media.ts](src/apps/web/src/lib/files/media.ts#L62-L88)）の防御強化**
   - 画像変換（`publish/images.ts`）やサムネイル生成（`services/assets.ts`）では SVG を除外していますが、`icon.ts:91-110` だけは利用者アップロード SVG を直接 `sharp`（`librsvg`）に渡し最大 `density: 2400` で PNG 化しています。`isUnsafeSvg` は `<script>` 等を遮断するものの `<image href>`・`<use>`・`<filter>`・極端な縦横比を制限していません。`sharp@0.35.6` 内蔵 `librsvg` が外部アクセスや高負荷描画をどこまで防ぐかは未検証ですが、アイコン指定 SVG の追加検証やラスタ画像限定、あるいは DPI・描画時間の保守的制限を検討するとワーカー保護がさらに堅牢になります。
2. **初回配備時の Fly.io プロセス台数と [LAUNCH.md](src/docs/LAUNCH.md#L389) の整合確認**
   - [LAUNCH.md](src/docs/LAUNCH.md#L16)・§11 は「web を2台と worker を1台」と記載していますが、[fly.production.toml](src/infra/fly/fly.production.toml) には台数指定がなく、[deploy.yml](src/.github/workflows/deploy.yml#L99) も `flyctl deploy` のみです。初回配備時に実際の Fly.io で各プロセスが何台起動したかを `fly status` で確認し、必要に応じて `fly scale count` の手順を [LAUNCH.md](src/docs/LAUNCH.md) に補っておくと、予算・DB 接続数の想定ズレを防げます。
3. **3D 静止画 GET ルートの `If-None-Match` → `304 Not Modified` 対応**
   - [orgs/.../stills/[stillId]/route.ts](src/apps/web/src/app/api/v1/orgs/[orgId]/sites/[siteId]/stills/[stillId]/route.ts) と [share/.../stills/[stillId]/route.ts](src/apps/web/src/app/api/v1/share/[token]/stills/[stillId]/route.ts) は `etag` を返していますが `If-None-Match` を評価していません。`LA-C-103` の修正後に共有リンク側の `private, no-cache` が効くようになると毎回の再検証が飛ぶため、一致時に `304` を返すと S3 読み出しと帯域を抑えられます。
4. **S3 版履歴（[history.ts](src/apps/web/src/server/storage/history.ts#L116-L128)）のページ境界またぎソート補強**
   - `eachFile` は `ListObjectVersionsCommand` のページ単位で `sorted(page)` して同一キーを連結していますが、S3 互換ストレージ（Tigris Snapshot 等）で同一キーの版と削除マーカーがページ境界にまたがるケースに備え、1 キー分の全要素を集め終えてから `start(file)` 呼び出し直前にまとめてソートすると実装依存の並び順差に強くなります。
5. **公開解析 `POST /_m/e`（[collect.ts](src/apps/web/src/server/analytics/collect.ts#L287-L303)）の `ref_host` カーディナリティ上限**
   - `site_analytics_daily` の一意キーに `ref_host` が含まれるため、ランダムな参照元ホスト名や `utm_source` を大量送信されると、レート制限下でも日次の行数が増え得ます。日・サイトあたりのユニーク `ref_host` 上限を設けて超過分を集約する仕組みがあると、集計テーブル肥大化と成果画面の遅延を予防できます。

---

## 5. Claude Code に渡す依頼文

独立監査（サーバー・データ・課金・配備）で以下の指摘が出たため、修正と検証を行ってください。

### 対象となる指摘
- **`LA-C-101`（高）**：退会（[lifecycle.ts](src/apps/web/src/server/services/lifecycle.ts) の `withdrawAccount`）と組織削除ジョブ（[org-data.ts](src/apps/web/src/server/services/org-data.ts) の `createOrgDeleteHandler`）で、最終確認より前に `purgeOrgContent` が全ファイル・サイト・素材を削除してしまっている。また最終トランザクションで `orgDeletionBlocker`（有料・個別契約、他組織による拡張導入）を再確認していない。
- **`LA-C-102`（中）**：[proxy.ts](src/apps/web/src/proxy.ts) の `config.matcher` に 3D 静止画の `PUT` 経路が含まれず、上限 16 MB（`STILL_MAX_BYTES`）に対して 10 MB 超のボディが途中切断される。
- **`LA-C-103`（中）**：[security-headers.ts](src/apps/web/src/server/security-headers.ts) の `FILE_ROUTES` に 3D 静止画の `GET` 2 経路（`orgs/.../stills/[stillId]` と `share/.../stills/[stillId]`）が漏れており、`proxy.ts` の `no-store` と `API_CSP` がルート側の `cache-control` と `UPLOADED_FILE_CSP` を無効化している。
- **`LA-C-104`（中）**：[deploy-production.yml](src/.github/workflows/deploy-production.yml) の CI ゲートが `e2e (1/3)`〜`(3/3)` を検査しておらず、かつ `all(.conclusion == "success")` のため同一 SHA に過去の失敗チェックランが 1 件でもあると本番配備・ロールバックが詰まる。
- **`LA-C-105`（中）**：[billing.ts](src/apps/web/src/server/services/billing.ts) の課金処理（`startCheckout`・`changePlan`・`setCancellation`・`syncCustomer`）が `billing_accounts` の `FOR UPDATE` ロックを保持したまま複数の同期 Stripe API 呼び出しを行っており、遅延時に web の `idle_in_transaction_session_timeout`（60 秒）等でロールバックされ Stripe 側の副作用とローカル DB が不整合になり得る。
- **`LA-C-106`（中）**：[tenant.ts](src/apps/web/src/server/db/tenant.ts) の `asSystemWithin` が `finally` で無条件に `set_config` を実行するため、`fn()` 内で PostgreSQL エラーが起きてトランザクションがアボートした際に `25P02` で元のエラーを上書きしてしまう。
- **`LA-C-107`（低・任意）**：アーカイブ済みサイトに対する編集・フォーム・事業情報・拡張・計測設定・静止画保存 API の `archivedAt` 検査が欠けている。

### 求める結果
1. **`LA-C-101`**：
   - 組織削除の取り消しと削除ジョブが競合した場合に、取り消しが成功した組織のサイト・素材・ストレージファイルが一切失われないこと。
   - 退会とメンバー参加・有料契約開始・他組織の拡張導入が競合した場合に、退会が拒否された組織のデータが一切破壊されないこと、およびブロッカーがある組織が誤削除されないこと。
   - ストレージ削除の途中で障害が起きても再実行で孤立ファイルが残らず掃除できる性質は維持すること。
2. **`LA-C-102`・`LA-C-103`**：
   - 10 MB 超〜16 MB の静止画アップロードが途中切断されず受理でき、かつ管理画面ホスト検証・CSRF・セキュリティヘッダーが維持されること。
   - 静止画の取得 API 2 経路で `UPLOADED_FILE_CSP` と各ルート指定の `cache-control` が実際に返ること。
3. **`LA-C-104`**：
   - `deploy-production.yml` が本番必須の CI ジョブ（`e2e` を含む）の成功を確認し、かつ同一 SHA に過去の失敗・キャンセル試行があっても再実行で合格していれば通過し、過去 SHA へのロールバックも阻害されないこと（100 件超のチェックランへの配慮も含む）。
4. **`LA-C-105`**：
   - 課金の同期 Stripe 呼び出し中に PostgreSQL の行ロック・トランザクションを長時間保持せず、Stripe の遅延・一時失敗時にも `stripeCustomerId` や `checkoutSessionId` の記録欠落・多重 Checkout 発行・DB 接続枯渇を起こさないこと。二重申込防止・Webhook 冪等性・カード同期の既存仕様は維持すること。
5. **`LA-C-106`**：
   - `asSystemWithin` 内で PostgreSQL エラーが発生しても元のエラーコード・原因が失われず、`isWrongValue`・`isDatabaseUnavailable` 等の既存エラー処理が正しく働くこと。一方で正常終了やアプリ例外のみでトランザクションが継続可能な場合は必ず `app.bypass_rls` を元へ戻すこと。
6. **`LA-C-107`（対応する場合）**：
   - アーカイブ済みサイトに対する変更系 API の扱いを仕様と揃え、不要な変更・外部メール／Webhook 発火を止めること（アーカイブ解除と閲覧系は維持すること）。

### 必要な試験
- **競合再現試験（`LA-C-101`）**：
  - `org.delete` 実行開始後に削除を取り消す競合ケースで、組織のサイト・素材・ストレージファイルが無傷で残ることを検証する試験。
  - `withdrawAccount` と招待受諾・有料契約開始・他組織による拡張導入が競合するケースで、データ破壊および誤削除が起きないことを検証する試験。
- **プロキシ・セキュリティヘッダー試験（`LA-C-102`・`LA-C-103`）**：
  - [security-headers.test.ts](src/apps/web/src/server/security-headers.test.ts) と [proxy.test.ts](src/apps/web/src/proxy.test.ts) に、静止画 `PUT` と静止画 `GET` 2 経路の分類・ヘッダー・マッチャー挙動の試験を追加すること。
- **本番デプロイゲート試験（`LA-C-104`）**：
  - `actionlint` を通し、同一 SHA に失敗＋成功が混在する `check-runs` JSON、`e2e` の 1 シャードだけ失敗する JSON、全必須ジョブ成功の JSON に対する判定を確認すること。
- **課金耐障害試験（`LA-C-105`）**：
  - Stripe 応答遅延や途中失敗・同時 Checkout 要求でも DB トランザクションタイムアウトによる状態不整合や二重 Checkout が起きないことを検証する結合試験（既存の課金試験群・PgBouncer 試験を含む）。
- **RLS 復元・エラー伝播試験（`LA-C-106`）**：
  - `asSystemWithin` 内で PG エラー（不正 UUID 等）を起こした際に `25P02` ではなく元のエラーコードが返ること、および JS 例外（`AppError`）を `catch` して同一トランザクションを続行した場合に `app.bypass_rls` が確実に `'off'` へ戻っていることを検証する試験。
- 全修正後に既存の型・リント・ビルド・単体／結合・PgBouncer・E2E 試験がすべて通ることを確認し、証跡を更新してください。

### 守る境界
- RLS の強制（全テナント表の `FORCE ROW LEVEL SECURITY` と `voxigon_app` 非特権ロール）と PgBouncer トランザクションプール互換（セッション状態を持ち越さないこと）を崩さないこと。
- マイグレーションを追加する場合は前進のみ・ロールバック不要（旧版アプリが動く形）と `_journal.json` の単調増加を守ること。
- `AI_DRIVER=none` での公開方針（AI を画面・料金・法務に出さない）や既存の認証・2FA・CSP・SSRF 防御を弱めないこと。

---

## 6. 次回への引き継ぎメモ
- 本監査（#14 パート2/3）は `LA-C-101`（高）および `LA-C-102`〜`LA-C-106`（中）、`LA-C-107`（低）により差し戻し。
- 次回はまず `LA-C-101` の退会・組織削除の競合耐性（キャンセル時・他メンバー参加時・ブロッカー発生時の非破壊性）と再実行時の孤立ファイル掃除を最優先で再確認すること。
- `LA-C-102`・`LA-C-103` は `proxy.ts` マッチャーと `security-headers.ts` の `FILE_ROUTES` 双方で静止画ルート（`PUT` と `GET` 2 経路）とホスト／CSRF／CSP 防御の維持を確認すること。
- `LA-C-104` は `deploy-production.yml` の `check-runs` 判定が `e2e` 3 分割を含み、再実行成功やロールバックを妨げないことを実際のサンプル応答で確認すること。
- `LA-C-105` は `billing.ts` のロック設計変更によって二重 Checkout・同時プラン変更・Webhook 逆順着信・PgBouncer 下の挙動が退行していないか重点確認すること。
- `LA-C-106` は `asSystemWithin` 修正後にエラーコード伝播だけでなく、`AppError` 捕捉時の `app.bypass_rls` 復元漏れ（RLS 漏れ）がないことを必ず確認すること。
- RLS 基盤・2FA・SSRF 対策・フォーム通知承諾・拡張サンドボックス・Neon 接続基盤は今回良好と確認済みなので、次回は修正差分と影響範囲に集中して再監査できる。

