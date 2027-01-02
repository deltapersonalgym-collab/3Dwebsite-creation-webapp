// Chapter 6: a database like that of a Neon project. `create` writes database.json, `drop` removes the database
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { neonLikeDatabase } from '../../test/neon-roles';

const superuser = process.env.TEST_DATABASE_SUPERUSER_URL;
if (!superuser) throw new Error('TEST_DATABASE_SUPERUSER_URL is not set');
const db = neonLikeDatabase(superuser, 'mirai_test_rehearsal', '_rehearsal');
if (process.argv[2] === 'drop') {
  await db.drop();
} else {
  await db.create();
  writeFileSync(
    path.join(process.env.REHEARSAL_DIR!, 'database.json'),
    JSON.stringify({ app: db.appUrl, owner: db.ownerUrl }),
  );
}
