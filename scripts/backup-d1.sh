#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATABASE_NAME="multi-free-llm-proxy"
BACKUP_DIR="${BACKUP_DIR:-${PROJECT_DIR}/backups}"
MODE="local"

usage() {
  printf 'Usage: %s [--local|--remote]\n' "$(basename "$0")"
  printf '\nDefault: exporte la base D1 locale de Wrangler.\n'
}

while (($# > 0)); do
  case "$1" in
    --local) MODE="local" ;;
    --remote) MODE="remote" ;;
    -h|--help) usage; exit 0 ;;
    *) printf 'Option inconnue: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
output="${BACKUP_DIR}/${DATABASE_NAME}-${MODE}-${timestamp}.sql"

printf 'Export D1 %s vers %s\n' "$MODE" "$output"
if [[ "$MODE" == "remote" ]]; then
  npx wrangler d1 export "$DATABASE_NAME" --remote --output "$output"
else
  npx wrangler d1 export "$DATABASE_NAME" --local --output "$output"
fi

chmod 600 "$output"
test -s "$output"
printf 'Sauvegarde créée. Elle contient des valeurs chiffrées sensibles; ne la commitez pas.\n'
