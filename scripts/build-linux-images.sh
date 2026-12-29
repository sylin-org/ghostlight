#!/bin/sh
# SPDX-License-Identifier: Apache-2.0 OR MIT
# One payload per CPU. The service and relay need no host libraries.
# Only the window links GTK, WebKit and D-Bus through the native ABI.
set -eu
cpu=${1:?expected x86_64 or i686}
case "$cpu" in
  x86_64|i686) ;;
  *) echo "Unsupported architecture $cpu" >&2; exit 1 ;;
esac
output=${2:?expected output directory}
target_dir=${CARGO_TARGET_DIR:-target}
static="$cpu-unknown-linux-musl"
desktop="$cpu-unknown-linux-gnu"
cargo build --locked --release --target "$static" -p ghostlight -p ghostlight-service
cargo build --locked --release --target "$desktop" -p ghostlight-desktop
mkdir -p "$output"
for name in ghostlight ghostlight-service ghostlight-desktop; do
  triple=$static
  if test "$name" = ghostlight-desktop; then triple=$desktop; fi
  image="$output/$name-$cpu-linux"
  cp "$target_dir/$triple/release/$name" "$image"
  readelf -h "$image" | grep -F 'ELF'
  if test "$triple" = "$static"; then
    if readelf -l "$image" | grep INTERP || readelf -d "$image" | grep NEEDED; then
      echo "Unexpected runtime dependency in $image" >&2
      exit 1
    fi
  else
    readelf -l "$image" | grep -F 'ld-linux'
    libs=$(ldd "$image")
    if echo "$libs" | grep 'not found'; then exit 1; fi
  fi
done
# The version command expects the programs to have their installed names.
stage=$(mktemp -d)
trap 'rm -f "$stage/ghostlight" "$stage/ghostlight-service" "$stage/ghostlight-desktop"; rmdir "$stage"' EXIT
for name in ghostlight ghostlight-service ghostlight-desktop; do
  cp "$output/$name-$cpu-linux" "$stage/$name"
done
"$stage/ghostlight-service" --version
"$stage/ghostlight-service" deployment install --plan
