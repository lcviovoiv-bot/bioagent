# UI capture mapping: a752449

Source commit: `a752449a1a24b7412cfc80f4b423423adcca5999` (`chore(ui-capture): Start flow + composer plus menu`, parent `44df7cf`, committed 2026-11-05T08:11:47Z) on `lcviovoiv-bot/BioGenius` `main`. The commit adds 17 files under `_ui_capture/pages` — 8 HTML dumps, their 8 PNGs and `_start_flow_report.json` — plus a 448-line `index.json` update, covering 8 captured states: the composer "+" menu, its Connectors submenu, and three Start capabilities in both the prompt state and the resulting task state.

The capture text is already desensitised upstream (account label, session ids and the login address are redacted). The PNGs are unmodified from the capture run.

## What was integrated

- All 17 files were copied byte-for-byte into `_ui_capture/pages` and checked against their git blob ids (SHA-1 of `blob <len>\0<content>`), so the PNGs are the upstream binaries, not re-encoded copies.
- `index.json` was replaced with the upstream version: it gains the 9 new page entries, the `lastStartFlow` block, and `diskSlugs` for the new files.
- The "+" menu in `ComposerAddMenu` now has the Connectors submenu shown in the captures, and `NewTaskView` reuses that component instead of its own copy of the menu, so the landing-page composer and the in-task composer cannot drift apart again.

## Capture to surface mapping

| Capture slug (`_ui_capture/pages/`) | BioAgent route / component | 中文 / English | Status and validation |
| --- | --- | --- | --- |
| `ui__composer_plus_menu` | `NewTaskView` + `ComposerAddMenu` ("+" trigger) | 「+」菜单 / Add menu | Implemented. Upload file, upload folder, pick from uploaded files, import from cloud storage, resources (@), skills (+), Connectors, External integrations. |
| `ui__composer_plus_connectors` | same, Connectors flyout | 连接器子菜单 / Connectors submenu | Implemented. Opens on hover, click, ArrowRight; Escape and mouse-leave close it. "管理连接器 / Manage connectors" routes to `/workbench/settings/connectors`; GitHub and Linear are listed as 未启用 / not enabled and are non-interactive because BioAgent has no MCP credentials for them. |
| `ui__start_variant_calling_prompt` | `/workbench` (`NewTaskView`) | 外显子变异检出（提示态）/ WES variant calling (prompt) | Reference only. The capture shows Start attaching the `variant-calling-from-sequencing` skill chip plus a GATK/DeepVariant prompt; BioAgent capability cards do not bind skills yet, so no chip is injected. |
| `ui__start_variant_calling_task` | `/workbench/t/[id]` | 变异检出任务页 / Variant calling task | Reference only. Upstream task page after Send; not waited for analysis completion. |
| `ui__start_genetic_constraint_prompt` | `/workbench` (`NewTaskView`) | 基因约束筛选（提示态）/ Genetic constraint gating (prompt) | Reference only. Capture carries the `genetic-constraint-gating` chip and a gnomAD LOEUF/pLI prompt. |
| `ui__start_genetic_constraint_task` | `/workbench/t/[id]` | 基因约束任务页 / Genetic constraint task | Reference only. |
| `ui__start_variant_pipeline_prompt` | `/workbench` (`NewTaskView`) | nf-core/sarek 流程（提示态）/ Variant pipeline (prompt) | Reference only. Prompt text matches the default composer copy already used on the landing page; no skill chip. |
| `ui__start_variant_pipeline_task` | `/workbench/t/[id]` | 流程任务页 / Variant pipeline task | Reference only. |
| `ui__composer_plus_menu_tooltip_tmp` | — | 临时 tooltip / temporary tooltip | Listed in upstream `index.json` `diskSlugs` but has no blob in the commit and no file on disk; kept in the index unchanged so it stays a faithful copy, and flagged here as an upstream dangling entry. |

`_start_flow_report.json` is the capture run's own log (per-state node counts, the three session ids, and the notes on how the "+" menu and the Connectors submenu were driven). It lands in `_ui_capture/pages` next to the captures.

## Verification

- Inventory after integration: 362 files in `_ui_capture/pages` — 158 HTML, 158 PNG, 45 JSON; `index.json` has 111 page entries and 159 `diskSlugs`.
- Every one of the 17 new files hashes to the blob id recorded in the commit tree.
- `_start_flow_report.json` parses and reports all 8 states as `ok: true`.
- Both touched components pass `tsc --noEmit`; `eslint` reports no new findings (the pre-existing `react-hooks/purity` error on the shuffled capability cards is untouched).
- The standalone `E:\ResDomain\_ui_capture` working copy is a stale capture workspace (133 HTML) and was intentionally left alone; `BioGeniusIntegration/_ui_capture` is the tracked capture library.
