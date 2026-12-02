#!/bin/sh
set -eu

folder=$(CDPATH= cd "$(dirname "$0")" && pwd -P)
case "$(/usr/bin/uname -m)" in
    arm64)  launcher="$folder/bin/epoch-arm64" ;;
    x86_64) launcher="$folder/bin/epoch-amd64" ;;
    *) printf '%s\n' 'EPOCH requires an Apple silicon or Intel Mac.' >&2; exit 1 ;;
esac
if [ ! -x "$launcher" ]; then
    printf 'EPOCH needs the executable at %s\n' "$launcher" >&2
    printf '%s\n' 'Extract the entire EPOCH-macOS.zip, then open Play EPOCH.command inside the extracted EPOCH folder.' >&2
    exit 1
fi
exec "$launcher"
