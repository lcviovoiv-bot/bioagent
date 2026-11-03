# Remaining integration blockers and resolutions — 2026-11-03

Baseline main: 616399ec. Original branch inventory remains branches.json. Machine-readable normal merge trials, exact patch candidates and historical patch dispositions accompany this document.

## PR 211 — obsolete organization implementation and planning snapshots
18 merge conflicts included reservation readiness, billing transactions, migration allowlists, tests and planning snapshots. Main already contains the feature with stronger exact-trigger readiness checks, runtime FundingEpoch hooks and notification migration protections. The older test setup would discard canonical notification isolation. The resolved history retains current main implementations and tests; no downgrade is applied. Organization reservation migration suite: 8 passed.

## PR 408 — reconciliation versus immutable payment snapshots
Migration recognizes the canonical predecessor V2 trigger set and rejects unknown or mixed definitions. Main immutable snapshot/recipient DDL remains authoritative. Reconciliation inventory exports are retained alongside owned query/close handling; provider query results never replace authoritative order identity. Independent review found an additional blocker: provider close could execute before live writer cutover even though credits were already fenced. Runtime and route now check livePaymentCutoverReady before owner resolution, database access or provider work. With only the reconciliation feature flag enabled, query and close remain unavailable until independently reviewed live cutover. Regression tests assert zero database, provider and credit accesses. Payment migration, adapters, stores, routes, reconciliation and harness tests: 55 passed. This code integration does not enable live payments, refunds or production migrations.

## PR 448 — execution blocks are not tool invocations
One run_with_timeout block can invoke a tool four times while the hook reports one. The host observation does not justify a global tool-budget capability or deployed full process/resource isolation. Historical evidence is retained with a correction; both legacy capability flags remain False. This is an explicit rejection of the unsupported flag changes, not a claim that the legacy executor's hard gates are now implemented. Execution-limit suite: 20 passed, 2 Linux-only tests skipped on Windows.

## Historical branches
Normal three-way merge trials committed only when the resulting tree was identical to current HEAD, otherwise the trial was aborted for review. Additional old feature branches are reconciled against main's later implementations with per-branch source evidence. Historical patch-equivalent heads were checked for unique merge commits (the two such merges have empty remerge diffs). Their patches have already appeared in main: preserve later main revisions and intentional reversions rather than resurrect old variants. Historical ancestry merges are recorded explicitly in historical-patch-resolutions.json, and assert unchanged tree before/after each merge. They do not claim every old experiment is suitable for deployment.

Historical main-review, wave5 and REA document conflicts retain later V4 planning and REA rounds 52–56, avoiding stale task dispatch and completed investigations being restored as pending.

Clarification recovery cleanup and contract integrated; clarification result-binding and recovery tests: 29 passed. TypeScript noEmit passed with installed local dependencies only. diff --check passed. No downloads, package installs, production configuration changes or deployments were performed.

## Concurrent PR 453
PlatformConfig dry-run validator and a1-execution super-admin namespace support integrated. Model-policy DB test: 1 passed; configuration authorization: 6 passed. Example validates, invalid JSON shape rejects. Example rates/expiry are explicitly illustrative; no production policy was seeded. Final snapshot contains 88 live remote tips, all integrated.
