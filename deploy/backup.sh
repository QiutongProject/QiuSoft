#!/usr/bin/env bash
# Consistent QiuSoft backup: SQLite online backup + uploads archive.
# Run on the server as root (or a user that can read /opt/softdock/data):
#   bash backup.sh [BACKUP_DIR]
# Keep backups off the same disk (object storage, another host, etc.).
set -euo pipefail

DATA_DIR="${SOFTDOCK_DATA_DIR:-/opt/softdock/data}"
OUT_DIR="${1:-/opt/softdock/backups}"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
TARGET="$OUT_DIR/softdock-$STAMP"
mkdir -p "$TARGET"
chmod 700 "$OUT_DIR" "$TARGET"

# SQLite online backup API (safe while the service is running).
if command -v sqlite3 >/dev/null 2>&1; then
  sqlite3 "$DATA_DIR/softdock.db" ".backup '$TARGET/softdock.db'"
elif command -v python3 >/dev/null 2>&1; then
  python3 - "$DATA_DIR/softdock.db" "$TARGET/softdock.db" <<'PY'
import sqlite3, sys
src = sqlite3.connect(sys.argv[1])
dst = sqlite3.connect(sys.argv[2])
with dst:
    src.backup(dst)
dst.close()
src.close()
PY
else
  # Last resort: stop briefly for a consistent copy of the DB + WAL files.
  systemctl stop softdock
  cp -a "$DATA_DIR/softdock.db" "$TARGET/" 2>/dev/null || true
  cp -a "$DATA_DIR/softdock.db-wal" "$TARGET/" 2>/dev/null || true
  cp -a "$DATA_DIR/softdock.db-shm" "$TARGET/" 2>/dev/null || true
  systemctl start softdock
fi

if [ -d "$DATA_DIR/uploads" ]; then
  tar -czf "$TARGET/uploads.tar.gz" -C "$DATA_DIR" uploads
fi

# Keep 30 days of backups by default.
find "$OUT_DIR" -maxdepth 1 -type d -name 'softdock-*' -mtime +30 -exec rm -rf -- {} +
echo "backup written to $TARGET"
