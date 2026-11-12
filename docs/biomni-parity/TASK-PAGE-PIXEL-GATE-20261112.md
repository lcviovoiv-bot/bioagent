# Task page pixel gate — 2026-11-12

## Authoritative capture (Biomni Lab)

| Field | Value |
|---|---|
| REFERENCE-INDEX | `task.proj_8c9b116ac5.sess_28e869298616.default` |
| DOM | `_ui_capture/pages/projects__proj_8c9b116ac5__tasks__sess_28e869298616.html` |
| PNG | `_ui_capture/pages/projects__proj_8c9b116ac5__tasks__sess_28e869298616.png` |
| Biomni route | `/projects/proj_8c9b116ac5/tasks/sess_28e869298616` |
| BioAgent replay (no auth) | `/workbench/t/captured-what-can-biomni-help` |

`layout-spec.ts` unchanged (still enforced by `tests/biomni-layout-lock.test.ts`).

## Tooling used

```bash
# Reference static DOM (approximate; does not participate in compare.mjs PASS/FAIL)
node scripts/pixel-diff/reference-dom-extract.mjs \
  --html _ui_capture/pages/projects__proj_8c9b116ac5__tasks__sess_28e869298616.html \
  --out docs/biomni-parity/evidence/task-page-ref-dom-20261112.json

# Local replay capture (needs dev server + CDP Chromium; no zs_session)
npm run dev -- --port 3000
# headless Chrome: --remote-debugging-port=9222
node scripts/pixel-diff/capture.mjs \
  --plan scripts/pixel-diff/states/plan.task-page-local.json \
  --out docs/biomni-parity/evidence/task-page-current-20261112 \
  --endpoint http://127.0.0.1:9222

node scripts/pixel-diff/pixel-diff.mjs \
  --baseline _ui_capture/pages/projects__proj_8c9b116ac5__tasks__sess_28e869298616.png \
  --current docs/biomni-parity/evidence/task-page-current-20261112/desktop-1680x1050/what-can-default.png \
  --out docs/biomni-parity/evidence/task-page-diff-20261112.png --json
```

Auth: **not required** for the replay route above. Full Biomni parity against live `/projects/.../tasks/...` still needs `zs_session` per `scripts/pixel-diff/states/auth.example.json` (copy outside repo; never commit secrets).

## Evidence (this branch)

| Check | Result |
|---|---|
| Static ref controls (`reference-dom-extract`) | **68** (`button` 61, `input` 6) |
| Runtime capture controls (`capture.mjs`) | **68** |
| Pixel diff vs archive PNG (sum RGB > 30) | **35.56%** (FAIL vs 2% gate) |
| Automated tests | `tests/task-page-capture-gate.test.ts`, `tests/biomni-panel-states.test.tsx` |

Artifacts:

- `docs/biomni-parity/evidence/task-page-ref-dom-20261112.json`
- `docs/biomni-parity/evidence/task-page-current-20261112/`
- `docs/biomni-parity/evidence/task-page-diff-20261112.png`

## Residual gaps

1. **Pixel ~35.6%** — expected contributors: DSH blue theme vs Biomni lime capture (product-approved), font/rail tints, sidebar session list timestamps/counts, and “Quick Tasks / …” breadcrumb copy. Background/threshold masking not applied in this gate run.
2. **Live Biomni route** — blocked on user-provided `auth.json` for `capture.mjs --base-url https://biomni.phylo.bio`.
3. **DOM text hash 1:1** — `dom-compare.mjs` needs paired `capture.mjs` JSON on both sides; archive HTML only supports static extract until a masked re-capture is approved.

## Next commands (when auth or masking available)

```bash
# Live Biomni (after auth.json outside repo)
node scripts/pixel-diff/capture.mjs \
  --plan scripts/pixel-diff/states/plan.task-page-local.json \
  --base-url https://biomni.phylo.bio \
  --auth /path/outside/repo/auth.json \
  --out /tmp/task-page-biomni-current

# Region-aware attribution (optional)
node scripts/pixel-diff/compare.mjs \
  --baseline <dir> --current docs/biomni-parity/evidence/task-page-current-20261112 \
  --out docs/biomni-parity/evidence/task-page-compare-20261112.json \
  --max-pct 2 --loose-controls
```
