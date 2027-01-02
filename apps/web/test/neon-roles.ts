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
  /** The roles and the database */
  create: () => Promise<void>;
  /** Another database for roles that exist already */
  createDatabase: () => Promise<void>;
  /** infra/db/neon-setup.sql, run by the role of the console */
  setup: () => Promise<void>;
  dropDatabase: () => Promise<void>;
  /** The database and the roles */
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
 * A database the way a Neon project has it, set up with infra/db/neon-setup.sql. Roles belong to
 * the whole server, so `suffix` keeps parallel test runs apart; apart from the names the file runs
 * unchanged, as neondb_owner would run it in the SQL Editor.
 */
export function neonLikeDatabase(
  superuserUrl: string,
  dbName: string,
  suffix: string,
): NeonLikeDatabase {
  const consoleRole = `neondb_owner${suffix}`;
  const owner = `voxigon_owner${suffix}`;
  const app = `voxigon_app${suffix}`;
  const urlFor = (user?: string) => {
    const url = new URL(superuserUrl);
    url.pathname = `/${dbName}`;
    if (user) [url.username, url.password] = [user, PASSWORD];
    return url.toString();
  };
  const setup = () =>
    run(
      urlFor(consoleRole),
      readFileSync(path.resolve('../../infra/db/neon-setup.sql'), 'utf8')
        .replaceAll('voxigon_owner', owner)
        .replaceAll('voxigon_app', app),
    );
  const createDatabase = async () => {
    await run(superuserUrl, `create database "${dbName}" owner ${consoleRole}`);
    await run(urlFor(), `alter schema public owner to ${consoleRole}`);
    // Twice, because the file promises that it can be repeated
    await setup();
    await setup();
  };
  const dropTestDatabase = () => dropDatabase(superuserUrl, dbName);
  return {
    ownerUrl: urlFor(owner),
    appUrl: urlFor(app),
    consoleUrl: urlFor(consoleRole),
    setup,
    createDatabase,
    dropDatabase: dropTestDatabase,
    create: async () => {
      // https://neon.com/docs/manage/roles: CREATEDB, CREATEROLE, BYPASSRLS, REPLICATION
      await run(
        superuserUrl,
        `create role ${consoleRole} login nosuperuser createdb createrole bypassrls replication
           password '${PASSWORD}'`,
      );
      await createDatabase();
      // "Reset password" in the console
      await run(
        superuserUrl,
        `alter role ${owner} password '${PASSWORD}'; alter role ${app} password '${PASSWORD}'`,
      );
    },
    drop: async () => {
      await dropTestDatabase();
      await run(superuserUrl, `drop role ${app}; drop role ${owner}; drop role ${consoleRole}`);
    },
  };
}
