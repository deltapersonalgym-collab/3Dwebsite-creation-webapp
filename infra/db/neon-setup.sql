-- voxigon の Neon 用の初期設定（1つのデータベースにつき1回。何度実行しても同じ結果になります）。
--
-- 実行する場所：Neon の画面の SQL Editor。ブランチ（production）と、アプリ用のデータベース（voxigon）を選び、
-- 既定のロール（neondb_owner）のまま、このファイルの全体を貼り付けて Run を押します。
-- 手順の全体は docs/DATABASE.md にあります。
--
-- 作るロールは2つです。どちらも行レベルセキュリティ（RLS）を迂回できません。
--   voxigon_owner  表の持ち主。マイグレーションだけが使います（DATABASE_DIRECT_URL）
--   voxigon_app    アプリ（web・worker）が使います（DATABASE_URL）。データの読み書きだけができ、
--                  表の変更、RLS の解除、監査履歴の書き換えはできません
--
-- パスワードはここでは決めません。誰も知らない乱数を入れておき、実行した後に Neon の画面の
-- Reset password で発行します（パスワードを SQL に書くと、実行の履歴に残るためです）。

DO $$
DECLARE
  name text;
BEGIN
  IF current_setting('server_version_num')::int < 160000 THEN
    RAISE EXCEPTION 'PostgreSQL 16 以上が必要です（今は %）', current_setting('server_version');
  END IF;
  FOREACH name IN ARRAY ARRAY['voxigon_owner', 'voxigon_app'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = name) THEN
      EXECUTE format(
        'CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %L',
        name, gen_random_uuid()::text || '-Aa1!-' || gen_random_uuid()::text);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = name
                AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
      RAISE EXCEPTION 'ロール % に強すぎる権限があります。Neon の画面の Add role で作ったロールは RLS を迂回できます。画面で削除してから、このファイルを実行し直してください', name;
    END IF;
  END LOOP;
  -- voxigon_owner が持ち主の表やスキーマを、この画面からも管理できるようにする
  EXECUTE format('GRANT voxigon_owner TO %I WITH INHERIT TRUE, SET TRUE', current_user);
  EXECUTE format('GRANT CONNECT, CREATE ON DATABASE %I TO voxigon_owner', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO voxigon_app', current_database());
END
$$;

-- 表を作れるのは voxigon_owner だけ
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO voxigon_owner;
GRANT USAGE ON SCHEMA public TO voxigon_app;

-- マイグレーションの記録。アプリは稼働確認で読むだけ
CREATE SCHEMA IF NOT EXISTS drizzle AUTHORIZATION voxigon_owner;
GRANT USAGE ON SCHEMA drizzle TO voxigon_app;

-- これから voxigon_owner が作る表に、アプリの権限を自動で付ける
ALTER DEFAULT PRIVILEGES FOR ROLE voxigon_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO voxigon_app;
ALTER DEFAULT PRIVILEGES FOR ROLE voxigon_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO voxigon_app;
ALTER DEFAULT PRIVILEGES FOR ROLE voxigon_owner IN SCHEMA drizzle
  GRANT SELECT ON TABLES TO voxigon_app;

-- 時間の上限。アプリはトランザクションごとにもっと短い上限を自分で付けるので、これは最後の歯止め
ALTER ROLE voxigon_app SET statement_timeout = '5min';
ALTER ROLE voxigon_app SET lock_timeout = '1min';
ALTER ROLE voxigon_app SET idle_in_transaction_session_timeout = '5min';
-- マイグレーション：索引の作成は長くかかってよいが、使用中の表を待つ間に他の処理を止めない
ALTER ROLE voxigon_owner SET statement_timeout = 0;
ALTER ROLE voxigon_owner SET lock_timeout = '30s';
ALTER ROLE voxigon_owner SET idle_in_transaction_session_timeout = '5min';

-- 結果の確認：2行とも false が並べば正しく作れています
SELECT rolname, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb
  FROM pg_roles WHERE rolname IN ('voxigon_owner', 'voxigon_app') ORDER BY rolname;
