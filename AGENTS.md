<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## UI style

Any new UI must follow `docs/ui-style-guide.md`: use the semantic tokens in
`src/app/globals.css`, and treat DeepSeek Harness blue (`#4176E6` light /
`#7AAAFF` dark) as the only action/brand accent. Layout, copy and structure
still follow the Biomni capture 1:1, but the palette is BioAgent's DSH theme,
not Biomni's lime/parchment — so do not reintroduce lime, olive, cream
surfaces, or literal hex colors in components. The `amber-*` utilities are
remapped onto the blue ramp in `globals.css`; semantic success/warning/danger
tokens keep their own colors. Reuse `src/components/ui` primitives and verify
both light and dark themes. Do not introduce gradients or glass panels.

> 决策记录（2026-11-10）：产品要求整站改用 DeepSeek Harness 蓝色主题
> （原「green 为唯一强调色」的约定作废）。这次只换配色，布局尺寸仍受下面的
> Layout freeze 约束。

> 决策记录（2026-11-12）：1:1 复刻以布局/结构/文案/交互为准；配色继续用
> BioAgent 现有 DSH 蓝，不必与 Biomni lime/parchment 同色；币种可与 Biomni
> 不同，计费相关保持现状。分析澄清（clarify-first）按 Biomni Lab 保留。

## Layout freeze (user decision, 2026-11-10)

The workbench frame is frozen to the captured Biomni Lab layout: icon rail
60px, project sidebar 320px, task page chat/dock split 66%/34% (min 250px /
200px), dock with todo/results sharing height and compute/notes collapsed.
The values live only in `src/components/workbench/biomni/layout-spec.ts`, and
`tests/biomni-layout-lock.test.ts` enforces them.

Do not change frame widths, splits, paddings or panel defaults: not to "fix" a
screenshot and not as part of another task. Do not pass width overrides from
pages. A change needs the user's written approval in the PR plus a new Biomni
capture under `_ui_capture/pages/` as evidence. Content inside panels may still
change.
