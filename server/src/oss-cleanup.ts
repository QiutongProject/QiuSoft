/**
 * Best-effort OSS cleanup for removed/replaced assets and orphaned OSS uploads.
 *
 * Callers invoke these helpers AFTER their DB transaction has committed, so a
 * failed request never removes objects or rows. Semantics:
 *  - An `oss_uploads` row is only removed after its OSS object was deleted
 *    successfully. If the OSS delete fails, the row is kept (and logged) so the
 *    hourly sweeper retries it once the row is older than 24 h.
 *  - A row/object still referenced by any asset (`assets.oss_upload_id`) is never
 *    deleted, even if a caller passes its id by mistake.
 *  - When OSS is disabled (`oss === null`) nothing can be deleted; rows are left
 *    untouched and the local cleanup is skipped.
 *  - Logs contain upload ids / object keys only — never credentials or signed URLs.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { OssService } from './oss.js';
import { getOssUploadRow, isOssUploadReferenced } from './repo.js';

export interface OssCleanupResult {
  deleted: number;
  failed: number;
  skipped: number;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** All OSS upload ids that belong to an app (by owner column or via its assets' oss_upload_id). */
export function collectOssUploadIdsForApp(db: DatabaseSync, appId: string): string[] {
  const rows = db
    .prepare(
      `SELECT id FROM oss_uploads WHERE app_id = ?
       UNION
       SELECT a.oss_upload_id AS id
         FROM assets a
         JOIN releases r ON r.id = a.release_id
        WHERE r.app_id = ? AND a.oss_upload_id IS NOT NULL`,
    )
    .all(appId, appId) as unknown as Array<{ id: string }>;
  return rows.map((row) => row.id);
}

/** All OSS upload ids referenced by the assets of one release. */
export function collectOssUploadIdsForRelease(db: DatabaseSync, releaseId: string): string[] {
  const rows = db
    .prepare('SELECT DISTINCT oss_upload_id AS id FROM assets WHERE release_id = ? AND oss_upload_id IS NOT NULL')
    .all(releaseId) as unknown as Array<{ id: string }>;
  return rows.map((row) => row.id);
}

/**
 * Delete the OSS objects and then the `oss_uploads` rows for `uploadIds`, but
 * only for rows that are no longer referenced by any asset.
 */
export async function cleanupOssUploads(
  db: DatabaseSync,
  oss: OssService | null,
  uploadIds: Iterable<string>,
  log: (line: string) => void,
): Promise<OssCleanupResult> {
  const result: OssCleanupResult = { deleted: 0, failed: 0, skipped: 0 };
  if (!oss) return result;

  for (const uploadId of new Set(uploadIds)) {
    const row = getOssUploadRow(db, uploadId);
    if (!row) {
      result.skipped += 1;
      continue;
    }
    // Never remove an object that is still referenced (e.g. kept/reused by another asset).
    if (isOssUploadReferenced(db, row.id)) {
      result.skipped += 1;
      continue;
    }
    try {
      await oss.deleteObject(row.object_key);
    } catch (err) {
      result.failed += 1;
      log(`[softdock] OSS cleanup: failed to delete object for upload ${row.id}; keeping row for the sweeper (${errorMessage(err)})`);
      continue;
    }
    try {
      const info = db
        .prepare('DELETE FROM oss_uploads WHERE id = ? AND NOT EXISTS (SELECT 1 FROM assets WHERE oss_upload_id = oss_uploads.id)')
        .run(row.id);
      if (Number(info.changes ?? 0) > 0) result.deleted += 1;
      else result.skipped += 1;
    } catch (err) {
      result.failed += 1;
      log(`[softdock] OSS cleanup: object deleted but failed to remove upload row ${row.id}: ${errorMessage(err)}`);
    }
  }
  return result;
}
