"use client";

import { useMemo, useState } from "react";
import { ChevronDown, GitBranch } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import type { SwarmPlan } from "@/lib/agent/swarm/plan";
import { buildPlanTree, type PlanTreeNode } from "@/lib/agent/swarm/ui";

/**
 * 计划树：只画 `plan.tasks`，不取数、不发请求。
 *
 * 层级来自 `under`（父），扇出数来自每个节点的 `count`（显示的是含祖先乘积的
 * `effectiveCount`，与后端容量口径一致），`builds_on` 画成虚线依赖。
 * 执行栈始终是平的（合同 §二），这棵树只是画法，不代表成员会互相派生。
 */
export function SwarmPlanGraph({
  plan,
  defaultOpen = true,
  className,
}: {
  plan: SwarmPlan;
  defaultOpen?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  const tree = useMemo(() => buildPlanTree(plan), [plan]);
  const [open, setOpen] = useState(defaultOpen);

  if (!tree.flat.length) return null;

  return (
    <div
      data-testid="swarm-plan-graph"
      className={cn("rounded-md border border-border bg-card/60 p-2", className)}
    >
      <button
        type="button"
        data-testid="swarm-plan-graph-expand"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-1.5 text-left text-xs font-medium text-foreground/90 transition-colors hover:text-foreground"
      >
        <ChevronDown
          className={cn("h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform", !open && "-rotate-90")}
          aria-hidden="true"
        />
        <GitBranch className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="truncate">{t("swarm.plan.title")}</span>
        <span className="ml-auto shrink-0 rounded border border-border/70 bg-muted/40 px-1 py-0.5 font-mono text-[10px] text-muted-foreground">
          {tree.flat.length}
        </span>
      </button>

      {open ? (
        <ul className="mt-2 space-y-1" data-swarm-plan-tree="true">
          {tree.roots.map((node) => (
            <PlanTreeRow key={node.name} node={node} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function PlanTreeRow({ node }: { node: PlanTreeNode }) {
  return (
    <li>
      <div
        className="flex min-w-0 flex-wrap items-center gap-1.5"
        style={{ paddingLeft: node.depth * 14 }}
        data-swarm-plan-node={node.name}
      >
        <span className="h-1 w-1 shrink-0 rounded-full bg-muted-foreground/60" aria-hidden="true" />
        <span className="min-w-0 break-words text-xs text-foreground">{node.name}</span>
        {/* kind / role 是计划里的机器标识，原样显示，不翻译。 */}
        <span className="shrink-0 rounded border border-border/70 bg-muted/40 px-1 py-0.5 font-mono text-[9px] uppercase text-muted-foreground">
          {node.kind}
        </span>
        {node.role ? (
          <span className="shrink-0 text-[10px] text-muted-foreground">{node.role}</span>
        ) : null}
        {node.effectiveCount > 1 ? (
          <span
            className="shrink-0 font-mono text-[10px] text-foreground/70"
            data-swarm-plan-count={node.effectiveCount}
          >
            ×{node.effectiveCount}
          </span>
        ) : null}
      </div>

      {node.dependencies.length ? (
        <div
          className="mt-0.5 space-y-0.5"
          style={{ paddingLeft: node.depth * 14 + 12 }}
          data-swarm-plan-deps="true"
        >
          {node.dependencies.map((dep) => (
            <div key={dep.name} className="flex min-w-0 items-center gap-1 text-[10px] text-muted-foreground">
              <span className="h-0 w-3 shrink-0 border-t border-dashed border-border" aria-hidden="true" />
              <span className="truncate">{dep.label ?? dep.name}</span>
            </div>
          ))}
        </div>
      ) : null}

      {node.children.length ? (
        <ul className="mt-1 space-y-1">
          {node.children.map((child) => (
            <PlanTreeRow key={child.name} node={child} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}
