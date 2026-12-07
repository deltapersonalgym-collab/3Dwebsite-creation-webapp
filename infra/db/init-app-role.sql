-- アプリ用のDBロールを作る（ローカル・CI用）。
-- 行単位セキュリティ（RLS）で組織を分離するため、アプリのロールは superuser でも BYPASSRLS でもあってはならない。
-- 本番・ステージングでも同じ条件のロールを使う（docs/OPERATIONS.md「DBロール」）。
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mirai') THEN
    CREATE ROLE mirai LOGIN CREATEDB NOSUPERUSER NOBYPASSRLS PASSWORD 'mirai';
  ELSE
    ALTER ROLE mirai NOSUPERUSER NOBYPASSRLS;
  END IF;
END
$$;
SELECT 'CREATE DATABASE mirai_dev OWNER mirai'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'mirai_dev')\gexec
