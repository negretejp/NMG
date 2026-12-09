#!/bin/sh
set -eu

DATA_DIR="${NMG_DATA_DIR:-/data}"

if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DATA_DIR/backups" "$DATA_DIR/uploads"
  chown -R nmg:nmg "$DATA_DIR"
  exec gosu nmg "$@"
fi

mkdir -p "$DATA_DIR/backups" "$DATA_DIR/uploads"
exec "$@"
