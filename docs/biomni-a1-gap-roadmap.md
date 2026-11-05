# Strict A1 gap roadmap (2026-11-05)

Current production: VERSION 36fe08bb, BUILD_ID YtCB0RENwS4rS1P1mh_5c,
flag biomni-a1. Chat path works end-to-end; the remaining gaps are structural.

## Critical path

| # | Gap | Owner branch / agent | Exit criteria |
|---|---|---|---|
| 1 | Upstream a1.py is not the execution kernel | feat/a1-kernel-20261105 / a1.py kernel agent | an actual A1 turn, scripted LLM, real sandbox execute, no plan |
| 2 | R is only Tianhe compute, not chat | feat/tianhe-r-chat-20261105 / R bridge agent | R code -> yhbatch -> observation, behind A1_TIANHE_R |
| 3 | Offline tool parity | feat/offline-tools-20261105 | 10-20 pure Biomni tools with upstream tests |
| 4 | Model cannot see tool catalog | feat/tool-catalog-20261105 | compact catalog in system prompt, fail-closed preserved |
| 5 | Streaming edge cases | queued | abort, truncation, replay, no duplicate frames |
| 6 | Security review | queued | auth/body/session/prompt-injection findings and tests |
| 7 | UI visual regression | ui-visual agent | light/dark, 1440/390, no overflow |
| 8 | Main integration | main-integration2 agent | origin/main + strict + Tianhe R, tsc/tests |
| 9 | Full tool parity (264) | long-running | 16 full / 72 partial / 50 fail-closed / 126 missing today |

## Non-negotiable boundaries

- GPU, data lake, external network, external binaries stay fail-closed.
- Do not claim full Biomni parity: matrix is 16/72/50/126.
- GCP chat R stays fail-closed; R belongs on Tianhe compute.
- BioAgent UI tokens only; no new palette.

## Done / verified

- strict loop, SSE, compact persistence, retry replay
- Python and Bash persistent sandbox sessions
- 34 worker hardening tests on GCP
- 31 A1 e2e tests, 7 UI grouping tests, 20 capability/loop tests
- production 9x9 -> 81, 96 a1 events, 5 persisted, cards 0
