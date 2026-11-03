/**
 * Node detail side panel — reconstructed from Biomni chunk 7676 (module 38552, `w`).
 *
 * Opens on node click, floats over the canvas top-right (w-72, absolute).
 * Shows the plan metadata plus the resolved "who feeds me / whom I feed"
 * relationship lists, which are the only way to read the edge labels on a
 * dense swarm graph.
 *
 * data-testid anchors: swarm-flow-details, swarm-flow-open-task
 */
"use client";

import { useTranslations } from "next-intl";

import type { TaskGraphEdge, TaskGraphNode } from "./swarm-plan-graph";

export interface SwarmNodeDetailsProps {
  node: TaskGraphNode;
  graph: { nodes: TaskGraphNode[]; edges: TaskGraphEdge[] };
  onClose: () => void;
  onOpen?: (href: string) => void;
}

export function SwarmNodeDetails({ node, graph, onClose, onOpen }: SwarmNodeDetailsProps) {
  const t = useTranslations("taskView");
  const { data } = node;

  /** Upstream = edges whose `uses` kind points at this node. */
  const upstream = collectNeighbourLabels(graph, node, "in", ["uses"]);
  /** Downstream = `uses` + `branch` edges leaving this node. */
  const downstream = collectNeighbourLabels(graph, node, "out", ["uses", "branch"]);

  const rows: Array<[string, string | null | undefined]> = [
    [t("swarmDetailRole"), data.role],
    [t("swarmDetailNote"), data.note],
    [t("swarmDetailOutput"), data.output],
    [t("swarmDetailStage"), data.stage],
    [t("swarmDetailCount"), (data.count ?? 1) > 1 ? `×${data.count}` : null],
    [t("swarmLegendUses"), upstream.length > 0 ? upstream.join(", ") : null],
    [t("swarmDetailFeeds"), downstream.length > 0 ? downstream.join(", ") : null],
  ];

  return (
    <aside
      className="absolute bottom-3 right-3 top-14 flex w-72 flex-col gap-2 overflow-y-auto rounded-md border border-border bg-background p-3 text-xs shadow-md"
      data-testid="swarm-flow-details"
    >
      <div className="flex items-start gap-2">
        {data.status && <StatusBadge status={data.status} tracksReadState={false} />}
        <div className="min-w-0 flex-1">
          <p className="break-words text-sm font-medium">{data.fullName || data.label}</p>
          <p className="text-muted-foreground">
            {t(`swarmKind_${data.kind}`)}
            {data.planned ? ` · ${t("taskGraphPlanned")}` : ""}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("swarmDetailClose")}
          className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <CloseIcon className="h-3.5 w-3.5" />
        </button>
      </div>

      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
        {rows
          .filter(([, value]) => Boolean(value))
          .map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="break-words">{value}</dd>
            </div>
          ))}
      </dl>

      {data.todos && data.todos.length > 0 && <TodoList todos={data.todos} />}

      {data.href && onOpen && (
        <button
          type="button"
          onClick={() => onOpen(data.href!)}
          className="mt-auto flex items-center justify-center gap-1.5 rounded-md border border-border px-2 py-1.5 font-medium hover:bg-muted"
          data-testid="swarm-flow-open-task"
        >
          <ArrowIcon className="h-3.5 w-3.5" />
          {t("swarmDetailOpen")}
        </button>
      )}
    </aside>
  );
}

/**
 * Resolve neighbour labels for a node.
 * `dir === "in"` walks incoming edges (this node is the target);
 * `dir === "out"` walks outgoing edges. Only edges whose `kind` is in `kinds`
 * participate — the swarm graph uses this to hide `starts` (containment) edges
 * from the relationship lists.
 */
function collectNeighbourLabels(
  graph: { nodes: TaskGraphNode[]; edges: TaskGraphEdge[] },
  node: TaskGraphNode,
  dir: "in" | "out",
  kinds: string[],
): string[] {
  const labels = new Map(graph.nodes.map((n) => [n.id, n.data.label]));

  return graph.edges
    .filter((edge) => kinds.includes(String((edge as TaskGraphEdge & { data?: { kind?: string } }).data?.kind ?? edge.kind)))
    .filter((edge) => (dir === "in" ? edge.target : edge.source) === node.id)
    .map((edge) => {
      const peer = labels.get(dir === "in" ? edge.source : edge.target) ?? "";
      const label = edge.label;
      return label ? `${peer} (${String(label)})` : peer;
    })
    .filter(Boolean);
}

/* --------------------------------------------------------------- placeholders */
declare function StatusBadge(props: { status: string; tracksReadState: boolean }): JSX.Element;
declare function TodoList(props: { todos: unknown[] }): JSX.Element;
declare function CloseIcon(props: { className?: string }): JSX.Element;
declare function ArrowIcon(props: { className?: string }): JSX.Element;
