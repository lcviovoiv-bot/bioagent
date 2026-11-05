# Biomni UI capture inventory

## Where the captures are

- Index: `_ui_capture/pages/index.json`
- Pages: `_ui_capture/pages/<slug>.html` and `.png`
- Origin: `https://biomni.phylo.bio` (Biomni Lab)
- 102 entries: settings tabs, task page, overlays, compute/results tools,
  skills, pipelines, apps, billing, pricing.

## Already replicated in BioAgent (do not redo)

| Capture | BioAgent implementation |
|---|---|
| task page + right panels 待办/结果/计算/笔记 | `BiomniWorkbench.tsx` panel keys, `ChatPane` |
| 布局 overlay toggles | `BiomniWorkbench` layout state / overlay |
| 模型 picker | `overlays.tsx` `ModelPicker` |
| 项目 picker | `overlays.tsx` `ProjectPicker` |
| 分享 dialog | `overlays.tsx` `ShareDialog` |
| CMD-K | `BiomniShell.tsx` command dialog |
| 计算 machines/background/jobs/runs | `COMPUTE_TABS` + compute panel |
| 结果 list/grid/sort/filter/download | results panel tools |
| settings profile/personalization/team/connectors/integrations/privacy | `src/app/workbench/settings/*` |
| skills list/detail, pipelines, apps, files, whats-new, pricing | matching routes |

These are the pages already copied in earlier work; no second replication.

## Missing or intentionally skipped

- `ui__transfer`: capture is empty (button disabled in the recorded session).
- `ui__results_download`: alias of the download menu, capture empty.
- `settings__billing`: BioAgent has `/wallet`, `/invoices`, `/pricing`;
  no separate billing tab. Do not clone Phylo's payment portal.
- Stanford Gradio A1 page is **not** part of this capture (it is
  `upstream/biomni/biomni/agent/a1.py`); it is the new page to build, see
  `docs/biomni-ui-1to1.md`.

## Rule

Before adding a page, check this table. If the capture is listed as replicated,
extend the existing component instead of building a second copy.
