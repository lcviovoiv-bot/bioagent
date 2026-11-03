/**
 * The second mount point, simulated: an assistant message whose fenced
 * ```swarm block is swapped for a live graph.
 *
 * This is the mechanism from `../src/markdown-swarm-block.ts` without pulling in
 * a markdown parser — the fence is extracted by hand and handed to the same
 * decision function the renderer uses, so what you see is the real rule:
 *
 *   valid plan  -> graph (the lazy chunk 3211 component)
 *   invalid     -> the raw JSON stays visible as a code block
 */
import { useMemo, useState } from "react";

import { SwarmPlanGraph } from "../../src/swarm-plan-graph";
import { readFencePlan, fenceSource, SWARM_FENCE_CLASS } from "../../src/markdown-swarm-block";
import { SAMPLE_PLAN } from "./sample-plan";

const VALID = JSON.stringify(SAMPLE_PLAN, null, 2);
const INVALID = JSON.stringify({ tasks: [{ name: "Load and QC counts", kind: "task" }, { name: "", kind: "task" }] }, null, 2);

export function ChatMessage() {
  const [body, setBody] = useState(VALID);

  const plan = useMemo(() => readFencePlan(SWARM_FENCE_CLASS, body), [body]);

  return (
    <div className="flex h-full flex-col gap-3 overflow-auto p-4">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="rounded bg-muted px-2 py-1 font-mono">```swarm</span>
        <button
          type="button"
          onClick={() => setBody(VALID)}
          className={`rounded px-2 py-1 ${plan ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
        >
          合法计划
        </button>
        <button
          type="button"
          onClick={() => setBody(INVALID)}
          className={`rounded px-2 py-1 ${!plan ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
        >
          非法计划（空 name）
        </button>
        <span className="ml-auto text-muted-foreground">
          {plan ? "解析通过 → 渲染图" : "解析失败 → 退回代码块，原文仍可见"}
        </span>
      </div>

      <div className="rounded-lg border border-border bg-background p-4">
        <p className="mb-1 text-xs text-muted-foreground">assistant</p>
        <p className="text-sm leading-relaxed">
          计划已经拆好了。下面这张图就是接下来要跑的步骤，点右上角可以放大。
        </p>

        {/* exactly what the `code` renderer does */}
        {plan ? (
          <SwarmPlanGraph source={fenceSource(body)} />
        ) : (
          <div className="my-4 w-full">
            <div className="relative overflow-hidden rounded-md bg-muted">
              <div className="px-4 py-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words">
                {fenceSource(body)}
              </div>
            </div>
          </div>
        )}

        <p className="text-sm leading-relaxed text-muted-foreground">
          跑完第一个任务之后，这里会继续更新。
        </p>
      </div>

      <p className="text-xs text-muted-foreground">
        对照：任务视图那条路径（`swarm_plan` 字段）解析失败时<b>什么都不渲染</b>，而这条路径会退回代码块——两条路的降级行为不一样，见 README §5。
      </p>
    </div>
  );
}
