# Approval-time execution-policy snapshot (candidate protocol)

This isolated helper freezes server-controlled configuration into an existing approval event. It does not change the approval route, schema, grant store, resolver, ticket signer or Python runtime, and performs no production writes itself. No configuration or policy string establishes runtime readiness.

## API and transaction integration

`freezeExecutionPolicySnapshot(tx, input, verifyModel)` accepts the existing `GrantSql` adapter; authoritative `runId, revisionId, revision, userId, projectId, inputHash`; and the exact reviewed `planJson, budgetJson` strings. Pass the unchanged existing `verifyA1ModelPolicy` as `verifyModel`.

Call it in the **same approval transaction**, after marking the revision approved and run approving and after `freezeA1ModelPolicy`. The helper rereads the revision and run, checks original plan/budget strings byte-for-byte at the JavaScript string level, approval owner/current revision/input hash/cancellation state, and reads/verifies the newly frozen model row. It then reads exactly one PlatformConfig row with namespace `a1-execution`, key `docker-policy`. Missing, duplicate, malformed or excessive configuration throws, so the caller must allow the whole approval transaction to roll back and must not fund that run.

Persist the returned `FrozenExecutionPolicySnapshot` as `approval_evidence.executionPolicy` inside that transaction. The helper neither creates the event nor opens a nested transaction. The caller must retain the existing AgentRun approval serialization and unique event sequence behavior. No automatic schema migration is needed.

`readFrozenExecutionPolicySnapshot(tx, authority)` implements the resolver's `readSnapshot` dependency. It rereads approval/model identity, requires exactly one matching-revision `approval_evidence`, checks event user/input hash, and validates the full stored snapshot against its original config and current sealed revision bytes. Missing snapshots, ambiguous events or changed fields throw. It never reads current PlatformConfig or dispatch environment as fallback; legitimate later config rotation/deletion does not rewrite a previous approval. Model semantic validation remains the resolver's existing verifier responsibility on read.

## Candidate configuration

The exact fields are `schema: 1`, `executorSelector: "a1-broker-docker-v1"`, `policyVersion: "a1-docker-policy-candidate-v1"`, `outputPolicyVersion: "a1-output-policy-candidate-v1"`, a fully pinned `image` ending in `@sha256:<64 lowercase hex>`, and `resources`. Unknown fields, unsupported versions, unpinned images, or nonpositive/unsafe configuration versions reject. These are new candidate version contracts; the worker must explicitly implement and recognize them before execution is connected.

`resources` contains exactly the ten Python `ResourceEnvelope` fields: `total_memory_mib`, `controller_memory_mib`, `payload_memory_mib`, `total_cpu_millis`, `controller_cpu_millis`, `payload_cpu_millis`, `cumulative_cpu_millis`, `pids`, `scratch_mib`, `wall_seconds`. Bounds match the reviewed candidate `a1_docker_policy.py`: memory maximum 131072 MiB (total minimum 64, controller 16, payload 32), CPU rate 1–256000 millicores, cumulative CPU 1–604800000 ms, PID count 1–4096, scratch 1–131072 MiB and wall time 1–604800 seconds. Controller plus payload memory/CPU may not exceed their totals, and scratch may not exceed payload memory.

Total memory cannot exceed approved plan memory or budget memory; total CPU rate cannot exceed `plan.cpus * 1000`; cumulative CPU cannot exceed either `budget.cpuSeconds * 1000` or `plan.cpus * plan.timeSec * 1000`; wall time cannot exceed the plan time. All inputs are safe integers; CPU arithmetic uses BigInt to avoid multiplication overflow. The plan itself must fit the approved budget. This module validates declared capacities, not actual cgroup accounting or enforcement.

The candidate output contract accepts at most 16 names, ASCII aliases up to 128 characters, no `..`, no Windows device basenames, no case-insensitive duplicates, and lowercase csv/tsv/json/txt/png/pdf suffixes. Its frozen envelope includes maximum per-file bytes 16777216 and total bytes 33554432. Actual collected output size enforcement is still runtime work; an approved name alone cannot demonstrate artifact compliance. Broader TypeScript naming contracts remain unchanged.

## Exact approved bytes

The snapshot retains the original strings as `approvedPlanJson` and `approvedBudgetJson`, with SHA-256 of their original UTF-8 encoding as `planBytesSha256` and `budgetBytesSha256`. They are deliberately not named canonical JSON. Unicode, whitespace, floating-point exponent spelling, escape spelling and key order are not rewritten. Existing stable semantic `planDigest` and `budgetDigest` remain compatible with the resolver.

The serialized `executionPolicyJson` envelope binds configuration namespace/key/version/raw config hash, parsed candidate policy, fixed output limits, and both original plan/budget byte hashes. Its stable `executionPolicyDigest` is therefore part of ApprovedContent's binding to the exact plan/budget bytes. Python must verify and consume those exact approved UTF-8 strings; it must not parse and reserialize them to compute authorization hashes. The stored snapshot is fully reconstructed and compared on read, including raw config JSON/hash and both raw plan/budget strings.

## Readiness and validation limits

The inspected candidate Python policy file SHA-256 was `103e823df226cad1101340754766679e4552ebb17d0c953e188ce39081b974e9`. It provides policy primitives, not a registered production Docker backend. A production A1 payload image, image allowlist/build provenance, worker version negotiation, controller isolation, cumulative CPU/wall/storage enforcement, process recovery and cleanup proof remain separate required gates. Synthetic test images are not production approval artifacts and must not be configured as such. This helper does not enable any missing capability.

Tests use disposable owned SQLite databases and clearly synthetic approval/config/image fixtures, with the pinned baseline model verifier fixture. Tests cover exact Unicode/floating JSON bytes, transaction rollback on missing config, reviewed revision drift, model identity/hash drift, config rotation, missing/duplicate/tampered events, schema/version/integer/resource caps, and output boundaries. No production database, paid compute or Tianhe workload is used. Production wiring must use the real model verifier, not test fixtures.
