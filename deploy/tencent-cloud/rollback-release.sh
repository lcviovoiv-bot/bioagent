#!/usr/bin/env bash
# Swap to the previous Next.js payload using the same recovery path as shipping.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec bash "${HERE}/activate-release.sh" rollback
