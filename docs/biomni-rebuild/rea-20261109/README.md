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

## Verification

- `npx tsc --noEmit`
- `npx next build --webpack` (BUILD_ID recorded by the Lead build)
- Manual route: /workbench/t/captured-airway-20261109 renders the captured
  transcript, approved plan, final summary, 7 done TODOs and the 40/2/PDF result
  groups with no network fetch to the live agent APIs.
