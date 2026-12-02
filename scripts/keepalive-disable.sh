#!/usr/bin/env bash
# Stop keep awake and forget the preference, so it will not start next boot.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

bash "$ROOT/scripts/keepalive-stop.sh" || true
rm -f "$ROOT/.data/keepalive.enabled"
echo "Keep awake disabled."
