# Historical feature snapshot reconciliation — 2026-11-03

Baseline: main `616399ec`. Each row records the exact remote tip and the current main comparison. The snapshot branches were merged with tree-preserving merge commits after inspecting their unique commit and changed paths; this records their history while keeping the newer main tree. No feature code was overwritten. Main already contains later versions of the listed implementation areas. Functional port delta: none. The A1 v2, close-provenance and content-resolver tips are drafts/snapshots; their fail-closed gates remain represented by main and deployment evidence remains a release concern.

| Ref | Tip | Unique commits by `git cherry` | Main-side disposition |
|---|---|---:|---|
| `codex/a1-approved-content-resolver-20261102` | `d5dd659a4127d65334a6dcc4422fe5de2b734822` | 1 | #430 draft snapshot; its resolver/approval surfaces are part of the newer approved execution and ticket code in main. Retained current validators and tests; old evidence/log bundle is not copied over. |
| `codex/a1-close-provenance-draft-20261102` | `94138893b7bd2613626faca74a7a7e62aa4c13a3` | 1 | #438 explicitly labels release blocked. Main has subsequent funding-origin and guarded-cancellation integration. Retained main runtime and release guards. |
| `codex/a1-cost-boundary-tests-20261028` | `1f5e254e40fe90abec23e58fe1b2894697c242a0` | 1 | #345 model policy snapshot predates main's approval-time policy and cost boundary implementation. Retained current policy code/tests. |
| `codex/a1-v2-local-gate-20261102` | `c2e20139f87dca89fe3bb3778d0dfa000b72a3cd` | 1 | #437 draft guardian sender candidate predates the current authorized execution, sender and watchdog gates in main. Retained current hardening; no draft candidate substituted. |
| `codex/bioagent-dialogue-foundation-20261023` | `a547aaa4492f37471c041060ec3b9ff13f1bbb0c` | 4 total; 3 patch-equivalent | Main contains later dialogue/UI integration. The unique final HeroUI removal snapshot was not copied because its broad style removal predates main's current component styling. |
| `codex/biomni-batch2-integration-20261030` | `eae48a7051de8997d39c6a74019929716a1aaaa8` | 3 total; 2 patch-equivalent | Main contains later LLM output-limit and reasoning-effort validation. Retained later validators and tests. |
| `codex/clarification-provenance-contract-20261028` | `ebe31d59cc5c84db0c7162721b2cfc8c4589b4ee` | 1 | Main contains subsequent clarification completion fencing, recovery and provenance paths. Retained current implementation/tests. |
| `codex/llm-runtime-parameters-20261030` | `c476ff3e1dc54d11f99a50a38508fbb9e2c56f99` | 1 | Main contains later dialogue model snapshot and safe runtime parameter handling. Retained current implementation/tests. |

The branch tip diffs are large because the branch bases predate many unrelated main commits; they are not suitable as patch bundles. Unique patch IDs mean history alone cannot prove equivalence. Equivalence here is based on the current main implementations and regression suites for each affected area. These merge commits add no tree changes. No installation or deployment occurred.

## Validation

- `python -B -m unittest tests/test_organization_reservation_migration.py`: 8 passed while reconciling the organization reservation migration referenced by these older snapshots.
- No production behavior changed in this reconciliation branch, so no additional test suite was run. The root task is running current main's broader representative regression suites.
