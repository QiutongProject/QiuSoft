import { sha256 } from 'js-sha256';

const CHUNK_SIZE = 8 * 1024 * 1024;

/**
 * Incrementally hash a File in bounded chunks (never loads the whole file into
 * memory) so large OSS uploads can report a SHA-256 next to local uploads.
 * `onProgress` receives 0..100.
 */
export async function hashFileSha256(
  file: File,
  onProgress?: (percent: number) => void,
): Promise<string> {
  const hasher = sha256.create();
  if (file.size === 0) {
    onProgress?.(100);
    return hasher.hex();
  }
  let offset = 0;
  while (offset < file.size) {
    const end = Math.min(file.size, offset + CHUNK_SIZE);
    const buffer = await file.slice(offset, end).arrayBuffer();
    hasher.update(new Uint8Array(buffer));
    offset = end;
    onProgress?.(Math.min(100, Math.round((offset / file.size) * 100)));
  }
  return hasher.hex();
}
