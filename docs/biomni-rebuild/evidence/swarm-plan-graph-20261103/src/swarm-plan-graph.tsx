/**
 * Swarm plan graph panel — reconstructed from Biomni chunk 3211 (3.1 KB).
 *
 * Mounted inline in the task view as a bordered card (height 380px) with an
 * "expand" affordance that promotes the same graph into an 85vh dialog.
 *
 * Rendering is delegated to the shared task-graph canvas, so all the toolbar
 * behaviour (search / status filter / direction toggle / PNG export) comes for
 * free from `TaskGraphCanvas`.
 *
 * data-testid anchors (useful for regression capture):
 *   swarm-plan-graph          root card
 *   swarm-plan-graph-expand   expand button
 */
"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { ReactFlowProvider } from "reactflow";

import { TaskGraphCanvas } from "./task-graph-canvas";
import {
  buildSwarmEdges,
  countPlanTasks,
  parseSwarmPlan,
  PLAN_ROOT_ID,
  type SwarmPlan,
  type SwarmPlanTask,
} from "./swarm-plan-model";

/** Shape shared by every node in the task-graph kit (swarm, child-task, pipeline). */
export interface TaskGraphNodeData {
  kind: "root" | "task" | "step" | "decision";
  label: string;
  fullName: string;
  isRoot?: boolean;
  role?: string | null;
  note?: string | null;
  output?: string | null;
  stage?: string | null;
  count?: number;
  planned?: boolean;
  status?: string | null;
  dimmed?: boolean;
  todos?: unknown[];
}

export interface TaskGraphNode {
  id: string;
  data: TaskGraphNodeData;
  height: number;
}

export interface TaskGraphEdge {
  id: string;
  source: string;
  target: string;
  kind: "starts" | "uses" | "branch";
  label: string | null;
}

/** Entry point: the component only takes the raw `swarm_plan` JSON string. */
export function SwarmPlanGraph({ source }: { source: string }) {
  const plan = useMemo(() => parseSwarmPlan(source), [source]);
  if (!plan) return null;
  return <SwarmPlanPanel plan={plan} />;
}

function SwarmPlanPanel({ plan }: { plan: SwarmPlan }) {
  const t = useTranslations("taskView");
  const [expanded, setExpanded] = useState(false);
  const taskCount = countPlanTasks(plan);

  return (
    <div
      className="my-4 w-full overflow-hidden rounded-md border border-border"
      data-testid="swarm-plan-graph"
    >
      <div className="flex items-center gap-2 border-b border-border px-3 py-2 text-xs">
        <span className="font-medium">{t("swarmPlanTitle")}</span>
        <span className="text-muted-foreground">
          {t("swarmPlanTaskCount", { count: taskCount })}
        </span>
        {plan.repeat_if && (
          <span className="truncate text-muted-foreground" title={plan.repeat_if}>
            {"· "}
            {t("swarmPlanRepeat", { condition: plan.repeat_if })}
          </span>
        )}
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="ml-auto rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          aria-label={t("swarmPlanExpand")}
          data-testid="swarm-plan-graph-expand"
        >
          <ExpandIcon className="h-3.5 w-3.5" />
        </button>
      </div>

      <div style={{ height: 380 }}>
        <SwarmFlow plan={plan} embedded />
      </div>

      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogContent className="flex h-[85vh] max-w-[90vw] flex-col gap-3">
          <DialogTitle>{t("swarmPlanTitle")}</DialogTitle>
          <div className="min-h-0 flex-1 overflow-hidden rounded-md border border-border">
            <SwarmFlow plan={plan} embedded={false} />
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/**
 * Builds nodes/edges then hands them to the shared canvas.
 * `embedded` drives minimap visibility and scroll behaviour: the inline card is
 * scroll-through, the dialog captures scroll for zoom/pan.
 */
function SwarmFlow({ plan, embedded }: { plan: SwarmPlan; embedded: boolean }) {
  const t = useTranslations("taskView");
  const [direction, setDirection] = useState<"LR" | "TB">("LR");

  const graph = useMemo(() => {
    const { nodes, edges } = buildGraph(plan, t("taskGraphRoot"));
    return layoutGraph(nodes, edges, direction);
  }, [plan, t, direction]);

  return (
    <ReactFlowProvider>
      <TaskGraphCanvas
        graph={graph}
        direction={direction}
        onDirectionChange={setDirection}
        fit
        embedded={embedded}
        miniMap={!embedded}
        exportName="swarm-plan"
      >
        <FlowNodes edges={graph.edges} nodes={graph.nodes} />
      </TaskGraphCanvas>
    </ReactFlowProvider>
  );
}

/**
 * Root node first, then one node per plan task.
 * Note `count` on the node data is the *raw* per-node count; the multiplied
 * "effective" count is only used for the header number and for the detail
 * panel's ×N badge.
 */
function buildGraph(
  plan: SwarmPlan,
  rootLabel: string,
): { nodes: TaskGraphNode[]; edges: TaskGraphEdge[] } {
  const root: TaskGraphNode = {
    id: PLAN_ROOT_ID,
    data: {
      ...EMPTY_NODE_DATA,
      kind: "root",
      label: rootLabel,
      fullName: rootLabel,
      isRoot: true,
    },
    height: nodeHeight({ kind: "root", role: null, note: null, todos: [], expanded: false, childCount: 0 }),
  };

  const nodes: TaskGraphNode[] = [
    root,
    ...plan.tasks.map((task: SwarmPlanTask) => ({
      id: task.name,
      data: {
        ...EMPTY_NODE_DATA,
        kind: task.kind,
        label: task.name,
        fullName: task.name,
        role: task.role ?? null,
        note: task.note ?? null,
        output: task.output ?? null,
        stage: task.stage ?? null,
        count: task.count,
      },
      height: nodeHeight({
        kind: task.kind,
        role: task.role ?? null,
        note: task.note ?? null,
        todos: [],
        expanded: false,
        childCount: 0,
      }),
    })),
  ];

  const edges: TaskGraphEdge[] = buildSwarmEdges(plan).map((e) => ({
    id: `${e.kind}:${e.source}->${e.target}`,
    source: e.source,
    target: e.target,
    kind: e.kind,
    label: e.label,
  }));

  return { nodes, edges };
}

const EMPTY_NODE_DATA: TaskGraphNodeData = {
  kind: "task",
  label: "",
  fullName: "",
};

/* ---------------------------------------------------------------- placeholders */
/* These three come from other modules of the same bundle and are out of scope
 * for this capture: the node renderer kit, the dagre-style layout, the dialog
 * primitives. Signatures are what the call sites require. */
declare function nodeHeight(args: {
  kind: string;
  role: string | null;
  note: string | null;
  todos: unknown[];
  expanded: boolean;
  childCount: number;
}): number;
declare function layoutGraph(
  nodes: TaskGraphNode[],
  edges: TaskGraphEdge[],
  direction: "LR" | "TB",
): unknown;
declare function FlowNodes(props: { nodes: unknown; edges: unknown }): JSX.Element;
declare function ExpandIcon(props: { className?: string }): JSX.Element;
declare function Dialog(props: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  children: React.ReactNode;
}): JSX.Element;
declare function DialogContent(props: {
  className?: string;
  children: React.ReactNode;
}): JSX.Element;
declare function DialogTitle(props: { children: React.ReactNode }): JSX.Element;
