# Captured real Biomni session -> BioAgent replay (2026-11-09)

Route: **/workbench/t/captured-airway-20261109**

This is a read-only replay of a real, completed Biomni Lab session captured on
2026-11-09. It renders the captured user prompt, plan-approval card, approved
plan, final analysis summary, the 7-step TODO dock, the grouped results dock and
the captured follow-up/capability-footer rows through the existing BioAgent task
shell. No live `/api/chat`, `/api/projects` or `/api/jobs` call is made for this
route.

## Provenance (authoritative capture, not committed)

- Capture root: `D:/Bioserver/_rea_web/artifacts/20261109/biomni-session/`
- Source URL: https://biomni.phylo.bio/projects/proj_139eebb7b5/tasks/sess_ab5f005e2a8d
- Project / session: `proj_139eebb7b5` / `sess_ab5f005e2a8d`
- Skill: `bulk-rnaseq-counts-to-de-deseq2`
- Captured runtime: 404.19 s -> `6m 44s`
- Capture timestamp: 2026-11-09T09:27+08:00

| Artifact | Bytes | SHA-256 |
| --- | ---: | --- |
| analysis-complete-20261109.json | 9924 | 48464fe014f30ad59f4fee1c0ff837659a777ab1f53125e903a8fbb19f171c64 |
| analysis-complete-20261109.png | 127462 | 0cfdc0feb40a31d98ff5296f687229080c77c7fa471613c4ae02390072317e4b |
| session-summary.json | 4585 | 0335596cfa5406eab44790c9e2590fe2bb771cab6e549a610b4aeb8df5537a0f |
| plan-approved-20261109.json | 6667 | dc922a43c99ae3720c990a55f742e07f148b8cb7d13124de962803c768f955ce |
| plan-approved-20261109.png | 121423 | 96260b505606c34af1671cd5f9675441229944d767970f50e724d29cbcdbd56c |
| app-query-manifest.json (hashes only; licensed data excluded) | 3163 | d2fee8e6013136c4a06deeb49d34065c493d65389cf7333f3974f10ef296b7e9 |
| api-requests.json | 73699 | 8189b754d77c9aa41414a03ad180c1bcac296ad92ffbe0ffb86b643c9d533126 |
| network.jsonl | 75275433 | bd1ea6cca94173b202204800da4377d8668fee7496e8154d117772afc2022d1a |

Transcript/plan/todo/result metadata were taken from the captured messages API
(`GET /v2/agent/sess_ab5f005e2a8d/messages?limit=200`) and results APIs
(`GET /v2/files/sessions/sess_ab5f005e2a8d/results/tree`,
`GET /v2/files/results?session_id=sess_ab5f005e2a8d`). The visible completion
state and action/follow-up rows were cross-checked against
`analysis-complete-20261109.json` (DOM text) and its screenshot.

## Committed fixture

- `src/lib/biomni/captured-sessions/airway-20261109.ts` - the replay data:
  - 5 visible transcript messages (user prompt + attachments, pre-plan assistant,
    assistant plan-approval card, user approval, final assistant answer).
  - Plan card body: full captured plan markdown (4199 chars), status `Approved`,
    7 done steps.
  - Final answer cards: traces (7 s thought), `2 sources`, 4 captured follow-up
    questions, capability footer.
  - `todo`: the captured 7 plan steps, all `done`.
  - `results.files`: 43 real captured rows (40 `airway_rnaseq`, 2
    `execution_trace`, 1 root `report_airway_rnaseq.pdf`) with captured names,
    MIME types, sizes and timestamps.
  - `thinking` + `a1Events` on the pre-plan (37 events: 14 tool_call, 14
    tool_result, 9 thinking, 1 plan) and final (130 events: 50 tool_call, 50
    tool_result, 28 thinking, 1 plan_approved, 1 citation_sources) turns, so the
    same generic trace renderer as normal conversations can expand real steps.
- `src/lib/biomni/captured-sessions/sidebar.ts` - captured sidebar fixture
  (7 tasks, 1 awaiting input, 2 user uploads) mounted through `BioAgentShell`
  `capturedTasks/capturedFiles/capturedProjectName/capturedFlatTasks`.
- `src/lib/biomni/captured-sessions/index.ts` - `getCapturedSession(id)` registry.
- `src/app/workbench/t/[id]/page.tsx` - resolves the captured id and passes
  `capturedSession` to `ChatView`; live ids keep the unchanged backend path.

## Data-handling constraints honoured

- **Licensed app-query data is not committed.** The target-atlas / mjff
  `app-query/*.json` responses (~10 MB) stay in the capture directory; only the
  manifest hashes are referenced here.
- **No fake bytes.** Every result row is metadata-only
  (`available: false`, `relPath` under `captured-session/...`). The UI must not
  issue a download/preview for these rows; the 16-page PDF and the CSV/RDS/PNG
  deliverables were captured on the Biomni machine and are not present in
  BioAgent storage.
- The transcript text is the real captured text (including `[@2]` /
  `[@2, @3]` citation markers); it is not paraphrased or invented.

## Known capture limitation

The UI task brief mentioned 5 follow-up questions; the authoritative capture
(`follow_up_questions` in the final message and the completion DOM) contains
**4**. The fixture ships the 4 real captured questions rather than inventing a
fifth.

## Build and verification (2026-11-09, final)

Branch `feat/biomni-a1-strict-20261105`, worktree `E:/BioGenius-a1-strict-20261105`.

| Step | Result |
| --- | --- |
| `npx tsc --noEmit` (no guard) | exit 0, no errors |
| `npx next build --webpack` (no `ignoreBuildErrors`) | exit 0 |
| **BUILD_ID** | **`gAh1syBwQ0UZcH6xw6OIF`** |
| Local routes (production `next start`, 1680x1050) | captured route + both seeded normal conversations render, 0 console errors |

Commits on the branch:

- `bed447f6` feat(captured): replay real 2026-11-09 Biomni airway session (fixture, registry, route, docs)
- `d91577b4` fix(ts): clear pre-existing typecheck blockers (BigInt, setEnabled, GitHub icon)
- `afdf1d4e` feat(task5): render captured Biomni analysis session 1:1 (ui-diff)
- `4872529f` feat(captured): real trace events and captured sidebar for replay route
- `5df657e9` feat(task9): generic Biomni thought/tool/plan trace renderer (ui-diff)
- `66ca6db8` merge: persist normalized conversation trace (task-8 `7d2cf75d`)
- `ddbbc734` fix(task9): single plan card and legacy-row trace fallback (ui-diff)

See [PARITY-VERIFICATION.md](./PARITY-VERIFICATION.md) for the task-10
captured-vs-normal parity run (37/130 captured traces, 130-step normal traces,
single approved plan card, sidebar, results, gaps).

Evidence (committed next to this file in `evidence/`):

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| captured-top-1680.png | 163136 | 4e09827614c6fc2c48540e2c89de57a198674d674c4e940fb03f9390122cf727 |
| captured-traces-1680.png | 153546 | 500a81d3448da4ded83bc488aedaf9868833d9b66c6158463041cb67c1f787fc |
| normal_traceevents-top-1680.png | 177411 | f8634023e3251735e49abb4a847e5ed100b86778d4991907d0dd8788b0f05270 |
| normal_traceevents-traces-1680.png | 176092 | 259de0b494cfb37bcbe9594d26ce08580243be05a80ebd9ca25c02716dd42eb7 |
| normal_legacy-top-1680.png | 177807 | a3b5d9e80fd1f330c00bd34cf60db37398bfcfbefeaf3c957f6dd82fe2a12127 |
| normal_legacy-traces-1680.png | 175992 | 4f0754a4660c534d8027181a4a58ef63abba87a7ce622e214129707cc233180d |
| task10-parity-metrics.json | 3853 | 218f530d5e19fdd76f406d33ea668b63473274169562f1dcf81b982ab2ecd5fc |
| ui-diff-captured-plan-card.png | 161613 | 3d6f5dc0b2d668362c42c0e0f2b199305525483015caaffd69bb601eb3825feb |
| ui-diff-captured-preplan-traces.png | 145767 | f6a7eca1c858a9362c3bea20c363722ce6362fbf8f28580aadf7d9dc48790e03 |
| ui-diff-captured-final-traces.png | 142455 | de0c908c586b8416e0060fc32097d0d1819d0b5bad764ad3687ffe67d86006b4 |
| ui-diff-normal-traceevents.png | 145002 | 802fafe1398ed5e5c2913c8153ef0e623b47190877e561c74f0eff77b98f3c61 |
| ui-diff-normal-legacy.png | 144864 | 001a8e79f20c951f579260c5fc1557e0a9f02c73919755ea67ff7309e664fcbd |

Residual visual notes: the existing per-message action row also renders under
intermediate assistant messages (capture shows it only under the final answer);
the captured user prompt keeps its own "Show traces" toggle which expands to
"no persisted trace steps" (the turn's real 37-step trace lives on the assistant
pre-plan message). Both are cosmetic and tracked in PARITY-VERIFICATION.md.
