/**
 * Task-graph layout — reconstructed from Biomni chunk 7676 (module 45422).
 *
 * Dagre-based. Handles the four things that make this graph readable:
 *   1. containment (`starts`) edges that duplicate a real dependency are laid
 *      out but rendered invisible, so hover-focus still walks them
 *   2. a `uses` edge is dropped from layout when a `branch` edge already links
 *      the same pair (the branch is the semantically stronger one)
 *   3. a `branch` edge that would introduce a cycle is removed from dagre and
 *      rendered as an animated straight edge instead — the layout stays a DAG,
 *      the picture stays truthful
 *   4. duplicated edge labels are shown once (first occurrence wins)
 *
 * Geometry constants below are taken verbatim from the bundle.
 */
import dagre from "dagre";
import type { Edge, Node } from "reactflow";

import type { TaskGraph, TaskGraphEdge, TaskGraphNode } from "./task-graph-types";

/** Fixed node width — the layout and the node component both hard-code it. */
export const NODE_WIDTH = 232;

/** Rank/edge spacing per layout direction. */
const RANK_SPACING = {
  TB: { nodesep: 20, ranksep: 64 },
  LR: { nodesep: 18, ranksep: 88 },
} as const;

/** Edge styling per semantic kind. */
const EDGE_STYLE = {
  starts: { stroke: "hsl(var(--muted-foreground) / 0.55)", strokeWidth: 1.25 },
  uses: { strokeDasharray: "6 4", stroke: "hsl(var(--foreground) / 0.7)", strokeWidth: 1.5 },
  branch: { stroke: "rgb(217 119 6)", strokeWidth: 1.75 },
} as const;

/** First 5 words, hard cap 28 chars, ellipsis when truncated. */
function truncateLabel(label: string): string {
  let out = label.trim().split(/\s+/).slice(0, 5).join(" ");
  if (out.length > 28) out = out.slice(0, 27).trimEnd();
  return out === label.trim() ? out : `${out}…`;
}

export function layoutTaskGraph(
  nodes: TaskGraphNode[],
  edges: TaskGraphEdge[],
  direction: "LR" | "TB",
): TaskGraph {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: direction, ...RANK_SPACING[direction] });
  g.setDefaultEdgeLabel(() => ({}));

  const ids = new Set(nodes.map((n) => n.id));
  for (const node of nodes) g.setNode(node.id, { width: NODE_WIDTH, height: node.height });

  // (2) a branch edge supersedes a uses edge between the same pair
  const branchPairs = new Set(
    edges.filter((e) => e.kind === "branch").map((e) => `${e.source}->${e.target}`),
  );
  const visible = edges.filter(
    (e) =>
      ids.has(e.source) &&
      ids.has(e.target) &&
      !(e.kind === "uses" && branchPairs.has(`${e.source}->${e.target}`)),
  );

  // (1) hide containment edges into nodes that already have a real dependency
  const rootIds = new Set(nodes.filter((n) => n.data.isRoot).map((n) => n.id));
  const hasRealIncoming = new Set(
    visible
      .filter((e) => (e.kind === "uses" || e.kind === "branch") && !rootIds.has(e.source))
      .map((e) => e.target),
  );
  const hidden = new Set(
    visible
      .filter((e) => e.kind === "starts" && rootIds.has(e.source) && hasRealIncoming.has(e.target))
      .map((e) => e.id),
  );

  // (4) keep the label only on the first edge carrying it
  const seenLabels = new Set<string>();
  const keepsLabel = new Set<string>();
  for (const edge of visible) {
    if (!edge.label) continue;
    const outKey = `out:${edge.source}:${edge.label}`;
    const inKey = `in:${edge.target}:${edge.label}`;
    if (!seenLabels.has(outKey) && !seenLabels.has(inKey)) keepsLabel.add(edge.id);
    seenLabels.add(outKey);
    seenLabels.add(inKey);
  }

  // (3) lay out, dropping branch edges that would close a cycle
  const backEdges = new Set<string>();
  for (const edge of visible) {
    if (edge.source === edge.target || hidden.has(edge.id)) continue;

    const label = edge.label && keepsLabel.has(edge.id) ? truncateLabel(edge.label) : null;
    g.setEdge(
      edge.source,
      edge.target,
      label ? { width: 5.5 * label.length + 12, height: 16, labelpos: "c" } : {},
    );

    if (edge.kind === "branch" && !dagre.graphlib.alg.isAcyclic(g)) {
      g.removeEdge(edge.source, edge.target);
      backEdges.add(edge.id);
    }
  }

  dagre.layout(g);

  const laidOutNodes: Node[] = nodes.map((node) => {
    const { x, y, height } = g.node(node.id);
    return {
      id: node.id,
      type: "flow",
      position: { x: x - NODE_WIDTH / 2, y: y - height / 2 },
      initialWidth: NODE_WIDTH,
      initialHeight: height,
      data: { ...node.data, direction },
    };
  });

  return {
    nodes: laidOutNodes,
    stages: buildStageBoxes(nodes, g, direction),
    edges: visible.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      data: { kind: edge.kind, fullLabel: edge.label ?? null },
      label: edge.label && keepsLabel.has(edge.id) ? truncateLabel(edge.label) : undefined,
      labelStyle: { fontSize: 10, fill: "hsl(var(--foreground))" },
      labelShowBg: true,
      labelBgStyle: { fill: "hsl(var(--background))", fillOpacity: 0.95 },
      labelBgPadding: [4, 2] as [number, number],
      labelBgBorderRadius: 3,
      // A back edge cannot be routed by dagre, so it is drawn straight + animated
      // to signal "this arrow closes a loop".
      type: backEdges.has(edge.id) ? "default" : "smoothstep",
      animated: backEdges.has(edge.id),
      style: EDGE_STYLE[edge.kind],
      markerEnd: { type: "arrowclosed", width: 14, height: 14 } as Edge["markerEnd"],
      ...(hidden.has(edge.id) ? { hidden: true } : {}),
    })),
  };
}

/**
 * Stage lanes: nodes sharing `data.stage` get a dashed background box.
 * Boxes are emitted per contiguous run of equal rank coordinates, so a stage
 * that spans two rows produces two boxes rather than one huge rectangle.
 */
function buildStageBoxes(
  nodes: TaskGraphNode[],
  g: dagre.graphlib.Graph,
  direction: "LR" | "TB",
): Node[] {
  const coord = (id: string) =>
    Math.round(direction === "LR" ? g.node(id).x : g.node(id).y);

  const ranks = [...new Set(nodes.map((n) => coord(n.id)))].sort((a, b) => a - b);
  const stageNames = [...new Set(nodes.flatMap((n) => (n.data.stage ? [n.data.stage] : [])))];
  const boxes: Node[] = [];

  for (const stage of stageNames) {
    const members = nodes.filter((n) => n.data.stage === stage);
    const memberRanks = new Set(members.map((n) => coord(n.id)));
    let bucket: string[] = [];

    const flush = () => {
      if (bucket.length === 0) return;
      const rects = bucket.map((id) => g.node(id));
      const minX = Math.min(...rects.map((r) => r.x - NODE_WIDTH / 2));
      const maxX = Math.max(...rects.map((r) => r.x + NODE_WIDTH / 2));
      const minY = Math.min(...rects.map((r) => r.y - r.height / 2));
      const maxY = Math.max(...rects.map((r) => r.y + r.height / 2));
      boxes.push({
        id: `stage:${boxes.length}:${stage}`,
        type: "stage",
        position: { x: minX - 14, y: minY - 14 - 22 },
        selectable: false,
        draggable: false,
        zIndex: -1,
        data: { label: stage, width: maxX - minX + 28, height: maxY - minY + 28 + 22 },
      });
      bucket = [];
    };

    for (const rank of ranks) {
      if (!memberRanks.has(rank)) {
        flush();
        continue;
      }
      bucket.push(...members.filter((n) => coord(n.id) === rank).map((n) => n.id));
    }
    flush();
  }

  return boxes;
}
