import path from 'node:path';
import { getConfig, type AppConfig } from '../config';
import { LocalStorage } from './local';
import { S3Storage } from './s3';
import type { ObjectStorage } from './types';

export type { ObjectStorage } from './types';

export function createStorage(config: AppConfig): ObjectStorage {
  if (config.STORAGE_DRIVER === 's3') {
    if (!config.S3_BUCKET || !config.S3_ACCESS_KEY_ID || !config.S3_SECRET_ACCESS_KEY) {
      throw new Error('S3ストレージの設定が不足しています');
    }
    return new S3Storage({
      bucket: config.S3_BUCKET,
      region: config.S3_REGION,
      endpoint: config.S3_ENDPOINT,
      accessKeyId: config.S3_ACCESS_KEY_ID,
      secretAccessKey: config.S3_SECRET_ACCESS_KEY,
      forcePathStyle: config.S3_FORCE_PATH_STYLE,
    });
  }
  return new LocalStorage(
    path.resolve(/*turbopackIgnore: true*/ process.cwd(), config.STORAGE_LOCAL_DIR),
  );
}

const globalForStorage = globalThis as unknown as { __voxigonStorage?: ObjectStorage };

export function getStorage(): ObjectStorage {
  globalForStorage.__voxigonStorage ??= createStorage(getConfig());
  return globalForStorage.__voxigonStorage;
}
