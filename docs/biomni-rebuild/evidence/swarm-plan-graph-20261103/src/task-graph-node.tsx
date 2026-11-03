/**
 * Task-graph nodes — reconstructed from Biomni chunk 7676 (module 66661).
 *
 * Three exports:
 *   nodeHeight  -> feeds dagre, must stay in sync with the card's real height
 *   nodeTypes   -> { flow, stage }
 *
 * Card anatomy: [status] title [×N · Planned] / role / note / todo progress /
 * expanded todos / "N nested" toggle. `step` and `decision` render as pill-ish
 * cards (rounded-2xl, muted bg, 56px) while `task` renders as a plain card
 * (rounded-lg, 72px) — the height function encodes exactly that.
 */
import type { NodeProps } from "reactflow";
import { Handle, Position } from "reactflow";

import { useTranslations } from "next-intl";

import {
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  DecisionIcon,
  StepIcon,
  StatusBadge,
  TodoList,
} from "./ui-kit";
import { NODE_WIDTH } from "./task-graph-layout";

export interface FlowNodeData {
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

/**
 * Card height, mirrored from the CSS: base height + one line per optional
 * field + the nested-children row + the expanded todo list.
 */
export function nodeHeight({
  kind,
  role,
  note,
  todos,
  expanded,
  childCount,
}: {
  kind: string;
  role?: string | null;
  note?: string | null;
  todos: unknown[];
  expanded: boolean;
  childCount: number;
}): number {
  return (
    (kind === "step" || kind === "decision" ? 56 : 72) +
    16 * Number(Boolean(role)) +
    16 * Number(Boolean(note)) +
    22 * Number(childCount > 0) +
    (expanded && todos.length > 0 ? 12 + 20 * todos.length : 0)
  );
}

function FlowNode({ data }: NodeProps<FlowNodeData>) {
  const t = useTranslations("taskView");
  const vertical = data.direction === "TB";
  const isPill = data.kind === "step" || data.kind === "decision";

  const todoPercent =
    (data.todosTotal ?? 0) > 0 ? ((data.todosDone ?? 0) / data.todosTotal!) * 100 : null;
  const canToggleTodos = (data.todos?.length ?? 0) > 0 && data.onToggleTodos != null;
  const ToggleIcon = data.expanded ? ChevronUpIcon : ChevronDownIcon;
  const KindIcon = data.kind === "decision" ? DecisionIcon : StepIcon;

  return (
    <div
      className={[
        "flex flex-col gap-1 border bg-card px-3 py-2 text-left shadow-sm transition-opacity",
        isPill ? "rounded-2xl bg-muted/70" : "rounded-lg",
        data.kind === "decision" && "border-amber-600",
        data.isRoot && "border-primary bg-primary/10",
        data.planned && "border-dashed opacity-60 shadow-none",
        data.href && !data.planned && "cursor-pointer hover:border-primary/60",
        data.dimmed && "opacity-25",
      ]
        .filter(Boolean)
        .join(" ")}
      style={{ width: NODE_WIDTH, minHeight: isPill ? 56 : 72 }}
      data-testid={data.planned ? "child-task-graph-planned-node" : "child-task-graph-node"}
      data-kind={data.kind}
    >
      {!data.isRoot && (
        <Handle
          type="target"
          position={vertical ? Position.Top : Position.Left}
          className="!opacity-0"
        />
      )}

      <div className="flex min-h-6 items-center gap-2">
        {isPill && <KindIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
        {data.status && <StatusBadge status={data.status} tracksReadState={false} />}
        <span
          className="min-w-0 flex-1 truncate text-sm font-medium"
          title={data.fullName || undefined}
        >
          {data.label || t("untitledTask")}
        </span>
        {(data.planned || (data.count ?? 1) > 1) && (
          <span className="shrink-0 rounded bg-muted px-1.5 text-[11px] text-muted-foreground">
            {(data.count ?? 1) > 1 ? `×${data.count}` : ""}
            {(data.count ?? 1) > 1 && data.planned ? " · " : ""}
            {data.planned ? t("taskGraphPlanned") : ""}
          </span>
        )}
      </div>

      {data.role && (
        <span
          className="truncate text-[11px] text-muted-foreground"
          title={data.role}
          data-testid="child-task-graph-role"
        >
          {data.role}
        </span>
      )}

      {data.note && (
        <span className="truncate text-[11px] italic text-muted-foreground" title={data.note}>
          {data.note}
        </span>
      )}

      {todoPercent !== null && (
        <button
          type="button"
          disabled={!canToggleTodos}
          aria-expanded={data.expanded}
          onClick={(e) => {
            e.stopPropagation();
            data.onToggleTodos?.call(data, "");
          }}
          className="nodrag nopan flex w-full items-center gap-2 text-[11px] text-muted-foreground enabled:hover:text-foreground"
          data-testid="child-task-graph-todos-toggle"
        >
          {canToggleTodos && <ToggleIcon className="h-3 w-3 shrink-0" aria-hidden="true" />}
          <span className="shrink-0 tabular-nums">
            {t("childTaskTodos", { done: data.todosDone ?? 0, total: data.todosTotal ?? 0 })}
          </span>
          <span className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
            <span
              className="block h-full rounded-full bg-primary"
              style={{ width: `${todoPercent}%` }}
            />
          </span>
        </button>
      )}

      {data.expanded && data.todos && (
        <TodoList todos={data.todos} singleLine className="pb-1" />
      )}

      {(data.childCount ?? 0) > 0 && data.onToggleChildren && (
        <button
          type="button"
          aria-expanded={!data.childrenCollapsed}
          onClick={(e) => {
            e.stopPropagation();
            data.onToggleChildren?.call(data, "");
          }}
          className="nodrag nopan flex items-center gap-1 self-start rounded px-1 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
          data-testid="child-task-graph-children-toggle"
        >
          {data.childrenCollapsed ? (
            <ChevronRightIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronDownIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
          )}
          {t("startedTasksNested", { count: data.childCount ?? 0 })}
        </button>
      )}

      <Handle
        type="source"
        position={vertical ? Position.Bottom : Position.Right}
        className="!opacity-0"
      />
    </div>
  );
}

function StageNode({ data }: NodeProps<{ label: string; width: number; height: number }>) {
  return (
    <div
      className="pointer-events-none rounded-xl border border-dashed border-border bg-muted/20"
      style={{ width: data.width, height: data.height }}
      data-testid="swarm-flow-stage"
    >
      <span className="block px-3 pt-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        {data.label}
      </span>
    </div>
  );
}

export const nodeTypes = { flow: FlowNode, stage: StageNode };
