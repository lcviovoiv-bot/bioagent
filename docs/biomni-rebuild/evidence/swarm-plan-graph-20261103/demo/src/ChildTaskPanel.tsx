/**
 * Mount for `child-task-graph.ts`, mirroring the shipped `child-task-graph`
 * container from chunk 5564: same collapse state machine, same toolbar, same
 * canvas props (`statusFilter`, `miniMap`, `exportName: "swarm"`).
 *
 * The three collapse constants are the shipped ones:
 *   initial      { collapsedByDefault: true,  toggled: {} }        -> only depth 1
 *   expand all   { collapsedByDefault: false, toggled: {} }
 *   collapse all { collapsedByDefault: true,  toggled: { root } }
 */
import { useMemo, useState } from "react";
import { ReactFlowProvider } from "reactflow";
import { useTranslations } from "next-intl";

import { buildChildTaskGraph, CHILD_ROOT_ID, type ChildSession, type CollapseState } from "../../src/child-task-graph";
import { TaskGraphCanvas } from "../../src/task-graph-canvas";
import { TaskGraphLegend } from "../../src/task-graph-legend";
import { layoutTaskGraph } from "../../src/task-graph-layout";
import type { SwarmPlan } from "../../src/swarm-plan-model";

const INITIAL: CollapseState = { collapsedByDefault: true, toggled: new Set() };
const EXPAND_ALL: CollapseState = { collapsedByDefault: false, toggled: new Set() };
const COLLAPSE_ALL: CollapseState = { collapsedByDefault: true, toggled: new Set([CHILD_ROOT_ID]) };

const toolbarButton =
  "rounded px-2 py-1 text-muted-foreground hover:bg-muted hover:text-foreground";

export function ChildTaskPanel({
  sessions,
  rootId,
  rootLabel,
  plan,
  rootStatus,
}: {
  sessions: ChildSession[];
  rootId: string;
  rootLabel: string;
  plan: SwarmPlan | null;
  rootStatus: string | null;
}) {
  const t = useTranslations("taskView");
  const [direction, setDirection] = useState<"LR" | "TB">("LR");
  const [collapse, setCollapse] = useState<CollapseState>(INITIAL);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [opened, setOpened] = useState<string | null>(null);

  const graph = useMemo(() => {
    const { nodes, edges } = buildChildTaskGraph({
      sessions,
      rootId,
      rootLabel,
      plan,
      rootStatus,
      expandedId,
      collapse,
      onToggleTodos: (id) => setExpandedId((current) => (current === id ? null : id)),
      onToggleChildren: (id) =>
        setCollapse((current) => {
          const toggled = new Set(current.toggled);
          if (toggled.has(id)) toggled.delete(id);
          else toggled.add(id);
          return { ...current, toggled };
        }),
    });
    return layoutTaskGraph(nodes, edges, direction);
  }, [sessions, rootId, rootLabel, plan, rootStatus, expandedId, collapse, direction]);

  return (
    <ReactFlowProvider>
      <TaskGraphCanvas
        graph={graph}
        direction={direction}
        onDirectionChange={setDirection}
        onOpen={setOpened}
        statusFilter
        miniMap
        fit
        exportName="swarm"
        toolbar={
          <>
            <button
              type="button"
              onClick={() => {
                setExpandedId(null);
                setCollapse(EXPAND_ALL);
              }}
              className={toolbarButton}
              data-testid="child-task-graph-expand-all"
            >
              {t("taskGraphExpandAll")}
            </button>
            <button
              type="button"
              onClick={() => {
                setExpandedId(null);
                setCollapse(COLLAPSE_ALL);
              }}
              className={toolbarButton}
              data-testid="child-task-graph-collapse-all"
            >
              {t("taskGraphCollapseAll")}
            </button>
          </>
        }
      >
        <TaskGraphLegend graph={graph} />
      </TaskGraphCanvas>

      {opened && (
        <p className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded bg-foreground/90 px-2 py-1 text-[11px] text-background">
          onOpen → {opened}
        </p>
      )}
    </ReactFlowProvider>
  );
}
