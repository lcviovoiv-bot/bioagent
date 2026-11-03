# A1 platform policies (PlatformConfig) — seed runbook

## Symptom
A1 plan confirm / approve returns HTTP 503 `a1_model_policy_unavailable`.

## Root cause
`freezeA1ModelPolicy` (`src/lib/agent/runtime/a1-model-policy.ts`) loads
`PlatformConfig` row `namespace=model-routing`, `key=a1-platform-model-policy`
with `version >= 1`. Missing/empty row throws `a1_model_policy_unavailable`.
This is **not** an env-var gate. Worker URL/token (`BIOGENIUS_A1_WORKER_URL`,
`BIOGENIUS_A1_WORKER_TOKEN`) are checked earlier as `a1_adapter_*` errors.

## Observed on prod tip 616399ec (read-only)
`PlatformConfig` row count was **0**. `AgentModelApproval` count was 0.

## Clear the model-policy error (config only)
1. Validate JSON with the parser used in production:
   `node --import tsx scripts/ops/validate-a1-model-policy.ts scripts/ops/examples/a1-platform-model-policy.example.json`
2. Publish via super-admin ops API (preferred) — `PUT /api/ops/biomni/config`:
   - `namespace`: `model-routing`
   - `key`: `a1-platform-model-policy`
   - `expectedVersion`: `0` (first insert)
   - `value`: the validated object (exact 13 fields; `enabled` must be `true`)
   - `reason` / `requestId` required by the route
3. Or INSERT into SQLite `PlatformConfig` with the same namespace/key/valueJson/version=1
   (operator-owned DB write; not done by this PR).

Example shape: `scripts/ops/examples/a1-platform-model-policy.example.json`.
Operators must set `model`, rates, ceilings, and a future `validUntil`
(`YYYY-MM-DDTHH:mm:ss.sssZ`). Quote cost must fit `maxCostMicrofen`.

## Immediate residual after model-policy seed
Approve next calls `freezeExecutionPolicySnapshot`, which requires
`PlatformConfig` `namespace=a1-execution`, `key=docker-policy`. Missing →
`a1_execution_policy_config_missing_or_ambiguous`.
**Do not** publish the synthetic test image
`fixture.invalid/...@sha256:aaa...` to production. Use a real pinned
`image@sha256:<64 hex>` that the A1 worker implements, with resources that fit
the approved plan budget. This PR allows `a1-execution` in the ops config
namespace allowlist so the same PUT route can publish docker-policy once the
image is chosen.

## Env keys involved (not the unavailable cause)
- `BIOGENIUS_A1_ENABLED` — feature flag (already 1 on prod)
- `BIOGENIUS_A1_WORKER_URL` / `BIOGENIUS_A1_WORKER_TOKEN` — adapter; wrong →
  `a1_adapter_unconfigured` / `a1_adapter_requires_https`, not model policy

## Test plan
- `node --import tsx --test tests/a1-model-policy-db.test.ts` — missing config rejects
  with `policy_unavailable`; after create, freeze succeeds
- `node --import tsx scripts/ops/validate-a1-model-policy.ts scripts/ops/examples/a1-platform-model-policy.example.json`

The example rates, ceilings and distant expiry demonstrate parser shape only. They are not an approved production tariff or deployment policy. Replace them with independently verified current rates and a bounded expiry before publishing; validate does not attest accuracy or authorize a configuration write.
