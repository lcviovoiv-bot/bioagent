/**
 * Node detail side panel — reconstructed from Biomni chunk 7676 (module 38552, `w`).
 *
 * Opens on node click, floats over the canvas top-right (w-72, absolute).
 * Shows the plan metadata plus the resolved "who feeds me / whom I feed"
 * relationship lists, which are the only way to read edge labels on a dense
 * swarm graph.
 *
 * data-testid anchors: swarm-flow-details, swarm-flow-open-task
 */
"use client";

import { useTranslations } from "next-intl";
import type { Edge, Node } from "reactflow";

import { ArrowIcon, CloseIcon, StatusBadge, TodoList } from "./ui-kit";
import type { TaskGraph, TaskGraphNodeData } from "./task-graph-types";

export interface SwarmNodeDetailsProps {
  node: Node;
  graph: TaskGraph;
  onClose: () => void;
  onOpen?: (href: string) => void;
}

export function SwarmNodeDetails({ node, graph, onClose, onOpen }: SwarmNodeDetailsProps) {
  const t = useTranslations("taskView");
  const data = node.data as TaskGraphNodeData;

  /** Upstream = `uses` edges pointing at this node. */
  const upstream = collectNeighbourLabels(graph.edges, node.id, "in", ["uses"]);
  /** Downstream = `uses` + `branch` edges leaving this node. */
  const downstream = collectNeighbourLabels(graph.edges, node.id, "out", ["uses", "branch"]);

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
  edges: Edge[],
  nodeId: string,
  dir: "in" | "out",
  kinds: string[],
): string[] {
  return edges
    .filter((edge) => kinds.includes(String((edge.data as { kind?: string })?.kind)))
    .filter((edge) => (dir === "in" ? edge.target : edge.source) === nodeId)
    .map((edge) => {
      const peerId = dir === "in" ? edge.source : edge.target;
      const peer = String((edge.data as { peerLabel?: string })?.peerLabel ?? peerId);
      return edge.label ? `${peer} (${String(edge.label)})` : peer;
    })
    .filter(Boolean);
}
