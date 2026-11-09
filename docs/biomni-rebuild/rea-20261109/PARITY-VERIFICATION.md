# task-10: conversation-flow parity verification (captured vs normal)

Verified on the final clean build after task-8 backend + task-9 UI merged.

| Item | Value |
| --- | --- |
| Branch / worktree | `feat/biomni-a1-strict-20261105` @ `E:/BioGenius-a1-strict-20261105` |
| HEAD | **`ddbbc734`** (task-9 fix) |
| Backend merge | **`66ca6db8`** = `5df657e9` + task-8 `7d2cf75d` (no conflicts; merge-tree clean) |
| `npx tsc --noEmit` (no guard) | exit 0 |
| `npx next build --webpack` (no guard) | exit 0 |
| **BUILD_ID** | **`gAh1syBwQ0UZcH6xw6OIF`** |
| Local prod server | `next start` on 127.0.0.1:43128 against the seeded local fixture DB |
| Seed (not committed) | user `u-ui-diff` / 13900009999 (fixture DB `E:/ResDomain/_tmp/ui_diff_20261105/fixture.db`) |

## Routes exercised

| Route | What it proves |
| --- | --- |
| `/workbench/t/captured-airway-20261109` | Captured replay renders the real 2026-11-09 session through the generic renderer |
| `/workbench/t/normal-traceevents-demo` | Normal conversation whose persisted payload has `traceEvents` (task-8 path) |
| `/workbench/t/normal-trace-demo` | Normal legacy conversation with only `a1Events`+`thinking` (pre-task-8 row fallback) |

Both normal routes have **no `capturedSession` prop** and render from
`GET /api/chat?conversationId=` (real auth headers) — they are not fixture routes.

## Results (DOM + backend API)

### (a) Captured route: thought / tool / plan / answer flow

- Plan-approval cards: **1** (`data-plan-approval="approved"`), captured 4199-char plan body, 7 done steps — the duplicate plan card reported during task-9 evidence capture is fixed (`ddbbc734`).
- Trace timelines: **2** with `data-trace-count` = **37** (pre-plan) and **130** (final answer); total expanded text 14.9 KB / 57.6 KB.
- Pre-plan 37 = 14 tool_call + 14 tool_result + 9 thinking + 1 plan.
- Final 130 = 50 tool_call + 50 tool_result + 28 thinking + 1 plan_approved + 1 citation_sources.
- Tool names visible: SendUserMessage, EnterPlanMode, Read, Bash, Write, ExitPlanMode, TodoWrite, Edit, NotebookEdit, Skill, LiteratureSearch.
- 2 sources, 4 captured follow-ups, capability footer, final "823 significant genes" answer.
- Sidebar: 7 captured tasks (active `Bulk RNA-seq Analysis Plan`, 6 others), awaiting-input count 1, User uploads `airway_metadata.csv` + `airway_rawcounts.csv`.
- Results dock: `airway_rnaseq` 40, `execution_trace` 2, root `report_airway_rnaseq.pdf`; metadata-only (`available:false`), no broken preview/download.
- Console errors: **0**.
- Backend note: the route is replay-only; `GET /api/chat` is not used for this id.

### (b) Normal conversations: same structure, persisted traces

| Route | API payload | Rendered trace |
| --- | --- | --- |
| normal-traceevents-demo | `/api/chat` HTTP 200, assistant `traceEvents` = **130** (`a1Events` 130) | **1 timeline, 130 steps** (thinking/tool/tool_result/plan_approved/sources), 0 console errors |
| normal-trace-demo (legacy row) | assistant `traceEvents` = 0, `a1Events` = **130** | **1 timeline, 130 steps** via the a1Events+thinking fallback, 0 console errors |

Both normal routes show the same timeline rows/plan-approved/sources anatomy and
no "no persisted trace steps" placeholder.

### (c) No fixture-only hacks / no invented steps

- The captured fixture exposes the same generic fields the backend returns
  (`thinking`, `a1Events`; renderer normalizes both via `normalizeTraceMessage`).
- The captured fixture test asserts structural provenance: 5 real messages, 37/130
  events, unique tool-call ids, every tool_result id matches a real tool_call,
  14/14 and 50/50 call/result parity, plan card status/title/body/steps,
  43 result rows and 7 done TODOs.
- Legacy normal rows are rendered from persisted DB rows, not from the fixture
  registry (the registry only resolves `captured-airway-20261109`).
- Backend contract test `tests/conversation-trace.test.ts` (task-8) covers
  normalization/persistence; parity guard is
  `tests/captured-session-parity.test.ts` (new, 5/5 pass).

### (d) Results / preview / download intact

- Captured results grouping and metadata unchanged from task-4; result rows stay
  `available:false` with `captured-session/...` relPaths, so no fake bytes are
  offered. No preview-failure text appears in the DOM.
- Normal seeded conversations have no result files and render empty docks
  without errors (dock states are backend-driven, not fixture-driven).

## Evidence

Committed under `docs/biomni-rebuild/rea-20261109/evidence/`:

- `captured-top-1680.png`, `captured-traces-1680.png` (my capture, BUILD_ID gAh1syBw)
- `normal_traceevents-top-1680.png`, `normal_traceevents-traces-1680.png`
- `normal_legacy-top-1680.png`, `normal_legacy-traces-1680.png`
- `task10-parity-metrics.json` (machine metrics incl. plan-card count, timeline counts, API proof)
- `ui-diff-captured-plan-card.png`, `ui-diff-captured-preplan-traces.png`,
  `ui-diff-captured-final-traces.png`, `ui-diff-normal-traceevents.png`,
  `ui-diff-normal-legacy.png` (independent task-9 capture on the same BUILD_ID;
  originals in `E:/ResDomain/_tmp/ui_diff_20261105/task9_evidence/`)

## Remaining gaps (non-blocking)

1. **Captured user-prompt trace toggle is empty.** The captured user bubble keeps
   a "Show traces" toggle (as in the capture), but the turn's real 37-step trace
   is attached to the assistant pre-plan message. Expanding the user toggle shows
   "This turn has no persisted trace steps." Cosmetic attribution difference.
2. **Legacy rows are not backfilled server-side.** Pre-task-8 DB rows return
   `traceEvents: []` from `/api/chat`; the UI falls back to `a1Events`+`thinking`
   and renders the full 130 steps. Consider a one-time server backfill only if a
   non-UI consumer needs the normalized field.
3. **Normal-task evidence uses seeded conversations with real captured event
   payloads.** No live provider/model turn was executed in this local run; the
   positive proof is that the real backend API + persisted rows drive the same
   generic renderer (captured route + new traceEvents row + legacy row).
4. **Captured sidebar relative timestamps drift** (e.g. "5 小时前" vs the capture's
   "6m ago") because capture timestamps are frozen; all required rows/state/files
   are present.
5. **Intermediate-message action row** still renders under the pre-plan assistant
   message; the capture shows it only under the final answer (task-5 cosmetic).
