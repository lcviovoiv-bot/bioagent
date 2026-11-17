#!/usr/bin/env bash
# Optional browser smoke for the proxy settle loop. CI runs the API test instead:
#   npm run test:settle-loop
#
# This script does not open a browser and does not log into Tianhe.
# The approve → Go freeze → Next adapter → Go settle path lives on the
# control-proxy settle branch. Start biogeniusd and Next yourself, then walk
# the workbench once.
#
#   1. Postgres up, then:  (cd control && go run ./cmd/biogeniusd serve -addr :18080)
#   2. cp .env.example .env
#      BIOGENIUS_CONTROL_PROXY=1
#      BIOGENIUS_CONTROL_URL=http://127.0.0.1:18080
#      HPC_ADAPTER=mock          # or tianhe-stub to approve with no login node
#   3. Seed the same demo phone on both sides (13800138000 / demo1234), then npm run dev.
#      Re-login after flipping the proxy so zs_session matches the issuer.
#   4. In 智生对话, describe the analysis so the turn drafts a run.
#      The wallet must not move. The task card shows 待批准.
#   5. Click 批准 on that card.
#      Network: POST /api/agent-runs/:id/plans/1/approve, then Go POST /v1/wallet/freeze.
#      The job adapter is mock or tianhe-stub. No yhbatch SSH.
#   6. Leave the 任务 tab open. It polls GET /api/jobs/:id.
#      When the job is completed, Next calls Go settle (session cookie, or the
#      service token on POST /v1/internal/wallet/settle when no cookie is present).
#      The Prisma wallet stays put; the Go wallet releases the freeze.
#
# Quick reachability check (does not perform the loop):
set -euo pipefail
NEXT_URL="${NEXT_URL:-http://127.0.0.1:43127}"
CONTROL_URL="${BIOGENIUS_CONTROL_URL:-http://127.0.0.1:18080}"
echo "browser smoke is manual. API test: npm run test:settle-loop"
if curl -fsS --max-time 2 "$CONTROL_URL/health" >/dev/null; then
  echo "control up: $CONTROL_URL/health"
else
  echo "control not reachable at $CONTROL_URL (start biogeniusd before the manual pass)"
fi
if curl -fsS --max-time 2 "$NEXT_URL" >/dev/null; then
  echo "next up: $NEXT_URL"
else
  echo "next not reachable at $NEXT_URL (npm run dev before the manual pass)"
fi
