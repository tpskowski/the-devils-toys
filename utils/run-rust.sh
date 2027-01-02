#!/bin/sh
# In a package the executable is next to this file. In a checkout, use the
# local release build unless the caller has supplied an absolute binary path.
set -eu
here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
binary=${DEVILS_TOYS_BIN:-"$here/devils-toys"}
if [ ! -x "$binary" ] && [ -z "${DEVILS_TOYS_BIN:-}" ] && [ -f "$here/../Cargo.toml" ]; then
  binary="$here/../target/release/devils-toys"
fi
if [ ! -x "$binary" ]; then
  printf '%s\n' "Cannot run $binary. Extract the package or build with npm run rust:build." >&2
  exit 1
fi
export DEVILS_TABLES_LAUNCHER=sh
export HOST=${HOST:-127.0.0.1}
export DEVILS_TOYS_DATA_DIR=${DEVILS_TOYS_DATA_DIR:-"$HOME/devils-toys-trial"}
if [ "$#" -eq 0 ]; then set -- serve; fi
exec "$binary" "$@"
