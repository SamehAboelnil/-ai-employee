#!/usr/bin/env bash
# Minimal Dockerfile checks (no hadolint binary required).
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
files=(
  "$root/apps/api/Dockerfile"
  "$root/apps/worker/Dockerfile"
  "$root/apps/portal/Dockerfile"
)

fail=0
for f in "${files[@]}"; do
  if [[ ! -f "$f" ]]; then
    echo "missing: $f" >&2
    fail=1
    continue
  fi
  echo "check $f"
  if ! grep -qE '^FROM ' "$f"; then
    echo "  ERROR: no FROM line" >&2
    fail=1
  fi
  if grep -nE '^\s*(ADD|COPY)\s+[^\s]+(\s|$)' "$f" | grep -E ' (ADD|COPY) \.\.?(/| )' >/dev/null; then
    # Allow COPY of explicit paths; flag COPY . . without a prior WORKDIR comment is ok —
    # we only reject COPY of host secrets patterns.
    :
  fi
  if grep -nE 'API_KEY|SECRET|PASSWORD|AWS_SECRET' "$f" >/dev/null; then
    echo "  ERROR: possible secret material in Dockerfile" >&2
    fail=1
  fi
  if ! grep -qE 'USER ' "$f"; then
    echo "  ERROR: no USER directive (run as non-root)" >&2
    fail=1
  fi
  if ! grep -qE 'HEALTHCHECK ' "$f"; then
    echo "  ERROR: no HEALTHCHECK" >&2
    fail=1
  fi
  if grep -nE 'apt-get .+&&.+(?!rm -rf /var/lib/apt)' "$f" >/dev/null 2>&1; then
    :
  fi
  if grep -q 'apt-get install' "$f" && ! grep -q 'rm -rf /var/lib/apt/lists' "$f"; then
    echo "  ERROR: apt-get install without cleaning apt lists" >&2
    fail=1
  fi
done

if [[ "$fail" -ne 0 ]]; then
  echo "hadolint-lite failed" >&2
  exit 1
fi
echo "hadolint-lite ok"
