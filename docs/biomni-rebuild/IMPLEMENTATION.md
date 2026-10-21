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

## Remaining acceptance

All A01–A17 remain unproven at creation. Track partial results without changing the frozen definition of done. Production migration is T29 and depends on backend/resource acceptance T38.
