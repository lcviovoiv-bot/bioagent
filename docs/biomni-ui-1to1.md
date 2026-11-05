# Biomni A1 UI 1:1 reproduction

Source of truth: `upstream/biomni/biomni/agent/a1.py`, `launch_gradio_demo`
(lines ~2635-3009). Biomni ships a Gradio page, not a React app. Reproduce its
layout and interaction, then recolor with BioAgent tokens.

## Biomni layout

    +---------------------------+---------------------------+
    |  Biomni A1 Agent          |  Biomni Executor          |
    |  (main chat, 800px)       |  (inner loop, 800px)      |
    |                           |                           |
    |  user prompt              |  🤔 Reasoning             |
    |  Executor is working...   |  🛠️ Executing code...     |
    |  ✅ Answer                |  🔍 Observation           |
    |                           |  📁 Files / 🖼️ preview    |
    |                           |  🔄 Complete              |
    +---------------------------+---------------------------+
    |  [ Ask something or upload a file...            ]     |
    +---------------------------------------------------------+

Both chat panels are side by side, equal width, 800px high; the multimodal
composer sits below both.

## BioAgent mapping

- Shell: keep the existing BioAgent workbench, sidebar and rail.
- Left column: existing ChatSession messages, title "智生 A1".
- Right column: new `BiomniExecutorPanel`, title "Biomni 执行器".
- Composer: existing ChatPane composer with upload; placeholder
  "提问，或上传文件…".
- Colors: BioAgent semantic tokens only. No Gradio default blue/gray.

## Inner-loop messages (exact Biomni semantics)

| Biomni | UI label | Body |
|---|---|---|
| 🤔 Reasoning | 思考 | thinking text, collapsible |
| 🛠️ Executing code... | 执行代码 | fenced code, language badge, pending/running/done + duration |
| 🔍 Observation | 观测结果 | output, collapsible, monospace |
| 📁 Files | 文件 | image/PDF previews from observation paths |
| 🔄 Complete | 完成 | "👈 将结果返回主界面…" |

Main chat only carries user prompts, a working indicator, and the final
answer/summary. The executor panel carries the full trace.

## Recolor rules

- Use `bg-background`, `bg-card`, `bg-muted`, `text-foreground`,
  `text-muted-foreground`, `border-border`, `bg-primary`, `text-primary`.
- Pending/running: primary dot + muted card; done: border-border; error:
  text-destructive.
- No raw hex, no new palette, light and dark both required.

## Responsive

Desktop: two equal columns. Below ~1024px: stack main chat above executor;
composer stays at the bottom. Do not hide the trace on mobile.
