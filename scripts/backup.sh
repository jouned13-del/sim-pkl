#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; source "$ROOT/.env"
mkdir -p "$ROOT/storage/backups"; FILE="$ROOT/storage/backups/${DB_NAME}_$(date +%Y%m%d_%H%M%S).sql.gz"
mysqldump --single-transaction --routines --triggers -h"$DB_HOST" -P"$DB_PORT" -u"$DB_USER" -p"$DB_PASSWORD" "$DB_NAME" | gzip > "$FILE"
chmod 600 "$FILE"; echo "Backup tersimpan: $FILE"
