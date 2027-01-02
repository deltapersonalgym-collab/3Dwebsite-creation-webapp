# データベース（Neon）

voxigon のデータベースを [Neon](https://neon.com) で動かすための手順です。はじめて設定する人は「2. 最初の設定」だけで足ります。

Neon の仕様・画面の名前・料金は **確認日 2026-12-22** のものです。画面が違うときは、最後の「出典」のページを見てください。このリポジトリの側の動作は手元で Neon と同じ構成（PgBouncer のトランザクション方式と、同じ権限のロール）を作って確かめました。2026-12-23 には、Neon の一時プロジェクト（無料、PostgreSQL 18）でも、設定からマイグレーション、アプリの通し稽古、眠りからの復帰、控えと復元までを通しました（[記録](evidence/launch/db/README.md)の6章）。コンソールの操作と時刻を選んだ復元は、まだ確かめていません（「9. 自分のプロジェクトで最初に確かめること」）。

## 1. 仕組み

### 接続は2本

| 使うもの | つなぎ方 | ロール | 環境変数 |
|---|---|---|---|
| web・worker | プール接続（ホスト名に `-pooler` が付く） | `voxigon_app` | `DATABASE_URL` |
| マイグレーション・バックアップ | 直接の接続（`-pooler` なし） | `voxigon_owner` | `DATABASE_DIRECT_URL` |
| 人が画面で調べる・設定する | Neon の SQL Editor | `neondb_owner` | どこにも設定しない |

プール接続は、多くの接続を少ない接続にまとめる Neon の仕組み（PgBouncer）です。トランザクションごとにサーバー側の接続が替わるため、`SET` や一時的な表のような、接続に残る設定は使えません。マイグレーションと `pg_dump` には直接の接続が必要です。

### 組織の間の分離

1. 組織のデータを持つすべての表で、行レベルセキュリティ（RLS）を強制しています。アプリは、トランザクションごとに「今はこの組織」と宣言した行だけを読み書きできます。宣言がなければ1行も見えません。
2. RLS を迂回できるロールではこの分離が働きません。Neon の既定の `neondb_owner` と、画面の **Add role** で作ったロールは迂回できます。そのため、`infra/db/neon-setup.sql` で迂回できないロールを2つ作って使います。
3. 表の持ち主（`voxigon_owner`）とアプリ（`voxigon_app`）も分けています。アプリは、表の変更、RLS の解除、監査履歴の書き換えができません。

`neondb_owner` を `DATABASE_URL` に設定すると、ステージング・本番の web と worker は起動しません。

### 接続が切れたとき

Neon は、使われていないデータベースを止めたり、更新のために再起動したりします（週に1回ほど）。そのとき接続は切れますが、数百ミリ秒〜数秒で戻ります。

- つながらない間は、間隔を空けながら最大10秒まで自動でやり直します（`DATABASE_CONNECT_RETRY_MS`）。それでもだめなら、API は 503 を返し、画面にはエラーが出ます。
- **SQL を送った後に切れた操作は、やり直しません。** 保存されたかどうかが分からず、二重に登録するおそれがあるためです。その操作だけがエラーになります。ジョブは通常の再試行に入ります。
- 手元で、操作を続けながらデータベースを3回止める試験を2度行いました。合わせて 1,720 回の操作のうち、エラーになったのは切れた瞬間に処理中だった 17 回だけです。二重の保存も、保存の取りこぼしもありませんでした（[記録](evidence/launch/db/README.md) の3章）。
- 時間の上限は、web が1つの SQL につき30秒、worker が5分です。
- 外部のサービス（Stripe・メール・DNS・検索データ・AI など）の返事を待つ間は、トランザクションを開いたままにしません。遅い返事が接続を使い切ることも、待っている間に PostgreSQL がトランザクションを打ち切ることもありません。契約の処理が同時に進まないようにする仕組みは、[運用手順](OPERATIONS.md) 13章の「構成」にあります。例外は素材のアップロードで、ファイルを保存し終わるまで1つのトランザクションを使います。

## 2. 最初の設定

ステージングと本番で**プロジェクトを分け**、それぞれで同じ手順を行います（[運用手順](OPERATIONS.md) 1章）。[公開の手順](LAUNCH.md)から来たときは、手順 5 まで済ませたら戻ってください。6 と 7 は、あちらの7章から11章で行います。

### 先に決めること

| 項目 | 勧める値 | 理由 |
|---|---|---|
| プラン | Launch（従量制、最低料金なし） | 無料プランは月100 CU時間までで、worker が動き続けると約17日で止まる。復元できる期間も6時間しかない（「6. 費用」） |
| 地域 | AWS Asia Pacific (Singapore) | 東京・大阪はない（2026-12-22 時点）。日本に最も近い。**後から変えられない** |
| PostgreSQL の版 | 16 | 自動試験で使っている版。Neon の既定は 18（18 のままでも動くが、`db doctor` に注意が1つ出る） |
| アプリの地域 | Fly.io の `sin`（シンガポール） | 下の説明 |

**アプリはデータベースと同じ地域で動かしてください。** 1つの画面で SQL を10回以上送ります。東京とシンガポールの往復は約70ミリ秒（目安）なので、アプリだけを東京に置くと、どの画面も1秒前後遅くなります。両方をシンガポールに置けば、余分にかかるのは利用者との往復の分だけです。`infra/fly/` の設定は、はじめからシンガポールです（`primary_region`）。

### 手順

1. **プロジェクトを作る。** [Neon の画面](https://console.neon.tech)で **New Project** を押し、**Project name** に `voxigon-staging`（本番は `voxigon-production`）、**Region** に Singapore を選びます。**Services** の **Postgres database** を開いて **Postgres version** を 16 にし、**Create project** を押します。
2. **データベースを作る。** 左の **Postgres database** > **Databases** で **Add database** を押し、名前を `voxigon`、持ち主を `neondb_owner` にして **Create** を押します。
3. **ロールを作る。** **Postgres database** > **SQL Editor** で、ブランチ `production` とデータベース `voxigon` を選びます。[`infra/db/neon-setup.sql`](../infra/db/neon-setup.sql) の全体を貼り付け、**Run** を押します。最後に2行の表が出て、すべて `false` なら成功です。
4. **パスワードを発行する。** **Postgres database** > **Roles** で `voxigon_app` のメニューから **Reset password** > **Reset** を選び、表示されたパスワードをパスワード管理ツールに控えます。`voxigon_owner` も同じようにします。SQL でパスワードを決めると履歴に残るので、必ずこの画面で発行してください。
5. **接続文字列をコピーする。** 画面の **Connect** を押し、データベースに `voxigon` を選んで2つコピーします。パスワードが入っていなければ、手順4で控えた値を入れます。

   | 変数 | Role | Connection pooling | 形 |
   |---|---|---|---|
   | `DATABASE_URL` | `voxigon_app` | **入** | `postgresql://voxigon_app:…@ep-…-pooler.ap-southeast-1.aws.neon.tech/voxigon?sslmode=require&channel_binding=require` |
   | `DATABASE_DIRECT_URL` | `voxigon_owner` | **切** | `postgresql://voxigon_owner:…@ep-….ap-southeast-1.aws.neon.tech/voxigon?sslmode=require&channel_binding=require` |

   末尾の `sslmode=require` はそのままで構いません。アプリは常に接続先の証明書まで確かめます（`verify-full` と同じ）。
6. **配備先に設定する。** 次のコマンドを実行してから2行を貼り付け、Ctrl-D で終えます（コマンドの履歴に残りません）。アプリをまだ作っていなければ、先に `fly apps create <app名>` を行います。

   ```bash
   fly secrets import -a <app名>
   DATABASE_URL="postgresql://voxigon_app:…"
   DATABASE_DIRECT_URL="postgresql://voxigon_owner:…"
   ```

7. **配備して診断する。** 配備すると、アプリの起動の前にマイグレーションが自動で動きます。その後に診断を実行します。

   ```bash
   fly ssh console -a <app名> -C "node /app/apps/web/dist/admin.mjs db doctor"
   ```

   「結果：問題はありません。」と出れば完了です。問題があれば、理由と直し方が表示されます。データベースのほかのサービスもまとめて確かめるときは、`db doctor` の代わりに `doctor` を使います。
8. **守る設定をする。**

   | 画面 | 設定 |
   |---|---|
   | **Settings** > **Postgres** > **History window** | 7日（Launch の上限）。この期間なら好きな時刻に戻せる |
   | **Postgres database** > **Backup & Restore** > **Edit schedule** | 毎日、30日間保存（保持の日数は D-11 の決定に合わせる。上限は35日） |
   | **Branches** > `production` を開く > ⋮ > **Set as protected** | 誤って消すのを防ぐ。予行用のブランチには別のパスワードが付くようになる。復元のときに注意が2つある（4章） |
   | **Settings** > **Postgres** > **Updates** | 利用者の少ない曜日と時刻（例：日曜の早朝。日本時間か UTC かを画面で確かめる）。Neon の更新のために数秒だけ再起動する時間で、アプリは自動でつなぎ直す |
   | **Billing** > **Spending limit** | 月の金額を決め、停止（suspension）は**切って通知だけ**にする。作るときの既定は「停止する」で、そのままだと上限に達したときに管理画面と問い合わせの受付が止まる |
   | **Postgres database** > **Computes** > **Edit** | 0.25〜2 CU の自動調整。scale to zero（使われないと眠る）は既定の「入」のままでよい。worker が動いている間は眠らない |

診断は手元のコンピューターからも実行できます。2つの変数を設定して `pnpm db:doctor` を実行してください。

## 3. マイグレーション

配備のたびに、Fly.io の `release_command` が `node apps/web/dist/migrate.mjs` を実行します。`DATABASE_DIRECT_URL` を使い、失敗すると配備が中止され、前の版が動き続けます。

### 本番に当てる前の予行

本番のデータの写し（ブランチ）で試すと、かかる時間と失敗を先に知ることができます。写しは数秒ででき、本番に影響しません。

1. **Branches** > **New branch** で、**Parent branch** を `production`、名前を `rehearsal-<日付>`、内容を **Current data** にして **Create** を押します。1日後に自動で消える設定が既定で付いています。
2. **Connect** でこのブランチを選び、2つの接続文字列をコピーします（ロールの選び方は2章の手順5と同じ）。`production` を保護していると、写しのパスワードは本番と別のものに変わります。パスワードが入っていないか合わないときは、このブランチの **Roles** で **Reset password** をします。
3. 新しい版のコードで実行します。

   ```bash
   read -rs DATABASE_URL; read -rs DATABASE_DIRECT_URL    # 1つずつ貼り付けて Enter（画面には出ない）
   export DATABASE_URL DATABASE_DIRECT_URL
   time pnpm db:migrate
   pnpm db:doctor
   unset DATABASE_URL DATABASE_DIRECT_URL
   ```

4. 終わったら **Branches** からブランチを消します。中身は本番の顧客のデータなので、残さないでください。

本番の配備の直前には、**Backup & Restore** の **Create snapshot** で手動の控えも取ります。

### 書くときの決まり

- 前の版のアプリが動く形で変えます（[運用手順](OPERATIONS.md) 4章）。
- 索引の作成中は、その表への書き込みが待たされます。100万行の監査履歴でも数秒なので、今の規模ではそのままで構いません。もっと大きくなったら `CREATE INDEX CONCURRENTLY` を別に実行します。
- ほかの処理が表を使っていて30秒待っても始められないときは、失敗で終わります（`voxigon_owner` の `lock_timeout`）。もう一度実行してください。
- ブランチをまとめて番号がぶつかったら、後から入れる方のファイルを消し、`pnpm -C apps/web db:generate --name <変更名>` で作り直します。番号がぶつからなくても、`drizzle/meta/_journal.json` の `when`（日時）は並び順のとおりに新しくします。最後に実行したものより古い日時のマイグレーションは、何の表示もなく飛ばされるためです。`db:migrate` は、この状態を見つけると何も実行せずに失敗し、`db doctor` は飛ばされたものの名前を表示します。

## 4. 復元

復元の判断は製品責任者が行います。確認の項目と記録の仕方は[運用手順](OPERATIONS.md) 5章にあります。

| 起きたこと | 方法 | 戻る時点 | 時間 |
|---|---|---|---|
| データを消した・壊した（7日以内） | 4.1 時刻を選んで戻す | 好きな時刻 | 数分 |
| 気づくのが遅れた（30日以内） | 4.2 毎日の控えから戻す | 控えを取った時刻 | 数分 |
| Neon が長く使えない・プロジェクトを失った | 4.3 論理バックアップから戻す | 最後に取った時刻 | 数十分〜 |

どの方法でも、画像などのファイル（S3 互換ストレージ）は戻りません。ファイルは上書きされないので多くはそのまま使えますが、戻した時刻より後に削除したものは欠けます。

`production` を保護しているとき（2章の手順8）は、次の2つに注意してください。

- 4.1：戻す前の状態を残したブランチも保護されます。保護できるのは Launch で2つまでです。残したままだと次の復元ができないことがあるので、不要になったら保護を外して消します。
- 4.2：全部のロールのパスワードが変わります。配備先の接続文字列も入れ替えるまで、アプリはつながりません。

### 4.1 時刻を選んで戻す

1. web と worker をなくします（`fly scale count web=0 worker=0 -a <app名>`）。動かしたままだと、戻した後の状態に新しい書き込みが混ざります。
2. **Postgres database** > **Backup & Restore** で日時を選び（日本時間か UTC かを画面で確かめる）、**Restore** を押します。
3. 確認の画面の **Preview data** で、戻る先のデータを見ます。正しければ **Restore** を押します。
4. 戻す前の状態は `production_old_<時刻>` というブランチに残ります。後から必要な行を取り出せますが、料金がかかるので、不要になったら保護を外して消します。
5. 手元で `pnpm db:doctor` を実行します（接続文字列は変わりません。「ロール名かパスワードが違います」と出たときだけ、**Connect** でコピーし直します）。
6. 問題がなければ web と worker を動かします（本番は `fly scale count web=2 worker=1 -a <app名>`、ステージングは `web=1 worker=1`。または配備をもう一度行う）。
7. 決済の状態を取り直します（`admin.mjs billing reconcile`）。戻した時点で送信待ちだったメールは、もう一度送られることがあります。

ブランチの中のすべてのデータベースがまとめて戻ります。別のブランチから `production` へ復元する使い方は避けてください（控えの予定が動かなくなることがあります）。

### 4.2 毎日の控えから戻す

**Backup & Restore** の控えの一覧で **Restore** を押します。先に中身を確かめるなら **Multi-step restore**（別のブランチができる。確かめた後に **Migrate connections and settings** で入れ替える）、すぐ戻すなら **One-step restore** です。戻す前の状態は `production (old)` に残ります。

前後の作業は4.1と同じです。`production` を保護していれば、手順5の前に **Connect** で2つの接続文字列をコピーし直し、配備先に設定します（2章の手順5・6）。

### 4.3 論理バックアップから戻す

Neon の外に置く控えです。毎日1回、直接の接続で取ります（保存場所の決まりは[運用手順](OPERATIONS.md) 5章）。

```bash
PGOPTIONS='-c app.bypass_rls=on' pg_dump --format=custom --enable-row-security \
  --file "backup-$(date -u +%Y%m%dT%H%MZ).dump" "$DATABASE_DIRECT_URL"
```

戻すときは、新しいプロジェクトで2章の手順5まで済ませ、2つの変数に新しい接続文字列を入れます（3章の手順3と同じ `read` と `export`）。それから次を実行します。

```bash
PGOPTIONS='-c app.bypass_rls=on' pg_restore --no-owner --no-privileges --clean --if-exists \
  --exit-on-error --dbname "$DATABASE_DIRECT_URL" backup-XXXX.dump
```

続けて `infra/db/neon-setup.sql` をもう一度実行し（表の権限を付け直します）、`pnpm db:migrate`、`pnpm db:doctor` の順に進めます。この手順は自動試験で毎回確かめています（`apps/web/src/server/db/roles.test.ts`）。`pg_dump` と `pg_restore` は、データベースと同じ版か、それより新しい版を使ってください（版が 16 のプロジェクトなら 16 以上）。古い版は `server version mismatch` と出て、控えを取らずに止まります。

ほかの PostgreSQL から Neon へ引っ越すときも同じ手順です。

## 5. 大きさと接続の数

| CU（計算の単位） | メモリー | 同時接続の上限 |
|---|---|---|
| 0.25 | 1 GB | 112 |
| 0.5 | 2 GB | 225 |
| 1 | 4 GB | 450 |
| 2 | 8 GB | 901 |
| 4 | 16 GB | 1,802 |

自動調整では、上限の側の大きさで接続の数が決まります（下限の8倍まで）。0.25〜2 CU なら 901 本です。

| 使う場所 | 本数 | 上限 |
|---|---|---|
| アプリ → プール | （web の台数 ＋ worker の台数）× `DATABASE_POOL_MAX`（10）。配備の間だけ2倍 | 10,000 |
| プール → データベース | 同時に動いているトランザクションの数 | 接続の上限の9割（901 なら 810） |
| 直接の接続 | マイグレーション・診断・画面の SQL Editor など数本 | 残り |

web 2台・worker 1台なら最大30本で、0.25 CU だけでも足ります。ログに `db.pool_exhausted` が出るときは、`DATABASE_POOL_MAX` を増やしてください。

CU を増やす目安は、**Monitoring** の CPU か RAM が割り当ての上限に張り付くとき、または **Local file cache hit rate**（**Compute cache hit rate** と出ることもある）が下がり続けるときです。組織 500・監査履歴 100万件・ジョブ 100万件を入れた試験では、データベースは約 2.6 GB でした（[測定の記録](evidence/launch/db/README.md)）。

接続の設定の一覧は [`apps/web/.env.example`](../apps/web/.env.example) にあります。

## 6. 費用

金額は Neon の[プランのページ](https://neon.com/docs/introduction/plans)のものです（確認日 2026-12-22）。

| | Free | Launch | Scale |
|---|---|---|---|
| 計算 | 月100 CU時間まで（1プロジェクト） | $0.106／CU時間 | $0.222／CU時間 |
| データ | 1 GB まで | $0.35／GB・月 | $0.35／GB・月 |
| 復元用の履歴 | 6時間（1 GB まで） | 最大7日、$0.20／GB・月 | 最大30日、$0.20／GB・月 |
| 控え（スナップショット） | 手動で1つ | $0.09／GB・月、毎日の予定あり | 同じ |
| 外への通信 | 5 GB まで | 500 GB まで込み、その後 $0.09／GB | 同じ |

- **本番の目安は月20〜25ドルです**（Launch、0.25 CU で1か月動き続けて 182.5 CU時間 × $0.106 ＝ $19.35。それにデータと控えの分）。混み合う時間に 1 CU まで上がれば、その時間だけ4倍になります。
- **worker と稼働確認が動いている間、データベースは眠りません。** worker は1秒ごとに仕事を探すためです。ステージングの費用を抑えるには、使わない間は web と worker の両方をなくします（`fly scale count web=0 worker=0 -a <app名>`。戻すときは `web=1 worker=1`）。
- 毎日の控えは、最初の1つだけ全体の大きさで、2つ目からは変わった分だけが料金になります。手動の控えは毎回全体の大きさなので、不要になったら消します。
- 支出の上限は、超えてから知らせが届くまで1〜2時間かかることがあります。

## 7. 監視

- **稼働確認**：`/api/health` の `checks.database` と `checks.migrations`（[運用手順](OPERATIONS.md) 15章）。
- **Neon の画面**：**Monitoring** の **CPU**・**RAM**・**Postgres connections count**・**Pooler client connections**（Waiting が続くなら接続不足）。遅い SQL は同じ画面の **Query performance**、今動いている SQL は **Active queries** で見ます。履歴は Launch で3日分です。
- **アプリのログ**：

  | `msg` | 意味 | することは |
  |---|---|---|
  | `db.connect_retry`・`db.connected` | 切れた接続をつなぎ直した | なし。1日に何度も続くなら Neon の状態を見る |
  | `db.unavailable` | やり直してもつながらない | [Neon の稼働状況](https://neonstatus.com)と支出の上限を見て、`db doctor` を実行 |
  | `db.pool_exhausted` | 接続が全部使われていた | `DATABASE_POOL_MAX` を増やす。遅い SQL を探す |
  | `db.commit_outcome_unknown` | 保存の途中で切れ、結果が分からない | 直後のログの操作を画面で確かめる |
  | `maintenance.done` | 毎日の掃除が終わった（消した件数） | なし |

- **毎日の掃除**：日本時間 3:43 に、期限の切れたログインや回数制限の記録、90日より前の終わったジョブと送信済みのメールを消します（[運用手順](OPERATIONS.md) 14章）。
- **表の大きさ**：SQL Editor で次を実行します。

  ```sql
  select relname, pg_size_pretty(pg_total_relation_size(relid)) as size, n_live_tup
    from pg_stat_user_tables order by pg_total_relation_size(relid) desc limit 10;
  ```

## 8. 困ったとき

まず `db doctor` を実行してください。ほとんどの原因は、直し方と一緒に表示されます。

| 表示・症状 | 直し方 |
|---|---|
| `permission denied for table …`、「読み書きできない表があります」 | `voxigon_owner` 以外のロールでマイグレーションか復元をした。`infra/db/neon-setup.sql` をもう一度実行する |
| `unsupported startup parameter` | プール接続で `pg_dump` などを使っている。直接の接続（`DATABASE_DIRECT_URL`）を使う |
| 最初の1回だけ遅い | 眠っていたデータベースが起きた。異常ではない |
| `SPENDING_LIMIT_EXCEEDED` | 支出の上限で止まった。**Billing** で上限を上げるか、停止をやめる |
| パスワードを変えたい・漏れたかもしれない | **Roles** の **Reset password** で発行し直し、すぐに配備先の変数を変える。古いパスワードはその時点で使えなくなるので、変え終わるまで新しい接続に失敗する |

知っておくこと：Fly.io のシークレットは web・worker・マイグレーションの全部に渡ります。表の持ち主の接続文字列（`DATABASE_DIRECT_URL`）も web から見えることになります。気になる規模になったら、マイグレーションだけを別の場所（GitHub Actions など）で実行する形に変えてください。

## 9. 自分のプロジェクトで最初に確かめること

手元の構成と、Neon の一時プロジェクトで確かめたことは[記録](evidence/launch/db/README.md)の3・4・6章にあります。次の点は、ステージングのプロジェクトができたら、2章の手順7の後に行ってください。

| 確かめること | 方法 | 一時プロジェクトでの結果（2026-12-23） |
|---|---|---|
| 接続・暗号化・権限・プールの方式 | `db doctor`（問題が1つもないこと） | 問題なし。ただし途中に中継を挟んだので、Neon の証明書とチャネルバインディングは見ていない |
| パスワードの発行 | 2章の手順4 | 見ていない（アカウントのないプロジェクトではできない） |
| 眠っている状態からの起動 | web と worker をなくして6分待ち、手元で `pnpm db:doctor` を実行する。「接続」の秒数が10秒より十分に短いこと | 1.9 秒 |
| 時刻を選んだ復元と、毎日の控えからの復元 | 4.1 と 4.2 を1回ずつ行い、かかった時間と、パスワードが変わったかを記録する | 見ていない |
| 論理バックアップと復元 | 4.3 を1回行う | 小さなデータで、取るのに 36 秒、戻すのに 188 秒 |

## 10. 手元で同じ構成を試す

```bash
sudo apt-get install pgbouncer        # 1.21 以上
export TEST_DATABASE_ADMIN_URL=postgres://mirai:mirai@localhost:5432/postgres
export TEST_DATABASE_SUPERUSER_URL=postgres://postgres:postgres@localhost:5432/postgres   # 省くと1つのロールで試験する
infra/db/pgbouncer-test.sh            # AI の評価を除く全部の試験を、プールと2つのロールを通して実行（約3分）
```

本番の Neon と違い、トランザクションのたびに必ずサーバー側の接続を替える、より厳しい設定です。CI の `pooler` のジョブも同じものを実行します。

## 出典

Neon と Fly.io の公式の文書です（確認日 2026-12-22）。

- 接続：[プール接続](https://neon.com/docs/connect/connection-pooling)、[安全な接続](https://neon.com/docs/connect/connect-securely)、[接続のエラー](https://neon.com/docs/connect/connection-errors)、[待ち時間と再試行](https://neon.com/docs/connect/connection-latency)、[切断に強い作り方](https://neon.com/guides/building-resilient-applications-with-postgres)
- 権限：[ロール](https://neon.com/docs/manage/roles)、[データベースの権限](https://neon.com/docs/manage/database-access)
- 地域・版・大きさ：[地域](https://neon.com/docs/introduction/regions)、[互換性](https://neon.com/docs/reference/compatibility)、[コンピュート](https://neon.com/docs/manage/computes)、[眠る仕組み](https://neon.com/docs/introduction/scale-to-zero)、[更新の時間](https://neon.com/docs/manage/updates)
- ブランチと復元：[ブランチ](https://neon.com/docs/manage/branches)、[時刻を選んだ復元](https://neon.com/docs/postgres/backup-restore/branch-restore)、[履歴の期間](https://neon.com/docs/postgres/backup-restore/history-window)、[ブランチの保護](https://neon.com/docs/guides/protected-branches)、[控えと予定](https://neon.com/docs/guides/backup-restore)、[pg_dump と pg_restore](https://neon.com/docs/import/migrate-from-postgres)
- 料金と監視：[プラン](https://neon.com/docs/introduction/plans)、[支出の上限](https://neon.com/docs/introduction/spending-limits)、[監視の画面](https://neon.com/docs/introduction/monitoring-page)
- アプリの配備先：[Fly.io の地域](https://docs.fly.io/reference/regions)、[Fly.io の設定](https://docs.fly.io/reference/configuration)、[台数の変更](https://docs.fly.io/flyctl/scale-count)、[シークレットの設定](https://docs.fly.io/flyctl/secrets-import)
