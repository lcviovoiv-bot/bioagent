# Biomni rebuild implementation ledger

Status: in progress. This PR is a draft; no production deployment is authorized by opening it.

## Frozen scope

The adjacent plan and 39-task backlog define P0–P11 and A01–A17. Agent capability, project/workbench UI, platform administration, organization/entitlement policy, real HPC lifecycle, artifacts and ten reference resource families are all in scope. A working example or a new page does not establish completion. Unknown hosted internals are independent implementations with explicit differences.

## Baseline and preservation

- Base: origin/main `9da9c6a1e724c1f49139d1d04b571d5265663ae8`.
- Development checkout: `D:\Bioserver\biogenius-biomni-rebuild`, branch `codex/biomni-rebuild-20261021`.
- Original checkout `D:\Bioserver\biogenius` is untouched. Its twenty tracked modifications and five named untracked source/scripts/tests have a local backup in the planning folder; `_tmp/` remains in the original checkout and is deliberately excluded from publishing.
- Existing uncommitted NGS changes have NOT been merged into this PR. Integration must compare them to the newer base and preserve both behaviors; no reset/clean is permitted.
- Source evidence stays local. This PR contains reviewed planning summaries, not account responses, credentials, fonts, raw logs or private source dumps.

## Three parallel tracks

1. Agent runtime: durable runs/events, approved plan revisions, a real worker boundary and truthful streaming.
2. Platform administration: authenticated backend and real management views, scoped permissions, configuration and entitlement contracts.
3. Reference/HPC resources: ten resource families, versioned manifests, preflight/compatibility and read-only backend mapping.

The main agent owns shared schema, integration, workbench entry points, validation, commits and PR state. Workers own separate paths and do not overwrite each other.

## Validation record

No implementation checks have run at PR creation. Subsequent entries must include exact command, exit result and the scope actually covered. Live scientific/HPC/GPU execution and resource availability cannot be inferred from unit tests.

### 2026-10-21 — first implementation push (7 commits)

Shipped the initial cross-track implementation and its tests. Status: P0 preservation done, P1/P2/P4/P6/P11 contracts in place but not yet A-validated.

Covered tracks:
- Agent runtime (P1/P2): durable `AgentRun`/`AgentRunEvent`/`AgentPlanRevision`/`AgentArtifact`; ordered-event store; agent-runs API (create/list, events, idempotent plan approval, cancel); isolated A1 RPC worker (`services/biomni-worker/`) with pinned upstream commit, sandbox admission checks and idempotent SQLite outcomes; `BIOGENIUS_A1_ENABLED` defaults off and approved runs fail closed without a worker.
- Platform administration (P11): organization RBAC + entitlement models; timezone allowance windows; atomic reservation/close; ops biomni backend (`overview/activity/catalog/config/organizations`) + admin shell.
- Reference/HPC (P4/P6): reference registry with real-hash verification and logical read-only mounts; nextflow preflight (allowlist hashing, portable-config separation, fifteen reserved keys); signature-bound `biomni_invoke.py`; AST tool inventory (224 tools).
- Agent loop (P2): `MAX_TOOL_ROUNDS` 3→12; progress/abort threading; budget exhaustion reports incomplete instead of fabricating success.

Validation run (local, Windows, NODE_ENV=test):
- `npx tsc --noEmit` → exit 0.
- `tests/agent-runtime.test.ts` → 3/3 pass.
- `tests/biomni-admin.test.ts` → 5/5; `tests/biomni-admin-entitlements.test.ts` → 4/4; `tests/organization-usage.test.ts` → 6/6.
- `tests/reference-registry.test.ts` → 6/6; `tests/reference-nextflow.test.ts` → 5/5; `tests/reference-biomni-invoke.test.py` → 6/6.
- `tests/test_biomni_migration.py` → 4/4 assertions pass; teardown hits Windows `WinError 32` on temp SQLite (environment only).
- Four guard tests (geo-public, production-gates, sqlite-additive, formal-use): the `AnalysisPlan.species` additive-SQL byte-identity assertion failed locally because `core.autocrlf=true` checked the SQL file out as CRLF. Fixed by pinning `eol=lf` in `.gitattributes` (three commits); the identical-SQL assertion now passes. The remaining three `sqlite-additive` subtests require the `sqlite3` CLI, which is absent on this Windows box (CI Linux has it).

CI (GitHub Actions) on the PR branch: `agent-guards` (tsc + four guard tests), `catalog-drift`, `public-brand`, `sku-matrix`, `settle-and-figures` — all pass.

Not done (still planned): A01–A17 acceptance, real scientific replay (airway), live HPC/GPU execution, reference-resource local availability, and T29 migration. `data/biomni-tools/inventory.json` reports `sourceVersionHashesMatch: false` — the inventory's upstream source does not hash-match `UPSTREAM.lock.json`; reconcile in T01 before using it as the tool-coverage denominator.

## Remaining acceptance

All A01–A17 remain unproven at creation. Track partial results without changing the frozen definition of done. Production migration is T29 and depends on backend/resource acceptance T38.
