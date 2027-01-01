# 運用手順（環境・鍵・配備・切り戻し・バックアップ）

公開した後の作業の手順。**はじめて公開するときは [公開の手順](LAUNCH.md) から始める。** 本番の値（鍵・接続文字列・顧客情報）はここに書かない。監視・通知は15章、切り戻しは4章、バックアップと復元は5章（いずれも M10 で演習済み）、運用引き渡しと本番公開は16章、ログインの保護（2段階認証）と応答ヘッダーは17章。**データベース（Neon）の設定・マイグレーションの予行・復元・費用・監視は [データベース](DATABASE.md)**。

## 1. 環境の分離

| 環境 | `APP_ENV` | DB | ストレージ | 鍵の置き場所 |
|---|---|---|---|---|
| 開発 | development | ローカル `mirai_dev` | local（`.data/storage`） | `apps/web/.env`（例示値） |
| 自動試験 | test | 試験ごとに一時DBを作成・削除 | local（一時ディレクトリ） | CI の環境変数（例示値） |
| ステージング | staging | ステージング専用DB | S3互換（専用バケット） | 配備先の秘密管理 |
| 本番 | production | 本番専用DB | S3互換（専用バケット） | 配備先の秘密管理 |

ステージングと本番は鍵・DB・バケット・請求設定を共有しない。

## 2. 環境変数

一覧と既定値は `apps/web/.env.example` と `apps/web/src/server/config.ts`。配備先に設定する値の見本は [`infra/fly/settings.env.example`](../infra/fly/settings.env.example)、値の手に入れ方は [公開の手順](LAUNCH.md) 2章。名前だけで値が空のものは、設定していないのと同じに扱う。ステージング・本番で必須の値:

| 変数 | 内容 |
|---|---|
| `APP_ENV` | `staging` / `production` |
| `APP_BASE_URL` | 管理画面の公開URL（https 必須） |
| `APP_VERSION` | 配備したコミットSHA（CIが設定。`/api/health` で確認できる） |
| `DATABASE_URL` | アプリ（web・worker）の PostgreSQL 接続文字列。接続ロールは superuser でも BYPASSRLS でもないこと（下記「DBロール」）。別のコンピューターへの接続は、証明書を確かめる暗号化（`sslmode=verify-full` か `require`）が必須 |
| `DATABASE_DIRECT_URL` | マイグレーション・バックアップ用の、プールを通さない接続文字列。`DATABASE_URL` が Neon のプール接続（`-pooler`）なら必須。省くと `DATABASE_URL` を使う。値の作り方は [データベース](DATABASE.md) 2章 |
| `SESSION_SECRET` | 32文字以上の乱数。例: `openssl rand -base64 48` |
| `DATA_ENCRYPTION_KEY` | 保存する連携の秘密（CRM の署名鍵など）の暗号化（AES-256-GCM）と、資料のリンクの署名に使う32文字以上の乱数。2段階認証の認証アプリのキーもこの鍵で暗号化する。`SESSION_SECRET` と別の値にする。そのまま変えると、保存した秘密を読めなくなる（2段階認証の利用者は認証アプリのコードでログインできなくなる）。入れ替えは下の「暗号化の鍵の入れ替え」の手順で行う |
| `STORAGE_DRIVER=s3`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_ENDPOINT`, `S3_REGION` | S3互換ストレージ。鍵には、バケットのファイルの読み書き・削除・一覧の権限が要る。Tigris を `fly storage create` で作ると、`BUCKET_NAME`・`AWS_ENDPOINT_URL_S3`・`AWS_ACCESS_KEY_ID`・`AWS_SECRET_ACCESS_KEY` が自動で設定される。`S3_REGION` 以外の `S3_` の4つを1つも設定していなければ、そちらをそのまま使う |
| `MAIL_DRIVER=smtp`, `SMTP_URL`, `MAIL_FROM` | 招待・パスワード再設定・メール確認の送信（`log` は送信しない模擬で、ステージング・本番では起動を拒否）。本番では、通信を暗号化できない（STARTTLS に応じない）メールサーバーには送らない。自社のネットワーク内の中継サーバーなど、暗号化しない場合だけ `SMTP_URL` の末尾に `?requireTLS=false` を付ける。送信事業者は D-03 |
| `AI_DRIVER=none` | AI なしで動かす。画面・料金・規約のどこにも AI を出さない。本番で使うモデルが基準（R03）を満たすまではこちら |
| `AI_DRIVER=openai_compatible`, `AI_BASE_URL`, `AI_MODEL`, `AI_MODEL_REVISION`, `AI_API_KEY`, `AI_PRICE_INPUT_YEN_PER_MTOK`, `AI_PRICE_OUTPUT_YEN_PER_MTOK` | AI を付けるとき（[公開の手順](LAUNCH.md) 17章）。`simulated` は模擬で、ステージング・本番では起動を拒否する。モデル・配信方法は D-05。鍵は秘密管理に置く |
| `SITES_BASE_DOMAIN` | 公開サイトのサブドメインの親（管理画面と別の登録ドメイン。localhost は起動を拒否）。D-01 |
| `CERT_DRIVER=fly`（`FLY_APP_NAME`・`FLY_API_TOKEN`）または `on_demand`（`TLS_ASK_TOKEN`） | 独自ドメインの証明書（`simulated` は模擬で、ステージング・本番では起動を拒否）。「8. 公開・ドメイン・証明書」 |
| `DOMAIN_A_RECORDS`, `DOMAIN_AAAA_RECORDS` | お客様が独自ドメイン（www なし）を向ける先。`CERT_DRIVER=fly` では必須（`fly ips list` の v4 と v6）。違う番号を書くと、お客様のドメインがほかのサーバーへ向くので、`doctor` が DNS と比べて注意を出す |
| `APP_EXTRA_HOSTS` | 開いた人を `APP_BASE_URL` へ移す、ほかの住所（カンマ区切り）。本番では `www.` の付いた管理画面の住所と、`SITES_BASE_DOMAIN` そのもの |
| `BILLING_DRIVER=stripe`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_PERSONAL_MONTHLY`, `STRIPE_PRICE_TEAM_MONTHLY` | 契約・請求（本番は必須。`none` は本番で起動を拒否）。本番は本番の鍵（`sk_live_`／`rk_live_`）と `STRIPE_API_BASE=https://api.stripe.com` だけ、ステージングはテストの鍵（`sk_test_`／`rk_test_`）だけを受け付ける。価格と Webhook は `billing setup` で作り、表示された行を設定する（年払いの価格・`STRIPE_PORTAL_CONFIGURATION`・`STRIPE_TAX_RATE_ID` を含む）。アカウントと料金は D-10。「13. 契約・請求」 |
| `LEGAL_SELLER`, `LEGAL_REPRESENTATIVE`, `LEGAL_ADDRESS`, `LEGAL_PHONE`, `LEGAL_EMAIL`, `LEGAL_PROCESSORS` | 運営する会社と、個人情報を預ける会社（本番は必須）。`/legal`・`/terms`・`/privacy` にそのまま表示する。事業者を変えたら `LEGAL_PROCESSORS` も変える |
| `CLIENT_IP_HEADER` | 回数制限に使う利用者IPのヘッダー。Fly.io は `fly-client-ip`（`infra/fly/` で設定済み）。既定の `x-forwarded-for` は右端の値を使う |

設定しなくても安全な値で動くもの（変えるときだけ設定する。17章）:

| 変数 | 内容 | 未設定のとき |
|---|---|---|
| `SESSION_IDLE_HOURS`・`SESSION_MAX_HOURS` | ログインが終わるまでの時間。前者は使わないとき、後者は使っていても | 336（14日）・720（30日） |
| `OPS_REQUIRE_TWO_FACTOR` | 運営者の画面（`/ops`）に2段階認証を必須にする | 本番は必須、ほかは任意 |
| `CSP_MODE` | 管理画面が許可していない読み込みを、止める（`enforce`）か、記録だけにする（`report-only`）か | `enforce` |
| `HSTS_MAX_AGE`・`HSTS_PRELOAD` | ブラウザに https だけで開かせる秒数と、ブラウザの一覧への登録の同意 | 31536000（1年）・`false` |
| `DATA_ENCRYPTION_KEY_PREVIOUS` | 鍵を入れ替える間だけ設定する、入れ替える前の鍵 | なし |

起動時の検査（`src/instrumentation.ts`）に不合格なら、web は終了コード1で停止し、問題点をすべてログに出す。配備の前に動くマイグレーションも同じ検査をするので、足りない値があれば、動いている版を止める前に配備が止まる。

**点検**：`node apps/web/dist/admin.mjs doctor` は、設定と外部のサービス（データベース・保存先・メール・決済・証明書・DNS）を一度に確かめ、直し方を出す。お客様への影響はなく、費用もかからない。書き込みは保存先への試験用のファイル1つだけで、すぐに消す。`--mail <アドレス>` を付けると、メールを1通送る。設定を変えたときと、様子がおかしいときに使う。

### 暗号化の鍵の入れ替え

`DATA_ENCRYPTION_KEY` を替えるのは、漏れた疑いがあるときと、定期的な入れ替えのとき。保存した秘密を読めなくしないため、次の順に行う。

1. 新しい鍵を作る（`openssl rand -base64 48`）。秘密管理で、今の鍵を `DATA_ENCRYPTION_KEY_PREVIOUS` に移し、新しい鍵を `DATA_ENCRYPTION_KEY` に設定して、Web とワーカーを配備する。以後は両方の鍵で読め、新しく保存する値は新しい鍵で暗号化する。古い版と新しい版が並んで動く間（配備の数十秒）は、新しい鍵で保存した値を古い版が読めずに操作が失敗することがある。もう一度試せば通る。
2. 保存済みの値を暗号化し直す：`node apps/web/dist/admin.mjs ops reencrypt`。件数を表示し、すべて読めれば終了コード 0。何度実行してもよい。監査ログ（`platform.reencrypt`）に残る。
3. 「どちらの鍵でも読めない値があります」（終了コード 1）と出たら、そこで止めて原因を調べる。以前に鍵を取り違えて保存した値の可能性がある。古い鍵を捨てない。
4. **8日待ってから** `DATA_ENCRYPTION_KEY_PREVIOUS` を外して配備する。古い鍵で署名した資料のリンク（7日間有効）が切れるのを待つため。鍵が漏れた疑いがあるときは待たずに外す（送付済みの資料のリンクは開けなくなる）。
5. `/api/health` の `encryptionKey` が ok であることを確かめる。

鍵と一緒に DB の複製も漏れた疑いがあるときは、入れ替えだけでは足りない。保存していた秘密そのもの（CRM と拡張の署名鍵、検索データの接続、2段階認証）を作り直す。

入れ替える前に取ったバックアップは、古い鍵で暗号化した値を含む。**そのバックアップを残している間は、古い鍵も秘密管理に残す**。復元するときは古い鍵を `DATA_ENCRYPTION_KEY_PREVIOUS` に設定し、2 からやり直す。

### DBロール（組織間の分離）

組織のデータは PostgreSQL の行単位セキュリティ（RLS、全テナント表で FORCE）で分離する。superuser と BYPASSRLS 属性のロールは RLS を迂回するため、アプリの接続には使わない。

- 作成例（管理ロールで実行）: `infra/db/init-app-role.sql`（ローカル・CIはこのファイルで `mirai` ロールを作る）。Neon では `infra/db/neon-setup.sql` で、表の持ち主（`voxigon_owner`）とアプリ（`voxigon_app`）の2つを作る（[データベース](DATABASE.md) 2章）。
- 検出: `/api/health` の `checks.tenantIsolation` が `error` になり、HTTP 503 を返す（配備の稼働確認で止まる）。`pnpm setup:local` も停止する。詳しく調べるには `pnpm db:doctor`（イメージでは `node apps/web/dist/admin.mjs db doctor`）。接続・暗号化・ロール・分離・マイグレーションを読み取りだけで診断し、直し方を表示する。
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
4. `GET /api/health` が `status: ok` かつ `version` が対象SHAであることを確認する。はじめての配備と、接続文字列を変えたときは `db doctor` も実行する（2章「DBロール」）。

Fly.io へは、GitHub の **Actions** がこの順序で配備する。はじめての配備の準備（アプリ・ドメイン・鍵）は [公開の手順](LAUNCH.md) にある。

| ワークフロー | 動くとき |
|---|---|
| **Deploy staging** | 手で実行したとき。リポジトリの変数 `STAGING_DEPLOY_ENABLED` が `true` なら、`main` の CI が通るたびにも動く |
| **Deploy production** | 手で実行したときだけ。`sha` に、`main` にあって CI に合格したコミットを40文字で入れる |

- **Deploy production** は、そのコミットの push で動いた CI の実行が緑のときだけ進む（`.github/scripts/release-check.sh`）。E2E を含むすべてのジョブの合格が要る。失敗したジョブを再実行して緑になれば通る。プルリクエストの CI は `main` と合わせた別のコミットの検査なので、数えない。止まったときは、次にすることと実行のリンクがログに出る。
- 1つのコミットにつきイメージは1つ。最初の配備で作って GHCR（`ghcr.io/<owner>/voxigon:<SHA>`）に残し、配備のたびに Fly.io の置き場（`registry.fly.io/<アプリ>:<SHA>`）へ写す。本番では、ステージングで動いたものと同じイメージが動く。
- **Deploy** のチェックを外すと、イメージを写すだけで配備しない。
- 最後に、`/api/health` がその SHA と `status: ok` を返すことまで確かめる。
- 必要なもの：GitHub の環境（`staging`・`production`）ごとに、秘密 `FLY_API_TOKEN` と変数 `APP_BASE_URL`。
- 大きさと秘密ではない設定は `infra/fly/fly.production.toml`・`fly.staging.toml`。台数はファイルに書けないので、最初の配備の後に `fly scale count` で決め、`fly status` で確かめる（[公開の手順](LAUNCH.md) 11章。本番は web 2台と worker 1台）。地域は、データベースと同じシンガポール（`sin`。[データベース](DATABASE.md) 2章）。
- 鍵などを変えるときは、変える行だけを書いたファイルを `fly secrets import -a <アプリ> < <ファイル>` で送る。動いている版がその値で起動し直す。

### ステージング相当のローカル確認（配備先がなくても同じイメージを検証する）

```bash
docker build -t voxigon:local --build-arg APP_VERSION=$(git rev-parse --short HEAD) .
# staging.env に APP_ENV=staging と S3互換ストレージ（MinIO 等）・専用DB（非特権ロール）・SMTP（Mailpit 等の受信箱）を設定
docker run --rm --network host --env-file staging.env voxigon:local node apps/web/dist/migrate.mjs
docker run -d --network host --env-file staging.env voxigon:local
docker run -d --network host --env-file staging.env voxigon:local node apps/web/dist/worker.mjs
curl localhost:3000/api/health
```

## 4. 切り戻し（配備の失敗。M10 で演習済み）

配備の後、稼働確認（`/api/health` が 200・`status: ok`、ワーカーの `/health` が 200）が通らない、または主な画面・公開サイトが動かないときは、**原因を調べる前に直前の版へ戻す**。担当は運営者。戻した後に原因を調べ、修正した版を改めて配備する。

1. 直前に稼働していた版（コミットの SHA）を確かめる。**Actions** の **Deploy production** の実行の一覧か、`fly releases --image -a <アプリ>`（イメージの名前の最後が SHA）。ステージング相当の手元の環境：`docker inspect --format '{{.Config.Image}}' <コンテナ>` を配備のたびに記録しておく。
2. 直前の版を Web・ワーカーの両方へ配備する。**Deploy production** に直前の SHA を入れて実行する（同じイメージを使うので、作り直さない）。GitHub が使えないときは、手元から `fly deploy --config infra/fly/fly.production.toml --image registry.fly.io/<アプリ>:<直前のSHA>`。手元：`docker rm -f <web> <worker>` の後、直前のタグで `docker run` し直す（環境変数は直前の版と同じもの）。
3. 稼働確認：`curl -fsS https://<管理画面のホスト>/api/health`（`checks` がすべて ok）、`curl -fsS https://<サブドメイン>.<SITES_BASE_DOMAIN>/_m/health`、ワーカーの `/health`。ログインと公開サイトの表示を1件ずつ確かめる。
4. 記録：失敗した版・戻した版・失敗を検出した時刻・戻した時刻を進行台帳（本番は運用の記録）に書く。

- マイグレーションは前進のみ。列の削除・型変更は「追加 → 移行 → 旧列の参照停止 → 次の版で削除」の2段階で行い、1版前のアプリが新しいスキーマで動く状態を保つ。これにより切り戻しでDBを戻す必要をなくす（新しい版で追加した表・列は、戻した版からは使われないだけで害はない）。
- ジョブは少なくとも1回実行される。旧版ワーカーが処理中だったジョブはリース切れ後に新版が再実行する。
- 設定の誤り（必須の環境変数の不足・本番で禁止の値）で新しい版が起動を拒否した場合も、同じ手順で戻してから設定を直す。

## 5. バックアップと復元（M10 で演習済み）

初期の復旧目標は **RPO 24時間・RTO 4時間**（R12）。復元の判断は製品責任者、作業は運営者。連絡先は D-12 で決める（決まるまでは運営者のメール＝`ops.alert` の宛先と製品責任者）。

### 取得

- **DB**：配備先のマネージドDBの自動バックアップ（毎日以上、保持は D-11。Neon は時刻を選べる復元と毎日の控え：[データベース](DATABASE.md) 2章の手順8・4章）に加え、毎日1回、論理バックアップを取る。**組織のデータは FORCE RLS のため、そのままの `pg_dump` は「row-level security policy」で失敗する**。アプリと同じ全組織の読み取り（`app.bypass_rls`）を付け、**プールを通さない接続**で取る（Neon は `DATABASE_DIRECT_URL`。使っていなければ `DATABASE_URL`）：

  ```bash
  PGOPTIONS='-c app.bypass_rls=on' pg_dump --format=custom --enable-row-security \
    "$DATABASE_DIRECT_URL" > backup-$(date -u +%Y%m%dT%H%MZ).dump
  ```

  取ったファイルは顧客のデータを含む。アクセスを絞った別のバケット（暗号化あり・削除の保護あり）にだけ置き、リポジトリ・チャット・手元の共有フォルダには置かない。
- **ストレージ**：バケットの版の保存（バージョニング）をオンにする。消したファイルと上書きしたファイルが、29日のあいだ残る。Tigris（Fly.io の `fly storage create`）では、`fly storage dashboard <バケット名>` で開く画面の **Bucket Settings** → **Storage Settings** で種類を **Snapshot** に変える（後から変えられる。追加の料金は、残っているファイルの分だけ）。オンになっていないと、`doctor` が知らせる。
  - 消したファイルを戻す：`node apps/web/dist/admin.mjs files restore <日時>` で件数と名前を確かめ、`--apply` を付けて戻す。日時は `2026-12-24T09:00+09:00` の形。DB も同じ時刻へ戻すときだけ使う。DB をそのままにして使うと、その間に利用者が消したファイルまで戻る。削除した素材と以前の版のファイルは、どの画面からも開けないまま、組織を削除するまで残る。削除した組織のファイルは、消すジョブがもうないので残り続ける。
  - 残した版は、毎日の掃除のジョブ（3:43）が消す。30日を過ぎて残さないのは、プライバシーポリシーの「30日以内にバックアップからも消えます」に合わせるため。バケットの自動削除の規則（ライフサイクル）は要らない。
  - 事業者の障害に備えた控えは、事業者の複製に任せる（Tigris は複数の地域に置く）。別の事業者にも置くなら、毎日 `aws s3 sync` で別のバケットに写す。`public/`・`runtime/`・`org/` のファイルは内容のハッシュ・版ごとのキーで上書きされないので、写すだけで公開版の一覧（manifest）と一致する。
- **鍵**：`SESSION_SECRET`・`DATA_ENCRYPTION_KEY`・決済・SMTP などの鍵は秘密管理機能にあり、バックアップには入れない。**`DATA_ENCRYPTION_KEY` を失うと、保存した秘密（CRM・拡張・検索データの接続）は復号できない**（利用者に設定し直してもらうしかない。2段階認証の利用者は、リカバリーコードでログインして設定し直す）。秘密管理機能の側で別に保管する。鍵を入れ替えた後も、入れ替える前のバックアップを残している間は古い鍵を残す（2章）。

### 空の環境へ復元する

時刻を記録しながら進める（RTO は開始から6の確認までの時間、RPO は障害の時刻と使ったバックアップの時刻の差）。**Neon では、まず時刻を選んだ復元か毎日の控えを使う**（[データベース](DATABASE.md) 4章）。1と2の代わりにそれを行い、4から先は同じ。論理バックアップから Neon に戻すコマンドも同じ章にある。

1. 新しい DB を作る（`createdb <新DB名>` か配備先の画面）。接続ロールは2章のとおり NOSUPERUSER・NOBYPASSRLS で、DB の所有者にする。
2. DB を戻す：

   ```bash
   PGOPTIONS='-c app.bypass_rls=on' pg_restore --no-owner --exit-on-error \
     --dbname "$NEW_DATABASE_URL" backup-XXXX.dump
   # バックアップより新しいマイグレーションを適用。2つとも新しい DB にする
   # （DATABASE_DIRECT_URL に古い値が残っていると、古い DB を変更してしまう）
   DATABASE_URL="$NEW_DATABASE_URL" DATABASE_DIRECT_URL="$NEW_DATABASE_URL" node apps/web/dist/migrate.mjs
   ```

3. ストレージを戻す：バケットが残っていれば、DB を戻した時刻から後に消したファイルを `files restore <その時刻> --apply` で戻す（上の「取得」）。バケットごと失ったときは、新しいバケットを作り、控えのバケットから `aws s3 sync` で写す。
4. 障害の前と同じ版（イメージの SHA）で Web とワーカーを起動する。環境変数は `DATABASE_URL`・`DATABASE_DIRECT_URL`・`S3_BUCKET`（と接続先）だけを新しい環境に変え、鍵は秘密管理機能の同じものを使う。
5. 稼働確認：`/api/health` の `checks` がすべて ok（**`encryptionKey` が error なら `DATA_ENCRYPTION_KEY` が違う**。鍵を直して再起動する）、ワーカーの `/health`、公開サイトの `/_m/health`。
6. 確認（外部の端末から）：公開サイトのトップ・写真・3D の表示、問い合わせの送信（受付の記録と通知メール）、管理画面へのログイン、公開を1回。
7. DNS・独自ドメインを新しい環境へ向ける（D-01）。証明書は配備先で再発行されるまで数分かかる。
8. 記録：使ったバックアップの時刻、復元の開始・終了の時刻、確かめた項目を運用の記録（演習は進行台帳と証跡）に残す。

- バックアップの後に受け付けた問い合わせ・公開・契約の変更は戻らない（RPO の範囲）。決済サービスの状態は照合（13章）で取り直す。
- 復元した DB に「送信待ち」のメールや「実行中」のジョブがあれば、ワーカーがそのまま続ける（同じメールが2回届くことがある）。

## 6. ジョブの運用

- 状態: `queued` → `running` → `succeeded` / `failed` / `cancelled`。
- 失敗の再試行は指数バックオフ（1秒・2秒・4秒…上限5分）で `max_attempts` まで。メール（`email.send`）は300回で、約1日のあいだ送り直す（15章「メールを送れないとき」）。
- 停止したワーカーのジョブはリース（既定30秒）切れ後に別ワーカーが再取得する。
- 毎日 3:43（日本時間）に `system.maintenance` が、使わなくなった記録を消す（対象と日数は14章）。結果はログ `maintenance.done` に件数で出る。最後まで失敗すると `ops.alert`（`job.failed`）で知らせる。次の日の分は先に予約されるので、1日失敗しても止まらない。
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

### P1 の手順・描画の確認・推論サービスの記録との照合（P1）

- **はじめての下書き**：`AI_DRAFT=design`（既定、T-183）は、①見た目・色・3D で見せる物・ページの構成、②各ページの文章（同時に `AI_P1_PAGE_CONCURRENCY` 件まで）の順に推論し、3D と配置は規則で組み立てる。作っている途中のサイトは `ai_runs.progress` に置き、終わると消す。`AI_DRAFT=pipeline` にすると、下の `AI_PIPELINE` の手順で作る。
- **会話で 3D と見た目を変える**（T-184）：`AI_DRAFT=design` のとき、「3Dをケーキに変えて」「もっと落ち着いた雰囲気に」のような依頼は、3D・色・明暗・見た目・見せ方だけを決める短い推論（1 回）で受け、組み立ては規則で行う。ほかの依頼と、3D に自分のモデルを使っているサイトは、これまでの部分修正で受ける。手順の版は `ai_runs.prompt_version` の `restyle-…`。
- **手順の切り替え**：`AI_PIPELINE=p0`（既定、監査済み）／`p1`（構造化した計画・根拠の確認・部品単位の文脈）。p1 への切り替えは、本番の候補のモデルで保留の課題の評価（R03）が基準を満たし、製品責任者が承認してから（[P1 の証跡](evidence/P1-ai.md)）。`AI_P1_PAGE_CONCURRENCY`（既定 3）は P1 の初稿で同時に送るページの推論の数で、推論サービスの同時の数の制限に合わせる。
- **描画の確認と修正**：`AI_RENDER_REVIEW=off`（既定）／`on`。on はワーカーに Chromium と公開用の 3D 実行部品（`dist/site-runtime`）が要る。本番のワーカーの像には入っていない（P2）。ワーカーの束ね（`dist/worker.mjs`）はブラウザの部品（`@playwright/test`）を含まず、実行の場所から読めるときだけ使う。描画できないとき（部品・ブラウザ・実行部品がない）は検証済みの初稿をそのまま保存し、実行の手順の版に確認の版を残す（ログ `ai.render_review` の `error`）。描画の部品を渡していない処理では `ai.render_review_unavailable` を記録して確認を飛ばす。最初の描画・修正の推論・描き直しは 1 つの期限（`AI_RENDER_REVIEW_MS`、既定 90000）で数え、期限が来たら進行中の描画（ブラウザの文脈）と推論を止め、新しい推論を始めずに最良の検証済みの候補（少なくとも検証済みの初稿）を保存する（ログ `ai.render_review` の `expired` に期限が来た段）。利用者の中止は期限と区別し、初稿を保存せずに中止として記録する。確認の期限はジョブの残り時間を超えない。残りがなければ確認を飛ばして検証済みの初稿を保存する（ログ `ai.render_review_skipped`）。
- **AI のジョブの制限時間**：設定ではなく、1 回の推論の上限（`AI_TIMEOUT_MS`、既定 120000）と手順から決まる。既定の値では、P0 の手順と、P1 の部品・ページを選んだ修正・翻訳が 270 秒、P1 の範囲を選ばない修正と、`AI_DRAFT=design` の初稿が 510 秒、P1 の初稿が 750 秒。`AI_RENDER_REVIEW=on` の P1 の初稿は、確認の期限（`AI_RENDER_REVIEW_MS`）と保存の余裕 5 秒を足す（既定で 845 秒）。制限時間・利用者の中止・ロックの喪失の後に届いた推論の返事は、保存も提案もしない（利用量は記録する）。
- **要求に足す項目**：`AI_REQUEST_EXTRA` に JSON のオブジェクトで、思考（thinking）の制御・標本の取り方だけを足せる（`chat_template_kwargs`・`reasoning_effort`・`reasoning`・`top_p`・`top_k`・`min_p`・`presence_penalty`・`frequency_penalty`・`repetition_penalty`・`seed`）。出力の上限・数・形式・宛先（`max_tokens`・`n`・`stream`・`response_format`・`model` など）は起動の検査で拒否する。思考が既定で on のモデル（Qwen3.8・Qwen4・DeepSeek の API）は JSON の生成に `{"chat_template_kwargs":{"enable_thinking":false}}` などで切る（[モデルの候補](evaluations/p1/MODELS.md)）。
- **評価**：`pnpm ai:eval --suite dev|heldout --pipeline p0|p1|design|design+p1 [--review on] [--label hosted-real-model] --out <表.md> --json <結果.json> --docs-dir <dir>`。比較の決まりは [PROTOCOL.md](evaluations/p1/PROTOCOL.md)。評価に顧客のデータを使わない（課題は架空）。
  - `--suite heldout` は R03 の判定の集合（`heldout-2026-12-10.1`）。保留の課題は最後の候補の判定にだけ使う。
  - 判定の集合は、候補の評価の前に `pnpm ai:eval --write-freeze` で 1 回だけ凍結する（記録がすでにあれば書かない）。
  - 退役した `heldout-2026-12-09.1` は、`--suite heldout-2026-12-09.1` で診断にだけ使える（評価表に「R03 の判定に使えない」と出る）。
  - 保留の課題の結果を見て実装を直したら、その集合を退役させ、新しい集合を作って凍結し直す。
- **単価**（P1-A-002）：実推論（`AI_DRIVER=openai_compatible`）は `AI_PRICE_INPUT_YEN_PER_MTOK`・`AI_PRICE_OUTPUT_YEN_PER_MTOK`（100 万トークンあたりの円）の両方が必須。未設定・空の値は「単価が分からない」で、0（明示の無料）とは扱わない。ステージング・本番は未設定なら起動を拒否し、開発でもワーカーは推論サービスに要求を送らずに依頼を `ai_pricing_unknown` で失敗にする（押さえも作らない）。評価（`pnpm ai:eval`）も実推論では単価を求める。手元の配信など無料の推論は 0 を明示する。`simulated` は未設定なら 0。
- **推論サービスの前提の確かめ**（P1-D13-2）：`pnpm --filter @voxigon/web exec tsx scripts/ai-token-bound.ts --out requests.jsonl` の後、評価用の設定で `pnpm --filter @voxigon/web exec tsx scripts/ai-provider-check.ts --requests requests.jsonl --out check.md`（報告の入力トークン数が見込み以下・出力が `max_tokens` 以下・`finish_reason`・要求の ID。有料の推論サービスでは原価が出る）。
- **推論サービスの記録との照合**（P1-D13-5）：推論ごとに記録の ID を要求の見出し `AI_CLIENT_REQUEST_ID_HEADER`（既定 `X-Client-Request-Id`、空なら送らない）で送り、推論サービスの要求の ID（`x-request-id`、なければ本文の `id`）を `ai_run_calls.provider_request_id` に残す。押さえたまま（`unconfirmed`、1 時間より前の `pending`）の推論は、推論サービスの利用の記録（JSON の配列か CSV。項目 `request_id`／`requestId`／`id`、`input_tokens`／`prompt_tokens`、`output_tokens`／`completion_tokens`）で精算する：
  ```bash
  node apps/web/dist/admin.mjs ai reconcile usage.csv --dry-run   # 何が精算されるかだけを表示
  node apps/web/dist/admin.mjs ai reconcile usage.csv             # 精算（冪等。同じ記録を何度流しても同じ）
  ```
  原価は記録のトークン数×**推論の時の単価**（押さえと一緒に `ai_run_calls` に残した単価。移行 `0023`。今の設定の単価は使わないので、単価を変えた後に届いた記録も推論の時の単価で精算する。明示の 0 円は 0 で精算する）。推論の時の単価が記録にない推論（移行 `0023` より前の推論）は、原価を決められないので精算せず押さえたまま、理由を表示してコマンドは 1 で終わる（少なく数えない）。照合は判断の前に、記録の ID（送った記録の ID・推論サービスの ID）を推論に解決し、推論ごとに 1 回だけ判断する（記録の並び順に依らない）：同じ推論の 2 つの ID に同じ利用量なら 1 回だけ精算し、違う利用量なら精算せず衝突（`usage_mismatch`）として報告する。1 つの ID が複数の推論に当たるときは、その推論をどれも精算しない（`ambiguous_id`）。衝突があればコマンドは 1 で終わる。記録のない押さえは押さえたまま。精算ごとに監査履歴 `ai.usage_reconciled`（前の状態・押さえ・原価・トークン数・記録の出所）。推論サービスの記録の書き出しの形式・保存期間は D-05 の契約で確かめる。
- **記録の負荷**：押さえ・精算は推論 1 回あたり DB の書き込み 2 回（手元の計測で p50 約 3 ms ずつ。`scripts/ai-ledger-latency.ts`）。

### 上限・停止・障害時

- 組織の月間上限（円）: 契約を管理する配備（`BILLING_DRIVER=stripe`）ではプランの値（13章の表）、管理しない配備では `AI_MONTHLY_BUDGET_YEN`。Enterprise の契約は `plan limits <組織のURL名> aiMonthlyBudgetYen=<円>` で変える（13章）。ほかの組織を個別に変えるときは、管理ロールで `update organizations set ai_monthly_budget_yen = <円> where id = '<組織ID>';`（`null` でプランの値に戻す）。上限に達した依頼は 402（`ai_budget_exceeded`）。
- メールアドレスの確認（D-13）: 確認していない人の AI の依頼（初稿・部分修正・翻訳）は 403（`email_unverified`）。手動の編集・保存はできる。確認メールは「AIに依頼」の欄から再送できる（`POST /api/v1/auth/verify-email/resend`、1人1時間に3回まで）。招待の受諾（招待のメールの URL）でも確認済みにする。
- 利用者ごとの無料の枠（D-13）: 有料の契約のない組織（契約の状態 `free`）での AI の原価は、依頼した人の無料の枠から引く（`ai_runs.charge = 'personal'`）。枠は1人1つで、組織をいくつ作っても・加わっても増えない。月の区切りは Asia/Tokyo。金額は `AI_FREE_ALLOWANCE_YEN`（円）。**未設定は 0（無料の AI なし）**で、上限なしにはしない。本番の金額は P1 の原価・品質の計測の後に製品責任者が決める（台帳の D-13）。**作業の前の確保（再監査の指摘 3）**：受付の時に、1回の依頼（再試行を含む）が使える上限 `AI_FREE_RUN_MAX_YEN`（未設定は枠と同じ。枠より大きければ枠に切り詰める。本番の値は P1 の後）を枠から確保し（`ai_runs.reserved_micro_yen`）、残りが確保の額に足りなければ 402（`ai_free_allowance_exhausted`、残り・確保の額・戻る日 `resetAt` 付き）。ジョブは推論の前ごとに「これまでの原価（前の試行の分を含む）＋この推論の最悪の原価」が確保を超えないことを確かめ、超えるなら推論せずに止める（`ai_run_budget`、再試行しない、下書きは変わらない）。最悪の原価は、入力＝送る文章の UTF-8 のバイト数＋会話の書式の分（1メッセージ16・全体64トークン。バイト単位の BPE では各トークンが1バイト以上）、出力＝`AI_MAX_OUTPUT_TOKENS` で見積もる。待機中・実行中の間は確保の額を、終わったら（成功・失敗・中止・取り残しの確定）実際の原価だけを枠から引く（精算。残りは戻る）。**確かめられない原価（再監査の指摘 4）**：推論1回ごとに `ai_run_calls` へ記録する。推論の前に最悪の原価を押さえ（`pending`、確保の判定は実行の行をロックして、前の試行・中断した推論の押さえも数える）、推論の後に、推論サービスが利用量（`usage.prompt_tokens`・`completion_tokens`、0 以上の整数）を報告すれば実際の原価で精算する（`settled`。明示の 0 は 0）。利用量の報告がない・不正（負・小数・文字列・片方だけ）・送った後の時間切れ・応答の途中の切断・中止など、要求が届いた可能性があって利用量を確かめられないものは押さえた額のまま残す（`unconfirmed`）。HTTP の誤りの応答（408・429・ほかの 4xx・5xx）は要求が届いているため、状態コードだけでは原価なしとしない（再監査の指摘 5）：応答に確かな利用量の報告（明示の 0 を含む）があればその原価で精算し、なければ押さえたまま残す。推論サービスごとの「原価なし」の保証は P1 で確かめるまで使わない。再試行の可否は精算と別に状態コードで決める（429・5xx は再試行、ほかの 4xx は再試行しない）。送る前の失敗だと分かるもの（接続の拒否・名前解決の失敗・経路なし・送る前の中止）だけは原価 0 で精算する。押さえ（`pending`・`unconfirmed`）は実行が終わっても枠に戻さず原価として数え（利用量の画面の `heldYen`）、再試行・別の依頼の確保に使えない。精算は押さえからの1回だけで、同じ推論を二重に数えない。後から確かな利用量が分かったときだけ `settleCall`（`src/server/services/ai-metering.ts`）で `unconfirmed` を実際の原価に精算でき、枠に戻る（推論サービスの記録との照合は運営者の管理コマンド `ai reconcile`（上の「P1 の手順・描画の確認・推論サービスの記録との照合」）。運営者の画面・API は未実装。照合しない間は押さえたまま）。記録より前の試行の原価（実行の行だけにある分）は、次の推論の前に記録へ引き継ぐ（`attempt = 0`）。判定は利用者ごとの勧告ロックの中で行い、組織をまたぐ同時の依頼でも確保の合計は枠を超えない。枠が 0 なら 402（`ai_free_allowance_unavailable`）。有料の契約のチーム（`active`・`canceling`・`past_due`）の依頼はチームの枠（`charge = 'org'`、確保なし）から引き、無料の枠の残りが足りない人もチームでは使える。契約を管理しない配備（`BILLING_DRIVER=none`。開発・自社運用、本番では起動を拒否）は組織の枠。組織の上限・全体の上限 `AI_PLATFORM_MONTHLY_BUDGET_YEN` はどちらの枠でも掛かる。同じ依頼の再送（`requestId`）は同じ実行を返し、二重に確保・計上しない。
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


## 8. 公開・ドメイン・証明書（M05）

### 構成

- 管理画面のホスト名（`APP_BASE_URL`・`APP_EXTRA_HOSTS`・IPアドレス直指定）以外へのリクエストは、`src/proxy.ts` が公開サイトの配信（内部パス `/site-host/<ホスト名>/…`）へ振り分ける。公開サイトのホスト名からは管理画面・API に届かず、管理画面のホスト名から内部パスは開けない（404）。`APP_EXTRA_HOSTS`（`www` など）で開いた人は、`APP_BASE_URL` の同じページへ移る（308）。
- ホスト名は `<サブドメイン>.<SITES_BASE_DOMAIN>`（全サイトに既定で付く）と、所有確認・証明書発行を終えた独自ドメイン。`SITES_BASE_DOMAIN` は管理画面と別の登録ドメインにする（顧客のページと管理画面の Cookie を分けるため）。
- **Web の待ち受けは `HOSTNAME=0.0.0.0`**（Dockerfile の既定）。`127.0.0.1`・`::1` では Next が書き換えを外部への中継と見なし公開サイトを配信できないため、起動時に拒否する。
- 公開：画面・API（`POST …/sites/{siteId}/publications`、本文 `{requestId, revisionId}`）が公開前の確認（素材の欠落・種類・権利、フォームの通知先・資料、検索向けの情報、事業情報との食い違い）を行い、公開版（`site_publications`）を作ってジョブ `site.publish` を積む。ワーカーがページごとの静的HTMLと、公開する言語ごとの404ページを描画し、サイトのアイコンを作り、素材（版を固定）と実行ファイル（3D演出・スタイル・デコーダー）をストレージへ写す。全ファイルの書き込みが終わってから、サイト行をロックしたトランザクションで配信中の公開版（`sites.published_publication_id`）を切り替える。途中で失敗・中止・停止しても配信中の公開版は変わらない。
- 同じ `requestId` の再送は同じ公開版を返す（連打・通信の再試行で重複しない）。処理中の公開がある間の別の公開は 409（`publish_busy`）、下書きが変わっていれば 409（`revision_conflict`）、確認で問題があれば 422（`publish_check_failed`）。
- サイトのアイコン：制作スタジオの「デザイン」で選んだ画像か、選んでいなければサイト名の頭文字（主色の地に見出しの書体。文字は輪郭にして描く）から、タブ用（96px）とホーム画面用（180px）の PNG を作る。`/favicon.ico` でも同じ絵を返す。画像を読めなければ頭文字に替え、それも作れなければアイコンなしで公開を続ける（ログ `picture of the site icon left out`・`site icon left out`）。アイコンができる前に公開した版の `/favicon.ico` は 404 で、公開し直すと付く。
  - SVG は、別のプロセスで描いて10秒で打ち切る。数百バイトでも描き終わるまで何時間もかかるファイルを作れ、同じプロセスの中では止められないため。1MB を超える SVG と、文字（サーバーに書体がない）・画像・ほかのファイルへの参照を含む SVG は使わず、公開前の確認で知らせる（`icon_svg_large`・`icon_svg_parts`）。
- 見つからないページ：アドレスの先頭の言語（`/en/…`・`/ko/…`）の404ページを返す。公開していない言語と、それ以外のアドレスは、サイトの元の言語。voxigon 自身の知らせ（サイトが見つからない・未公開・公開の終了・運営者による停止・一時的に開けない）は、閲覧者のブラウザーの言語（日本語・英語・韓国語。それ以外は日本語）で出す。
- ストレージのキー：ページ `published/<siteId>/<publicationId>/pages/<slug|index>.html`・`404.html`（ほかの言語は `404.<言語>.html`）、素材 `public/<orgId>/<公開するファイルの sha256>.<拡張子>`、実行ファイル `runtime/<ファイル名-ハッシュ>`。公開版の一覧（manifest）に載ったファイルだけを `/_m/a/…`・`/_m/r/…` で配信する。
- 画像の原本は公開しない。撮影場所・日時・機種などのメタデータが残っているため、公開のジョブが、除いた写しを `public/<orgId>/<写しの sha256>.<拡張子>` に作る。`src`・`srcset` のいちばん大きい候補・`og:image`・構造化データは、すべてこの写しを指す（`server/publish/images.ts`・`metadata.ts`）。
  - 写真（JPEG・PNG・WebP）のうち、横向きに保存された写真・幅3,200pxを超える画像・CMYK の写真は描き直す（向きを正し、幅は3,200pxまで、色のプロファイルは残し、CMYK は sRGB にする。JPEG と WebP の品質は90）。JPEG は、描き直すと4分の3より小さくなるときも描き直す。ほかの画像は画素に触れず、描くのに要らない部分だけをファイルから除く。
  - 動く画像（GIF・WebP・PNG）も、ファイルからその部分だけを除く。AVIF は EXIF と XMP を、その場所で空にする。1億画素を超える写真と途中で切れた写真は、大きさを変えずに除き、写真の向きの記録だけを残す。
  - 除かないもの：SVG（作図ソフトの記録や作者名が残ることがある）、AVIF のうち sharp が読めないもの（動く AVIF）、GLB の中の画像。何も描けない壊れたファイルは公開版に入れず、ログ `picture left out` を残す。
  - 動画はページに置けず、公開も共有もされない。
  - 組織のメンバーが素材の画面から取り出すファイルは、アップロードした原本のまま。
  - この仕組みができる前（公開版の `rendererVersion` が `static-2026-12-31.11` より前）の公開版は、原本を指したままになる。もう一度公開すると写しに替わる。前の公開版に戻すと、また原本を指す。
- 写真（JPEG・PNG・WebP）には、幅違いの版（480・800・1200・1600px のうち写しより小さいもの。元と同じ形式で、向きを正し、メタデータを除く）も `public/<orgId>/<原本の sha256>-w<幅>.<拡張子>` に作る。写しと版の一覧は `public/<orgId>/<原本の sha256>.variants.json` に残す（次の公開では作り直さない）。公開ページは `srcset` で端末に合う版を読み、ページの最初の写真（3D の代替画像・最初のセクションの写真）は遅延読み込みにせず先に読む（R11 の LCP、判断 T-77）。3D の物に貼った写真は、幅1,600pxの版で読む（写しがそれより小さければ写し。GIF と AVIF は写し）。端末のグラフィックスのメモリーは、ファイルの大きさではなく画素の数だけ使うため、この版はファイルが写しより大きくても作る。版を作れない写真（壊れている・1億画素を超える）は写しだけを公開し、ログ `image variants failed` を残す。画像の処理は sharp（libvips）で、本番イメージでは standalone の `node_modules` にあるものを使う（`pnpm build` の `prepare-standalone.mjs` が読み込めることを確かめる）。
- 配信：ホスト名→公開版の対応を `PUBLIC_HOST_CACHE_MS`（既定2秒）覚え、DB に届かないときは古い対応で配信を続ける。HTML の正規URL（canonical・og:url）は配信時に主ドメイン（なければサブドメイン）で入れ、それ以外のホスト名は 308 で正規のホスト名へ転送する。応答ヘッダー `x-voxigon-publication` に公開版の番号が出る。Content-Security-Policy は配信のたびに作る（17章）。`GET https://<ホスト名>/_m/health` はどのサイト・公開版に届いたかを返す。

### 独自ドメイン

1. 利用者が公開画面で追加すると、DNS の設定案内（所有確認の TXT `_voxigon-verify.<ホスト名>`、向き先の CNAME、ドメインそのものなら A/AAAA）が出る。CNAME の既定はサイトのサブドメイン（`*.SITES_BASE_DOMAIN` は配備先を向いているため）。`DOMAIN_CNAME_TARGET`・`DOMAIN_A_RECORDS`・`DOMAIN_AAAA_RECORDS` で上書きできる。
2. 「所有を確認」で TXT を問い合わせる（`DNS_SERVERS`、未設定ならOSの設定）。確認できたら同じホスト名を登録していた他組織の行は外れる（`released_reason = 'verified_elsewhere'`）。
3. 証明書ジョブ `domain.certificate` が発行を依頼し、5秒〜30分の間隔で最大100回確認する。発行後に HTTPS で `/_m/health` へ届くことを確かめてから「配信中（HTTPS）」にする。最初の配信ドメインは主ドメインになる。利用者が公開画面で「もう一度確認」を押すと、次の確認をすぐに行う。発行に失敗した後（「証明書の発行に失敗」）も、同じボタンではじめからやり直せる。証明書の API の返事は `site_domains.cert_detail` の `error` に残る（利用者の画面には出さない）。
4. 付け替え（同じ組織の別サイト）は確認・証明書を引き継ぐ。外すとすぐに配信しなくなる。
5. 主ドメインがサイトを離れたとき（外した・付け替えた・ほかの登録が所有を確認した）は、そのサイトで配信中のドメインのうち、いちばん古いものが主ドメインになる。ほかになければサブドメインに戻る。利用者が主ドメインを解除しているサイトでは、解除のまま変えない。
6. 使わなくなったホスト名の証明書は、ジョブ `domain.certificate_remove` が配備先から消す。利用者が外したドメインのほか、組織の削除・退会・契約終了後の削除で消えたサイトのドメインも対象になる。ジョブは組織に結び付けず、配備先が応答しなければ約1日くり返し、最後まで失敗すると `ops.alert`（`job.failed`）で知らせる。それまでにほかのサイトが同じホスト名の所有を確認していれば、証明書を残す。終わると、ホスト名はジョブの記録からも消える。

| `CERT_DRIVER` | 用途 | 必要な設定 |
|---|---|---|
| `simulated` | 開発・試験。証明書を発行しない（画面に「模擬の証明書」）。ステージング・本番では起動を拒否 | なし |
| `fly` | Fly.io の Machines API で発行・確認・削除（`fly certs` と同じ証明書） | `FLY_API_TOKEN`（`fly tokens create deploy` の出力の全体）、`DOMAIN_A_RECORDS`、`DOMAIN_AAAA_RECORDS`。`FLY_APP_NAME` は Fly.io が自動で設定する |
| `on_demand` | 前段の TLS 終端（Caddy の on-demand TLS 等）が `GET /api/internal/tls/ask?domain=<ホスト名>`（ヘッダー `x-tls-ask-token`）に問い合わせ、200 のホスト名だけ発行する | `TLS_ASK_TOKEN`（24文字以上を秘密管理） |

サブドメイン用のワイルドカード証明書（`*.<SITES_BASE_DOMAIN>`）は、はじめての配備のときに1回だけ用意する（[公開の手順](LAUNCH.md) 5章）。

**お客様の向き先には、必ず IPv6 も入れる。** Fly.io は、お客様のドメインがこのアプリを向いていることを IPv6 で確かめて証明書を出す。ワイルドカードの DNS に AAAA がないと CNAME で向けたお客様の、`DOMAIN_AAAA_RECORDS` が空だとドメインそのものを向けたお客様の証明書が出ない（空のままでは配備が始まらない）。

### 前の公開版に戻す（復元）

- 画面：公開画面の「公開履歴」→「この版に戻す」、または「1つ前の公開版に戻す」。戻した操作も公開版（種類 `restore`）として履歴に残り、すぐに配信が切り替わる（作り直さない）。ファイルが欠けていれば 409 で断り、配信は変わらない。公開に承認が必須の組織では、戻す前に別の承認者の承認が要る（「この版へ戻す承認を依頼」→ 承認 →「承認された復元を実行する」。14章の「公開の承認」、D-14）。
- 公開の失敗時：配信中の公開版はそのまま。画面の失敗理由（`error.code`）を確認し、`publish_check_failed` は下書きを直して公開し直す。`runtime_missing` は配備物に `dist/site-runtime`（`SITE_RUNTIME_DIR`）と、公開ページの書体を切り出す元の `dist/fonts`（`FONTS_DIR`）が含まれているかを確認する。後者がないときは、この製品が配る書体を選んだサイトだけが失敗し、制作スタジオの書体も端末のものに変わる（`/fonts/` が 500）。`publish_build_failed`・`publish_timeout` はストレージの状態を確認してから公開し直す。ワーカーが停止して放置された公開は、次の公開・一覧の取得時に `publish_job_lost` で失敗として片付く。
- 調査:
  ```sql
  -- サイトの配信中の公開版と直近の公開
  select s.subdomain, p.number, p.kind, p.status, p.error->>'code' as code, p.revision_number, p.finished_at
    from sites s join site_publications p on p.site_id = s.id
   where s.id = '<サイトID>' order by p.number desc limit 20;
  select subdomain, published_publication_id, published_at from sites where id = '<サイトID>';
  -- 確認・証明書の発行で止まっている独自ドメイン
  select hostname, status, cert_status, last_error->>'code' as code, last_checked_at from site_domains
   where status in ('pending', 'verified') order by updated_at desc limit 50;
  -- 配備先から消し終わっていない証明書
  select payload->>'hostname' as hostname, status, run_at, attempts, last_error from jobs
   where type = 'domain.certificate_remove' and status <> 'succeeded';
  ```

### 限定共有（公開前の確認）

- 公開画面で作る共有リンク（`/share/<token>`）は、許可したメールアドレスに送る6桁の確認コード（10分有効・5回まで・1時間に5通まで）で開く。閲覧の許可は HMAC 署名の Cookie（共有の期限か発行から7日の早いほうまで）。組織のメンバーはコードなしで見られる。
- 既定は作成時の下書きの版に固定し、後の編集は見せない。取り消し・期限切れのリンクと、運営者が止めているサイト（13章）のリンクは 404。検索エンジンに載らないよう `noindex` と `no-referrer` を付ける。
- 共有の画像も、公開と同じ、メタデータを除いた写しだけを返す。最初に見られたときに作り、原本の隣の `<原本のキー>.clean` に残す（公開のときもこれを使う）。3D の物に貼った写真は幅1,600pxまでで、`<原本のキー>.texture` に残す。素材の版を消すと、写しも消える。

### アーカイブしたサイト

- 公開ページも限定共有も開けず、編集も公開もできない。設定と公開版は残り、元に戻すと、公開ページは前と同じ内容でまた開ける。アーカイブと「元に戻す」に要るのは、公開の権限（14章）。
- 残しておいた独自ドメインはプランの数に入り、有効な拡張は許可した範囲でサイトの情報を読み取れる。切るには、アーカイブ中のサイトの「公開」の画面でドメインを外すか共有を取り消し、「拡張」の画面で拡張を削除する（要る権限は、ほかのサイトと同じ）。ほかの設定は、サイトを元に戻してから変える。

### 検索向けの情報（M06）

- 公開版の各ページに説明文・canonical・og 情報・構造化データ（JSON-LD の `@graph`：WebSite・Organization・ページの種類に応じた WebPage 等・BreadcrumbList、製品のページは Product（仕様の表の値を添える）、サービスのページは Service、よくある質問は FAQPage）を入れる。いずれも本文と同じ設計データからだけ作り、本文にない事実は載せない（T-38）。絶対URLは配信時に正規のオリジンへ置き換える。
- `/sitemap.xml` は配信中の公開版の検索に載せるページ（`noindex` でないトップ・通常のページ）だけ。下書き・限定共有の URL は含めない。`/robots.txt` はクロールを止めず、サイトマップの場所だけを示す（T-39）。
- ページの URL・タイトル・説明・検索結果での表示（title・説明文・noindex）は、制作スタジオのページ一覧の下の「ページ設定」で変える。公開済みのページの URL を変えると、次の公開から旧URLは 301 で新しい URL へ転送する（以前の公開版すべての旧URLから今の URL へ。連鎖させない。最大500件）。トップページの URL は変えられない。
- 公開前の確認に検索向けの注意（`seo_*`：トップの noindex、ナビゲーションにある noindex のページ、長すぎる・重複する title と説明文、どこからもリンクされないページ、製品の仕様・サービスの対象範囲の欠落）と、本文が参照する事業情報の注意（`fact_missing` 未登録・`fact_unverified` 未確認・`fact_mismatch` 確認済みの値と不一致）を出す。これらは注意で公開は止めないが、却下された事業情報を本文が使っていれば（`fact_rejected`）公開を止める。

## 9. フォーム（問い合わせ・資料請求、M06）

### 受付

- 公開ページのフォームは JavaScript なしの通常の送信（`POST https://<ホスト名>/_m/f/<セクションID>`、`application/x-www-form-urlencoded`）で送り、303 で送信後の案内 `/_m/f/<セクションID>/done` へ移る。`Accept: application/json` なら JSON（`{ok, message}`／誤りは 400 `{ok:false, errors}`）。
- 検証は公開版の定義（`manifest.forms`）で行う。定義にない項目は捨てる。人に見えない欄 `_hp` が埋まった送信は自動送信とみなし、登録せずに同じ応答を返す。
- 回数制限：訪問者（IP、`CLIENT_IP_HEADER`）ごとに10分で10回、サイトごとに1時間で300回。超えると 429 と `Retry-After`。
- 二重登録の防止：同じフォームに同じ内容が24時間以内に届いたら新しく登録せず、`duplicate_count` を増やす。同時に届いた送信は勧告ロックで直列にする。
- 受信内容（`form_submissions`）は送り先の設定・送信の失敗にかかわらず必ず残り、管理画面の「フォーム」（サイトの制作スタジオ→フォーム）で見られる。閲覧は所有者・管理者・編集者（`forms.view`）、設定・再送・削除は所有者・管理者（`forms.manage`）。

### 配送（ジョブ `form.deliver`）

| 種類 | 内容 | 再試行 |
|---|---|---|
| 通知メール | 通知先（サイトごとに10件まで）のうち、持ち主が承諾したアドレスと、アドレスを確認済みのメンバーへ、受信の内容を送る（`email_outbox` の `kind = 'form_notify'`）。返信先は送信した人のアドレス | メール送信のジョブ（`email.send`）が約1日（15章） |
| CRM（Webhook） | 接続した URL へ JSON を POST。`X-Voxigon-Signature: t=<UNIX秒>,v1=<HMAC-SHA256(鍵, "<t>.<本文>")>`、`Idempotency-Key: <受信ID>`（再送でも同じ）、`X-Voxigon-Event: form.submitted` | 5xx・408・429・接続できないときは間隔をあけて8回まで。4xx は受け手の設定の誤りとして再試行しない |
| 資料 | 資料請求フォームに資料（文書の素材・版を固定）を設定していれば、申込者のメール宛てに7日間有効の署名付きリンク `https://<ホスト名>/_m/d/<トークン>` を送る（`kind = 'form_document'`） | 同上。ただし、リンクの期限（7日）を過ぎたら送らない |

- 配送の状態：`pending`（送信待ち）→`sent`／`retrying`（再試行待ち）→`failed`、`paused`（CRM の一時停止中か、通知先の承諾待ちで保留）、`skipped`（設定が外れた、通知先が断った等）。送る資料が削除されていれば、リンクを送らずに `failed`（理由 `document_missing`）にする。別の資料を選んでから「送り直す」で送れる。メールは `sent` でも送信段階の結果（`email_outbox.status`・`simulated`）を画面に出す。`MAIL_DRIVER=log` の模擬送信は「模擬送信（届いていません）」と表示し、実績として扱わない。
- CRM の一時停止：画面の「一時停止」で以後の受信を保留（`paused`）し、「再開して保留分を送る」で受信順に送る。CRM 側の保守・障害時に使う。
- 失敗した配送は画面の「送り直す」で再送できる（監査ログ `forms.delivery_retry`）。
- 通知・資料のメールは、メール送信のジョブ（`email.send`）が約1日のあいだ送り直す（間隔は1秒〜上限5分）。その間は受信一覧に「メール送信待ち」と出る。最後まで送れないときと、受け手のサーバーが宛先のアドレスを受け付けないとき（すぐに終える）は、送信記録（`email_outbox.status`）を `failed` にし、受信一覧に「失敗」と「送り直す」を出す。顧客に見せる理由は、宛先のアドレスを受け手のサーバーが受け付けない（`email_outbox.refused`）か、送れなかったかの2つだけ。メールの仕組みが返した文（`email_outbox.error`）には自社のサーバー名が入りうるので、画面と API には出さない。画面から送り直したメールは新しい送信記録になり、前の記録は残る（T-48）。
- 通知のメールは、送る直前に宛先をもう一度確かめる。待っている間に通知先から外れた・持ち主が断ったときは送らず、配送を `skipped` にする。組織を抜けた人のアドレスは承諾待ち（`paused`）に戻し、承諾の後に送る。受信やサイトが消えていれば、通知も資料も送らない。送らないメールは、訪問者の書いた内容が入っているので、記録ごと消す。
- 署名用の鍵（`whsec_…`）は CRM を接続したとき・作り直したときに画面に一度だけ表示し、`DATA_ENCRYPTION_KEY` から導出した鍵で暗号化して保存する（`site_form_settings.webhook_secret_enc`）。連携を外すと鍵も消える。
- 宛先の制限：ステージング・本番では `https://` の外部の宛先だけを許し、名前解決の結果が内部ネットワーク（ループバック・プライベート・リンクローカル・CGNAT、IPv6 の表記に埋め込んだ同じ範囲を含む）なら接続しない。確かめた IP アドレスにそのまま接続し、転送（3xx）はたどらない。開発・試験では模擬の CRM（`test/fake-crm.ts`）のために `http://127.0.0.1` を許す。
- 資料のリンクは、申込のあったサイトのホスト名でだけ、送ったときに設定されていた版を返す。素材かその版を削除すると取り出せない（404。案内のページは、資料がもうないことと、フォームからもう一度申し込めることを伝える）。期限切れは 410。案内のページは、申込のあったページの言語で出す（申込が分からなければ、ブラウザーの言語）。
- 下書きか公開中のページのフォームに設定している資料は、削除できない（409 `asset_in_form`。14章の「素材の削除と保存容量」）。
- 「フォーム」の画面には、下書きのフォームと、公開中のページにだけあるフォーム（下書きから外したが、まだ公開し直していないものや、以前の公開版へ戻したもの）が並ぶ。資料はどちらのフォームにも選べ、選ぶとすぐに公開中のページに効く。
- 以前の公開版へ戻すと、その公開版の資料請求フォームは、今の設定の資料を送る。資料が削除されていれば、申込は受け付けるが資料は送れない（理由 `document_missing`）。公開画面の履歴に注意が出るので、「フォーム」の画面で別の資料を選び、失敗した配送を「送り直す」で送る。

### 通知先の承諾（T-124）

受信の内容には訪問者の個人情報が入る。打ち間違いや、関係のない人のアドレスに送らないように、アドレスの持ち主の承諾を先に取る。

- 通知先に加えたアドレスには、確認のメール（`kind = 'notify_address'`）を1通送る。持ち主はリンク `/notifications?token=…` を開き、「受け取る」か「受け取らない」を選ぶ。アカウントは要らない。開いただけでは何も変わらない（メールの検査の仕組みがリンクを先に開くため）。
- 組織のメンバーで、自分のアドレスを確認済みなら、確認のメールなしで届く。組織を抜けると、そのアドレスは承諾待ちに戻る。
- 答えは組織ごと・アドレスごとに1つ（`notification_addresses`）。同じ組織のほかのサイトにも効く。断った人にはもう確認のメールを送れない。断った人が後で受け取りたくなったら、届いているメールのリンクから自分で変えられる。
- 待っている間の通知は `paused`（理由 `address_waiting`）で保留する。承諾すると新しい順に50件までを送り、それより古いものは `skipped`（`address_late`）にする。受信の内容は一覧に残っている。
- 確認のメールの送り直しは画面から行う。同じアドレスには10分あけて1日3通まで（全組織の合計）、1つの組織からは1日20通まで。
- すべての通知メールに、受け取りをやめるリンク（同じページ）を入れる。リンクに期限はない。
- 署名の鍵 `DATA_ENCRYPTION_KEY` を替えた後も、`DATA_ENCRYPTION_KEY_PREVIOUS` に前の鍵がある間は古いリンクが使える。前の鍵を外すと、それより前のメールのリンクは使えなくなる（新しい通知のリンクから変えられる）。

### 調査

```sql
-- 失敗・保留中の配送（サイトごと）
select d.channel, d.target, d.status, d.attempts, d.last_error->>'code' as code, d.updated_at
  from form_deliveries d where d.site_id = '<サイトID>' and d.status in ('failed','retrying','paused')
 order by d.updated_at desc limit 50;
-- 通知先の状態（組織ごと）。最後に尋ねた日時と、答えた日時
select email, answer, asked_at, answered_at from notification_addresses where org_id = '<組織ID>' order by email;
-- 受信数と重複の再送数（直近7日）
select date_trunc('day', created_at) as day, count(*), sum(duplicate_count)
  from form_submissions where site_id = '<サイトID>' and created_at > now() - interval '7 days'
 group by 1 order by 1;
```

受信内容・配送のログには個人情報を出さない（ログは受信ID・セクションID・配送の種類と結果だけ）。受信の削除依頼には画面の「削除」で対応する（監査ログ `forms.submission_deleted`。通知・資料のメールの記録も一緒に消える。画面から送り直す前の古い記録だけは `email_outbox` に残り、`EMAIL_RETENTION_DAYS`（90日）の後に消える。14章）。

## 10. 成果・計測・検索データ（M06）

### 閲覧の集計（サイト内計測）

- 方式はサイトごと（成果画面の「計測の方式」、`PUT …/sites/{siteId}/analytics-settings`、権限 `analytics.manage`）：`off`（既定。計測しない）、`consent_required`（公開ページの左下で同意を確認し、同意した訪問者だけ数える。文はページの言語（日本語・英語・韓国語）で、色はサイトのもの。フッターに「閲覧の集計の設定」を置き選び直せる）、`anonymous`（同意の確認なしで匿名の件数だけ。プライバシーポリシーでの告知は事業者が行う）。
- 配信時に `<script src="/_m/m-<ハッシュ>.js" data-mode="…" defer>` を `</body>` の前に差し込む（再公開は不要。`PUBLIC_HOST_CACHE_MS` 以内に反映）。スクリプトは `POST /_m/e`（`text/plain` の JSON：パス・参照元のホスト名・utm_source・画面幅・同意）を `sendBeacon` で送る。
- 保存するのは `site_analytics_daily`（日本時間の日・パス・流入元の分類・参照元のホスト名・端末の種類ごとの閲覧数と流入数）だけ。Cookie・訪問者の識別子・IP アドレス・User-Agent は保存しない。Global Privacy Control（`Sec-GPC: 1`）・Do Not Track・ボットの UA・公開版にないパスは数えない。同じ訪問元から1分に120件を超える送信は数えない（プロセスごとの上限）。
- 参照元の名前（ホスト名と `utm_source`）は送る側が自由に決められるため、1サイト1日に200種類まで分けて数え、それより後の新しい名前は `(other)` にまとめる。成果画面は上位10件と、残りの合計（「そのほか」）を出す。流入元の分類・ページ・端末ごとの数は変わらない。
- 流入元の分類：`search`（検索エンジン）・`social`・`ai`（AI アシスタント）・`referral`・`campaign`（`utm_source`）・`direct`・`internal`（サイト内の移動。流入に数えない）。

### 検索データ（Google Search Console）

| `SEARCH_CONSOLE_DRIVER` | 用途 | 必要な設定 |
|---|---|---|
| `none` | 接続しない（ステージング・本番の既定）。成果画面は「未接続」 | なし |
| `simulated` | 開発・試験の模擬。外部に接続せず決まったデータを返し、画面に「模擬データ（実績ではありません）」と出す。ステージング・本番では起動を拒否 | なし |
| `google` | OAuth 2.0（認可コード・オフライン、権限 `webmasters.readonly`）と Search Analytics API | `GOOGLE_OAUTH_CLIENT_ID`、`GOOGLE_OAUTH_CLIENT_SECRET`（秘密管理）。Google Cloud の OAuth クライアント（ウェブアプリ）に承認済みのリダイレクト URI `<APP_BASE_URL>/api/v1/integrations/search-console/callback` を登録。外部依存 D-08 |

- 接続の流れ：成果画面「接続する」→ Google の同意画面 → 戻り先で認可コードを更新用の鍵に交換（`DATA_ENCRYPTION_KEY` で暗号化して `site_search_connections` に保存）→ 接続した Google アカウントで読めるプロパティ（許可済みプロパティ。`siteUnverifiedUser` は除く）から選ぶ → ジョブ `search.sync` が取り込む。手続きの `state` は組織・サイト・利用者・期限（15分）を署名したもので、始めた利用者以外・期限切れは受け付けない。
- 取り込み：初回は直近90日、以後は成果画面を開いたときに半日ごと、確定前の直近4日を取り直す（Search Console のデータは2〜3日遅れる）。日別のページ（URL はパスにする）・検索語ごとのクリック・表示回数・平均掲載順位を `site_search_daily` に保存し、模擬のデータは `simulated = true`。
- 認可の取り消し・期限切れ（`invalid_grant`）・権限なし（403）は再試行せず、接続を `error` にして画面に「接続し直す」を出す。5xx・429・接続できないときは5回まで再試行する。
- 「接続を外す」で Google 側の認可も取り消し（revoke）、取り込んだデータを消す。

### 成果画面と改善案

- 期間（直近7・28・90日、日本時間）ごとに、流入と閲覧（サイト内計測）、フォームの完了（受信。同意の設定に関係なく記録）と通知・連携・資料の到達、検索データを、取得元とともに表示する。状態は「実測」「データなし」（計測・接続しているが期間中の値がない）「未接続」（計測をしていない・接続していない・公開中のフォームがない）を区別し、模擬は「模擬データ（実績ではありません）」と出す。
- 改善案は取得できたデータだけから作り、根拠（項目・値・取得元）・期間・期待する行動を示す。少ないデータでは案を出さない（`src/server/insights/proposals.ts` の `THRESHOLDS`）。下書きへ適用できる案（導線のボタンの追加、入力項目の削減、利用者が書き換えた title・説明文）は版（出所 `insight`）として残り、制作スタジオで取り消せる。公開は公開画面から行う。設定の確認の案（送信の失敗、答える見出しのない検索語）は該当の画面へのリンクだけを出す。
- フォームの「到達」は配送の状態と実際の送信の結果（`email_outbox`）を合わせて数える。メールの配送が `sent` でも送信が `failed` なら失敗、送信待ちなら「送信待ち」に数え、送れなかったメールを到達に数えない。
- 順位・AI での引用・問い合わせ数は保証しない。

## 11. 事業情報の変更の同期（M06）

- 事業情報（サイトの制作スタジオ→事業情報）の値を「確認済み」にすると、本文と食い違う箇所から変更案を作る（`fact_syncs`）。書き換えるのは仕様の表で事業情報に結び付けた行（`factKey`）の値だけ。自由な文章で参照している箇所は書き換えず、「次のページの文章も確認してください」として出す（T-40）。
- 既定は差分承認：事業情報の画面に変更前→変更後の差分が出て、承認者（`site.approve`）が「承認して公開」「承認して下書きに反映」（文章の確認だけの案は「確認した」）「見送る」を選ぶ。承認待ちの案は、次の変更で新しい案に置き換わる。案を作った後に下書き・事実が変わって内容が変わるときは反映せずに作り直す（409 `sync_outdated`）。
- 自動公開：事業情報の画面の「自動で反映する範囲」で許可した事実の、表の値だけが変わる案は承認なしで反映・公開する。設定には `site.approve` と `site.publish` の両方が必要で、反映のときに設定した利用者がまだ公開できるかを確かめる（できなければ `auto_forbidden` として承認待ちに戻す）。下書きに他の未公開の変更があれば、それは公開しない。
- 反映は版（出所 `fact_sync`。制作スタジオの履歴で「事業情報の反映」）として残る。事業情報の画面の履歴の「取り消す」で下書きを反映前の内容に戻した版を作る。反映で公開した公開版がまだ配信中なら、反映前の公開版へ戻す（復元。戻せなければ画面に案内が出るので、公開画面の履歴から戻す）。
- 調査:
  ```sql
  select id, status, auto, fact_keys, error->>'code' as code, created_at from fact_syncs
   where site_id = '<サイトID>' order by created_at desc limit 20;
  ```

## 12. 拡張（M07）

開発者向けの手順・仕様は [docs/extensions](extensions/README.md)、技術判断は T-49〜T-56。

SDK を npm で公開するまで（D-09）、「拡張の開発」の画面は、文書と SDK を問い合わせから求めるように案内します。求められたら、`docs/extensions`・`examples/sample-extension` と、`pnpm --filter @voxigon/extension-sdk build` で作った `packages/extension-sdk` を渡してください。

### 役割と画面

| 役割 | 画面 | できること |
|---|---|---|
| 拡張の開発者（組織の所有者・管理者、`extensions.develop`） | 組織の「拡張の開発」`/app/<組織>/extensions` | 登録（秘密鍵を一度だけ表示）・新しい版の提出・秘密鍵の作り直し・直近7日の配送の件数と失敗 |
| サイトの管理者（所有者・管理者、`extensions.manage`） | サイトの「拡張」`/app/<組織>/sites/<サイト>/extensions` | カタログから権限に同意して導入・設定・新しい版への更新・別の版へ戻す・無効化・削除・失敗した配送の送り直し。ほかの役割は状態を見るだけ |
| 運営者（`users.platform_role = 'operator'`） | `/ops/extensions`（運営者以外には 404） | 版の承認・却下（却下は理由が必要）・停止と解除（理由が必要）・カタログから外す／戻す（外すときは理由が必要） |

導入と更新には Team 以上のプランが要る（402 `plan_feature`）。プランが下がっても、導入済みの拡張は動き続け、設定・別の版へ戻す・無効化・削除はできる（13章）。

### 運営者の付け外し

画面からは付けられない。配備したイメージで管理コマンドを実行する（`DATABASE_URL` などは web と同じ設定を使う）。変更は監査ログ（`platform.operator_grant`・`platform.operator_revoke`）に残る。

```bash
node apps/web/dist/admin.mjs operator grant <メールアドレス>   # 先にアカウントを作っておく
node apps/web/dist/admin.mjs operator revoke <メールアドレス>
node apps/web/dist/admin.mjs operator list
# 開発環境: pnpm --filter @voxigon/web exec tsx src/server/admin-cli.ts operator list
```

終了コードは 0（成功・変更なし）、1（利用者が見つからない・失敗）、2（使い方の誤り）。

本番では、運営者の画面を開くのに2段階認証が必要。`operator grant` の後、その人はログインし直して設定する（17章「運営者の2段階認証」）。`operator list` は運営者ごとに2段階認証の有無を表示する。

### 公式の拡張

移行（`node apps/web/dist/migrate.mjs`）の後に、公式の拡張（GA4・HubSpot フォーム・Slack 通知）をカタログに登録・更新する（承認済みの版）。公式の拡張はプラットフォームのワーカーが動かし、外部の拡張と同じ権限・同意・無効化・停止の仕組みに従う。

- GA4：計測の方式が「同意した訪問者だけ」のサイトにだけ導入でき、同意の後で gtag を読み込む（T-52）。
- HubSpot：フォームの受信を HubSpot の Forms API へ送る（ポータル ID・フォームの GUID・項目の対応）。
- Slack：フォームの受信を Incoming Webhook（`https://hooks.slack.com/…`。URL は秘密として暗号化）へ通知する。訪問者やお客様の書いた文は、文字のまま出す（`<!channel>` で全員を呼び出したり、行き先を隠したリンクにしたりできない）。
- 実際のアカウントでの接続確認は外部依存 D-09（台帳）。

### 停止と復旧（運営者）

1. 問題の報告を受けたら `/ops/extensions` で版を確かめ、「この版を停止」に理由を書いて停止する。導入先のサイトの所有者・管理者と開発した組織の所有者・管理者にメールが送られる（`email_outbox` の `kind = 'extension_suspended'`）。
2. 停止は即時。公開ページのブロックは次の配信から代わりの表示になる（配信の対応表は `PUBLIC_HOST_CACHE_MS`＝既定2秒だけ覚えるため、その時間内に反映。ETag に導入の状態を含むので 304 で古い枠は残らない）。拡張 API は 403 `version_suspended`、イベントは `skipped`。
3. サイトの管理者は、サイトの「拡張」で承認済みのほかの版を選んで戻せる。開発者が直した版を提出したら審査する。
4. 問題が解決したら「停止を解除」。新しい導入を止めたいだけなら「カタログから外す」（導入済みのサイトは動き続ける）。

秘密鍵の漏えいの連絡を受けたら、開発者に「秘密鍵を作り直す」を依頼する。発行済みのアクセスの鍵は最大1時間有効なので、急ぐときは版を停止する。

### 配送と調査

- イベントはジョブ `extension.deliver` で送る。5xx・408・429・接続の失敗・10秒の無応答は8回まで（間隔は1秒〜上限5分の指数）、4xx は再試行しない。送れなかった配送はサイトの拡張の画面に「失敗」と出て、サイトの管理者が送り直せる（監査ログ `extension.delivery_retry`）。
- 宛先の制限はフォームの CRM と同じ（ステージング・本番は `https://` の外部の宛先だけ。開発・試験は `http://127.0.0.1` を許す）。
- 拡張 API の回数制限：導入ごとに1分600回、アクセスの鍵の発行は拡張ごとに1分300回（秘密鍵が正しい要求だけを数える）と、接続元ごとに1分600回（429 と `Retry-After`）。

```sql
-- 拡張ごとの直近7日の配送（状態別）
select e.slug, d.status, count(*) from extension_deliveries d join extensions e on e.id = d.extension_id
 where d.created_at > now() - interval '7 days' group by 1, 2 order by 1, 2;
-- 失敗した配送の理由（サイトごと）
select d.event_type, d.status, d.attempts, d.last_error->>'code' as code, d.updated_at
  from extension_deliveries d where d.site_id = '<サイトID>' and d.status in ('failed','retrying')
 order by d.updated_at desc limit 50;
-- 版ごとの導入数
select e.slug, v.version, v.status, count(i.id) from extension_versions v join extensions e on e.id = v.extension_id
  left join extension_installations i on i.version_id = v.id group by 1, 2, 3 order by 1, 2;
```

（拡張の4つの表は RLS で組織ごとに分けている。運用の調査は `set_config('app.bypass_rls','on',true)` を付けた読み取り専用の接続で行う。）

### サンプル拡張

`examples/sample-extension`（営業カレンダー）は開発者向けの手本で、プラットフォームの配備物には含めない。ステージングで動作を確かめるときは、別のホストで `VOXIGON_BASE_URL=<ステージングの URL>` を付けて起動し、manifest の URL を `https://` にして登録する。

## 13. 契約・請求・問い合わせ・退会（M08）

技術判断は T-57〜T-66 と T-97〜T-106。料金・プランの上限・利用規約・特定商取引法の表示は製品責任者が決める（D-10）。上限と機能は `apps/web/src/server/billing/plans.ts` の1か所にある。金額はコードに置かず、画面の表示も請求も Stripe の価格を使う。

### プラン

| 項目 | Free | Personal | Team | Enterprise |
|---|---|---|---|---|
| 始め方 | 登録だけ | 画面から申し込む（月払い・年払い） | 画面から申し込む（月払い・年払い） | 個別の契約（運営者の `plan grant`） |
| 料金の案（税込。`billing setup` が作る価格） | 0円 | 月 1,980円／年 17,760円 | 月 7,980円／年 71,760円 | 契約ごと |
| サイト（保管を除く） | 1件 | 3件 | 20件 | 100件 |
| 独自ドメイン（解除を除く） | なし | 1件 | 20件 | 100件 |
| メンバー（招待中を含む） | 3人 | 5人 | 30人 | 300人 |
| 素材 | 500MB | 5GB | 50GB | 500GB |
| 1サイトの言語 | 1つ | 3つ | 3つ | 3つ |
| AI の月の原価 | 100円と `AI_FREE_ALLOWANCE_YEN` の小さいほう | 500円 | 3,000円 | 20,000円 |
| 「Made with voxigon」を出さない | — | ○ | ○ | ○ |
| 公開の前の承認を必須にする | — | — | ○ | ○ |
| 監査履歴の閲覧・書き出し | — | — | ○ | ○ |
| 拡張の導入・更新 | — | — | ○ | ○ |

- **確かめる時**：サイトなどを追加する時と、機能を新しく有効にする時。プランで足りなければ 402（`plan_limit`・`plan_feature`）を返し、画面は必要なプランとその料金を案内する。所有者はその場で申し込め、ほかの人には頼む相手（所有者の名前）を出す。追加の前に組織ごとのロックを取ってから数えるため、同時に追加しても上限を超えない。
- **プランが下がった後**：すでに使っているものは止めない。
  - 承認の必須は、所有者・管理者がオフにするまで続く。オフにした後で再びオンにするには Team 以上が必要。
  - 導入済みの拡張は動き続ける。別の版へ戻す・無効化・削除もできる。新しい導入と更新はできない。
  - 追加済みの言語は公開を続ける。上限を超える言語の追加はできない。
  - 監査履歴は、プランに含まれていた日までの記録を読める・書き出せる。
  - 「Made with voxigon」だけは例外で、Free に移ったサイトに表示する（下の「Made with voxigon の表示」）。
- **Enterprise の上限**は組織ごとに変えられる（下の `plan limits`）。AI の月の上限は、どのプランの組織も個別に変えられる（7章「上限・停止・障害時」）。

### 構成

| 部分 | 場所 | 内容 |
|---|---|---|
| 決済サービス | Stripe（`BILLING_DRIVER=stripe`） | 申込は Stripe の決済画面、支払い方法の変更・領収書は Stripe の管理画面（カスタマーポータル）。カード番号はこのサービスに届かない。API の版はコードで固定する（`billing/stripe.ts` の `STRIPE_API_VERSION`、T-99） |
| 料金の表示 | Stripe の Price | 画面の金額・税込／税別は Stripe の価格を10分ごとに読み直して表示する（表示と請求を一致させる。T-57）。読み直しに失敗したら、最後に読めた金額を出し続ける。一度も読めていなければ「料金を取得できませんでした」と出し、申込だけを止める。どちらの場合もページは開ける |
| 料金の情報（ログインなし） | `getPublicPlans`（`src/server/billing/public-plans.ts`） | 料金のページに出すプラン・上限・機能・月払いと年払いの料金 |
| 通知（Webhook） | `POST /api/v1/billing/stripe/webhook` | 署名（`STRIPE_WEBHOOK_SECRET`、5分以内）を確かめ、イベントID で重複を除いて記録し（`billing_events`、受信回数つき）、ジョブ `billing.event` で反映する。扱う種類は `src/server/billing/events.ts` の23種類 |
| 反映 | ジョブ `billing.event` | Stripe の最新の契約・請求書を読み、こちらに合わせる（届く順番に依存しない。T-58） |
| 順番 | `src/server/billing/lease.ts` | Stripe とのやり取りは、組織ごとに1つずつ進める（下の説明） |
| 照合 | ジョブ `billing.reconcile`（毎日 04:17 JST） | Stripe に顧客がある全組織を照合し、差を直して運営者にメールで報告する。個別の契約の組織では、契約は変えずに請求書だけを写す。ワーカーの起動時に次の回を登録する |
| 期限 | ジョブ `billing.notice`・`billing.purge` | 猶予の終わりの知らせ、削除の7日前の知らせ、保持期間の後のサイト・素材の削除（下の「退会と削除」） |

Stripe の返事が遅くてもデータベースを待たせないよう、返事を待つ間はトランザクションを開かず、行もロックしない。代わりに、処理を始めるときに契約の行に印（`lease_token`・`lease_until`）を付け、結果は1つずつ短いトランザクションで書く。印が自分のものでなくなっていれば、何も書かない。

- 印の期限は90秒。その中で Stripe に使えるのは合計60秒までで、足りなければエラーにして印を外す。処理が途中で止まっても、期限が来れば次の処理が引き継ぐ。
- 同じ組織のほかの処理は順番を待つ。画面の操作は15秒待って 409 `billing_busy` を返し、ジョブは60秒待って後でやり直す。
- 所有者の「Free プランで続ける」と運営者の `plan limits` は Stripe に聞かないので、待たずに変える。進行中の処理は、書くときの行の内容から計算し直すため、この変更を元に戻さない。
- 運営者の `plan grant` は、所有者が開いたままの決済画面があれば、先に Stripe で閉じる。進行中の処理は60秒まで待つ。閉じる前に支払われていれば、その契約を反映して `plan grant` を断る。Stripe につながらないとき、順番が来ないときも何も変えずに断るので、時間をおいてもう一度実行する。`plan revoke` も順番を待ち、Stripe の契約を確かめてから変える。

### Stripe の準備

商品・価格・カスタマーポータル・Webhook は、管理コマンド `billing setup` が作る。ダッシュボードで手で行うのは、コマンドでできない設定だけ（手順 5）。先に Stripe のテスト環境（サンドボックス）とステージングで手順 6 まで通し、その後、同じ手順を本番環境で行う。

**1. 設定用の鍵を作る。** [API keys](https://dashboard.stripe.com/apikeys) → **Create secret key** → **Assign permissions to your key** で custom permissions を選び、下の表の権限だけを付ける。鍵は2つに分ける。

| 鍵 | 置き場所 | 権限（書いていないものは None） |
|---|---|---|
| 設定用 | 置かない。`billing setup` を実行するときだけ `STRIPE_SETUP_KEY` で渡し、終わったら無効にする | `product_write`（商品）、`plan_write`（価格）、`customer_portal_write`（カスタマーポータル）、`webhook_write`（Webhook） |
| アプリ用 | 配備先の秘密管理の `STRIPE_SECRET_KEY` | `customer_write`（顧客）、`checkout_session_write`（決済画面）、`customer_portal_write`（カスタマーポータル）、`subscription_write`（契約と変更の予定）、`invoice_write`（請求書）、`charge_write`（返金と、返金した額の読み取り）、`plan_read`（価格の読み取り） |

権限の名前は [Stripe の一覧](https://docs.stripe.com/keys/permissions-reference)のもので、鍵を作る画面で検索できる。`_write` は読み取りも含む。足りないと Stripe は 403 を返し、必要な権限をエラーに書くので、**⋯** → **Edit key** で足す。権限を絞った鍵は `rk_test_`・`rk_live_` で始まる。

**2. 作る内容を確かめる。** `--apply` を付けない間は、何も書き込まない。

```bash
# 鍵は、画面にも履歴にも残らない方法で入れる（コマンドの引数には書かない）
read -rs STRIPE_SETUP_KEY && export STRIPE_SETUP_KEY
export APP_ENV=staging APP_BASE_URL=https://<ステージングの管理画面>   # 本番は APP_ENV=production と本番の URL
node apps/web/dist/admin.mjs billing setup                             # 配備したイメージ
pnpm --filter @voxigon/web exec tsx src/server/admin-cli.ts billing setup   # ソースから実行するとき
```

手元に Node.js がなくても、配備の前に Fly.io の上で動かせる（[公開の手順](LAUNCH.md) 9章）。DB にはつながない。アプリのほかの設定がそろう前に実行できる。`STRIPE_SETUP_KEY` がなければ `STRIPE_SECRET_KEY` を使う（名前を分けているのは、アプリの動く場所には、権限の足りないアプリ用の鍵がいつも設定されているため）。本番の鍵は `APP_ENV=production` のときだけ、テスト環境の鍵はそれ以外のときだけ受け付ける。

**3. 書き込む。** 同じコマンドに `--apply` を付ける。

| 作るもの | 内容 |
|---|---|
| 商品 | `voxigon_personal`（voxigon Personal）、`voxigon_team`（voxigon Team） |
| 価格（円・税込） | `voxigon_personal_monthly` 1,980円、`voxigon_personal_yearly` 17,760円、`voxigon_team_monthly` 7,980円、`voxigon_team_yearly` 71,760円（名前は lookup key） |
| カスタマーポータル | できること：支払い方法の変更、請求先（名前・メールアドレス・住所）の変更、請求書の一覧。プランの変更と解約は載せない（voxigon の画面で上限を確かめ、変わる内容を説明してから行うため） |
| Webhook | `<APP_BASE_URL>/api/v1/billing/stripe/webhook` へ、扱う23種類だけを、コードと同じ API の版で送る。`APP_BASE_URL` が `http://` のときは作らず、手元で使う `stripe listen` のコマンドを表示する |

- 何度実行してもよい。合っているものは「変更なし」、足りないものだけを作る。途中で止まったら、原因を直してもう一度実行する。
- Stripe の金額がコードの一覧（`billing/list-prices.ts`）と違うときは、知らせるだけで変えない。画面に出るのも請求するのも Stripe の金額。
- **価格を変えるとき**は、一覧の金額を直してから `--apply --replace-prices` を付ける。新しい価格を作り、表示された新しい ID を環境変数に設定して配備する。前の価格の契約は前の金額のまま続き、その契約の画面にも前の金額を出す。新しい金額に移すときは、お客様に先に知らせてから、ダッシュボードで契約の価格を替える。前の価格は、配備の後にダッシュボードでアーカイブする。
- 終了コードは 0（成功・変更なし）、1（Stripe のエラー、または「確認が必要」の項目がある）、2（使い方・設定の誤り）。

**4. 環境変数を設定する。** 最後に表示された行を、配備先の設定に入れる。

| 変数 | 内容 |
|---|---|
| `BILLING_DRIVER` | `stripe` |
| `STRIPE_PRICE_PERSONAL_MONTHLY`・`STRIPE_PRICE_PERSONAL_YEARLY`・`STRIPE_PRICE_TEAM_MONTHLY`・`STRIPE_PRICE_TEAM_YEARLY` | 価格の ID。年払いの2つは省ける（省いたプランは、画面に年払いを出さない） |
| `STRIPE_PORTAL_CONFIGURATION` | カスタマーポータルの設定の ID |
| `STRIPE_WEBHOOK_SECRET` | Webhook の署名の秘密（`whsec_…`）。新しく作った回にだけ表示する。秘密管理に入れ、出力をチャット・課題・リポジトリに貼らない。手元にないときは [Webhooks](https://dashboard.stripe.com/webhooks) でこの宛先を開き、**Click to reveal** で表示する |
| `STRIPE_SECRET_KEY` | アプリ用の鍵（手順 1）。秘密管理に入れる |
| `STRIPE_TAX_RATE_ID` | 消費税の内訳の税率（手順 5） |

**5. ダッシュボードで設定する。** テスト環境と本番環境は設定が別なので、両方で行う。

| 設定 | 場所 | 値 |
|---|---|---|
| 登録番号（適格請求書） | [Settings > Billing > Invoices の General](https://dashboard.stripe.com/settings/billing/invoices/general) → **Invoice tax information** | 国は Japan、種類は `jp_trn`、番号は `T` と13桁 → **Save**。続けて、その行の **⋯** → **Add to defaults** → **Save**（行に **Default** と出る） |
| 消費税の内訳 | [Tax rates](https://dashboard.stripe.com/tax-rates)（テスト環境は[こちら](https://dashboard.stripe.com/test/tax-rates)） | 表示名「消費税」、**Inclusive**（税込）、10%、国 Japan。できた税率の ID（`txr_…`）を `STRIPE_TAX_RATE_ID` に設定する |
| 消費税の端数 | [請求書の設定](https://dashboard.stripe.com/settings/billing/invoice)の rounding | **invoice level**（請求書ごと・税率ごとに1回だけ丸める） |
| 支払いの再試行 | [Billing > Revenue recovery > Retries](https://dashboard.stripe.com/revenue_recovery/retries) | Smart Retries の既定（2週間に最大8回） |
| 再試行がすべて失敗した後 | [Manage failed payments](https://dashboard.stripe.com/settings/billing/automatic#manage-failed-payments) | **Mark the subscription as unpaid**。「cancel」にすると、支払いの失敗だけで契約が終わり、公開サイトが止まる。契約の状態を決める請求書は **Most recent invoice**（既定）のままにする。**All invoices** にすると、カードを替えても、前の期間の請求書が残っている間は元に戻らない |
| 事業者の情報 | [Public business information](https://dashboard.stripe.com/settings/public) | 名前、サポートの連絡先、利用規約とプライバシーポリシーの URL。決済画面と領収書に出る |
| 決済画面の規約の表示 | [Checkout settings](https://dashboard.stripe.com/settings/checkout) | **Contact information** と **Legal policies** をオン（上の「事業者の情報」に入れた連絡先と規約が出る） |
| ロゴと色 | [Branding](https://dashboard.stripe.com/account/branding) | JPG か PNG（128px 以上・512KB 未満） |
| 領収書のメール | [Customer emails](https://dashboard.stripe.com/settings/emails) → **Payments** | **Successful payments** と **Refunds** をオン（テスト環境では送られない） |
| 更新の前と、本人確認の知らせ | [Subscriptions and emails](https://dashboard.stripe.com/settings/billing/automatic) | **Send emails about upcoming renewals** と **Send a Stripe-hosted link for customers to confirm their payments when required** をオン。voxigon からは送らない知らせで、前者は年払いのお客様が更新の日を先に知るために要る |
| カードの期限の知らせ | [Revenue recovery の Emails](https://dashboard.stripe.com/revenue_recovery/emails) | **Send emails about expiring cards** をオン。**Send emails when card payments fail** はオフ（voxigon が、猶予の期限を書いたメールを所有者全員に送る） |

- 登録番号は、設定した後に確定した請求書にだけ付く。最初の申込の前に設定する。間違えたら、消して作り直す（書き換えはできない）。登録番号がない事業者は設定しない。
- 税込の価格だけでは、請求書に消費税の内訳が出ない。`STRIPE_TAX_RATE_ID` を設定した後の新しい契約から出る。税率と国は後から変えられないので、税率が変わったら新しい税率を作って ID を入れ替える。すでにある契約には自動では付かない。
- 請求書に出す内容（登録番号・消費税・事業者の名前）で足りるかは、初回の本番公開の前に税理士に確かめる（D-10）。

**コマンドを使えないとき（手で行う場合）**：[Products](https://dashboard.stripe.com/products) で商品を2つ、価格を4つ（円・税込・毎月／毎年）作る。[Webhooks](https://dashboard.stripe.com/webhooks) → **Create an event destination** → **Your account** → payload は **Snapshot**、API の版は `STRIPE_API_VERSION` と同じもの → `src/server/billing/events.ts` の23種類 → **Webhook endpoint** に上の URL を入れる。[Customer portal](https://dashboard.stripe.com/settings/billing/portal) では、支払い方法・請求先・請求書だけを許可する（この場合 `STRIPE_PORTAL_CONFIGURATION` は空のままにすると、アカウントの既定の設定を使う）。

**6. 通しで確かめる。** ステージングに配備し、テストカードで次を行って証跡に残す（R09。実際の請求は起きない）。

| # | 操作 | 期待する結果 |
|---|---|---|
| 1 | `billing setup` をもう一度実行する（設定用の鍵を無効にする前に。[公開の手順](LAUNCH.md) 9章の 5 で済んでいれば、その結果でよい） | すべて「変更なし」 |
| 2 | Free の組織で Personal の月払いを申し込む。先に `4000 0000 0000 0002`、次に `4242 4242 4242 4242` で払う | 最初は決済画面で断られ、契約は変わらない。次は「契約中」になり、請求書が1件出る |
| 3 | 請求書の PDF を開く | 登録番号、消費税（10%）の内訳、事業者の名前、1,980円が載っている |
| 4 | Team の年払いに変更する | 確定の前に出た「今回のお支払い」と、Stripe の請求書の金額が同じ |
| 5 | 別の組織で Personal を申し込み、ポータルでカードを `4000 0027 6000 3184` に替えてから、Team に変更する | 銀行の確認が要るため、プランは変わらない。「お支払いの画面を開く」で確認を済ませると変わる |
| 6 | 手順 4 の組織で、年払いから月払いへ変更し、予約を取り消す | Stripe の契約に予定（schedule）が付き、取り消すと消える。請求は起きない |
| 7 | もう1つ別の組織で Personal を申し込み、ポータルでカードを `4000 0000 0000 0341` に替える。[Subscriptions](https://dashboard.stripe.com/test/subscriptions) で契約を開き、**Run simulation** → 更新日の翌日 → **Advance time** | 替えたカードに請求して失敗し、画面が「お支払いの確認待ち」になる。所有者にメールが届く。支払えてしまったら、替える前のカードに請求している |
| 8 | 続けて2週間進める | 契約が `unpaid` になり、画面が「利用を制限中」になる。公開サイトは表示されたまま |
| 9 | 画面の「支払い方法を更新する」からカードを `4242 4242 4242 4242` に替えて、voxigon に戻る | 「お支払いを確認しました」と出て「契約中」に戻る。Stripe の請求書が支払い済みになっている |
| 10 | 解約を予約し、取り消す。次に、ダッシュボードで期間の終わりの解約にする | どちらも画面に「解約の予約中」と出る。画面から取り消せる |
| 11 | 解約を予約し（「利用を終える」）、シミュレーションで期間の終わりを過ぎる | 「契約終了」になり、公開サイトが 410 になる |
| 12 | ダッシュボードで請求書を1件、一部だけ返金する | 契約・請求の画面と顧客管理で、その請求書に返金の額が出る |
| 13 | [Webhooks](https://dashboard.stripe.com/webhooks) → 宛先 → **Event deliveries** | すべて **Delivered** |

シミュレーションで一度に進められるのは、契約の間隔の2回分まで。**Finish simulation** を押すと、その顧客と契約が Stripe から消えるので、試験用の組織で行う。手元での確認は、Stripe のアカウントがなくてもできる（`pnpm exec tsx test/fake-stripe.ts 12111` と `STRIPE_API_BASE=http://127.0.0.1:12111`。模擬の結果は、実際の決済の証跡にしない）。

既存の組織がある環境で `BILLING_DRIVER=stripe` に切り替えると、契約のない組織はすべて Free になる。すでにあるサイト・公開・拡張はそのままだが、上限を超えた分の追加と独自ドメインを受け付けず、公開サイトに「Made with voxigon」を表示する。切り替えの前に、試験運用の顧客へ個別の契約（下の `plan grant`）を付けるか、申込を案内する。

ステージングはテスト環境の鍵と価格だけを使う（本番の鍵は起動を拒否する）。

### 契約の状態と利用者への影響

| 状態 | 画面の表示 | 公開サイト | 管理画面 | 公開・AI・追加 |
|---|---|---|---|---|
| Free | Free プラン | 配信（「Made with voxigon」を表示） | 使える | Free の上限まで |
| 契約中・解約の予約中 | 契約中／解約の予約中 | 配信 | 使える | プランの上限まで |
| お支払いの確認待ち（`past_due`、猶予 `BILLING_GRACE_DAYS` 日） | 全画面の上部に知らせ | 配信 | 使える | プランの上限まで |
| 利用を制限中（猶予の後・`unpaid`） | 全画面の上部に知らせ | 配信 | 使える（表示・編集） | 止める（402 `payment_required`） |
| 契約終了 | 全画面の上部に削除の日付 | **410「このサイトは公開を終了しました」** | 閲覧のみ（402 `contract_ended`）。契約の申込・メンバーの削除と、利用量が収まるときの「Free プランで続ける」はできる | 止める |
| 削除済み（保持期間 `BILLING_RETENTION_DAYS` 日の後） | 削除済み | 410 | 閲覧のみ | 止める。新しい組織での申込を案内 |

### プランの変更

| 変更 | いつ変わるか | 請求 |
|---|---|---|
| 上のプランへ（年払いから月払いになるものを除く）、同じプランの月払い → 年払い | 確定したらすぐ | 今のプランの残りの期間の分を差し引いた差額を、その場で請求する |
| 下のプランへ、年払い → 月払い | 今の期間の終わり | 変更の時の請求・返金はない。次の更新から新しい料金になる |

- **金額の確認**：確定の前に、今回の支払い・差し引く分・次回の支払いを Stripe に計算させて画面に出す。15分以内に確定すれば、画面に出た金額と同じ額を請求する。時間がたったとき・契約が変わったときは確定させず、もう一度金額を出す。
- **差額を支払えないとき**：プランは変わらない。画面に「お支払いの画面を開く」を出す。そこで支払う（銀行の確認を済ませる）と変わる。支払わなければ、変更は23時間後か期間の終わりに消える。
- **期間の終わりの変更**は、Stripe の契約に予定（subscription schedule）として付ける。その日までは画面から取り消せる。今の利用量が変更先の上限に収まるときだけ受け付け、予約の後は、変更先の上限を超える追加を断る（409 `plan_change_scheduled`）。
- 解約の予約中・お支払いの確認待ち・制限中は変更できない。先に予約の取り消しか、支払いを案内する。

### 支払いの失敗と回復

1. 更新日の支払いに失敗すると、所有者全員に猶予の期限を書いたメールを送る。猶予の間は、これまでどおり使える。
2. Stripe は2週間、支払いを試し続ける。成功すれば、その時に元に戻る。猶予は7日なので、制限が始まった後に成功することもある。
3. 試行がすべて失敗すると契約は `unpaid` になる。Stripe はその後も期間ごとに請求書を作るが、下書きのままにして支払いを試さない。
4. **カードを替えたとき**：お客様が「支払い方法を更新する」からカードを替えると、voxigon がそのカードを契約に設定し、いちばん新しい未払いの請求書をすぐに支払う（下書きなら確定してから）。成功すれば元に戻る。断られたら未払いのまま画面に出し、同じカードで繰り返さない。お客様は、別のカードを登録するか、請求書のページから支払う。
5. **それより前の期間の請求書**は、開いたまま・下書きのまま残り、自動では請求しない。制限していた期間の分を請求するかどうかは製品責任者が決める（D-10）。請求しない分は、[Invoices](https://dashboard.stripe.com/invoices) で無効（Void）にする。契約の請求書の下書きは削除できないので、確定（Finalize）してから無効にする。

カードは1つの組織に1枚とする。Stripe はカードを契約と顧客の2か所に持ち、契約のカードを先に使う。決済画面で入れたカードは契約に、管理画面で替えたカードは顧客に入るので、後から選ばれたほうに両方をそろえる（T-106）。ダッシュボードで契約のカードを替えたときも同じ。

### 解約と契約の終わり

- 解約は期間の終わりに効く。その日までは今のプランのまま使え、予約は取り消せる。
- 予約の時に、契約が終わった後の扱いを所有者が選ぶ。
  - **利用を終える**：公開サイトを 410 にし、管理画面を閲覧だけにし、`BILLING_RETENTION_DAYS` 日の後にサイト・素材を削除する。
  - **Free プランで続ける**：利用量（サイト・独自ドメイン・メンバー・素材）が Free の上限に収まるときだけ選べる。契約が終わる時点でもう一度数え、超えていれば「利用を終える」と同じ扱いにして、超えている項目を所有者にメールで知らせる。
- ダッシュボードで期間の終わりの解約にしたときは「利用を終える」になる。所有者は画面から変えられる。ダッシュボードですぐに解約すると、その時に契約が終わる。
- お支払いの確認待ち・制限中でも、解約を予約し、取り消せる。画面には、支払いの状態と契約が終わる日の両方を出す。未払いの請求書は解約しても残る。後から支払われても Stripe は解約の予約を消さないので、契約は「解約の予約中」になり、その日に終わる（支払いを確認したメールに、その日を書く）。
- 契約が終わった後も、削除の前なら申し込み直せる。Free の上限に収まっていれば「Free プランで続ける」も選べる。
- 申し込めるのは、今の利用量（サイト・独自ドメイン・メンバー・素材）が収まるプランだけ（409 `over_plan_limits`）。閲覧だけの間に減らせるのはメンバーだけ。超えているのがメンバーだけなら、減らすとそのプランを申し込める。サイトや素材が超えている組織は、先に Team を申し込み、減らしてから Personal に変更する。画面は、プランごとに超えている項目と、収まるいちばん下のプランを示す。どのプランにも収まらなければ、Enterprise の相談に案内する。

### 運営者の操作

運営者は `/ops/customers`（顧客管理）・`/ops/support`（問い合わせ対応）・`/ops/inquiries`（Enterprise の相談）・`/ops/extensions`（拡張の審査）を使う（運営者の付け外しは 12章）。

```bash
# 個別の契約（請求書払い・無償提供など。Stripe を通さない）。プランは free / personal / team / enterprise
node apps/web/dist/admin.mjs plan grant <組織のURL名> enterprise "年契約 2027-03 まで"
# Enterprise の上限を組織ごとに決める。名前だけの実行は表示だけ、--clear でプランの値に戻す
#   sites・customDomains・members・storageMb・languages・aiMonthlyBudgetYen
node apps/web/dist/admin.mjs plan limits <組織のURL名>
node apps/web/dist/admin.mjs plan limits <組織のURL名> sites=150 storageMb=1000000
node apps/web/dist/admin.mjs plan revoke <組織のURL名>        # 契約を今日で終える（公開サイトが止まる）
# 決済サービスとの照合（毎日のジョブと同じ。組織を省くと全件）。差と失敗を表示する
node apps/web/dist/admin.mjs billing reconcile [組織のURL名]
```

サイトとアカウントの停止（`site`・`account`）は、下の「規約に反するサイトやアカウントを止める」。メールの一覧と送り直し（`mail`）は15章。

- **個別の契約の終わり**：期限は自動では切れないので、メモに書いた日に `plan revoke` を実行する。その日で契約が終わる（上の「契約終了」。所有者にメールが届き、保持期間もその日から数える）。Stripe の契約が続いていれば、終わりにせず、その契約に戻す（2つ以上続いていれば断る。下の「重なったとき」）。契約ごとに決めた上限と AI の上限は、その契約が終わると消える。もう一度 `plan grant` を実行して元に戻すときは、`plan limits` で決め直す。終わった後に所有者が申し込めるのは、今の利用量が収まるプランだけ（上の「解約と契約の終わり」）。収まるプランがなければ、所有者へのメールで `/enterprise` の相談を案内する。サイトを止めずに Free に戻すとき（組織を間違えたとき、画面からの申し込みに移るとき）は、先に `plan grant <組織のURL名> free` を実行してから `plan revoke` を実行する。
- **Personal・Team から Enterprise へ**：次の順に進めると、公開サイトは止まらない。
  1. 所有者が「契約・請求」で、期間の終わりの解約を予約する。解約のメールには「契約が終わると公開サイトを止める」とあるので、そうならないことを先に伝える。
  2. `plan grant` を実行する。その時から Enterprise になり、期間の終わりを待たなくてよい。Stripe の契約は期間の終わりに自動で終わり、個別の契約には影響しない。
  3. `plan limits` で上限を決める。

  解約の予約がない契約と、支払いの終わっていない契約が Stripe にある間は、`plan grant` を断る（二重の請求を防ぐ）。支払い済みの期間の残りは、自動では返金しない。Enterprise の請求をその期間の終わりから始めるか、残りの分を最初の請求書から差し引く。返金するときは、ダッシュボードで請求書の一部を返金する。どれにするかは製品責任者が決める。
- **個別の契約と Stripe の契約が重なったとき**：個別の契約の組織に、次も請求が起きる Stripe の契約（期間の終わりの解約が予約されていない契約）があると、通知を受けた時と毎日の照合で運営者に知らせる（`billing.double_contract`。15章）。自動では何も変えない。個別の契約が正しければ、ダッシュボードで Stripe の契約を解約し、重なった分を返金する。Stripe の契約が正しければ、`plan revoke` で個別の契約を終える。その場で Stripe の契約に切り替わり、公開サイトは止まらない。Stripe に続いている契約（期間の終わりの解約を予約した契約と、支払い待ちの契約も含む）が2つ以上あると、どれに戻すかを決められないので、`plan revoke` は何も変えずに断り、それぞれの契約の ID・プラン・終了日か更新日を表示する。残さない契約をダッシュボードですぐに解約し（必要なら返金する）、もう一度 `plan revoke` を実行する。
- **顧客管理**：組織の契約の状態・プラン・Stripe の顧客 ID と契約 ID・期間・猶予・削除の予定・サイト・メンバー・利用量・請求書・受け取った通知（受信回数・失敗）・問い合わせ。組織は、名前・URL名のほかに、公開ページか限定共有のアドレスとメンバーのメールアドレスでも探せる。「決済サービスと照合する」は監査履歴（`billing.operator_reconciled`）に残る。
- **返金**：Stripe のダッシュボードで行う（全額も一部も、何回かに分けてもよい）。返金した合計の額が、契約・請求の画面と顧客管理の請求書に出る。通知が届かなくても、毎日の照合で出る。返金しても契約は続くので、終わらせるときは別に解約する。
- **二重の契約**：同じ組織に有料の契約が2つ見つかったら、新しい方を即時に解約して返金し、所有者と運営者にメールで知らせる（監査履歴 `billing.duplicate_canceled`）。申込は組織ごとに1つの決済画面を使い回すため、通常は起きない。
- **通知の失敗**：`billing_events` の `status = 'failed'` は顧客管理の一覧に「通知の失敗」として出る。照合で回復するので、原因（設定・Stripe の障害）を直してから照合する。
- **AI の上限**：組織ごとの月の上限はプランの値（組織の個別設定 `organizations.ai_monthly_budget_yen` があればそれ）。プランの値は、1か月分の売上（年払いは12分の1）の中に収めている（T-98）。個別に上げるときも、その契約の売上を超えない額にする。上限に届く直前に始まった依頼は最後まで処理するので、その分だけ上限を超えることがある。全組織の上限 `AI_PLATFORM_MONTHLY_BUDGET_YEN` を超えると新しい依頼を 503（`ai_platform_budget`）で止め、運営者に月1回知らせる。有料の契約のない組織の AI は、依頼した人の無料の枠 `AI_FREE_ALLOWANCE_YEN`（D-13。未設定は 0）からも引く（7章「上限・停止・障害時」）。

### 規約に反するサイトやアカウントを止める

「このページは詐欺ではないか」のような連絡が来たときの手順。根拠は利用規約の「利用の停止」。止めても内容は消えず、いつでも解除できる。**被害が広がりそうなら、控えを残してすぐに止め、詳しく調べるのはその後にする。**

**1. 探す。** `/ops/customers` の検索欄に、連絡にあったページのアドレスをそのまま貼る（`hxxps://shop[.]example` のような書き方でもよい）。限定共有のリンク（`…/share/…`）でも、期限が切れた後でも探せる。組織が1つと、そのアドレスのサイトの名前が出る。組織を開くと、その組織のサイトとメンバーがすべて並ぶ。出てこなければ voxigon のサイトではないか、アドレスが変わっている。サイト名でも探してみる。

**2. 見て、控えを残す。** ページを開いて確かめる。ログインや支払いの画面には何も入力しない。ページ全体の画像・アドレス・日時・届いた連絡を保存する。**止めた後は運営者もページを開けないので、必ず先に残す。**

**3. すぐ止めるか、先に知らせるかを決める。**

| | 例 | すること |
|---|---|---|
| すぐ止める | なりすまし、偽のログイン画面、詐欺、ウイルスの配布、他人の個人情報の公開 | 4へ |
| 先に知らせる | 著作権・商標の申し立て、表示の誤りなど、急がないもの | 画面の「メンバー」にある所有者のアドレスへ、何が問題か・いつまでに直すか・直らなければ公開を止めることをメールで送る。期限までに直らなければ 4へ |

規約では、急ぐときのほかは、理由を知らせて直す機会を設けることになっている。判断に迷うもの、警察・裁判所・弁護士からの連絡は、製品責任者が決める。

**4. サイトを止める。** サイトの行の「公開を止める」を押し、理由を書く。

- 理由は、書いたとおりに所有者へメールで届き、管理画面と組織の監査履歴にも出る。お客様の言語で、どのページの何が問題かを書く。連絡をくれた人の名前や、その人だと分かることは書かない。例：「/login のページが、他社のログイン画面になりすましています。このページを削除してください」
- 数秒で、独自ドメインを含むすべてのアドレスと、限定共有のリンクが閉じる。フォームも受け付けない。訪問者には「このサイトは現在ご覧いただけません」とだけ出る。
- お客様は、編集・データの書き出し・問い合わせを続けられる。公開・前の版に戻す・アーカイブから戻す・ドメインを替えるなどの操作をしても、公開には戻らない。
- 前に見た人のブラウザーには、画像などがしばらく残ることがある。検索結果から消えるまでにも時間がかかる。

**5. 確かめる。** ページを開き直して「このサイトは現在ご覧いただけません」と出れば閉じている。連絡をくれた人には、公開を止めたことだけを返事する。お客様の名前や連絡先は伝えない。

**6. ほかのサイトも見る。** まとめて止める操作はないので、同じ組織のサイトを1つずつ確かめて止める。その人がほかの組織にもいるかは、メールアドレスで検索すると分かる。

**7. アカウントも止めるか決める。** 止めた後も新しいサイトを作り続けるとき、詐欺のために登録したと分かるときに、「メンバー」の「アカウントを止める」を押す。

- その人はすべての端末でログアウトし、ログインできなくなる。本人には理由がメールで届く。ログインの画面には、パスワードの間違いと同じ文が出る。
- **組織とサイトはそのまま残り、公開中のサイトも止まらない。** 先にサイトを止める。
- 契約と請求も続く。終わらせるときは、Stripe のダッシュボードで契約をすぐに解約する（個別の契約は `plan revoke`。Free に戻るだけで、データは残る）。返金するかどうかは製品責任者が決める。**Stripe で解約すると、`BILLING_RETENTION_DAYS` 日の後に、その組織のサイト・フォームの受信内容・素材が消える。** 所有者には、アカウントを止めていても、終わったときと消える7日前にメールが届く。本人は書き出せないので、メールにはお問い合わせのアドレスがあるページを書いてある。データを求められたら、渡すかどうかを製品責任者が決める。調べる間に必要な控えは、消える前に残す。
- 所有者がその人だけの組織は、だれも管理できなくなる。ほかのメンバーが使っている組織なら、止める前に所有者を増やしてもらう。
- 運営者のアカウントは、先に `operator revoke` で運営者から外す（12章）。
- 別のメールアドレスで登録し直すこと、同じ内容を新しいサイトで公開すること、同じドメインを別の組織につなぐことまでは防げない。見つけたら、同じ手順で止める。

**8. 解除する。** お客様が直すと、問い合わせ（`/ops/support`）で知らせてくる。

- 運営者は、お客様の下書きを開けない。どう直したかを、問い合わせで詳しく書いてもらう。
- **「停止を解除」を押すと、止める前に公開していた内容が、数秒でまた表示される。** 直した内容は、お客様が「公開する」を押すまで出ない。お客様と時刻を決めて解除し、すぐに公開してもらう。その後でページを開き、問題の部分が消えたことを確かめる。消えていなければ、もう一度止める。
- アカウントの解除は「メンバー」の「停止を解除」。本人にメールで知らせる。前のログインは戻らないので、ログインし直してもらう。

`/ops` を使えないときは、管理コマンドで同じことができる。理由の扱いとお客様への知らせも同じ。`fly ssh console -a <app名>` でつないでから実行する。

```bash
# アドレスと理由は引用符で囲む（? や & の後が切れるのを防ぐ）
node apps/web/dist/admin.mjs site stop "<ページのアドレス>" "<理由>"
node apps/web/dist/admin.mjs site resume "<ページのアドレス>"
node apps/web/dist/admin.mjs account disable <メールアドレス> "<理由>"   # 公開されたままのサイトも表示する
node apps/web/dist/admin.mjs account enable <メールアドレス>
```

記録は監査ログに残る（`site.suspend`・`site.resume`・`account.disable`・`account.enable`）。だれが操作したかも、ここに残る。サイトの2つは、お客様の監査履歴にも出る。お客様には、操作した人を「運営チーム」と出し、名前とメールアドレスは出さない。理由だけを書き直すときは、止めたまま、同じコマンドを新しい理由で実行する。もう一度メールが届く。

### Enterprise の相談

- 受け付けるページは `/enterprise`（ログインなし）。送信は同じサイトの画面からだけ受け付け、1人（接続元）につき1時間に5件、全体で1時間に60件まで。HTML のタグを含むものは断る。接続元のアドレスは保存せず、回数は鍵付きのハッシュで数える。
- 届くと運営者全員に「Enterprise の相談が届きました」のメールを送る。メールには運営の画面へのリンクだけを載せる。**運営者が1人もいないと誰にも届かない**ので（ログに `sales.inquiry_no_operator`）、公開の前に `operator list` で確かめる。
- `/ops/inquiries` で読み、相手のメールアドレスへ直接返信して、状態（未対応／返信済み／終了）を変える。契約がまとまったら、相手の組織に `plan grant` と `plan limits` を実行する。すでに Personal・Team の契約がある組織は、上の「Personal・Team から Enterprise へ」の順に進める。
- 届いてから `SALES_INQUIRY_RETENTION_DAYS` 日（既定365日）で、状態に関係なく自動で削除する（ジョブ `sales.purge`）。本人から削除を求められたら、画面の「削除する」で消す。バックアップには、その保持期間の間だけ残る（5章）。

### 「Made with voxigon」の表示

- Free の組織の公開サイトと、そのサイトの 404 のページの下に、`APP_BASE_URL` へのリンクを1つ付ける。公開版のファイルには書き込まず、配信の時に組織の今の契約を見て付ける。
- 有料のプランになると、公開し直さなくても消える。Free に移ると付く。どちらも `PUBLIC_HOST_CACHE_MS`（既定2秒）以内に切り替わる。支払いの確認待ち・制限中は、契約が続いているので付けない。
- プレビュー・限定共有・`robots.txt`・`sitemap.xml` には付けない。

### 問い合わせ

- 組織のメンバーは「問い合わせ」から送る。作成者と、組織の所有者・管理者だけが読める。同じ送信（画面の識別子が同じ）は1件にまとめる。
- 運営者への知らせのメールには件名と組織だけを載せ、本文は運営の画面で読む（メールに顧客の内容を残さない）。運営者の返信は作成者（離れていれば所有者）にメールで届き、顧客の画面では「運営チーム」と表示する。
- 顧客が解決済みの問い合わせに返信すると、再び「対応待ち」になる。

### 退会と削除

- 退会（`/app/account`）はパスワードで本人を確かめる。1人だけの組織は組織ごと削除し（サイト・公開版のファイル・素材を含む）、ほかのメンバーがいる組織からは所属を外れる。
- 次のときは退会を断り、先に必要な対応を画面に示す：ほかのメンバーがいる組織の唯一の所有者、有料の契約が続いている、個別の契約中、その組織が開発した拡張をほかの組織が導入している。
- 契約の終了後は、`BILLING_RETENTION_DAYS` 日の後にサイト・素材（ストレージのファイルを含む）を削除する。組織・契約・請求書・監査履歴は残す（再契約・問い合わせ・会計のため）。削除の7日前と削除の後に所有者へメールで知らせる。予定の時刻からは、申込も Free での継続も受け付けない（409 `contract_purged`）。
- 退会・契約終了後の削除・組織の削除（14章）は、同じやり方で消す。組織・契約・拡張の行をこの順にロックし、すべての条件を確かめ直してから、同じトランザクションで行を消す。確かめている間にメンバー・契約・拡張の導入が変わっていれば、何も消さない（退会は 409 `withdraw_changed`・`withdraw_blocked`）。ファイルと独自ドメインの証明書は、確定した後にジョブが消す（14章「組織の削除」の手順4と5）。
- 開いたままの決済画面があれば、消す前に Stripe で閉じる。支払いが済んでいれば契約に反映し、削除を止める。Stripe につながらなければ消さない（退会は 502、ジョブは約1時間くり返す）。
- バックアップ（5章）には削除前のデータが残る。削除済みのデータをバックアップから戻すのは、顧客の依頼と製品責任者の承認があるときだけにする（保持の方針は14章と D-11）。

### 調査

```sql
-- 読み取り専用の接続で（RLS を迂回するため set_config を付ける）
begin read only;
select set_config('app.bypass_rls', 'on', true);
select org_id, source, plan, billing_interval, subscription_status, cancel_at_period_end, free_after_end,
       scheduled_plan, scheduled_interval, scheduled_at, past_due_since, ended_at, purge_after, limit_overrides, synced_at,
       lease_until -- 未来なら、Stripe とのやり取りの途中
  from billing_accounts where org_id = '<組織ID>';
select id, type, status, deliveries, error, event_created_at, processed_at
  from billing_events where org_id = '<組織ID>' order by created_at desc limit 20;
rollback;
```

## 14. 企業運用：承認・ブランドの固定・監査履歴・書き出し・組織の削除（M09）

技術判断は T-67〜T-75。バックアップの保持期間と、削除済みデータの扱いの最終決定は製品責任者（D-11）。

### 役割と権限

| 役割 | 下書きの編集・承認の依頼 | 承認・差し戻し | 公開 | ブランドの固定 | 監査履歴・書き出し | 組織の削除 | 契約 |
|---|---|---|---|---|---|---|---|
| 所有者 | ○ | ○ | ○ | ○ | ○ | ○ | ○ |
| 管理者 | ○ | ○ | ○ | ○ | ○ | — | — |
| 編集者 | ○ | — | — | — | — | — | — |
| 承認者 | — | ○ | — | — | — | — | — |
| 公開担当 | — | — | ○ | — | — | — | — |
| 閲覧のみ | — | — | — | — | — | — | — |

利用者に送るメールは、受け取る人の画面の言語（`users.ui_locale`）で書く。登録した画面の言語が最初の設定になり、管理画面で言語を選び直すと変わる。運営者への知らせは日本語だけ。

サイトのアーカイブと「元に戻す」には「公開」の権限、サイトの名前の変更には「編集」の権限が要る。

権限の表は `apps/web/src/server/authz.ts`。招待のメールは組織ごとに1日100通まで（429）。所有者は、メンバーに2段階認証を必須にできる（17章）。依頼した本人と、公開の差分に関わった人は、承認の権限があっても承認できない（403。「公開の承認」）。

### 公開の承認

- オンにするには Team 以上のプランが要る（402 `plan_feature`）。オンにした後でプランが下がっても必須のままで、所有者・管理者がオフにするまで続く（13章）。
- 組織の設定（`/app/<組織>/settings`）で「公開に承認を必須にする」をオンにすると、公開は承認された版だけになる（409 `approval_required`）。設定の変更は監査履歴（`org.approval.require`／`org.approval.optional`）に残る。
- 承認は候補の版と、**承認の時に差分の基準にした配信中の公開版**に結び付く（D-14、再監査の指摘 1）。承認の後に配信中の公開版が変わる（別の公開・過去の版への復元）と、その承認では公開できない（409 `approval_outdated`、理由 `live_changed`）。公開の受付・ビルドの開始・配信の切り替えの直前（サイトの行のロックの後）の3か所で確かめ、切り替えの直前に変わっていれば切り替えずに公開を失敗にする。基準を記録する前（移行 0018 の前）の承認は使えない（理由 `no_baseline`）。どちらも同じ版のまま承認を依頼し直せる（使っていない古い承認は「置き換え済み」、監査 `site.review.outdated`）。配信中の公開版を作った承認は、その版のまま（差分なし）なら使えない扱いにしない。承認は版に結び付く。依頼の後・承認の後に下書きが変わると、その依頼は「無効（承認後に変更あり）」になり、新しい版に依頼し直す。承認待ちはサイトに1件。古い版は下書きの先頭でないため公開できない（409 `revision_conflict`）。公開に使った承認は、その後に下書きが変わっても公開の根拠として「承認」のまま履歴に残る（新しい版の公開には使えない）。
- 依頼は承認の権限を持つメンバーに、承認・差し戻しは依頼者（承認は公開担当にも。公開担当がいなければ所有者・管理者）にメールで知らせる。承認待ちの件数は管理メニューの「承認待ち（n）」に出る。
- 公開版には承認の記録（依頼者・承認者・承認の時刻・公開者）が残り、公開の画面の履歴と監査履歴で照合できる。
- **自分の変更の承認の禁止（D-14）**：依頼した本人に加え、候補の版と配信中の公開版（未公開ならサイトの作成の版）の**実際の差分**に関わった人は承認できない（403 `self_approval_forbidden`、所有者・管理者も同じ）。関わった人＝差分の項目を変えた版の作成者（手の編集・AI の提案の適用・取り消し・版の復元）、その版を作った AI の依頼者と提案を適用した人、候補で使う素材を基準の後に差し替え・追加した人。基準より前の編集や、後で元に戻して差分に残らない編集をした人は承認できる。判定は `apps/web/src/server/services/review-eligibility.ts`（版の `author_user_id`、`ai_runs` の依頼者・適用者、`asset_versions.created_by` を使う）。公開の画面は承認できない理由と、差分に関わった人の名前を示す。
- **記録者が分からない変更（再監査の指摘 2）**：人の特定には記録にある信頼できる来歴を使う（版の作成者、AI の実行の依頼者・提案を適用した人、素材の版の作成者、追記だけの監査履歴 `ai.run.requested`・`ai.proposal.applied`・`asset.upload`・`asset.replace` の操作者の ID とメールアドレス。退会で ID が消えてもメールアドレスで照合し、同じメールアドレスで登録し直した人も担当者）。どの記録からも特定できない変更が**候補の中身として残る**（その項目を最後に変えた版・使う素材の版）ときは、誰も承認できない（409 `approval_provenance_unknown`、承認者の確認では解消しない）。公開の画面は該当の版・素材と直し方を示す。直し方：編集の権限を持つ人が該当の項目を編集し直すか公開中の内容に戻す（素材は差し替え直す）と、最後の書き手が特定でき、承認を依頼し直せる（編集し直した人はその版を承認できない）。差し戻しはできる。以前の「明示の確認」の列（`acknowledged_unknown_provenance`）は移行 0019 で削除した。
- **過去の公開版へ戻す（D-14）**：承認が必須の組織では、公開の権限を持つ人が「この版へ戻す承認を依頼」→ 依頼した人とは別の承認者が戻す先・配信中の公開版・公開日を見て承認 → 公開の権限を持つ人が「承認された復元を実行する」。承認は戻す先と**依頼の時に配信中だった公開版**に結び付き、1回だけ使える。承認待ちの間も今の公開版を配信し続ける。依頼・承認の後に配信中の公開版が変わったら、承認待ちは承認の時に無効（409 `review_outdated`）、承認済みは実行の時に断る（409 `restore_approval_outdated`）。同じ戻す先・同じ配信中の依頼の重複は同じ依頼を返す。監査履歴は `site.restore.request`・`site.review.approve`／`reject`（`kind: restore`）・`site.publish.restore`（`reviewId`・承認者）。以前の公開版の記録は書き換えない（戻すと新しい公開版を足す）。承認が任意の組織では、公開の権限で直ちに戻せる（1人での運用）。承認を必須にするには、変更した人とは別に承認の権限を持つ人がもう1人必要（組織の設定に表示する）。
- 事業情報の自動の反映（11章）の公開は、承認が必須の組織では公開されず、下書きの反映までになる。
- **請求書（D-14）**：請求書の一覧・金額・ダウンロードのリンクは所有者・管理者だけ（権限 `billing.view`）。他の役割の `GET /api/v1/orgs/<組織>/billing` は `invoices: null`・`canViewInvoices: false` を返し、画面は「所有者・管理者だけが見られます」と示す。AI の利用と上限の表示（`/ai/usage`、制作スタジオの「AIに依頼」）は編集する役割も見られる。

### ブランドの固定

- 所有者・管理者が制作スタジオの「デザイン」で固定する。固定中は色・書体・ロゴ・アイコンを、手動・AI・版の復元・取り消しのどの経路でも変えられない（409 `brand_locked`）。角丸・余白は変えられる。固定するのはサイト全体の決まりで、セクションごとの背景と文字の色、3D の色は、固定中も手でも AI でも変えられる。
- AI の提案にブランドの変更が含まれていれば、その部分だけを外して残りを保存し、外したことを結果に書く。ブランドの変更しかなければ、変更せずに理由を返す。
- 固定・解除は監査履歴（`site.brand.lock`／`site.brand.unlock`）に、その時点の色・書体・ロゴ・アイコンと一緒に残る。

### 監査履歴

- 閲覧と書き出しには Team 以上のプランが要る。プランが下がった組織は、下がった日までの記録を読める・書き出せる。記録そのものは、どのプランでも続ける。
- `/app/<組織>/audit`（所有者・管理者）。分類・サイト・担当者・期間で絞り込み、CSV（UTF-8・BOM 付き、最大20,000件）で書き出せる。CSV の値が `= + - @` で始まるときは先頭に `'` を付けて、表計算ソフトで式として実行されないようにする。
- 担当者の名前とメールアドレスは記録した時点の値を写して残す（退会・改名の後も照合できる）。
- 運営者の操作（サイトの停止・契約の照合・問い合わせの返信・拡張の審査など）は、一覧・絞り込み・CSV・データの書き出しのどれでも「運営チーム」と出し、個人の名前とメールアドレスは出さない。だれが操作したかは、`audit_events` の `actor_name`・`actor_email` で分かる。
- 記録は DB のトリガー（`audit_events_append_only`）で追記だけに制限する。書き換え・削除は、組織の削除と退会で組織ごと消すトランザクション（`app.audit_purge = on`）と、利用者の削除で担当者の参照を外す（`actor_user_id` を null にする）ときだけ。運営者が DB を直接直す場合もこの制限がかかる。

### データの書き出し

- 組織の設定の「データを書き出す」（所有者・管理者）。ジョブ `org.export` が ZIP を作り、ストレージの `exports/<組織ID>/<書き出しID>/part-<n>.zip` に置く。目安の大きさ `ORG_EXPORT_PART_MB`（既定 50MB）ごとに分け、1つ目の ZIP の `manifest.json` に全ファイルと入っている ZIP の番号を書く。
- 中身：組織・メンバー・招待中、サイトの設定・独自ドメイン・公開の履歴、各版の設計データ、事業情報、承認の履歴、フォームの受信内容（JSON と CSV）と通知先・CRM・資料の設定、素材のファイル（今の版）と権利・出典、監査履歴（JSON Lines）。`README.txt` と CSV の見出しは、依頼した人の言語で書く。
- 取り出しはログインした所有者・管理者だけ（`/api/v1/orgs/<組織ID>/exports/<ID>/parts/<n>`）。保存先の URL は渡さない。取り出しは監査履歴（`org.export.download`）に残る。
- 完了したら依頼者にメールで知らせる。`ORG_EXPORT_RETENTION_DAYS`（既定7日）の後にジョブ `org.export.expire` がファイルを消す。作成中は同時に1件、1組織あたり1日10回まで。失敗が上限（3回）に達したら途中のファイルを消して「失敗しました」にする。

### 素材の削除と保存容量

- 差し替えるたびに版が増え、残っているすべての版が保存容量に入る。素材の画面で素材を削除すると、すべての版のファイルをジョブ `storage.delete` が消す。以前の版は、1つずつか、使っていないものをまとめて削除できる。どちらも、消した分はすぐに保存容量から減る。
- 使っている間は断る（409。画面に場所の名前を出す）：サイトの下書き（`asset_in_use`）、フォームで送る資料（`asset_in_form`）、サイトかフォームが固定している版（`asset_version_in_use`。アーカイブしたサイトも含む）。最新の版だけを削除することもできない（`asset_version_current`）。アーカイブしたサイトだけが使っている素材は、サイトの名前を見て確かめた後なら削除できる。
- 公開中のページは、公開のときに写したファイルを使うので変わらない。削除した画像・3Dモデル・動画・フォントを使う以前の公開版へも、そのままの表示で戻せる。フォームで送る資料は公開版に写さないので、戻しても送れない。別の資料を選ぶ（9章の「配送」）。
- 素材と版の行（`deleted_at`）は、承認の記録が参照するので、組織の削除まで残す。監査履歴には `asset.delete`・`asset.version_delete` が残る。

### 組織の削除

1. 所有者が組織の設定で、組織名とパスワードを入力して申請する。次のときは申請を断り、理由を画面に出す：有料の契約が続いている・個別の契約中・その組織が開発した拡張をほかの組織が導入している（退会と同じ判定）。
2. 猶予 `ORG_DELETION_GRACE_DAYS`（既定7日）の間は、全画面の上部に削除の日時を出し、管理画面は閲覧のみ（409 `org_deletion_scheduled`）、公開サイトは 410。契約の申込もできない。所有者・管理者にメールで知らせる。所有者は猶予の間に取り消せる（取り消しもメールと監査履歴に残る）。
3. 予定の時刻にジョブ `org.delete` が、組織・契約・拡張の行をロックして条件を確かめ直し、同じトランザクションで組織を消す（サイト・素材・メンバー・招待・契約の記録・監査履歴を含む）。所有者・管理者に完了を知らせ、組織に属さない記録 `org.deleted`（組織ID と件数だけ）を残す。ジョブは組織に結び付けず、予定が取り消し・変更されていれば何もしない。猶予の間に削除できない理由ができていれば、削除を中止して所有者に知らせる。
4. ストレージのファイル（素材・公開版・書き出し）は、組織の削除が確定してからジョブ `storage.delete` が消す。消すファイルの一覧はジョブが持ち、保存先が止まっていても、消し終わるまで約1日くり返す。消し終わると、ファイルの名前はジョブの記録からも消える。1時間後には組織とサイトのフォルダーをもう一度調べ、削除の間に届いたファイルと、失敗した公開・書き出しが残したファイルも消す。
5. 独自ドメインの証明書は、同じように確定してからジョブ `domain.certificate_remove` が配備先から消す（8章）。
6. メンバーのアカウントとほかの組織のデータは残る。

### 保持と削除の方針（D-11 の既定案）

| データ | 保持 |
|---|---|
| 組織の削除の申請 | 猶予 `ORG_DELETION_GRACE_DAYS`（7日）の後に削除 |
| 契約終了の組織のサイト・素材 | `BILLING_RETENTION_DAYS`（30日）の後に削除（13章） |
| 削除した素材・以前の版 | ファイルはすぐに削除。名前・形式・ハッシュの行は、承認の記録のために組織がある間は残す |
| 書き出しの ZIP | `ORG_EXPORT_RETENTION_DAYS`（7日）の後に削除 |
| 監査履歴 | 組織がある間は削除しない（追記のみ）。組織の削除で消える |
| Enterprise の相談（名前・連絡先・内容） | `SALES_INQUIRY_RETENTION_DAYS`（365日）の後に削除（13章） |
| 送信済みのメール（宛先・本文） | `EMAIL_RETENTION_DAYS`（90日）の後に削除。問い合わせの通知・資料のメールで送れなかったものは、受信の一覧に「失敗」と再送が残るよう、その受信がある間は残す |
| 終わったジョブの記録 | `JOB_RETENTION_DAYS`（90日、短くても35日）の後に削除。二重の実行や知らせを防ぐために必要なもの（契約の知らせ・削除、組織の削除、送り直せる資料のメール、終わっていない AI・公開）は残す |
| 期限の切れたログイン、確認用のリンク、回数制限の記録、限定共有の確認コード | 期限の後すぐ〜7日で削除 |
| 消したファイル・上書きしたファイルの控え（バケットの版の保存がオンのとき） | 29日の後に削除（`system.maintenance`。5章） |
| フォームの通知先のアドレスと、持ち主の答え | 組織がある間は残す（断った人に、もう一度尋ねないため）。組織の削除で消える |
| DB・ストレージのバックアップ | 既定案 30日（D-11 で確定）。削除済みのデータは保持期間の後にバックアップからも消える。バックアップからの復元は、顧客の依頼と製品責任者の承認があるときだけ |

### 調査

```sql
begin read only;
select set_config('app.bypass_rls', 'on', true);
-- 削除の予定
select id, slug, deletion_requested_at, deletion_scheduled_for from organizations where deletion_scheduled_for is not null;
select id, status, run_at, attempts, last_error from jobs where type = 'org.delete' and payload->>'orgId' = '<組織ID>';
-- 消し終わっていないファイル
select id, status, run_at, attempts, last_error from jobs where type = 'storage.delete' and status <> 'succeeded' and payload::text like '%<組織ID>%';
-- 書き出し
select id, status, total_bytes, jsonb_array_length(parts) as parts, error, expires_at from org_exports where org_id = '<組織ID>' order by created_at desc;
-- 承認
select site_id, revision_number, status, requested_by_name, decided_by_name, decided_at, publication_id from site_reviews where org_id = '<組織ID>' order by created_at desc limit 20;
rollback;
```

## 15. 監視・通知（M10）

技術判断は T-76・T-78。監視の受け先（配備先のログの監視・外部の死活監視）と、運営者の連絡先の決定は製品責任者（D-01・D-12）。

### 稼働確認（外部の死活監視から1分ごとに見る）

| 対象 | URL | 正常 | 異常のとき |
|---|---|---|---|
| Web（管理画面・API・公開サイトの配信） | `GET /api/health` | 200 `status: ok`。`checks` の database・migrations・storage・tenantIsolation・encryptionKey がすべて ok | 503 `status: degraded`。詳細（接続先など）は返さないので、ログの `health` を見る。`doctor` で調べる（2章。データベースは [データベース](DATABASE.md) 7・8章も）。同じ答えを5秒のあいだ使い回す |
| 配備先の振り分け | `GET /api/health/live` | 200。応答するかだけを見る | 応答がなければ、その1台を振り分けから外す。データベースや保存先の異常では外さない（公開サイトは覚えている内容で配信を続けられるため） |
| ワーカー（ジョブ） | `GET :<WORKER_HEALTH_PORT>/health` | 200 `status: ok`・`running: true` | 503（停止処理中）か応答なし。ジョブが積まれたまま進まない |
| 公開サイト | `GET https://<サブドメイン>.<SITES_BASE_DOMAIN>/_m/health` | 200（どのサイト・公開版に届いたか） | DB の障害中も最後に引いた公開版を配信する（8章）。ここが落ちたら Web 自体の障害 |

### 運営者への知らせ（`ops.alert`）

ワーカーは、再試行の上限まで失敗したジョブのうち、運営者が動く必要のあるものを2つの経路で知らせる（`apps/web/src/server/ops/alerts.ts`）。

1. **ログ**：毎回 `{"level":"error","msg":"ops.alert","kind":…}` を出す。配備先のログの監視で、`msg = ops.alert` を運営者の連絡先（チャット・電話）へ通知する設定にする。メールが止まっていても届く経路はこちら。Fly.io のログは画面と `fly logs` で見られるが、条件に合うものを知らせる機能はなく、外の監視へ送るには Log Shipper（別のアプリ）を動かす。はじめはメールと、外部の死活監視の2つで足りる。
2. **メール**：運営者（`operator grant` で付けた利用者。12章）全員に「［運営・障害］…」を送る。同じ種類（とキー）は1時間に1件にまとめる。運営者が1人もいなければ `ops.alert_no_operator` をログに出す。

メールを送れないときは、この知らせのメールも届かない。そのため、15分より長く待っているメールがあると、`/ops` のすべての画面の上にも出す。そのメールが来てから1通も送れていなければ「メールを送れていません」、ほかのメールは送れていれば「一部のメールが受け付けられていません」。

**経路の試験**：`node apps/web/dist/admin.mjs ops test-alert` で、同じ2つの経路に種類 `test` の知らせを出せる。ワーカーがログに `{"level":"error","msg":"ops.alert","kind":"test","via":"worker"}` を出し、運営者全員に「［運営・試験］知らせの試験（運用のコマンド）」を送る（管理コマンドを ssh などで動かすと、その出力は配備先のログに届かないことがあるため、ログの経路はワーカーの出力で確かめる）。何も止めずに、ログの監視の通知とメールが運営者に届くことを確かめられる（監視の設定の後・本番公開の前・運営者の交代のとき。16章）。実行ごとに送り、監査ログに `platform.ops_test_alert` を残す。

| 種類（メールの kind は `ops.<種類>`） | 条件 | 最初に見るところ |
|---|---|---|
| `ai.unavailable` | `ai.run` が推論サーバーの停止・時間切れ・混雑（`ai_unavailable`・`ai_timeout`・`ai_rate_limited`）で最後まで失敗 | 7章。推論サーバーの稼働・鍵・上限。長引くなら `AI_ENABLED=false`（手動の編集・公開・公開サイト・問い合わせは影響を受けない） |
| `publish.failed` | `site.publish` がサービス側の理由（作成の失敗・時間切れ・実行ファイルなし）で最後まで失敗 | 8章。ストレージ・公開版の実行ファイル。配信中の公開版はそのまま |
| `cert.api` | 配備先の証明書の API に断られた（鍵の権限など。すぐに知らせる）か、つながらない・エラーが続いた（約4分） | 8章。配備先の状態と `FLY_API_TOKEN` の権限。直した後、利用者は公開画面の「もう一度確認」でやり直せる |
| `billing.double_contract`（キーは Stripe の契約 ID） | 個別の契約の組織に、次も請求が起きる Stripe の契約がある（通知を受けた時と、毎日の照合で確かめる） | 13章「個別の契約と Stripe の契約が重なったとき」。どちらが正しいかを確かめ、もう一方を終える。Stripe に続いている契約が2つ以上あれば、先に残さない契約をダッシュボードですぐに解約する |
| `mail.delayed` | 15分より長く待っているメールがあり、送るのにまた失敗した。直るまで、ログにもメールにも1時間に1件。ほかのメールは送れているときは、キー `single` の別の知らせになる | 下の「メールを送れないとき」。まだ何も失われていない |
| `mail.failed` | `email.send` を終えた。理由ごとに別の知らせ：約1日送れなかった、宛先のアドレスを受け付けない（すぐに終える）、ほかのメールは送れているのに内容を断られた（5回以上）、待つ間にリンクの期限が切れた（知らせのメール自体の失敗はログ `ops.alert_mail_failed` だけ） | 下の「メールを送れないとき」 |
| `job.failed`（キーはジョブの種別） | 契約（`billing.*`）・書き出し（`org.export*`）・組織の削除（`org.delete`）・ファイルの削除（`storage.delete`）・証明書の削除（`domain.certificate_remove`）・相談の削除（`sales.purge`）・毎日の掃除（`system.maintenance`）の失敗、どのジョブでも想定外のエラー（`unexpected`） | 6章と各章。原因を直してから同じ内容で積み直す |

知らせないもの（顧客の画面で状態と再送を示しているもの、利用者の操作の結果）：フォームの CRM への送信（9章）、拡張への配送（12章）、DNS の設定待ち、AI の出力の検証・上限、公開前の確認の不合格、利用者による中止。

### メールを送れないとき

メールの事業者が止まったり、1日の送信数の上限に達したりしても、メールはなくならない。最初の約8分は間隔を広げながら、その後は5分ごとに、約1日のあいだ送り直す。直れば自動で届くので、待っている間に送り直す操作は要らない。

`/ops` の表示が「メールを送れていません」なら全体の問題なので、下の順に確かめる。「一部のメールが受け付けられていません」なら、事業者ではなくそのメールの問題なので、`mail list` でそのメールのエラーを読む。

```bash
node apps/web/dist/admin.mjs mail list          # 待っているメールと、送れなかったメール（新しい順に50通）
node apps/web/dist/admin.mjs mail retry all     # 「失敗」のメールを、すべて送り直す
node apps/web/dist/admin.mjs mail retry <ID>    # 1通だけ送り直す
```

1. `mail list` のエラーを読む。エラーは事業者が返した文のまま。宛先は `t…@example.co.jp` のように一部だけを出す。
2. 事業者の画面で、障害・1日の送信数の上限・アカウントの停止・送信元のドメインの設定を確かめる。どれでもなければ `SMTP_URL`・`MAIL_FROM` を見る（2章）。`doctor --mail <自分のアドレス>` で1通送ってみる。
3. 直ったら、待っているメールが減っていくのを `mail list` で見る。約1日を過ぎて「失敗」になったメールは `mail retry all` で送り直す。

| `mail list` の表示 | 意味 | すること |
|---|---|---|
| 待機中 | 自動で送り直している。「まだ送っていません」のまま増えるときは、ワーカーが止まっている（上の「稼働確認」） | 原因を直す |
| 失敗 | 約1日送れなかった | 原因を直し、`mail retry all` |
| 期限切れ | 待つ間に、パスワードの再設定・招待・確認コードなどの期限が切れた。送り直せない | 必要な人に、もう一度手続きしてもらう |
| 宛先が受け付けない | 受け手のサーバーがアドレスを断った。多くは書き間違い。断られたアドレスに送り続けると、voxigon のほかのメールも届きにくくなるため、`mail retry all` では送らない | アドレスが正しいと分かったときだけ、ID を付けて送り直す |
| 内容を断られた | ほかのメールは送れているのに、このメールは5回以上断られた。内容が迷惑メールと判断された、受け手が voxigon からのメールを受け付けない、など。同じ内容ではまた断られるため、`mail retry all` では送らない | エラーを読んで原因を直してから、ID を付けて送り直す。直せなければ、必要な人に別の方法で伝える |
| 送り直せない | 画面から別のメールとして送り直したか、受信やサイトが削除された | なし |

voxigon からの送信がすべて断られているとき（送信元の設定の誤りなど）は、1通も終えずに、直るまで待つ。送り直しは監査ログ `platform.mail_retry` に残る。

### 調査

```sql
-- 直近の知らせ（種類・まとめた件数）
select payload->>'kind' as kind, payload->>'key' as key, payload->>'at' as at, status from jobs
 where type = 'ops.alert' order by created_at desc limit 20;
-- 直近24時間に最後まで失敗したジョブ（種別・エラー）
select type, last_error->>'code' as code, count(*) from jobs
 where status = 'failed' and finished_at > now() - interval '24 hours' group by 1, 2 order by 3 desc;
-- 進まないジョブ（ワーカーの停止の疑い）
select type, count(*), min(run_at) from jobs where status = 'queued' and run_at < now() - interval '10 minutes' group by 1;
```

## 16. 運用引き渡しと本番公開（M10）

はじめての本番公開は [公開の手順](LAUNCH.md) の順に進め、この章は、済んだことの確認と記録に使う。[正式リリースの受け入れ試験](RELEASE_ACCEPTANCE.md)の出荷手順 3〜5 を、この文書の各章と結び付ける。候補版と R01〜R12 の結果は [リリースの結果表](RELEASE_RESULTS.md)。

### 引き渡しの一覧

担当は「作業」が運営者、「判断・承認」が製品責任者。連絡先（夜間・休日を含む）は D-12 で決め、決まるまでは運営者のメール（`ops.alert` の宛先）と製品責任者。

| 項目 | 手順 | 作業 | 判断・承認 | 決定が必要なもの |
|---|---|---|---|---|
| 配備 | 3章（移行 → Web・ワーカーの入れ替え → 稼働確認） | 運営者 | 製品責任者（初回の本番公開） | D-01 |
| 切り戻し | 4章（原因を調べる前に直前の版へ） | 運営者 | — | — |
| ドメイン・証明書 | 8章 | 運営者 | 製品責任者（ドメインの取得） | D-01・D-07 |
| 推論の上限・停止・モデルの切り戻し | 7章（`AI_ENABLED=false`、モデルの入れ替え） | 運営者 | 製品責任者（モデル・予算） | D-05 |
| 課金の設定・上限・請求・照合 | 13章（`billing setup`、`billing reconcile`、個別の契約） | 運営者 | 製品責任者（料金・上限） | D-10 |
| 顧客の問い合わせ・Enterprise の相談 | 13章（`/ops/support`・`/ops/inquiries`） | 運営者 | — | D-12（対応時間） |
| 拡張の停止・切り戻し | 12章 | 運営者 | — | D-09（公式の連携） |
| 規約に反するサイト・アカウントの停止 | 13章（`/ops/customers`） | 運営者 | 製品責任者（迷うもの、警察・裁判所などからの連絡、返金） | — |
| 監視・知らせ | 15章（死活監視・`ops.alert`・`ops test-alert`） | 運営者 | 製品責任者（事業者・連絡先） | D-12 |
| データベース（Neon） | [データベース](DATABASE.md)（設定・予行・復元・監視・費用） | 運営者 | 製品責任者（プラン・地域・費用） | D-01・D-11 |
| バックアップ・復元 | 5章（毎日の取得、空の環境への復元） | 運営者 | 製品責任者（復元の判断） | D-01・D-11 |
| データの保持・削除・書き出し | 14章 | 運営者 | 製品責任者（方針） | D-11 |
| 利用案内・利用規約・プライバシーポリシー・特定商取引法に基づく表示・料金 | — | — | 製品責任者（承認を台帳に記録） | D-10・D-11 |

### 本番公開の前に

1. 対象のコミットが独立監査に合格し、統合後の試験が通っている（台帳）。未解決のデータ消失・漏えい、公開不能、主経路不通、誤課金がない。
2. 製品責任者が本番公開を承認し、D-01・D-03・D-07・D-10・D-11・D-12 が決まっている。AI を付けて公開するときは D-05 も。
3. 本番の秘密管理に鍵を設定した（台帳には設定の有無と参照先の識別子だけ）。`APP_ENV=production` は必須の設定がなければ起動を拒否する（2章）。
4. 配備先のマネージドDB で、5章の手順の復元を1回行い、時刻を記録した（M10 の演習はステージング相当の小さなデータで、本番の RTO ではない）。

### 本番公開の手順（出荷手順 4）

1. 3章の手順で配備する。`doctor` に「問題」がない。`/api/health` が 200 で、`version` が対象の SHA、`checks` がすべて ok（`encryptionKey` を含む）。ワーカーの `/health` が 200。
2. DNS・HTTPS：管理画面のホストと、公開用ドメイン（`SITES_BASE_DOMAIN`）のワイルドカードの証明書が有効（8章）。`http://` が `https://` へ転送される（配備先の入口の設定。Fly.io は `force_https = true`）。
3. 運営者用の組織でサイトを作って公開する。AI を付けて公開するときは、**本番の推論**で初稿を作って1か所を直す（AI の依頼が成功し、利用量が記録される。7章・13章）。
4. 物理端末（iOS Safari・Android Chrome）とパソコンで公開サイトを開き、3D の表示（または代替の表示）とお問い合わせの送信を確かめる。通知のメールが届く（実際のメールの送信、D-03）。
5. 運営者を2人以上にし（`operator list`。全員が「2段階認証：有効」）、`ops test-alert` を実行する。運営者全員にメールが届き、配備先のログの監視から `ops.alert` の通知が連絡先に届く。外部の死活監視が `/api/health` と公開サイトの `/_m/health` を見ている（15章）。
6. 請求の設定：`BILLING_DRIVER=stripe` で本番の鍵・`https://api.stripe.com`、Webhook の署名の秘密が設定され、本番の鍵での `billing setup`（`--apply` なし）がすべて「変更なし」、`billing reconcile` が差0件で終わる。登録番号と請求の設定（13章の手順 5）を本番環境でも済ませている。動作の確認で顧客に請求しない（決済の例外の試験はテスト環境で行う。13章）。
7. 公開の直前の版（復旧できる直前の版）のイメージの SHA を確かめる（4章）。

### 完了の記録（出荷手順 5）

進行台帳に、本番の版（イメージの SHA・マイグレーション・`AI_MODEL`・`AI_MODEL_REVISION`）、公開の日時、上の 1〜7 の結果、復旧できる直前の版、最終監査（担当とモデルの表示名）、運用の担当を書く。

### 公開の後に（初回の公開から1週間は毎日、その後は毎週）

| 見るもの | 調べ方 |
|---|---|
| 問い合わせ・送れなかったメール | 運営の顧客管理の問い合わせ、`mail list`（15章）、9章の SQL |
| 生成の失敗・待ち時間・費用 | 7章の SQL（`ai_runs` の状態とエラー、月ごとの費用、待ち時間の p50・p95）、`ops.alert` の件数 |
| 推論・配備・メールの費用 | 推論の事業者・配備先・メールの事業者の請求の画面と、利用量の台帳（13章） |
| フォームの到達率 | 9章（受付の件数と、通知メール・CRM への送信の成功の割合） |

気づいた点は改善の候補として次の版の作業の一覧（台帳）へ送る。

## 17. ログインの保護と応答ヘッダー

技術判断は T-82〜T-96。設定値の一覧は2章。

### ログインとログイン中の端末

- ログインは、使わないまま `SESSION_IDLE_HOURS` が過ぎるか、ログインから `SESSION_MAX_HOURS` が過ぎると終わる。画面を開くたび・操作のたびに確かめるため、短くした設定は、すでにログインしている人にもすぐに当てはまる。
- 利用者は `/app/account` の「ログイン中の端末」で、端末（ブラウザと OS）・最後に使った日時（5分単位）・ログインした日を見て、1台ずつ、またはほかの端末をまとめてログアウトさせられる。
- パスワードの再設定ではすべての端末が、パスワードの変更・2段階認証の設定と無効化ではほかの端末がログアウトする。本人にはメールで知らせる。
- Cookie の名前は、https の環境では `__Host-` で始まる（`__Host-vx_session` など）。ブラウザはこの名前の Cookie をそのホスト名からしか受け取らないため、同じドメインの別のサイトが偽の Cookie を入れることができない。**以前の版から上げると名前が変わり、全員が一度ログインし直す。**
- 期限の切れたログイン・リンクと古い回数の記録は、毎日の掃除のジョブ `system.maintenance`（日本時間 3:43。14章）が消す。

### ログインの回数の上限

| 数えるもの | 上限 |
|---|---|
| パスワードの間違い（そのアカウントでログインしたことのあるブラウザ） | ブラウザごとに15分で10回 |
| パスワードの間違い（それ以外） | 同じアカウントに、接続元ごとに15分で10回・全体で15分に50回 |
| パスワードを確かめた回数（正しいものも含む） | ログインしたことのあるブラウザからはアカウントごとに、それ以外は接続元ごとに、15分で50回 |
| 認証アプリのコードの間違い（正しいパスワードの後） | 利用者ごとに15分で10回・1日に50回。1回のログインの手続きでは5回 |

- 他人が間違ったパスワードを送り続けても、本人はいつものブラウザからログインできる。新しい端末で止められたときは、「パスワードを忘れた場合」から再設定すれば、すぐにログインできる。
- コードの上限に達しても、リカバリーコードは使える。上限に達したときは、パスワードが知られている可能性があるので、本人にメールで知らせる（1日1通）。
- 接続元は `CLIENT_IP_HEADER` の値で見分ける（IPv6 は先頭の64ビット）。設定を誤ると全員が同じ接続元に見え、まとめて止まる。

### 2段階認証

- 利用者が `/app/account/two-factor` で設定する：パスワードを確かめる → QRコード（または文字のキー）を認証アプリに登録する → 6桁のコードを入力する → リカバリーコード10個を控える。
- メールアドレスの確認が済んでいない人は設定できない。他人のアドレスで登録した人が2段階認証まで設定すると、アドレスの持ち主がアカウントを取り戻せなくなるため（運営者は除く）。
- 認証アプリのキーは暗号化して（`user_two_factor`）、リカバリーコードはハッシュだけを（`two_factor_recovery_codes`）保存する。どちらも後から表示できない。コードもリカバリーコードも1回だけ使える。
- 認証アプリを入れた端末を替えるときは、いったん無効にして設定し直す。無効にするには、パスワードと、コードかリカバリーコードが要る。
- **2段階認証が入る前の版へ切り戻す（4章）と、コードを確かめなくなり、パスワードだけでログインできる。** 設定した値は残るので、版を上げ直せば元に戻る。Cookie の名前が違うため、切り戻した後は全員がログインし直す。
- 設定・無効化・リカバリーコードの使用と作り直しは、本人へのメール（`email_outbox` の `kind = 'security.…'`）と監査ログ（`user.two_factor.enable`・`disable`・`recovery_code_used`・`recovery_codes_replaced`）に残る。

**組織で必須にする**：所有者が組織の設定の「メンバーの2段階認証」で切り替える。先に所有者自身の設定が必要。

- 未設定のメンバーには期限（0〜30日）まで画面の上に知らせを出す。期限の後は、その組織を開こうとすると設定の画面に進み、API は 403 `two_factor_required` を返す。設定が終わると元の画面に戻る。限定共有のリンクも、メンバーとしては開けなくなり、許可したメールアドレスの確認コードが要る。同じ人がほかの組織を開くことは妨げない。
- 公開中のサイト、問い合わせの受付、ジョブ、拡張の API は影響を受けない。
- 切り替えは監査履歴（`org.two_factor.require`・`org.two_factor.optional`）に残る。
- どのプランでも使える（T-114）。

### 運営者の2段階認証

- 本番では、2段階認証を設定した運営者だけが `/ops` の画面と API を使える。ステージングの配備設定（`infra/fly/fly.staging.toml`）でも、`OPS_REQUIRE_TWO_FACTOR=true` で同じにしている。
- 最初の運営者は次の順に付ける。メールの送信が動いていなくても進められる。
  1. その人が、ふつうの利用者として登録する。
  2. `node apps/web/dist/admin.mjs operator grant <メールアドレス>` を実行する（12章）。2段階認証が必須の環境では、この時にその人の端末がすべてログアウトする。
  3. その人がログインして `/ops/customers` を開く。設定の画面に進むので、2段階認証を設定する。終わると運営者の画面が開く。
- 運営者が認証アプリもリカバリーコードもなくしたら、次の「2段階認証の解除」を行う。配備したイメージで管理コマンドを動かせる人がいれば、運営者が1人だけでも締め出されたままにはならない。

### ログインできない利用者への対応

| 利用者の状態 | 対応 |
|---|---|
| パスワードを忘れた・「ログインを受け付けていません」と出る | ログイン画面の「パスワードを忘れた場合」から再設定してもらう |
| 再設定のメールが届かない | `mail list` を見る（15章「メールを送れないとき」）。期限切れなら、もう一度再設定してもらう。一覧になければ、迷惑メールに入っているか、登録のないアドレスか、止めてあるアカウント（あとの2つには、メールを送っていない） |
| アカウントを止めてある | `/ops/customers` でメールアドレスを探すと、「メンバー」に「停止中」と理由が出る。解除するかどうかは13章「規約に反するサイトやアカウントを止める」で決める |
| 正しいはずのコードが通らない | 認証アプリを入れた端末の日時が自動設定かを確かめてもらう。前後30秒までのずれは通る。一度使ったコードは通らないので、次のコードを待ってもらう |
| 認証アプリを使えない | コードを入力する画面の「認証アプリを使えない場合」で、リカバリーコードを入力してもらう。ログインの後、いったん無効にして新しい端末で設定し直す |
| リカバリーコードもない | 下の「2段階認証の解除」 |

**2段階認証の解除**

1. **登録されたメール以外の方法で、本人であることを確かめる。** メールを読める人はパスワードも再設定できるので、メールの依頼だけで解除すると、2段階認証の意味がなくなる。例：同じ組織の別の所有者・管理者に確かめる、契約のときの電話番号にこちらからかける。確かめられなければ解除しない。
2. 今の状態を見る：`node apps/web/dist/admin.mjs two-factor status <メールアドレス>`
3. 解除する：`node apps/web/dist/admin.mjs two-factor reset <メールアドレス> <理由>`。理由には確かめた方法と問い合わせの番号を書く。監査ログ（`user.two_factor.reset`）に残り、後から消せないので、個人情報は書かない。
4. その人の端末がすべてログアウトし、本人にメールで知らせが届く。パスワードでログインし、設定し直すよう案内する。

終了コードは 0（解除した）、1（利用者が見つからない・有効ではない）、2（使い方の誤り。理由がないときを含む）。

### 応答ヘッダー（管理画面と API）

`src/proxy.ts` が URL の種類ごとに付ける。値は `apps/web/src/server/security-headers.ts` の1か所で決め、`security-headers.test.ts` と `e2e/security.spec.ts` が確かめる。

| 種類 | 対象 | Content-Security-Policy の要点 | 保存 |
|---|---|---|---|
| 画面 | ログイン・アカウント・運営者の画面・404 | スクリプトは、応答ごとに変わる合言葉（nonce）の付いたものだけ。画像・通信は同じホストだけ。枠・プラグインはなし。ほかのサイトの枠に入れられない | しない |
| 3D のある画面 | ダッシュボード・制作スタジオ・プレビュー・限定共有 | 上に加えて、3D のデコーダー（WebAssembly と `blob:` のワーカー）と、GLB の中の画像（`blob:`・`data:`） | しない |
| API | `/api/…` | 何も読み込めない | しない |
| 素材のファイル | アップロードした素材を開く URL | スクリプトなし・`sandbox`。SVG を直接開いても動かない | 素材の API が決める |

- すべてに `X-Content-Type-Options: nosniff` と `Referrer-Policy`（URL にトークンが入る、招待・メールの確認・再設定・共有の画面は `no-referrer`）、画面にはさらに `Permissions-Policy`（カメラ・位置情報などを使わない）、`Cross-Origin-Opener-Policy: same-origin`、`X-Frame-Options: DENY` が付く。
- 外部のスクリプト・画像・通信先を管理画面に足すときは、この規則にも足さないと動かない。ストレージの素材は API を通して配信し、Stripe はページごと移動して開くため、どちらのホストも許可していない。`apps/web/public` に新しいフォルダを作るときは、`security-headers.ts` の静的なファイルの一覧にも足す（足さないと、ブラウザに保存されない。試験が知らせる）。
- スクリプトに `'unsafe-inline'`・`'unsafe-eval'` は使わない。スタイルだけは `style` 属性を許す（React が画面の HTML に書き出すため。`<style>` 要素は合言葉が必要）。

**初めて配備するときの確かめ方**

1. ステージングは、はじめから止める設定（`enforce`）で動く。ログイン・ダッシュボード・制作スタジオ（3D のモデルを開く）・公開・運営者の画面を一通り開き、動かないところと、ログの `csp.violation` がないことを確かめる。
2. 本番は、止めずに記録だけをする `CSP_MODE=report-only` ではじめる（`infra/fly/fly.production.toml` にそう書いてある）。
3. 3日ほど、ログに `csp.violation` が出なければ、`CSP_MODE` と `HSTS_MAX_AGE` の行を消して配備し、同じ画面をもう一度開く。

ログの項目は、`directive`（反した規則）、`blocked`（読み込もうとした先のホスト、または `inline`・`eval`）、`page`（開いていた画面）、`source`・`line`（呼び出したスクリプト）、`disposition`（`enforce` は止めた、`report` は記録だけ。Safari は送らないので空になる）。1分に60件まで記録する。利用者のブラウザの拡張機能が原因の記録も届くので、同じ内容が続くときに調べる。本番で必要な読み込みを止めてしまったら、`CSP_MODE=report-only` で配備し直してから直す。

**HSTS（https だけで開かせる）**

- `APP_BASE_URL` が https のときだけ送る。本番は `HSTS_MAX_AGE=300` ではじめる（上の `CSP_MODE` と同じファイルにある）。証明書に不備があっても、5分で元に戻せるようにするため。1年の値を送った後は、`HSTS_MAX_AGE=0` を送り、利用者がもう一度開くまで取り消せない。
- `HSTS_PRELOAD=true` は、管理画面のドメインの**すべてのサブドメイン**を https だけにし、ブラウザに最初から載せる一覧への登録に同意する。同じドメインの別のサービスも https でなければ開けなくなり、取り消しに数か月かかる。登録は製品責任者が決める。

### 応答ヘッダー（公開サイト）

- Content-Security-Policy は、配信する HTML の中身（3D・フォーム・`<style>` 要素）と、配信のときに足すもの（計測・GA4・拡張の枠）から、配信のたびに作る（`src/server/publish/csp.ts`）。公開版には保存しない。`<style>` 要素は、送る HTML に入っているものだけをハッシュで許し、後からブラウザの中で足されたものは効かない（GA4 を使うページを除く）。規則を直して配備すれば、以前の公開版や復元した公開版にも当てはまり、顧客が公開し直す必要はない。
- 3D のない・計測もないページはスクリプトを一切許さない。拡張の枠は、導入済みで有効なブロックのホストだけを許す。
- この版より前に公開したページでは、KTX2 のテクスチャを使う3Dモデルの代わりに、見本の形が表示される。公開したときからの動作で、公開版に入っているデコーダーが、公開ページで許可していない方法（文字列から関数を作る）を使うため。もう一度公開すると、モデルが表示される。ほかの3Dモデルは、公開し直さなくてよい。
- HSTS は顧客のドメインそのものだけに送る（サブドメインには広げない）。`HSTS_MAX_AGE`・`HSTS_PRELOAD` は公開サイトには使わない。

```bash
# 実際の値を見る
curl -sI https://<管理画面のホスト>/login | grep -iE '^(content-security|strict-transport|x-frame|referrer|permissions)'
curl -sI https://<公開サイトのホスト>/ | grep -iE '^(content-security|strict-transport)'
```

### 調査

```sql
begin read only;
select set_config('app.bypass_rls', 'on', true);
-- 利用者の2段階認証と、ログイン中の端末の数
select u.id, u.email_verified_at, t.confirmed_at as two_factor_since,
       (select count(*) from two_factor_recovery_codes c where c.user_id = u.id) as recovery_codes_left,
       (select count(*) from sessions s where s.user_id = u.id and s.expires_at > now()) as devices
  from users u left join user_two_factor t on t.user_id = u.id where u.email = '<メールアドレス>';
-- 2段階認証・パスワードの変更の記録
select created_at, action, data from audit_events
 where target_id = '<利用者ID>' and action like 'user.%' order by created_at desc limit 20;
-- 本人への知らせのメール
select created_at, kind, status, error from email_outbox
 where to_address = '<メールアドレス>' and kind like 'security.%' order by created_at desc limit 20;
-- 2段階認証を必須にしている組織
select id, slug, require_two_factor_from from organizations where require_two_factor_from is not null;
rollback;
```
