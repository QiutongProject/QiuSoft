/**
 * Orphan upload sweeper. Runs at boot and every hour. Removes:
 *  - local uploads older than 24h referenced by no asset / app icon / screenshot (rows + files)
 *  - stale `.part` scratch files older than 24h
 *  - OSS uploads older than 24h referenced by no asset (`assets.oss_upload_id`), ready
 *    or pending: the OSS object is deleted first and the row afterwards; failed deletes
 *    keep the row for the next sweep. Skipped entirely when OSS is not configured.
 *  - expired sessions
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { Config } from './config.js';
import type { UploadRow } from './db.js';
import type { OssService } from './oss.js';
import { cleanupOssUploads } from './oss-cleanup.js';
import { mediaUrlForUpload, referencedAssetUploadIds, referencedMediaUrls } from './repo.js';
import { safeUploadPath } from './uploads.js';

const MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const SWEEP_INTERVAL_MS = 60 * 60 * 1000;

export interface SweepResult {
  uploadsDeleted: number;
  bytesFreed: number;
  tempFilesDeleted: number;
  ossUploadsDeleted: number;
  ossUploadsFailed: number;
  sessionsDeleted: number;
}

/**
 * Sweep once. Local uploads and OSS uploads are only removed when created more
 * than 24 hours ago and not referenced by any asset/icon/screenshot. `oss` is
 * null when OSS is disabled, in which case the OSS part is skipped (rows and
 * objects are left untouched). Returns counts for logging.
 */
export async function sweepOrphans(
  db: DatabaseSync,
  config: Config,
  now: Date = new Date(),
  log: (line: string) => void = console.log,
  oss: OssService | null = null,
): Promise<SweepResult> {
  const cutoffMs = now.getTime() - MAX_AGE_MS;
  const cutoffIso = new Date(cutoffMs).toISOString();
  const usedUploads = referencedAssetUploadIds(db);
  const usedMedia = referencedMediaUrls(db);

  const candidates = db.prepare('SELECT * FROM uploads WHERE created_at < ?').all(cutoffIso) as unknown as UploadRow[];
  const toDelete: UploadRow[] = [];
  for (const upload of candidates) {
    if (usedUploads.has(upload.id)) continue;
    if (upload.kind === 'image' && usedMedia.has(mediaUrlForUpload(upload.id))) continue;
    toDelete.push(upload);
  }

  let uploadsDeleted = 0;
  let bytesFreed = 0;
  if (toDelete.length > 0) {
    const del = db.prepare('DELETE FROM uploads WHERE id = ?');
    let actuallyDeleted: UploadRow[] = [];
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const upload of toDelete) {
        const result = del.run(upload.id);
        if (Number(result.changes ?? 0) > 0) {
          actuallyDeleted.push(upload);
          bytesFreed += Number(upload.size) || 0;
        }
      }
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        /* ignore */
      }
      throw err;
    }
    uploadsDeleted = actuallyDeleted.length;
    for (const upload of actuallyDeleted) {
      const filePath = safeUploadPath(config.uploadsDir, upload.stored_name);
      if (!filePath) continue;
      try {
        await fsp.rm(filePath, { force: true });
      } catch (err) {
        log(`[softdock] sweeper: failed to remove file for upload ${upload.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  // Stale scratch files from crashed/aborted uploads (never delete young ones: they may be in flight).
  let tempFilesDeleted = 0;
  try {
    const entries = await fsp.readdir(config.uploadsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.part')) continue;
      const filePath = path.join(config.uploadsDir, entry.name);
      try {
        const stat = await fsp.stat(filePath);
        if (stat.mtimeMs < cutoffMs) {
          await fsp.rm(filePath, { force: true });
          tempFilesDeleted += 1;
        }
      } catch {
        /* raced with another cleanup */
      }
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT') {
      log(`[softdock] sweeper: failed to scan uploads dir: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // OSS uploads: unreferenced rows older than 24h, including never-completed pending ones.
  // cleanupOssUploads re-checks references, deletes the OSS object first and only then the row;
  // on failure the row is kept so the next sweep retries. Skipped when OSS is disabled.
  let ossUploadsDeleted = 0;
  let ossUploadsFailed = 0;
  if (oss) {
    const ossCandidates = db.prepare('SELECT id FROM oss_uploads WHERE created_at < ? ORDER BY created_at ASC').all(cutoffIso) as unknown as Array<{
      id: string;
    }>;
    if (ossCandidates.length > 0) {
      const cleanup = await cleanupOssUploads(db, oss, ossCandidates.map((row) => row.id), log);
      ossUploadsDeleted = cleanup.deleted;
      ossUploadsFailed = cleanup.failed;
    }
  }

  // Expired sessions are dead weight; clean them up on the same schedule.
  const sessionResult = db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now.toISOString());
  const sessionsDeleted = Number(sessionResult.changes ?? 0);

  return { uploadsDeleted, bytesFreed, tempFilesDeleted, ossUploadsDeleted, ossUploadsFailed, sessionsDeleted };
}
