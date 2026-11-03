/**
 * Shared types for the task-graph kit.
 *
 * Split out from the components so the layout / node / canvas / legend modules
 * can all agree on shapes without importing each other at runtime.
 */
import type { Edge, Node } from "reactflow";

export type TaskGraphKind = "root" | "task" | "step" | "decision";

export type SwarmEdgeKind = "starts" | "uses" | "branch";

/** Payload carried on every graph node. */
export interface TaskGraphNodeData {
  kind: TaskGraphKind;
  label: string;
  fullName: string;
  isRoot?: boolean;
  role?: string | null;
  note?: string | null;
  output?: string | null;
  stage?: string | null;
  /** Raw per-node fan-out; the multiplied value lives in `effectiveCounts`. */
  count?: number;
  planned?: boolean;
  status?: string | null;
  dimmed?: boolean;
  /** Injected by the layout so nodes can pick top/bottom vs left/right handles. */
  direction?: "LR" | "TB";
  todos?: unknown[];
  todosDone?: number;
  todosTotal?: number;
  expanded?: boolean;
  childCount?: number;
  childrenCollapsed?: boolean;
  href?: string | null;
  onToggleTodos?: ((id: string) => void) | null;
  onToggleChildren?: ((id: string) => void) | null;
}

/** Pre-layout node (what the model produces). */
export interface TaskGraphNode {
  id: string;
  data: TaskGraphNodeData;
  height: number;
}

/** Pre-layout edge (what the model produces). */
export interface TaskGraphEdge {
  id: string;
  source: string;
  target: string;
  kind: SwarmEdgeKind;
  label: string | null;
}

/** Post-layout graph handed to the canvas. */
export interface TaskGraph {
  nodes: Node[];
  edges: Edge[];
  /** Dashed background rectangles for stage lanes. */
  stages: Node[];
}
