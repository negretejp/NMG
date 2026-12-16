#!/bin/bash
set -euo pipefail

# ==============================================================================
# Respaldo Externo Seguro — NMG Academy
# Descarga una instantánea íntegra (SQLite3::Backup) desde /api/admin/backup
# hacia tu computadora sin detener el servidor ni corromper datos en caliente.
# ==============================================================================

APP_URL="${NMG_URL:-}"
COACH_EMAIL="${NMG_COACH_EMAIL:-}"
COACH_PASSWORD="${NMG_COACH_PASSWORD:-}"
DEST_DIR="${NMG_BACKUP_DEST:-$HOME/Respaldos-NMG-Academy}"
KEEP_COUNT="${NMG_BACKUP_KEEP:-30}"

if [ -z "$APP_URL" ]; then
  printf "URL de tu app (ej. https://tu-dominio.com): "
  read -r APP_URL
fi
APP_URL="${APP_URL%/}"

if [ -z "$COACH_EMAIL" ]; then
  printf "Correo del Coach [coach@nmgacademy.mx]: "
  read -r COACH_EMAIL
  COACH_EMAIL="${COACH_EMAIL:-coach@nmgacademy.mx}"
fi

if [ -z "$COACH_PASSWORD" ]; then
  printf "Contraseña del Coach (no se mostrará al escribir): "
  read -rs COACH_PASSWORD
  printf "\n"
fi

if [ -z "$APP_URL" ] || [ -z "$COACH_PASSWORD" ]; then
  echo "Error: Debes proporcionar la URL de la app y la contraseña del Coach." >&2
  exit 1
fi

mkdir -p "$DEST_DIR"
chmod 700 "$DEST_DIR"

TMP_DIR="$(mktemp -d)"
COOKIE_JAR="$TMP_DIR/cookies.txt"
LOGIN_RESP="$TMP_DIR/login.json"
trap 'rm -rf "$TMP_DIR"' EXIT
umask 077

echo "1/4 Conectando con $APP_URL e iniciando sesión..."
LOGIN_PAYLOAD="$(
  E="$COACH_EMAIL" P="$COACH_PASSWORD" ruby -rjson -e 'print JSON.generate(email: ENV["E"], password: ENV["P"])'
)"

LOGIN_HTTP="$(
  printf '%s' "$LOGIN_PAYLOAD" | curl -sS -o "$LOGIN_RESP" -w '%{http_code}' \
    -c "$COOKIE_JAR" \
    -H 'Content-Type: application/json' \
    --data-binary @- \
    "$APP_URL/api/auth/login"
)"

if [ "$LOGIN_HTTP" != "200" ]; then
  echo "Error al iniciar sesión (HTTP $LOGIN_HTTP):" >&2
  cat "$LOGIN_RESP" >&2 || true
  printf "\n" >&2
  exit 1
fi

SESSION_TOKEN="$(awk '$6 == "nmg_session" { print $7 }' "$COOKIE_JAR" | tail -n 1)"
if [ -z "$SESSION_TOKEN" ]; then
  echo "Error: No se recibió token de sesión tras iniciar sesión." >&2
  exit 1
fi

TIMESTAMP="$(date '+%Y-%m-%d_%H%M%S')"
OUT_FILE="$DEST_DIR/nmg-academy-$TIMESTAMP.sqlite"
PART_FILE="$TMP_DIR/backup.sqlite.part"

echo "2/4 Descargando respaldo en caliente desde /api/admin/backup..."
BACKUP_HTTP="$(
  curl -sS -o "$PART_FILE" -w '%{http_code}' \
    -b "$COOKIE_JAR" \
    -H "Authorization: Bearer $SESSION_TOKEN" \
    "$APP_URL/api/admin/backup"
)"

# Cerrar la sesión temporal siempre, incluso si algo falla después
curl -sS -o /dev/null -X POST \
  -b "$COOKIE_JAR" \
  -H "Authorization: Bearer $SESSION_TOKEN" \
  "$APP_URL/api/auth/logout" || true

if [ "$BACKUP_HTTP" != "200" ]; then
  echo "Error al descargar respaldo (HTTP $BACKUP_HTTP)." >&2
  exit 1
fi

echo "3/4 Verificando integridad del archivo SQLite..."
HEADER="$(head -c 15 "$PART_FILE" 2>/dev/null || true)"
if [ "$HEADER" != "SQLite format 3" ]; then
  echo "Error: El archivo descargado no es una base SQLite válida." >&2
  exit 1
fi

if command -v sqlite3 >/dev/null 2>&1; then
  CHECK_RESULT="$(sqlite3 "$PART_FILE" "PRAGMA integrity_check;" | head -n 1)"
  if [ "$CHECK_RESULT" != "ok" ]; then
    echo "Error: PRAGMA integrity_check devolvió '$CHECK_RESULT'." >&2
    exit 1
  fi
fi

mv "$PART_FILE" "$OUT_FILE"
chmod 600 "$OUT_FILE"

echo "4/4 Aplicando rotación local (conservando los últimos $KEEP_COUNT respaldos)..."
ls -1t "$DEST_DIR"/nmg-academy-*.sqlite 2>/dev/null | tail -n +"$((KEEP_COUNT + 1))" | while IFS= read -r old_file; do
  [ -n "$old_file" ] && rm -f "$old_file"
done

FILE_SIZE="$(du -h "$OUT_FILE" | awk '{print $1}')"
echo "------------------------------------------------------------"
echo "RESPALDO COMPLETADO CON ÉXITO"
echo "Archivo: $OUT_FILE ($FILE_SIZE)"
echo "Integridad SQLite: OK"
echo "------------------------------------------------------------"
