import os from 'node:os';
import path from 'node:path';
import { inject } from 'vitest';
import { resetConfigForTests } from '../src/server/config';

process.env.APP_ENV = 'test';
process.env.DATABASE_URL = inject('databaseUrl');
process.env.DATABASE_DIRECT_URL = inject('databaseDirectUrl');
process.env.SESSION_SECRET = 'test-only-secret-0123456789abcdef0123456789';
process.env.STORAGE_DRIVER = 'local';
process.env.STORAGE_LOCAL_DIR = path.join(os.tmpdir(), `mirai-test-storage-${process.pid}`);
process.env.LOG_LEVEL = 'error';
process.env.SITE_RUNTIME_DIR = inject('siteRuntimeDir');
resetConfigForTests();
