/**
 * Map Biomni/Claude-style TodoWrite tool_call events into TaskDock todo rows.
 *
 * Captured replay still prefers fixture `session.todo`; this path feeds live
 * (and fixture-without-todo) sessions from message a1Events / traceEvents.
 */

export type DockTodoState = "done" | "running" | "pending";

export type DockTodoItem = {
  id?: string;
  label: string;
  state: DockTodoState;
};

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseArgs(value: unknown): Record<string, unknown> | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      return record(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return record(value) ? value : null;
}

function isTodoWriteName(name: unknown): boolean {
  if (typeof name !== "string" || !name) return false;
  return name.toLowerCase().replace(/[_-]/g, "") === "todowrite";
}

/** Biomni: completed/in_progress/pending; Claude: completed/in_progress/pending/cancelled. */
export function dockTodoState(status: unknown): DockTodoState {
  const value = typeof status === "string" ? status.toLowerCase().trim() : "";
  if (value === "completed" || value === "complete" || value === "done") return "done";
  if (value === "in_progress" || value === "running" || value === "active") return "running";
  return "pending";
}

function labelOf(step: Record<string, unknown>): string {
  for (const key of ["title", "content", "label", "text", "name"] as const) {
    const value = step[key];
    if (typeof value === "string") {
      const label = value.trim();
      if (label) return label.slice(0, 500);
    }
  }
  return "";
}

function idOf(step: Record<string, unknown>, index: number): string {
  if (typeof step.id === "string" && step.id.trim()) return step.id.trim().slice(0, 200);
  return `todo-${index}`;
}

/** One TodoWrite args blob → dock rows. Supports Biomni `steps` and Claude `todos`. */
export function dockTodosFromTodoWriteArgs(args: unknown): DockTodoItem[] {
  const parsed = parseArgs(args);
  if (!parsed) return [];
  const rawSteps = Array.isArray(parsed.steps)
    ? parsed.steps
    : Array.isArray(parsed.todos)
      ? parsed.todos
      : null;
  if (!rawSteps?.length) return [];
  const out: DockTodoItem[] = [];
  for (let index = 0; index < rawSteps.length; index += 1) {
    const step = rawSteps[index];
    if (!record(step)) continue;
    const label = labelOf(step);
    if (!label) continue;
    out.push({
      id: idOf(step, index),
      label,
      state: dockTodoState(step.status ?? step.state),
    });
  }
  return out;
}

function mergeFlag(args: unknown): boolean {
  const parsed = parseArgs(args);
  return parsed?.merge === true;
}

function isTodoWriteToolCall(event: unknown): event is Record<string, unknown> {
  if (!record(event)) return false;
  const type = typeof event.type === "string" ? event.type : typeof event.kind === "string" ? event.kind : "";
  if (type !== "tool_call" && type !== "tool_use" && type !== "tool_use_start") return false;
  return isTodoWriteName(event.name) || isTodoWriteName(event.tool);
}

/**
 * Fold TodoWrite tool_call events in chronological order.
 * Latest full list wins; `merge: true` (Claude) patches by id.
 */
export function dockTodosFromEvents(events: readonly unknown[]): DockTodoItem[] {
  let items: DockTodoItem[] = [];
  for (const event of events) {
    if (!isTodoWriteToolCall(event)) continue;
    const next = dockTodosFromTodoWriteArgs(event.args);
    if (!next.length) continue;
    if (mergeFlag(event.args) && items.length) {
      const byId = new Map(items.map((item) => [item.id ?? item.label, item]));
      for (const item of next) {
        byId.set(item.id ?? item.label, item);
      }
      items = [...byId.values()];
    } else {
      items = next;
    }
  }
  return items;
}

type MessageLike = {
  a1Events?: readonly unknown[] | null;
  traceEvents?: readonly unknown[] | null;
};

/** Message history (a1 + trace) then optional live stream events. Latest TodoWrite wins. */
export function dockTodosFromMessages(
  messages: readonly MessageLike[],
  liveEvents: readonly unknown[] = [],
): DockTodoItem[] {
  const events: unknown[] = [];
  for (const message of messages) {
    if (Array.isArray(message.a1Events)) events.push(...message.a1Events);
    if (Array.isArray(message.traceEvents)) events.push(...message.traceEvents);
  }
  if (liveEvents.length) events.push(...liveEvents);
  return dockTodosFromEvents(events);
}

type PlanApprovalStepLike = { label: string; state?: DockTodoState };
type PlanApprovalCardLike = { kind?: string; steps?: PlanApprovalStepLike[] };

function planApprovalSteps(messages: readonly { cards?: readonly unknown[] | null }[]): DockTodoItem[] {
  for (const message of messages) {
    if (!Array.isArray(message.cards)) continue;
    for (const card of message.cards) {
      if (!record(card) || card.kind !== "plan-approval") continue;
      const steps = (card as PlanApprovalCardLike).steps;
      if (!Array.isArray(steps) || !steps.length) continue;
      return steps.map((step, index) => ({
        id: `todo-${index}`,
        label: step.label,
        state: step.state ?? "pending",
      }));
    }
  }
  return [];
}

/**
 * TaskDock source of truth for one session:
 * fixture todo (captured replay) → TodoWrite events → plan-approval steps.
 */
export function sessionDockTodoItems(input: {
  fixtureTodo?: readonly DockTodoItem[] | null;
  messages?: readonly (MessageLike & { cards?: readonly unknown[] | null })[];
  liveEvents?: readonly unknown[];
}): DockTodoItem[] {
  if (input.fixtureTodo?.length) return [...input.fixtureTodo];
  const messages = input.messages ?? [];
  const fromWrite = dockTodosFromMessages(messages, input.liveEvents ?? []);
  if (fromWrite.length) return fromWrite;
  return planApprovalSteps(messages);
}
