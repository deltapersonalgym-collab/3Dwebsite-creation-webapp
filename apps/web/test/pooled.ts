/** The same database through PgBouncer, if the tests run the way Neon runs the app (infra/db/pgbouncer-test.sh) */
export function pooled(url: string): string {
  if (!process.env.TEST_DATABASE_POOL_URL) return url;
  const u = new URL(url);
  u.host = new URL(process.env.TEST_DATABASE_POOL_URL).host;
  return u.toString();
}
