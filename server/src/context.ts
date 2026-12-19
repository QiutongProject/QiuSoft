import type { DatabaseSync } from 'node:sqlite';
import type { Config } from './config.js';
import type { OssService } from './oss.js';
import type { OriginPolicy } from './security.js';

/** Everything a route handler needs: configuration, the DB handle, origin policy and OSS. */
export interface AppContext {
  config: Config;
  db: DatabaseSync;
  originPolicy: OriginPolicy;
  /** null when OSS is not configured (any of the four required env vars missing). */
  oss: OssService | null;
  log: (line: string) => void;
  errorLog: (line: string) => void;
}
