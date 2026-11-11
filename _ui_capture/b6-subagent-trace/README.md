# B6-1 · subagent nested trace

Evidence for the task-page trace panel, 2026-11-10.

- Component: `src/components/workbench/biomni/trace-timeline.tsx`
- Flag: `SHOW_SUBAGENT_TRACE` (runtime capability `subagentTrace`, default off)
- Viewport: 900 × 980 CSS px, Chrome headless, device scale 1
- Themes: `light.png`, `dark.png`

## What is shown

The fake two-level trace is the exact shape the task page consumes:

1. parent turn: `thinking` → `subagent` → parent `tool` → `answer`;
2. inside the `subagent` row: `citation-check` (role `reviewer`, status `done`)
   with its five stored steps — `status`, `thinking`, `tool`, `result`, `error` —
   plus its prompt and result.

The nested row uses the same `SubagentTask` fields and `trace` array served by
`/api/agent-runs/[id]/subagents` and `/api/subagents/[id]`. With the flag off,
the same event renders as one compact `Subagent` record with no nested steps.

## How it was captured

A temporary `/b6-preview` route rendered `TraceDisplayProvider
showSubagentTrace` around `TraceTimeline` with the fake data above; a small
client helper opened the folded `<details>` after hydration. The route was
deleted after the capture. No `layout-spec.ts`, frame width, split or padding was
touched — only panel content changed.

```
npx next dev --webpack --port 43129 --hostname 127.0.0.1
chrome --headless=new --window-size=900,980 --virtual-time-budget=8000 \
  --screenshot=light.png "http://127.0.0.1:43129/b6-preview?theme=light"
chrome --headless=new --window-size=900,980 --virtual-time-budget=8000 \
  --screenshot=dark.png "http://127.0.0.1:43129/b6-preview?theme=dark"
```
