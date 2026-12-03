#!/usr/bin/env bash
# Back up the live Spodazo Music app onto this Mac.
# Catalog (Postgres) is a new dump each run. Songs and artwork are mirrored,
# and a file that disappears from the app is kept in archive/ for 30 days.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
HOME_DIR="${HOME:?}"
BACKUP_DIR="${BACKUP_DIR:-$HOME_DIR/Library/Application Support/Spodazo Music/Backups}"
STAMP="$(date +%Y%m%d-%H%M%S)"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-30}"
CATALOG_DIR="$BACKUP_DIR/catalog"
MIRROR_DIR="$BACKUP_DIR/media"
ARCHIVE_DIR="$BACKUP_DIR/archive"
WORK="$BACKUP_DIR/.incoming-$STAMP"
LOG_DIR="$HOME_DIR/Library/Logs/Spodazo Music"

mkdir -p "$CATALOG_DIR" "$MIRROR_DIR" "$ARCHIVE_DIR" "$LOG_DIR"
chmod 700 "$BACKUP_DIR"

log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }

if ! command -v railway >/dev/null 2>&1; then
  log "railway CLI is not installed"
  exit 1
fi

dump="$CATALOG_DIR/spodazo-music-$STAMP.sql"
log "Dumping the live catalog"
railway ssh --service Postgres -- bash -lc 'pg_dump --no-owner --no-acl --dbname="${PGDATABASE:-$POSTGRES_DB}"' >"$dump"
if ! grep -q "PostgreSQL database dump" "$dump"; then
  log "Catalog dump was not a Postgres backup"
  rm -f "$dump"
  exit 1
fi
chmod 600 "$dump"
log "Wrote $dump"

log "Copying songs and artwork"
mkdir -p "$WORK"
railway ssh --service spodazo-music -- tar -C /data/music -cf - songs images favicons temp-music-sync.json >"$WORK/media.tar"
tar -tf "$WORK/media.tar" >/dev/null
mkdir -p "$WORK/tree"
tar -xf "$WORK/media.tar" -C "$WORK/tree"

# Keep yesterday's copy of anything the app no longer has.
removed=0
while IFS= read -r -d '' existing; do
  rel="${existing#"$MIRROR_DIR"/}"
  if [[ ! -e "$WORK/tree/$rel" ]]; then
    mkdir -p "$ARCHIVE_DIR/$STAMP/$(dirname "$rel")"
    mv "$existing" "$ARCHIVE_DIR/$STAMP/$rel"
    removed=$((removed + 1))
  fi
done < <(find "$MIRROR_DIR" -type f -print0)

copied=0
while IFS= read -r -d '' incoming; do
  rel="${incoming#"$WORK/tree"/}"
  dest="$MIRROR_DIR/$rel"
  mkdir -p "$(dirname "$dest")"
  if [[ ! -f "$dest" ]] || ! cmp -s "$incoming" "$dest"; then
    cp -p "$incoming" "$dest"
    copied=$((copied + 1))
  fi
done < <(find "$WORK/tree" -type f -print0)
rm -rf "$WORK"
log "Media mirror updated ($copied new or changed, $removed moved to archive)"

find "$CATALOG_DIR" -type f -name 'spodazo-music-*.sql' -mtime +"$KEEP_DAYS" -delete
find "$ARCHIVE_DIR" -mindepth 1 -maxdepth 1 -type d -mtime +"$KEEP_DAYS" -exec rm -rf {} +
log "Backup finished"
