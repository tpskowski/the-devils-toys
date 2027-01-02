#!/bin/sh
# Run inside the Rust image as root, offline, on a restored Node volume.
set -eu
if [ "$(id -u)" != 0 ] || ! grep -q ' /data ' /proc/self/mountinfo ||
   [ ! -s /data/devils-toys.sqlite ] || [ -L /data/devils-toys.sqlite ]; then
    echo "Expected a mounted Node data volume with a database and container UID 0." >&2
    exit 1
fi
# The old image wrote as root. Preserve modes, custom owners and link targets.
chown -hR -P --from=0 10001:10001 /data
