# BioAgent × Biomni UI rule

The workbench is a 1:1 copy of Biomni Lab. Copy every layout, label, entry,
font size/weight, spacing, border, radius and color from the captured Biomni
DOM/screenshots. The ONLY BioAgent token is the page background.

## Theme scope

Apply these to the Biomni shell (keep `--background` BioAgent `#fff`):

| Token | Biomni value |
|---|---|
| foreground | `hsl(30 10% 15%)` |
| primary | `hsl(62 74% 67%)` (lime) |
| primary-foreground | `hsl(30 10% 15%)` |
| card / sidebar | `hsl(48 24% 96%)` |
| muted | `hsl(48 18% 92%)` |
| border | `hsl(40 10% 85%)` |
| link | `hsl(55 65% 38%)` |
| radius | `0.5rem` |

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
