#!/usr/bin/env bash
set -euo pipefail
if [[ $# -ne 1 || ! -f "$1" ]]; then echo "Pemakaian: $0 backup.sql.gz"; exit 1; fi
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; source "$ROOT/.env"
read -r -p "PERINGATAN: database $DB_NAME akan ditimpa. Ketik RESTORE untuk melanjutkan: " CONFIRM
[[ "$CONFIRM" == "RESTORE" ]] || { echo "Dibatalkan"; exit 1; }
gzip -dc "$1" | mysql -h"$DB_HOST" -P"$DB_PORT" -u"$DB_USER" -p"$DB_PASSWORD" "$DB_NAME"
echo "Restore selesai."
