# syntax=docker/dockerfile:1
# 1つのイメージで web / worker / migrate を起動する（起動コマンドで切り替え）。
#   web:     node apps/web/server.js
#   worker:  node apps/web/dist/worker.mjs
#   migrate: node apps/web/dist/migrate.mjs
#   admin:   node apps/web/dist/admin.mjs operator grant <メールアドレス>
#            node apps/web/dist/admin.mjs doctor（設定と外部のサービスの点検。docs/LAUNCH.md）
# Docker Hub の制限を避ける場合: --build-arg NODE_IMAGE=mirror.gcr.io/library/node:22-bookworm-slim
ARG NODE_IMAGE=node:22-bookworm-slim

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /repo

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
COPY packages/site-schema/package.json packages/site-schema/
COPY packages/extension-sdk/package.json packages/extension-sdk/
COPY examples/sample-extension/package.json examples/sample-extension/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile

FROM deps AS build
ARG APP_VERSION=dev
ENV APP_VERSION=${APP_VERSION}
COPY . .
RUN pnpm --filter @voxigon/web build

FROM ${NODE_IMAGE} AS runtime
ARG APP_VERSION=dev
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 \
    APP_VERSION=${APP_VERSION} MIGRATIONS_DIR=/app/apps/web/drizzle \
    SITE_RUNTIME_DIR=/app/apps/web/dist/site-runtime FONTS_DIR=/app/apps/web/dist/fonts
# 前に立つ中継サーバーが使い回す接続を、アプリの側から早く閉じない（既定は5秒。閉じるのと送信が重なると、その送信が失敗する）。
# 終了にも同じだけかかるので、infra/fly/ の kill_timeout より短くする
ENV KEEP_ALIVE_TIMEOUT=30000
WORKDIR /app
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/dist ./apps/web/dist
COPY --from=build --chown=node:node /repo/apps/web/drizzle ./apps/web/drizzle
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/web/server.js"]
