# Strict A1 gap roadmap (2026-11-05)

> 2026-11-05 snapshot. The adapter later landed on main. `strictA1Transport()`
> gives the explicitly enabled kernel priority, then selects the TS loop when
> `BIOGENIUS_AGENT_PROTOCOL=biomni-a1`. The default is `off`
> (`src/lib/agent/biomni/a1-turn.ts`).
> `deploy/a1-kernel/` is an uninstalled draft; see that directory's README.
> “Current production: VERSION 36fe08bb” below is not current HEAD.

Current production at the time of this note: VERSION 36fe08bb, BUILD_ID YtCB0RENwS4rS1P1mh_5c,
flag biomni-a1. Chat path works end-to-end; the remaining gaps are structural.

## Critical path

| # | Gap | Owner branch / agent | Exit criteria |
|---|---|---|---|
| 1 | Upstream a1.py is not the execution kernel | feat/a1-kernel-20261105 / a1.py kernel agent | an actual A1 turn, scripted LLM, real sandbox execute, no plan |
| 2 | R is only Tianhe compute, not chat | feat/tianhe-r-chat-20261105 / R bridge agent | **bridge implemented** (yhbatch -> observation, behind A1_TIANHE_R, default off); per-job R state, not persistent |
| 3 | Offline tool parity | feat/offline-tools-20261105 | **13 tools mirrored** (40 tests, 28 upstream vectors), mounted at /upstream/offline_tools.py and verified inside the sandbox |
| 4 | Model cannot see tool catalog | feat/tool-catalog-20261105 | **catalog merged**: 22 modules, 82 functions, 3,458 chars; prompt 12.7k |
| 5 | Streaming edge cases | queued | abort, truncation, replay, no duplicate frames |
| 6 | Security review | queued | auth/body/session/prompt-injection findings and tests |
| 7 | UI visual regression | ui-visual agent | light/dark, 1440/390, no overflow |
| 8 | Main integration | main-integration2 agent | origin/main + strict + Tianhe R, tsc/tests |
| 9 | Full tool parity (264) | long-running | 16 full / 72 partial / 50 fail-closed / 126 missing today |

## Non-negotiable boundaries

- GPU, data lake, external network, external binaries stay fail-closed.
- Do not claim full Biomni parity: matrix is 16/72/50/126.
- GCP chat R stays fail-closed; R belongs on Tianhe compute.
- Tianhe R bridge is per-job (no persistent R namespace) and runs as the service
  account without bwrap; A1_TIANHE_R stays off for untrusted tenants.
- BioAgent UI tokens only; no new palette.

## Done / verified

- strict loop, SSE, compact persistence, retry replay
- Python and Bash persistent sandbox sessions
- 34 worker hardening tests on GCP
- 31 A1 e2e tests, 7 UI grouping tests, 20 capability/loop tests
- production 9x9 -> 81, 96 a1 events, 5 persisted, cards 0
