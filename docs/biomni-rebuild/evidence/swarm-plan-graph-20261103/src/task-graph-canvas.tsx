/**
 * Shared task-graph canvas — reconstructed from Biomni chunk 7676 (module 38552, ~21 KB).
 *
 * This is the single React Flow wrapper behind three surfaces shipped on
 * 2026-11-03:
 *   - the inline swarm plan graph      (exportName "swarm-plan")
 *   - the child task graph             (exportName "swarm", statusFilter + minimap + toolbar)
 *   - the expanded swarm dialog
 *
 * What is new in this build (vs. the 08:02 snapshot):
 *   - hover focus: hovering a node keeps only its ancestors + descendants lit,
 *     everything else dims to opacity .12 (edges lose their labels too)
 *   - search box that filters/dims non-matching nodes and fits the viewport to hits
 *   - status filter (all / running / done / failed / planned)
 *   - LR <-> TB layout toggle
 *   - PNG export via html-to-image at a fixed 2400x1600 canvas
 *   - click-to-inspect side panel
 *
 * data-testid anchors:
 *   swarm-flow, swarm-flow-search, swarm-flow-status-filter,
 *   swarm-flow-direction, swarm-flow-export
 */
"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  useNodesState,
  useReactFlow,
  type Node,
  type Edge,
} from "reactflow";

import { SwarmNodeDetails } from "./swarm-node-details";
import type { TaskGraphEdge, TaskGraphNode, TaskGraphNodeData } from "./swarm-plan-graph";

const STATUS_FILTERS = ["all", "running", "done", "failed", "planned"] as const;
type StatusFilter = (typeof STATUS_FILTERS)[number];

/** Anything in flight counts as "running" for the filter. */
const RUNNING_STATUSES = new Set(["running", "pending", "pausing", "queued"]);

export interface TaskGraphCanvasProps {
  graph: { nodes: TaskGraphNode[]; edges: TaskGraphEdge[]; stages?: Node[] };
  direction: "LR" | "TB";
  onDirectionChange: (d: "LR" | "TB") => void;
  onOpen?: (href: string) => void;
  /** Extra buttons rendered in the top-right cluster (e.g. expand/collapse all). */
  toolbar?: React.ReactNode;
  statusFilter?: boolean;
  miniMap?: boolean;
  fit?: boolean;
  /** Inline card mode: scroll passes through to the page instead of zooming. */
  embedded?: boolean;
  /** Filename stem for the PNG export. */
  exportName?: string;
  children?: React.ReactNode;
}

export function TaskGraphCanvas({
  graph,
  direction,
  onDirectionChange,
  onOpen,
  toolbar,
  statusFilter = false,
  miniMap = false,
  fit = false,
  embedded = false,
  exportName,
  children,
}: TaskGraphCanvasProps) {
  const t = useTranslations("taskView");
  const containerRef = useRef<HTMLDivElement>(null);
  const { fitView, getNodes } = useReactFlow();

  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");

  /**
   * Hover focus set: the hovered node plus every ancestor and every descendant.
   * Walks edges forward and backward in one pass each.
   */
  const focusSet = useMemo(
    () => (hoveredId ? collectNeighbourhood(graph.edges, hoveredId) : null),
    [graph.edges, hoveredId],
  );

  const filtering = query.trim() !== "" || status !== "all";

  const nodes = useMemo(() => {
    const dimmed = graph.nodes.map((node) => {
      const shouldDim =
        (focusSet !== null && !focusSet.has(node.id)) ||
        (filtering && !(matchesQuery(node.data, query) && matchesStatus(node.data, status)));
      return node.data.dimmed === shouldDim ? node : { ...node, data: { ...node.data, dimmed: shouldDim } };
    });
    // Stage lanes (if any) always stay lit.
    return [...(graph.stages ?? []), ...dimmed];
  }, [graph, focusSet, filtering, query, status]);

  const edges = useMemo(() => {
    if (focusSet === null) return graph.edges;
    return graph.edges.map((edge) =>
      focusSet.has(edge.source) && focusSet.has(edge.target)
        ? edge
        : { ...edge, style: { ...(edge as Edge).style, opacity: 0.12 }, label: undefined },
    );
  }, [graph.edges, focusSet]);

  const selected = graph.nodes.find((n) => n.id === selectedId) ?? null;

  const fitToMatches = useCallback(() => {
    const matched = graph.nodes.filter((n) => matchesQuery(n.data, query));
    if (matched.length === 0) return;
    fitView({ nodes: matched.map(({ id }) => ({ id })), padding: 0.3, duration: 200 });
  }, [fitView, graph.nodes, query]);

  /**
   * Export renders the React Flow viewport to a PNG.
   * The viewport is re-laid-out at a fixed 2400x1600 with the current transform
   * baked into a CSS transform, so the exported image matches what is on screen
   * regardless of the container size.
   */
  const exportPng = useCallback(async () => {
    const viewport = containerRef.current?.querySelector<HTMLElement>(".react-flow__viewport");
    if (!viewport) return;

    const bounds = getNodesBounds(getNodes());
    const transform = getViewportForBounds(bounds, 2400, 1600, 0.05, 2, 0.08);

    let dataUrl: string;
    try {
      const { toPng } = await import("html-to-image");
      dataUrl = await toPng(viewport, {
        backgroundColor: getComputedStyle(containerRef.current!).backgroundColor || "#ffffff",
        width: 2400,
        height: 1600,
        style: {
          width: "2400px",
          height: "1600px",
          transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.zoom})`,
        },
      });
    } catch (error) {
      console.error("Swarm graph export failed", error);
      toast.error(t("taskGraphExportFailed"));
      return;
    }

    const link = document.createElement("a");
    link.download = `${exportName}.png`;
    link.href = dataUrl;
    link.click();
  }, [exportName, getNodes, t]);

  return (
    <div ref={containerRef} className="relative h-full bg-background" data-testid="swarm-flow">
      <ReactFlow
        nodes={nodes as Node[]}
        edges={edges as Edge[]}
        nodeTypes={nodeTypes}
        fitView={fit}
        minZoom={0.05}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        selectionOnDrag={false}
        panOnDrag
        panOnScroll={!embedded}
        zoomOnScroll={false}
        zoomOnPinch
        zoomOnDoubleClick={false}
        preventScrolling={!embedded}
        className="cursor-grab active:cursor-grabbing"
        proOptions={{ hideAttribution: true }}
        onNodeMouseEnter={(_, node) => node.type === "flow" && setHoveredId(node.id)}
        onNodeMouseLeave={() => setHoveredId(null)}
        onNodeClick={(_, node) => node.type === "flow" && setSelectedId(node.id)}
        onPaneClick={() => setSelectedId(null)}
      >
        <Background gap={16} size={1} />
        <Controls showInteractive={false} />
        {miniMap && (
          <MiniMap
            pannable
            zoomable
            className="!bg-background !border !border-border !rounded-md"
            maskColor="hsl(var(--muted) / 0.45)"
            nodeColor={minimapColor}
            nodeBorderRadius={6}
          />
        )}
      </ReactFlow>

      <div className="absolute left-3 top-3 flex items-center gap-1 rounded-md border border-border bg-background p-0.5 text-xs shadow-sm">
        <label className="flex items-center gap-1 px-1.5">
          <SearchIcon className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && fitToMatches()}
            placeholder={t("taskGraphSearch")}
            aria-label={t("taskGraphSearch")}
            className="w-28 bg-transparent py-1 outline-none placeholder:text-muted-foreground"
            data-testid="swarm-flow-search"
          />
        </label>

        {statusFilter && (
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as StatusFilter)}
            aria-label={t("taskGraphFilter")}
            className="rounded bg-transparent px-1 py-1 text-muted-foreground outline-none hover:text-foreground"
            data-testid="swarm-flow-status-filter"
          >
            {STATUS_FILTERS.map((value) => (
              <option key={value} value={value}>
                {t(`taskGraphFilter_${value}`)}
              </option>
            ))}
          </select>
        )}

        <IconButton
          label={direction === "TB" ? t("taskGraphLayoutLR") : t("taskGraphLayoutTB")}
          onClick={() => onDirectionChange(direction === "TB" ? "LR" : "TB")}
          testId="swarm-flow-direction"
        >
          {direction === "TB" ? <LayoutLRIcon className="h-3.5 w-3.5" /> : <LayoutTBIcon className="h-3.5 w-3.5" />}
        </IconButton>

        <IconButton label={t("taskGraphExport")} onClick={exportPng} testId="swarm-flow-export">
          <DownloadIcon className="h-3.5 w-3.5" />
        </IconButton>
      </div>

      {toolbar && (
        <div className="absolute right-3 top-3 flex gap-1 rounded-md border border-border bg-background p-0.5 text-xs shadow-sm">
          {toolbar}
        </div>
      )}

      {selected && (
        <SwarmNodeDetails
          node={selected}
          graph={graph}
          onClose={() => setSelectedId(null)}
          onOpen={onOpen}
        />
      )}

      {children}
    </div>
  );
}

function IconButton({
  label,
  onClick,
  testId,
  children,
}: {
  label: string;
  onClick: () => void;
  testId: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
      data-testid={testId}
    >
      {children}
    </button>
  );
}

/** Ancestors + descendants of `startId`, inclusive. */
function collectNeighbourhood(edges: TaskGraphEdge[], startId: string): Set<string> {
  const keep = new Set([startId]);
  for (const [from, to] of [
    ["target", "source"],
    ["source", "target"],
  ] as const) {
    const stack = [startId];
    const seen = new Set([startId]);
    while (stack.length > 0) {
      const current = stack.pop()!;
      for (const edge of edges) {
        if (edge[from] !== current || seen.has(edge[to])) continue;
        seen.add(edge[to]);
        keep.add(edge[to]);
        stack.push(edge[to]);
      }
    }
  }
  return keep;
}

function matchesQuery(data: TaskGraphNodeData, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  return [data.label, data.fullName, data.role, data.note].some((value) =>
    value?.toLowerCase().includes(q),
  );
}

function matchesStatus(data: TaskGraphNodeData, filter: StatusFilter): boolean {
  switch (filter) {
    case "all":
      return true;
    case "planned":
      return Boolean(data.planned);
    case "running":
      return Boolean(data.status) && RUNNING_STATUSES.has(data.status!);
    case "done":
      return data.status === "completed";
    case "failed":
      return data.status === "error";
  }
}

/** Minimap dot colour by node semantics. */
function minimapColor(node: Node): string {
  if (node.type === "stage") return "transparent";
  const data = node.data as TaskGraphNodeData;
  if (data.isRoot) return "hsl(var(--muted-foreground) / 0.8)";
  if (data.planned) return "hsl(var(--muted-foreground) / 0.15)";
  if (data.status === "error") return "hsl(var(--destructive) / 0.7)";
  return "hsl(var(--muted-foreground) / 0.4)";
}

/* --------------------------------------------------------------- placeholders */
/* Out of scope for this capture: node renderer kit, dagre layout, icons, toast. */
declare const nodeTypes: Record<string, unknown>;
declare function getNodesBounds(nodes: Node[]): unknown;
declare function getViewportForBounds(
  bounds: unknown,
  width: number,
  height: number,
  minZoom: number,
  maxZoom: number,
  padding: number,
): { x: number; y: number; zoom: number };
declare const toast: { error: (msg: string) => void };
declare function SearchIcon(props: { className?: string; "aria-hidden"?: string }): JSX.Element;
declare function DownloadIcon(props: { className?: string }): JSX.Element;
declare function LayoutLRIcon(props: { className?: string }): JSX.Element;
declare function LayoutTBIcon(props: { className?: string }): JSX.Element;
