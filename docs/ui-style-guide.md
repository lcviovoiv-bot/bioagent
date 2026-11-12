# BioAgent × Biomni UI rule

The workbench is a 1:1 copy of Biomni Lab for layout, labels, structure and
interaction. Copy every layout, label, entry, font size/weight, spacing, border
and radius from the captured Biomni DOM/screenshots. Colors stay on BioAgent's
DeepSeek Harness palette (2026-11-10; reaffirmed 2026-11-12) — they do not need
to match Biomni lime/parchment. Billing currency may also differ from Biomni.

## Theme scope

Apply these to the Biomni shell:

| Token | DSH value (light) |
|---|---|
| background | `#ffffff` |
| foreground | `#0f1115` |
| primary | `#4176e6` |
| primary-foreground | `#ffffff` |
| card / sidebar | `#f9fafb` |
| muted | `#f1f3f5` |
| border | `rgb(0 0 0 / 10%)` |
| link | `#4868b2` |
| radius | `0.5rem` |

Dark mode mirrors these with `#151517` canvas / `#f9fafb` text / `#7aaaff`
primary. Tailwind's `amber-*` utilities are remapped onto the blue ramp in
`src/app/globals.css`, so warning surfaces read blue by design.

Display headings use Biomni's serif (Signifier fallback `Georgia, serif`);
body uses Inter/DieGrotesk fallback system sans.

## Copy

- App surface strings are copied verbatim from the capture, in English:
  "Target Atlas (beta)", "Target Atlas — Alzheimer's Disease", "147 targets",
  "Search targets or synonyms...", "Column Weights", "2×2 View",
  "1-100 of 147 targets", "Page 1/2", "Prev", "Next".
- Shell labels use the captured mixed language: "PROJECT", "Quick Tasks",
  "Tasks", "New task", "Cloud Drive", "User uploads", "Published results",
  "Help", "搜索"; rail labels stay 项目 / 技能 / 流水线.
- Do not translate app content into Chinese. Do not invent labels.

## Layout

Default task page is single-column Biomni Lab: rail + project/task sidebar +
center chat + right 待办/结果/计算/笔记 + composer. The A1 executor split opens
only from the plan/trace card and closes back to single column.

## Scope

This rule applies to the Biomni workbench and app pages. Public marketing pages
keep the existing BioAgent visual system.
