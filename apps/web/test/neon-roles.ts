import { readFileSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { dropDatabase } from './drop-database';

const PASSWORD = 'test-only-password';

export interface NeonLikeDatabase {
  /** voxigon_owner: runs the migrations and owns the tables */
  ownerUrl: string;
  /** voxigon_app: what web and worker use */
  appUrl: string;
  /** The role of the Neon console. Not a superuser, but it bypasses row level security */
  consoleUrl: string;
  drop: () => Promise<void>;
}

async function run(url: string, sql: string): Promise<void> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

/**
 * Create a database the way a Neon project has it, and set it up with infra/db/neon-setup.sql.
 * Roles belong to the whole server, so `suffix` keeps parallel test runs apart; apart from the
 * names the file runs unchanged, as neondb_owner would run it in the SQL Editor.
 */
export async function createNeonLikeDatabase(
  superuserUrl: string,
  dbName: string,
  suffix: string,
): Promise<NeonLikeDatabase> {
  const console_ = `neondb_owner${suffix}`;
  const owner = `voxigon_owner${suffix}`;
  const app = `voxigon_app${suffix}`;
  const urlFor = (user?: string) => {
    const url = new URL(superuserUrl);
    url.pathname = `/${dbName}`;
    if (user) [url.username, url.password] = [user, PASSWORD];
    return url.toString();
  };
  // https://neon.com/docs/manage/roles: CREATEDB, CREATEROLE, BYPASSRLS, REPLICATION
  await run(
    superuserUrl,
    `create role ${console_} login nosuperuser createdb createrole bypassrls replication
       password '${PASSWORD}'`,
  );
  await run(superuserUrl, `create database "${dbName}" owner ${console_}`);
  await run(urlFor(), `alter schema public owner to ${console_}`);

  const setup = readFileSync(path.resolve('../../infra/db/neon-setup.sql'), 'utf8')
    .replaceAll('voxigon_owner', owner)
    .replaceAll('voxigon_app', app);
  // Twice, because the file promises that it can be repeated
  await run(urlFor(console_), setup);
  await run(urlFor(console_), setup);
  // "Reset password" in the console
  await run(
    superuserUrl,
    `alter role ${owner} password '${PASSWORD}'; alter role ${app} password '${PASSWORD}'`,
  );
  return {
    ownerUrl: urlFor(owner),
    appUrl: urlFor(app),
    consoleUrl: urlFor(console_),
    drop: async () => {
      await dropDatabase(superuserUrl, dbName);
      await run(superuserUrl, `drop role ${app}; drop role ${owner}; drop role ${console_}`);
    },
  };
}
