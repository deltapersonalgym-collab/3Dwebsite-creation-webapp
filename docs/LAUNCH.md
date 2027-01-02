# 公開の手順

voxigon をはじめて公開するときの手順です。アカウントの用意から、設定、配備、確認、監視までを順に書いています。公開した後の作業は[運用手順](OPERATIONS.md)、データベースの詳しい説明は[データベース](DATABASE.md)にあります。

**確かめたことと、まだのこと**：各社の料金・コマンド・画面の名前は、2026-12-23 に公式の文書で確かめました。5章から13章までは、各社の代役を立てた https の環境で最後まで通しています（[記録](evidence/launch/rehearsal.md)）。実際のアカウントで通したことは、まだありません。そのため、必ずステージング（お客様に見せない試験用の環境）で一度通してから、本番で同じことをします。

**誰がするか**：アカウントの作成、カードの登録、規約への同意、鍵の発行は、製品責任者が自分で行います。コマンドの実行と GitHub の操作は、手元のコンピューターをつないだ Claude Code に頼めます。鍵はチャットに貼らず、4章で作るファイルに直接書いてください。

## 1. 先に用意するもの

### アカウントと費用

| サービス | 何に使うか | 選ぶプラン | 本番の月の目安 |
|---|---|---|---|
| [Fly.io](https://fly.io) | アプリを動かすサーバーと、証明書 | 使った分だけ（カードの登録が必要） | 約30ドル（web 2台、worker 1台、専用の IPv4） |
| Tigris | 画像・3Dモデル・公開したページの保存 | Fly.io の中で作る。5GB まで無料 | 0〜数ドル（超えた分は 1GB 0.02ドル） |
| [Neon](https://neon.com) | データベース | Launch（使った分だけ） | 約20〜26ドル |
| [Resend](https://resend.com) | メールの送信 | Free（月3,000通、1日100通まで。100通を超えた分は、待ってから翌日に送る） | 0ドル。1日100通に近づいたら Pro の20ドル |
| [Stripe](https://stripe.com/jp) | 決済 | 月額なし | 売上から手数料を引かれる |
| ドメインの会社 | ドメイン2つ | — | 年払い |
| AI の推論サービス（試行の案は [DeepInfra](https://deepinfra.com)） | 文章の依頼からサイトを作り、直す AI | 使った分だけ（カードの登録が必要）。17章の 1 で決める | 使われた分。下の見込みを参照 |

合わせて月55〜60ドルほどと、ドメインの代金です（2026-12-23 の料金から計算）。画像の多いサイトが増えると、通信の分（1GB 0.04ドル）が足されます。ステージングは、使わないときに止めれば数ドルで済みます（14章）。

AI の原価は、手元の小さなモデルでサイトを 1 つ作ったときのトークン数（入力 約3,800・出力 約900）を、試行の案の第1候補の定価で計算すると、1 つあたり 1 円未満です。本番で使うモデルで測るまでは見込みです。払う額の上限は、推論サービスの画面と、アプリの `AI_FREE_ALLOWANCE_YEN`・プランごとの上限の両方で決められます。

このほかに、外からサイトが動いているかを見張るサービスを1つ使います（12章）。無料の範囲で足ります。

### ドメイン

別々に登録したドメインを2つ用意します。下の例のドメインは、実際に取ったものに読み替えてください。

| | 例 | 使い道 |
|---|---|---|
| 1つ目 | `voxigon.example` | 紹介のページと管理画面。メールの送信元にも使う |
| 2つ目 | `voxigon-sites.example` | お客様のサイト。`<名前>.voxigon-sites.example` になる |

分けるのは、お客様が書いた内容を表示する場所を、ログインを扱う場所から離すためです。

### 会社の情報

特定商取引法に基づく表記・利用規約・プライバシーポリシーに、そのまま表示します。

- 販売業者の名前、代表者の氏名、郵便番号からの所在地
- 電話番号（受付時間を書くなら続けて）、問い合わせのメールアドレス
- 適格請求書の登録番号（あるときだけ。Stripe に入れる）

### 手元のコンピューター

ターミナルを開き、Fly.io のコマンドを入れます。

```bash
curl -L https://fly.io/install.sh | sh
```

終わると、`fly` を使えるようにする設定（`export …` の行）が表示されるので、そのとおりに設定します。`fly version` で版が出れば準備完了です。コードは、4章で `main` に入れた後に取ります。

## 2. 設定する値の一覧

### アプリに設定する値

4章で作るファイルに書きます。●は人に見せない値です。

| 名前 | 内容 | 値の出どころ | 秘密 |
|---|---|---|---|
| `APP_BASE_URL` | 管理画面と紹介のページの URL。最後に `/` を付けない | 1つ目のドメイン | |
| `SITES_BASE_DOMAIN` | お客様のサイトのドメイン | 2つ目のドメイン | |
| `APP_EXTRA_HOSTS` | 開いた人を `APP_BASE_URL` へ移す、ほかの住所（カンマ区切り） | `www.` の付いた1つ目と、2つ目のドメインそのもの | |
| `DOMAIN_A_RECORDS` | お客様が独自ドメインを向ける先（IPv4） | 5章の `fly ips list` | |
| `DOMAIN_AAAA_RECORDS` | 同じく IPv6 | 5章の `fly ips list` | |
| `SESSION_SECRET` | ログインを守る乱数 | 7章のコマンドで作る | ● |
| `DATA_ENCRYPTION_KEY` | 保存する鍵を暗号化する乱数。**なくすと戻せない** | 7章のコマンドで作る（上と別の値） | ● |
| `DATABASE_URL` | データベース（アプリ用） | 6章の Neon | ● |
| `DATABASE_DIRECT_URL` | データベース（準備とバックアップ用） | 6章の Neon | ● |
| `SMTP_URL` | メールの送信 | 5章の Resend の API キー | ● |
| `MAIL_FROM` | メールの送信元 | 5章で確認を済ませたドメイン | |
| `FLY_API_TOKEN` | お客様の独自ドメインの証明書を発行する | 5章の `fly tokens create` | ● |
| `STRIPE_SECRET_KEY` | 決済（アプリ用の鍵） | 9章の Stripe | ● |
| `STRIPE_WEBHOOK_SECRET` | Stripe からの知らせが本物かを確かめる | 9章のコマンドの出力 | ● |
| `STRIPE_PRICE_PERSONAL_MONTHLY`・`…_YEARLY`、`STRIPE_PRICE_TEAM_MONTHLY`・`…_YEARLY` | 4つの価格 | 9章のコマンドの出力 | |
| `STRIPE_PORTAL_CONFIGURATION` | 支払い方法と請求書の画面 | 9章のコマンドの出力 | |
| `STRIPE_TAX_RATE_ID` | 請求書に出す消費税の内訳 | 9章の Stripe の画面 | |
| `LEGAL_SELLER`・`LEGAL_REPRESENTATIVE`・`LEGAL_ADDRESS`・`LEGAL_PHONE`・`LEGAL_EMAIL` | 会社の情報 | 1章 | |
| `LEGAL_PROCESSORS` | 個人情報を預ける会社。見本に入っている | 事業者を変えたときだけ直す | |

ファイルの保存先（Tigris）の鍵は、5章のコマンドがアプリに直接設定します。書く必要はありません。AI の値は 17章で足します。voxigon は「文章で頼むと、AI がサイトを作る」製品なので、公開の前に 17章の 1 から 3 まで済ませることを勧めます。

### GitHub に設定する値

| 場所 | 名前 | 内容 |
|---|---|---|
| Environments の `staging` と `production` の **Environment secrets** | `FLY_API_TOKEN` | 配備に使うトークン（5章）。環境ごとに別のもの |
| 同じく **Environment variables** | `APP_BASE_URL` | その環境の管理画面の URL |
| **Repository variables** | `STAGING_DEPLOY_ENABLED` | `true` にすると、`main` が変わるたびにステージングへ配備する |

## 3. ステージングと本番の違い

4章の後半（名前を決めるところ）から13章までを、ステージングで一度、本番でもう一度行います。違うのは次の点だけです。

| | ステージング | 本番 |
|---|---|---|
| アプリの名前 | `voxigon-staging` | `voxigon` |
| 管理画面 | `staging.voxigon.example` | `voxigon.example` |
| お客様のサイト | `*.staging.voxigon-sites.example` | `*.voxigon-sites.example` |
| Neon のプロジェクト | `voxigon-staging` | `voxigon-production` |
| Stripe | テスト環境（実際の請求は起きない） | 本番環境 |
| IPv4 | 共有（無料） | 専用（月2ドル） |

ステージングの住所は、同じ2つのドメインの下に作れます。ドメインを増やす必要はありません。

## 4. コードを main に入れて、手元を準備する

### main に入れる

GitHub での操作です。最初の1回だけ行います。

1. [プルリクエスト #2](https://github.com/deltapersonalgym-collab/3Dwebsite-creation-webapp/pull/2) を開き、題名の横の **Edit** を押して、入れる先（base）を `main` に変えます。これまでの変更は、#1 の分も含めてすべてこの中にあります。
2. **Ready for review** を押し、下の検査がすべて緑になるのを待って、**Merge pull request** を押します（**Create a merge commit** を選びます。squash を選ぶと、監査した履歴との対応が切れます）。
3. #1 は、役目を終えたので閉じます。
4. **Actions** の **CI** で、`main` の検査が緑になったことを確かめます。

これで **Actions** に **Deploy staging** と **Deploy production** が出ます。

### コードを手元に取る

設定のファイルを使います。これも最初の1回だけです。

```bash
git clone --depth 1 https://github.com/deltapersonalgym-collab/3Dwebsite-creation-webapp.git ~/voxigon-launch
```

後で `main` が変わったら、次のコマンドで新しくします。

```bash
git -C ~/voxigon-launch pull
```

### 名前を決める

コマンドを同じにするため、ターミナルを開いたら、最初に名前を決めます。開き直したときも、もう一度行います。

ステージング：

```bash
cd ~/voxigon-launch
APP=voxigon-staging
CONFIG=infra/fly/fly.staging.toml
SETTINGS=~/voxigon-staging.env
ADMIN=staging.voxigon.example
SITES=staging.voxigon-sites.example
SHA=$(git rev-parse HEAD)
```

本番：

```bash
cd ~/voxigon-launch
APP=voxigon
CONFIG=infra/fly/fly.production.toml
SETTINGS=~/voxigon-production.env
ADMIN=voxigon.example
SITES=voxigon-sites.example
SHA=$(git rev-parse HEAD)
```

`voxigon` という名前がほかの人に使われていて 5章でエラーになったら、別の名前に決め、`infra/fly/` のファイルの `app = "…"` を直して `main` に入れてから続けます。

### 値を書くファイルを作る

見本を写し、自分だけが読めるようにします。すでにあるファイルは上書きしません。

```bash
cp -n infra/fly/settings.env.example "$SETTINGS"
```

```bash
chmod 600 "$SETTINGS"
```

```bash
open -e "$SETTINGS"
```

次の5章と6章で出てくる値を、出てきたときに、このファイルの同じ名前の `=` の後へ書きます。空白や `#` を含む値は、半角の `"` で囲みます。`“` や `”` に変わっていたら直してください。

## 5. サーバー・ドメイン・メール

### アプリを作る

```bash
fly auth login
```

```bash
fly apps create "$APP"
```

住所（IP アドレス）を割り当てます。IPv4 は、ステージングでは共有、本番では専用にします。専用にするのは、お客様が自分のドメインをこの番号に向けるためで、後から変わらないことが大切です。

```bash
fly ips allocate-v6 -a "$APP"
```

ステージング：

```bash
fly ips allocate-v4 --shared -a "$APP"
```

本番（月2ドルかかります）：

```bash
fly ips allocate-v4 -a "$APP"
```

割り当てた番号を表示します。v4 が `DOMAIN_A_RECORDS`、v6 が `DOMAIN_AAAA_RECORDS` の値です。

```bash
fly ips list -a "$APP"
```

### ファイルの保存先を作る

最初の1回は、Tigris の規約への同意を求められます。鍵はアプリに自動で設定されるので、表示されても控える必要はありません。

```bash
fly storage create -a "$APP" -n "$APP-files"
```

消したファイルを29日のあいだ戻せるように、種類を変えます。次のコマンドで画面を開き、**Bucket Settings** → **Storage Settings** で **Snapshot** を選びます。

```bash
fly storage dashboard "$APP-files"
```

### トークンを2つ作る

どちらも1年で切れます。切れる前に作り直せるよう、カレンダーに入れてください。

配備用。出力の全体（先頭の `FlyV1` と空白を含む）を、GitHub の **Settings** → **Environments** に作った `staging`（本番は `production`）の **Environment secrets** に、`FLY_API_TOKEN` として入れます。**Environment variables** には `APP_BASE_URL` を `https://staging.voxigon.example`（本番は `https://voxigon.example`）として入れます。

```bash
fly tokens create deploy -a "$APP" -n github -x 8760h
```

`production` の環境では、**Required reviewers** に自分を入れておくと、配備の前に確認が1回入ります。

証明書用。出力の全体を、値のファイルの `FLY_API_TOKEN` に入れます。

```bash
fly tokens create deploy -a "$APP" -n certificates -x 8760h
```

### 証明書を頼む

```bash
fly certs add "$ADMIN" -a "$APP"
```

```bash
fly certs add "*.$SITES" -a "$APP"
```

本番では、`www` と、2つ目のドメインそのものも足します。値のファイルの `APP_EXTRA_HOSTS` にも、この2つを書きます（`www.voxigon.example,voxigon-sites.example`）。開いた人は `https://voxigon.example` に移ります。

```bash
fly certs add "www.$ADMIN" -a "$APP"
```

```bash
fly certs add "$SITES" -a "$APP"
```

### メールの送信元を確認する

1. [Resend の Domains](https://resend.com/domains) で **Add domain** を押し、`mail.voxigon.example` と、地域に **Tokyo** を選びます。ステージングにも同じものを使えます。
2. 表示された DNS の設定を、次の表と一緒に登録します。
3. 登録したら **Verify** を押し、**Verified** になるのを待ちます。
4. [API Keys](https://resend.com/api-keys) で鍵を作ります。権限は **Sending access**、ドメインは上のものだけに絞り、ステージングと本番で別の鍵にします。

`SMTP_URL` は `smtps://resend:<API キー>@smtp.resend.com:465`、`MAIL_FROM` は `"voxigon <no-reply@mail.voxigon.example>"` です。

### DNS に登録する

ドメインの会社の画面で登録します。Cloudflare を使うときは、すべて **DNS only**（灰色の雲）にします。

1つ目のドメイン（`voxigon.example`）：

| 種類 | 名前 | 値 |
|---|---|---|
| A | `@`（ステージングは `staging`） | v4 の番号 |
| AAAA | 同じ | v6 の番号 |
| A と AAAA | `www`（本番だけ） | 同じ番号 |
| Resend が示す MX と TXT | Resend の表示どおり | Resend の表示どおり |
| TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:<受け取るアドレス>` |

2つ目のドメイン（`voxigon-sites.example`）：

| 種類 | 名前 | 値 |
|---|---|---|
| A | `*`（ステージングは `*.staging`） | v4 の番号 |
| AAAA | 同じ | v6 の番号。**お客様の独自ドメインの証明書に要るので、省かない** |
| A と AAAA | `@`（本番だけ） | 同じ番号 |
| CNAME | `_acme-challenge`（ステージングは `_acme-challenge.staging`） | 次のコマンドが示す値 |

```bash
fly certs setup "*.$SITES" -a "$APP"
```

**確かめる**：しばらくしてから次の2つを実行し、証明書が発行済み（issued）になっていれば次へ進みます。DNS が行き渡るまで時間がかかることがあるので、待つ間に6章と7章を進めてかまいません。

```bash
fly certs check "$ADMIN" -a "$APP"
```

```bash
fly certs check "*.$SITES" -a "$APP"
```

## 6. データベース

[データベース](DATABASE.md) 2章の手順 1〜5 を行います。プロジェクトの名前は `voxigon-staging`（本番は `voxigon-production`）、地域は Singapore です。コピーした2つの接続文字列を、値のファイルに書きます。2章の手順 6 と 7 は、この文書の7章から11章が代わりになります。手順 8（守る設定）は、配備の後で行います。

## 7. 値のファイルを仕上げて送る

4章で作ったファイルの残りの値を書きます。どこから来る値かは、2章の表にあります。`STRIPE_` の値は、9章で足します。

`SESSION_SECRET` と `DATA_ENCRYPTION_KEY` は、次のコマンドを1回ずつ実行して、別々の値にします。

```bash
openssl rand -base64 48
```

`DATA_ENCRYPTION_KEY` は、パスワード管理ツールにも控えます。なくすと、保存した連携の鍵と、利用者の2段階認証を読めなくなります。

書けたら送ります。`--stage` を付けると、保存だけをして、動いているものは変えません。何度送ってもかまいません。

```bash
fly secrets import -a "$APP" --stage < "$SETTINGS"
```

**確かめる**：名前の一覧が出ます（値は出ません）。`BUCKET_NAME` など、保存先の4つも入っているはずです。

```bash
fly secrets list -a "$APP"
```

## 8. アプリのイメージを用意する

配備の前に点検できるように、動かすもの（イメージ）だけを先に Fly.io へ送ります。

1. GitHub の **Actions** → **Deploy staging**（本番は **Deploy production**）→ **Run workflow** を開きます。
2. ステージングでは `ref`、本番では `sha` に、次のコマンドが出す値を入れます。
3. **Deploy** のチェックを**外して**、実行します。緑になれば完了です。

本番では、はじめに、その版の **CI** がすべて緑かを確かめます。緑でなければそこで止まり、次にすることがログに出ます。

```bash
echo "$SHA"
```

## 9. 決済

ステージングでは Stripe のテスト環境、本番では本番環境で行います。画面の場所と権限の表は[運用手順](OPERATIONS.md) 13章「Stripe の準備」にあります。

1. **鍵を2つ作ります。** 設定用とアプリ用で、権限が違います（13章の手順 1）。アプリ用は、値のファイルの `STRIPE_SECRET_KEY` に書きます。
2. **作る内容を確かめます。** 次の1行を実行してから、設定用の鍵を貼り付けて Enter を押します。画面には何も出ません。

```bash
read -rs STRIPE_SETUP_KEY
```

```bash
fly console -a "$APP" --config "$CONFIG" --image "registry.fly.io/$APP:$SHA" -e "STRIPE_SETUP_KEY=$STRIPE_SETUP_KEY" -C "node /app/apps/web/dist/admin.mjs billing setup"
```

3. **作ります。** 商品2つ、価格4つ、支払い方法の画面、Stripe からの知らせの宛先ができます。

```bash
fly console -a "$APP" --config "$CONFIG" --image "registry.fly.io/$APP:$SHA" -e "STRIPE_SETUP_KEY=$STRIPE_SETUP_KEY" -C "node /app/apps/web/dist/admin.mjs billing setup --apply"
```

4. 最後に出た `STRIPE_…=…` の行を、すべて値のファイルに貼ります。`STRIPE_WEBHOOK_SECRET` が出るのは、この1回だけです。
5. **もう一度確かめます。** 2 のコマンドをもう一度実行し、どの行も「変更なし」になることを見ます。
6. 設定用の鍵を Stripe の画面で無効にし、ターミナルからも消します。使うのはここまでです。

```bash
unset STRIPE_SETUP_KEY
```

7. 登録番号、消費税の税率、支払いに失敗したときの扱いなどを、Stripe の画面で設定します（13章の手順 5）。税率の ID を `STRIPE_TAX_RATE_ID` に書きます。
8. もう一度、7章の `fly secrets import` で送ります。

## 10. 点検する

設定と、外部のサービスのすべてを、1つのコマンドで確かめます。書き込むのは試験用の小さなファイル1つだけで、すぐに消します。`--mail` を付けると、そのアドレスに1通だけメールを送ります。

```bash
fly console -a "$APP" --config "$CONFIG" --image "registry.fly.io/$APP:$SHA" -C "node /app/apps/web/dist/admin.mjs doctor --mail <自分のアドレス>"
```

`[ 問題 ]` の行には、理由と直し方が出ます。値を直したら、7章の `fly secrets import` で送り直して、もう一度点検します。

はじめての配備の前は、次の3つが `[ 問題 ]` のままで正常です。配備すると直ります。

- データベースの「マイグレーション」（まだ表がない）
- 「管理画面」と「公開サイト」（まだ動いていない）

## 11. 配備する

**本番では、この章で外から見える状態になります。** 先に16章の「公開の前に決めること」を済ませてください。

1. **Actions** → **Deploy staging**（本番は **Deploy production**）→ **Run workflow** を開き、今度は **Deploy** のチェックを付けたまま実行します。
2. 必要な値がそろっているかを確かめ、データベースの表を作ってから、web と worker を動かします。足りない値があれば、動かす前に止まり、足りないものの名前がすべてログに出ます。
3. 最後に、新しい版が自分で「正常」と答えたことまで確かめて、緑になります。

**台数を決める**：最初の配備の後に、1回だけ行います。Fly.io が初めに作る台数は Fly.io の決まりで変わるため、こちらで決めておきます。この後の配備では、台数は変わりません。

本番（web が1台だけだと、その1台が止まったときに、お客様のサイトも止まります）：

```bash
fly scale count web=2 worker=1 -a "$APP"
```

ステージング：

```bash
fly scale count web=1 worker=1 -a "$APP"
```

増やす台数・減らす台数が出たら、確かめて `y` で答えます。すでにこの台数なら、何も変わりません。続けて、今の台数を表示します。

```bash
fly status -a "$APP"
```

本番では `web` が2行と `worker` が1行、ステージングでは1行ずつあり、どの行も `STATE` が `started` で、`CHECKS` がすべて `passing` なら完了です。

**確かめる**：もう一度、点検します。配備の後は、動いているものの中で実行できます。

```bash
fly ssh console -a "$APP" -C "node /app/apps/web/dist/admin.mjs doctor"
```

残るのは「運営者がいない」と、本番の `CSP_MODE` の注意だけのはずです。続けて、[データベース](DATABASE.md) 2章の手順 8（守る設定）を行います。

## 12. 運営者と監視

### 最初の運営者

1. `https://voxigon.example/signup` で、ふつうの利用者として登録します。届いたメールで、アドレスを確認します。
2. 運営者にします。

```bash
fly ssh console -a "$APP" -C "node /app/apps/web/dist/admin.mjs operator grant <登録したアドレス>"
```

3. ログインし直して `/ops/customers` を開きます。2段階認証の設定に進むので、設定します。リカバリーコードはパスワード管理ツールに控えます。
4. 本番では、もう1人にも同じことをします。1人が認証アプリをなくしても、もう1人が対応できます。

### 知らせが届くことを確かめる

障害のとき、運営者の全員にメールが届きます。試しに1通送ります。

```bash
fly ssh console -a "$APP" -C "node /app/apps/web/dist/admin.mjs ops test-alert"
```

メールの送信そのものが止まることもあるので、外からも見張ります。死活監視のサービス（無料のもので足ります）に、次の3つを登録してください。どれも 200 が返れば正常です。

| 見張る URL | 分かること |
|---|---|
| `https://voxigon.example/api/health` | アプリ、データベース、ファイルの保存先 |
| `https://voxigon.example/` | 紹介のページ |
| `https://<自分で公開したサイト>/_m/health` | お客様のサイトの配信 |

## 13. 通しで確かめる

パソコンと、iPhone と Android の実際の端末で行います。結果は[進行台帳](DELIVERY_STATUS.md)に残します。

| # | すること | こうなればよい |
|---|---|---|
| 1 | 紹介のページを開き、日本語・英語・韓国語を切り替える | 3Dが動き、言葉と料金が切り替わる |
| 2 | 登録しないでスタジオを試し、そのサイトを登録して引き継ぐ | 作ったサイトが管理画面に入る |
| 3 | テンプレートからサイトを作り、文章・写真・3Dを変えて公開する | `https://<名前>.voxigon-sites.example` で見られる |
| 4 | そのサイトのフォームから送信する | 管理画面の受信一覧に入り、通知のメールが届く |
| 5 | もう1人を招待する | 招待のメールが届き、参加できる |
| 6 | ステージング：[運用手順](OPERATIONS.md) 13章の手順 6（申し込みから解約まで13項目） | 表のとおりになる |
| 7 | 本番：料金のページから申し込みに進み、支払いの画面が開くことを見て戻る | 金額と会社の名前が正しい。支払わなければ請求されない |
| 8 | 手持ちのドメインを1つつなぐ（下の準備をしてから） | 証明書が出て、`https` で開ける |
| 9 | 特定商取引法に基づく表記・利用規約・プライバシーポリシーを読む | 会社の情報が正しく、`[LEGAL_…]` が残っていない |

**8 の準備**：独自ドメインは、有料のプランで使えます。ステージングでは、6 で申し込んだ組織で行います。本番では、7 の後に、自分の組織へ運営用の契約を付けます。Stripe を通さないので、請求は起きません。組織のURL名は、管理画面のアドレスの `/app/` の次にある部分です。

```bash
fly ssh console -a "$APP" -C "node /app/apps/web/dist/admin.mjs plan grant <組織のURL名> team"
```

すべて済んだら、値のファイルの中身をパスワード管理ツールに移し、手元のファイルを消します。

```bash
rm "$SETTINGS"
```

## 14. 公開した後

| いつ | すること |
|---|---|
| 最初の3日 | 点検の「CSP_MODE」の注意を片付ける。`fly logs -a voxigon` に `csp.violation` が出ていなければ、`infra/fly/fly.production.toml` の `CSP_MODE` と `HSTS_MAX_AGE` の行を消して、`main` に入れ、配備する（[運用手順](OPERATIONS.md) 17章） |
| ステージングで続けて試すとき | GitHub の **Settings** → **Secrets and variables** → **Actions** → **Variables** で `STAGING_DEPLOY_ENABLED` を `true` にすると、`main` が変わるたびに自動で配備される |
| 最初の1週間は毎日、その後は毎週 | [運用手順](OPERATIONS.md) 16章「公開の後に」の表を見る |
| 最初の1か月のうちに | データベースの復元を1回練習し、かかった時間を控える（[データベース](DATABASE.md) 4章） |
| 1年後 | 5章のトークンを2つとも作り直す |

ステージングを使わないときは止めます。Neon も、使われなければ自分で眠ります。

```bash
fly scale count web=0 worker=0 -a voxigon-staging
```

止めている間は、`STAGING_DEPLOY_ENABLED` を `true` にしないでください。`main` が変わったときの配備で、また動き始めます。

## 15. 前の版に戻す

新しい版がおかしいときは、原因を調べる前に戻します。

1. **Actions** → **Deploy production** の実行の一覧で、最後に正常だったときの `sha` を見つけます。
2. **Run workflow** で、その `sha` を入れて実行します。同じイメージを使うので、作り直しの時間はかかりません。

データベースは戻しません。1つ前の版は、新しい表のままで動くように作っています。詳しくは[運用手順](OPERATIONS.md) 4章です。

## 16. 公開の前に決めること

次のものは、今のままでも動きます。公開してから変えるとお客様に影響するので、先に確かめてください。

| 決めること | 今の状態 | 確かめる人 |
|---|---|---|
| 利用規約・プライバシーポリシー・特定商取引法に基づく表記 | 下書き。専門家の確認を受けていない。特に見てもらう点は、下の一覧 | 弁護士など |
| 請求書に載る内容 | 登録番号、消費税10%の内訳、会社の名前 | 税理士 |
| 料金とプランの中身 | Personal は月1,980円・年17,760円、Team は月7,980円・年71,760円（税込）。9章のコマンドがこの金額で作る | 製品責任者（D-10） |
| Free のサイトに出す「Made with voxigon」 | 出す。Personal から消える。製品名の決定（D-02）の例外になる | 製品責任者 |
| 契約が終わった後 | サイトの公開を止め、30日後にデータを消す。解約のときに「Free で続ける」も選べる | 製品責任者（D-11） |
| 問い合わせに答える人と時間 | 決まっていない。画面には時間を書いていない | 製品責任者（D-12） |
| 日本の外の利用者 | 英語・韓国語の画面はあるが、規約は日本の法律だけを前提にしている（GDPR と韓国の個人情報保護法への対応は書いていない） | 弁護士など |
| 動作を確かめたブラウザ | Chrome と同じ仕組み（Chromium）、Firefox、Safari と同じ仕組み（WebKit）は、変更のたびに自動で確かめている（[記録](evidence/launch/browsers.md)）。実際の iPhone・Mac の Safari と Android のスマートフォンは、13章で確かめる | 製品責任者（D-04） |

規約で特に見てもらう点：

- 料金の改定、主な機能の廃止、不利な変更は30日前、サービスの終了は90日前までに知らせる。
- 支払い済みの料金は返さない。ただし、サービスを終えるときは、終わった後の分を返す。
- 賠償は、直近12か月に受け取った料金までとする（故意と重大な過失は除く）。
- お客様の内容を、同意なしに AI の学習に使わない。
- 削除したデータは、30日以内にバックアップからも消える。ファイルは29日で自動的に消える。**データベースのバックアップも30日より長く残さない**（[データベース](DATABASE.md) 2章の手順 8）。
- 規約の施行日。

正式リリースの条件は、これとは別に[受け入れ試験](RELEASE_ACCEPTANCE.md)と `CLAUDE.md` の「終了条件」にあります。

## 17. AI を付けて公開する

トップページ・サイトの作成・制作スタジオの入口は、「どんなサイトを作りますか」の欄です。ここに書くと、AI がサイトを作ります。**AI を付けずに公開すると、この欄はどこにも出ません。** 見本から自分で作る製品になります。画面・料金・規約からも、AI の話は消えます。

AI の品質の基準（R03）は、本番で使うモデルでまだ測っていません。次の順に進めます。

1. **AI の作り方とモデルを決めます（D-05）。** 小さなモデルの試行の案は、2027-01-02 に取り下げました。いまの作りでは、どのモデルでも求められている質に届かないためです（[記録](evidence/launch/free-form.md)）。新しい案の費用は、見積もってから承認をお願いします。
2. 候補のモデルで基準を測り、結果を見て、使うモデルを決めます（R03）。
3. Free の人が使える額を決めます（D-13）。1人・1か月の金額を `AI_FREE_ALLOWANCE_YEN` に書きます。**これがないと Free では AI を使えず、トップページの欄も出ません。**

決まったら、次の順に付けます。

1. 値のファイルの最後にある `AI_` の行から `# ` を消し、値を書きます。`AI_DRIVER` は `openai_compatible` のままにし、`AI_BASE_URL`、`AI_MODEL`、`AI_MODEL_REVISION`、`AI_API_KEY`、2つの単価（`AI_PRICE_INPUT_YEN_PER_MTOK`・`AI_PRICE_OUTPUT_YEN_PER_MTOK`）、`AI_FREE_ALLOWANCE_YEN` を足します。評価したものと同じモデルと版にします。
2. `infra/fly/fly.production.toml` の `AI_DRIVER = "none"` は変えません。値のファイルの同じ名前が優先されます。ここを変えると、鍵のない CI の試験が止まり、配備できなくなります。
3. `LEGAL_PROCESSORS` の最後に `; ai=<会社名> (<国>)` を足します。規約とプライバシーポリシーに、AI の説明が出ます。
4. 送って、点検して、配備します（7章・10章・11章）。AI をやめるときは、`AI_DRIVER` を `none` にして送り、配備します。

## 困ったとき

| 出たもの | すること |
|---|---|
| 配備が `release_command` で止まった | ログに、足りない値か、当てられなかったマイグレーションの名前が出ています。前の版は動き続けています |
| 証明書が `Awaiting configuration` のまま | `fly certs setup` が示す DNS と、登録したものを1文字ずつ比べます。Cloudflare なら灰色の雲になっているかを見ます |
| 点検で Stripe の 403 が出る | 鍵の権限が足りません。エラーに必要な権限の名前が出るので、Stripe の画面で足します |
| メールが届かない | Resend の **Emails** で状態を見ます。`Verified` になっていないドメインからは送れません |
| 分からない | この文書の章の番号と、画面に出た文を Claude Code に見せてください。`FlyV1`・`sk_`・`rk_`・`whsec_`・`re_` で始まる値と、データベースの接続文字列は消してから貼ります |
