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

Not done (still planned): A01–A17 acceptance, real scientific replay (airway), live HPC/GPU execution, reference-resource local availability, and T29 migration. The earlier tool-inventory source-hash concern is resolved — T01 (below) corrected `sourceVersionHashesMatch` to `true`, so the inventory may now serve as the tool-coverage denominator.

### 2026-10-21 — T01 source lock correction

Resolved the two defects that blocked using the tool inventory as the coverage denominator:

- **Wrong pinned commit.** `UPSTREAM.lock.json` `gitlinkCommit` and `rpc_server.py` `PINNED_UPSTREAM_COMMIT` were `523e4d2c…`, which is this repo's own PR #164 first commit — not a Biomni commit. Verified against GitHub: the real Biomni default-branch HEAD is `400c1f366b96a35ca253e13c9b06c5076af41d65` (2026-01-15, PR #259, 20 commits ahead of the `v0.0.8` tag). Corrected both values and documented that `upstream/biomni` is a checked-in plain directory (not a submodule), so the commit is provenance only and the content hash is authoritative.
- **EOL-sensitive content hash.** `biomni-tool-inventory.py` hashed raw bytes; Windows `core.autocrlf=true` checked `upstream/biomni` out as CRLF while the evidence archive is LF, so the two identical trees produced different hashes. Diffed all files: 49 EOL-only differences, zero substantive. Normalized line endings in `_source_hash` (domain bumped v1→v2) and pinned `upstream/biomni/**` to LF.

Result: `sourceVersionHashesMatch: true`; both trees hash to `7d860b03fa7324193aeecd1441f660c10b167a706155ba0af50a8620413c4ca8`. Tool counts are stable: 229 public module functions, 28 class methods, 224 unique schemas (223 matched to an implementation, 1 schema-only, 6 function-only, 0 parse failures).

T01's source-hash correction is complete (see above). Still open for full coverage — tracked under T10 — are the per-tool registered/discoverable/runnable/validated/blocked matrix and per-item evidence + license binding; the inventory today yields static AST presence only (`static_function_present_not_executed` and `schema_only_unverified`), not execution proof.

## Remaining acceptance

All A01–A17 remain unproven at creation. Track partial results without changing the frozen definition of done. Production migration is T29 and depends on backend/resource acceptance T38.

### 2026-10-21 — PR168 review corrections

Reviewed the A1/ledger integration in three parallel scopes. Replaced stale-worker writes with transactional lease fencing, including events, invocations, artifacts and terminal state. Cancellation now uses CAS, preserves active leases, and cannot settle a still-running execution via the legacy Job entry. Expired execution/cancellation leases are quarantined as `execution_unknown`, never automatically replayed or refunded. Abandoned funding is `funding_unknown`; remote freeze uncertainty retains the reservation. Explicit insufficient-funds rejection is distinguished from unknown funding.

Added durable terminal billing reconciliation with `billingSettledAt`; failed reconciliation rotates the retry order. The explicit additive migration upgrades earlier runtime tables without changing existing rows. The worker uses the original Job/TaskBill authority and wall-time estimates; exact CPU/token accounting remains unimplemented.

Corrected the actual upstream constructor call to `A1(..., expected_data_lake_files=[])`. The pinned source does not accept `load_datalake`. Removed source-tree PYTHONPATH startup hooks and bounded child logs. RPC stale-running records no longer re-execute; cancellation acknowledges intent before confirmed exit. An exact tool-call counter is still unavailable for A1's arbitrary Python REPL, so A1 execution currently fails closed before child startup. Real A1 execution and per-project OS isolation remain unvalidated; dependencies were not installed.

Local validation: 40 Node tests across runtime, billing, lease, HTTP 502/504 outcomes, organization, admin and reference contracts passed; TypeScript check passed; 7 RPC tests passed in a separate temporary service copy; 5 additive migration tests passed. These tests do not establish scientific parity or live HPC acceptance. No production changes or merges were performed.

Existing PR165/166/167 were discovered and reviewed as separate implementation tracks; do not recreate their deliverables. PR165's static runnable/validated claims and PR167's unconnected helper/plan-budget binding require correction before integration.

### 2026-10-21 — Latest PR review and durable recovery

PR165 corrected static coverage claims: native callable entries are not execution proof, routed entries only draft plans, and test references are not validation. Nine local tests passed. PR166 now checks the actual categorical design matrix, constant factors, independent biological replication, finite thresholds and explicit warning acknowledgement; 28 local tests passed. PR167 binds plan identity, revision, inputs and budget, rejects malformed values, and sorts Unicode identifiers independently of locale; 13 local tests passed. Their updated commits were pushed and existing GitHub checks passed. The scientific and approval helpers still require actual submit-path integration.

PR168 adds authenticated persistent remote status lookup, digest-bound recovery with terminal CAS, bounded/fair scanning, and durable remote end-time billing that excludes recovery delay. Uncertain outcomes and legacy cancellation rows retain freezes; interrupted approvals are refunded only when the persisted bill identifies the original authority. The Python service still refuses real A1 execution until exact tool-call accounting and process-tree termination proof exist; per-project OS isolation is not established by a working directory. Child-side source-lock recheck requires immutable deployment paths. Binary upstream files are excluded from text EOL normalization.

Validation after these changes: 50 local Node tests passed, including eight remote recovery tests and nine real-ledger bridge tests; TypeScript passed; 11 Python RPC tests passed in a fresh temporary service copy. Added the runtime/admin/reference suite plus RPC and additive migration tests to `agent-guards` so future CI exercises these paths instead of only older guards.

PR169 (81d5d79) remains metadata access, not file download: list/single routes return JSON, manifest validation is not wired to content verification, project consistency is not checked and serialized responses expose storage URI. PR170 and the newer PR171–176 are being independently reviewed; do not count standalone contracts as completed end-to-end capabilities. Other agents own those implementation worktrees; no edits were made there during this review.

### 2026-11-04 — Biomni-parity plan start (task-card gate removed)

The conversation now submits its own plan. `runZhisheng({ autoStart })` collects the turn's plan cards, and each drafted plan goes through `startChatPlan` → `lockChatPlan` → the existing `confirmA1ChatPlan` (create AgentRun → approve revision → pre-freeze → queued). The chat routes pass `autoStart: BIOGENIUS_CHAT_AUTO_START !== "0"`; direct engine callers without an HTTP request keep the old no-freeze behaviour, which is also the rollback switch.

Spoken control was completed: 「锁定」 alone is now recognised (it previously fell through to the model, which falsely claimed a locked plan), and 「批准/开始/执行/下一步」 performs the real submit instead of pointing at a task card that may not exist.

Scope and limits:
- Only `params.execution === "a1"` plans can start from chat; legacy plans return a re-draft message. More than one plan card in a turn starts only the newest.
- Failure is reported, not hidden: insufficient credits (402), unconfigured A1 worker (503), scientific-review warnings and changed inputs keep the plan locked and say what to fix. The wallet is untouched on those paths.
- Validation: `tests/plan-nl-confirm.test.ts` 11/11, `tests/plan-catalog-fastq.test.ts` + `tests/retrieve-revise.test.ts` 18/18, `tests/chat-clarification-api.test.ts` + `tests/chat-clarification-dynamic-boundary.test.ts` 26/26; `tsc --noEmit` exit 0. No live A1/HPC execution was performed; the unconfigured-executor path is what the tests exercise.

Known stale tests unrelated to this change: `tests/agent-eval.test.ts` imports the removed `src/lib/agent/decide`, and `tests/literature-pdf.test.ts` imports a non-existent `runBioAgentTool`. Both fail before any assertion.

### 2026-11-04 — run log inside the conversation (A+B)

Biomni can render execution output as dialogue because the agent loop and the REPL share one process. BioAgent keeps the worker boundary, so the same `AgentRunEvent` rows are now projected into the transcript twice:

- **Live (A)**: `ChatPane` mounts a `RunEventFeed` for the newest run card, reusing `useRunEvents` against `/api/agent-runs/:id/events`. Each event appends one `run_event` line (`#seq 摘要`); ids are `runev_<runId>_<seq>` so reconnects and replays dedupe. A terminal event also updates the run card's status.
- **Replay (B)**: `GET /api/chat` calls `projectConversationRunEvents` for runs referenced by a `run` card in that thread and merges them with `mergeRunEvents` right after the turn that started them. Nothing is written to `Message`, so model history and clarification lifecycles are untouched; `loadConversationHistory` now filters to `user/assistant` defensively. Projection is scoped to the owning user *and* the conversation, and bounded to 200 events per run.

Limits:
- The A1 worker currently emits lifecycle events only (`plan_review`, `queued`, `completed`, `failed`, `resource_decision_v2`, `billing_close_pending`, …). Per-tool-call events would render automatically once the worker reports them; until then the conversation shows run stages, not each code step.
- Runs started from the task card have no chat anchor and keep their log in the research pane.
- Validation: `tests/run-event-projection.test.ts` 5/5 (formatting, ordering/dedupe, GET projection without persistence, cross-account isolation), `tests/chat-isolation.test.ts` + `tests/chat-clarification-api.test.ts` 17/17; `tsc --noEmit` exit 0.
