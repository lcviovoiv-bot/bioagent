#!/usr/bin/env bash
# Run the control plane from this module. Default listen address is :18080.
set -euo pipefail
cd "$(dirname "$0")/.."
exec go run ./cmd/biogeniusd serve "$@"
