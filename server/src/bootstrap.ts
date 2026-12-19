/**
 * First-boot admin bootstrap. Runs only when the `admins` table is empty.
 *  - ADMIN_INITIAL_PASSWORD set  → use it (never logged).
 *  - production, unset           → generate a strong random password, log it once.
 *  - non-production, unset       → use "softdock-dev" and log a warning.
 */
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Config } from './config.js';
import { generateStrongPassword, hashPassword } from './security.js';

export const DEV_DEFAULT_PASSWORD = 'softdock-dev';

export interface BootstrapResult {
  created: boolean;
  username: string;
  /** Non-null only when a random password was generated for production and printed once. */
  generatedPassword: string | null;
  usedDefaultPassword: boolean;
}

export async function bootstrapAdmin(
  db: DatabaseSync,
  config: Config,
  log: (line: string) => void = console.log,
): Promise<BootstrapResult> {
  const countRow = db.prepare('SELECT COUNT(*) AS c FROM admins').get() as unknown as { c: number } | undefined;
  if (Number(countRow?.c ?? 0) > 0) {
    return { created: false, username: '', generatedPassword: null, usedDefaultPassword: false };
  }

  let password: string;
  let generatedPassword: string | null = null;
  let usedDefaultPassword = false;

  if (config.adminInitialPassword) {
    password = config.adminInitialPassword;
  } else if (config.isProduction) {
    generatedPassword = generateStrongPassword();
    password = generatedPassword;
  } else {
    password = DEV_DEFAULT_PASSWORD;
    usedDefaultPassword = true;
  }

  const passwordHash = await hashPassword(password);
  const now = new Date().toISOString();
  db.prepare('INSERT INTO admins (id, username, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(
    randomUUID(),
    config.adminUsername,
    passwordHash,
    now,
    now,
  );

  if (generatedPassword) {
    // Printed exactly once, only at creation time. Never store or log it again.
    log(`[softdock] bootstrap admin username=${config.adminUsername} password=${generatedPassword} (shown once — save it now)`);
  } else if (usedDefaultPassword) {
    log(
      `[softdock] WARNING: ADMIN_INITIAL_PASSWORD is not set; using insecure development password "${DEV_DEFAULT_PASSWORD}" (non-production only)`,
    );
  } else {
    log(`[softdock] bootstrap admin username=${config.adminUsername} created from ADMIN_INITIAL_PASSWORD`);
  }

  return { created: true, username: config.adminUsername, generatedPassword, usedDefaultPassword };
}
