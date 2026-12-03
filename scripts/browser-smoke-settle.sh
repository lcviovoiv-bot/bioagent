#!/usr/bin/env bash
# Optional browser smoke for the proxy settle loop. CI runs the API test instead:
#   npm run test:settle-loop
#
# This script does not open a browser and does not log into Tianhe.
# The submit → Go freeze → Next adapter → Go settle path lives on the
# control-proxy settle branch. Start biomnid and Next yourself, then walk
# the workbench once.
#
#   1. Postgres up, then:  (cd control && go run ./cmd/biomnid serve -addr :18080)
#   2. cp .env.example .env
#      BIOMNI_CONTROL_PROXY=1
#      BIOMNI_CONTROL_URL=http://127.0.0.1:18080
#      HPC_ADAPTER=mock          # or tianhe-stub to run with no login node
#   3. Seed the same demo phone on both sides (13800138000 / demo1234), then npm run dev.
#      Re-login after flipping the proxy so zs_session matches the issuer.
#   4. In 智生对话, describe the analysis. The turn submits and dispatches in that
#      one request — there is no plan card, no 待批准 state and no second click.
#      Network: POST /api/agent-runs (resolve spec → seal revision 1 → fund → queue),
#      then Go POST /v1/wallet/freeze from that same request.
#      The job adapter is mock or tianhe-stub. No yhbatch SSH.
#   5. Leave the 任务 tab open. It polls GET /api/jobs/:id.
#      When the job is completed, Next calls Go settle (session cookie, or the
#      service token on POST /v1/internal/wallet/settle when no cookie is present).
#      The Prisma wallet stays put; the Go wallet releases the freeze.
#
# Quick reachability check (does not perform the loop):
set -euo pipefail
NEXT_URL="${NEXT_URL:-http://127.0.0.1:43127}"
CONTROL_URL="${BIOMNI_CONTROL_URL:-http://127.0.0.1:18080}"
echo "browser smoke is manual. API test: npm run test:settle-loop"
if curl -fsS --max-time 2 "$CONTROL_URL/health" >/dev/null; then
  echo "control up: $CONTROL_URL/health"
else
  echo "control not reachable at $CONTROL_URL (start biomnid before the manual pass)"
fi
if curl -fsS --max-time 2 "$NEXT_URL" >/dev/null; then
  echo "next up: $NEXT_URL"
else
  echo "next not reachable at $NEXT_URL (npm run dev before the manual pass)"
fi
