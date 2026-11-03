/**
 * Child-task graph — reconstructed from Biomni chunk 5564 (module 35052).
 *
 * This is the *other* graph. `swarm-plan-model.ts` builds a picture from the
 * plan alone; this one merges three sources into a single graph:
 *
 *   1. real child sessions (`child-task-tree` query) — the nodes you can click
 *   2. the plan's unmatched slots — dashed "planned" placeholders
 *   3. the plan's step/decision nodes — no session behind them at all
 *
 * The interesting part is not the merge, it is the **fan-out pairing**: a plan
 * task that says `count: 6` becomes six real sessions, and a downstream task
 * that also fans out must be wired sample-by-sample rather than all-to-all.
 * See `pairFanOut` — it is the reason the picture stays readable at 30+ nodes.
 *
 * Everything below is a literal transcription of the bundle: constant values,
 * regexes, comparison directions and the order of the ternary branches are all
 * as shipped. Names and types are ours.
 *
 * One signature note: the shipped builder also accepts `direction` and passes
 * it straight through to the layout call it makes internally. We split those
 * two concerns — pass `direction` to `layoutTaskGraph` instead.
 */
import type { SwarmPlan, SwarmPlanTask } from "./swarm-plan-model";
import { effectiveCounts } from "./swarm-plan-model";
import { nodeHeight } from "./task-graph-node";
import type { TaskGraphEdge, TaskGraphNode, TaskGraphNodeData } from "./task-graph-types";

/* ------------------------------------------------------------------ *
 * Constants — all taken verbatim
 * ------------------------------------------------------------------ */

/** Synthetic id of the node that represents the current task itself. */
export const CHILD_ROOT_ID = "__root__" as const;

/** Prefix that turns a plan task name into a synthetic node id. */
export const PLANNED_ID_PREFIX = "plan:" as const;

/** Statuses that mean "this session is still doing work" (module 22600 `r4`). */
const LIVE_STATUSES = new Set(["running", "pausing", "queued"]);

/**
 * Statuses that mean "the run as a whole is in flight" (module 35052 `nm`).
 *
 * Note this is *not* the same set as `LIVE_STATUSES`: `pending` appears here
 * but not there, and `pausing` appears in both. Two different questions —
 * "is this session busy" vs "should planned steps light up".
 */
const PLANNING_ACTIVE_STATUSES = new Set(["running", "pending", "queued", "pausing"]);

/** Shared defaults spread into every node's data (module 9745 `o`). */
const NODE_DEFAULTS: TaskGraphNodeData = {
  kind: "task",
  label: "",
  fullName: "",
  role: null,
  note: null,
  output: null,
  stage: null,
  status: null,
  planned: false,
  count: 1,
  todosDone: 0,
  todosTotal: 0,
  todos: [],
  expanded: false,
  onToggleTodos: null,
  childCount: 0,
  childrenCollapsed: false,
  onToggleChildren: null,
  href: null,
  isRoot: false,
};

/** `nodeHeight` defaults (module 35052 `np`). */
const HEIGHT_DEFAULTS = {
  role: null,
  note: null,
  todos: [] as unknown[],
  expanded: false,
  childCount: 0,
};

/* ------------------------------------------------------------------ *
 * Types
 * ------------------------------------------------------------------ */

/** One child session as returned by the `child-task-tree` query. */
export interface ChildSession {
  session_id: string;
  parent_session_id: string | null;
  session_name: string | null;
  /** The plan task name this session was spawned for, when known. */
  task_name?: string | null;
  session_status: string;
  role?: string | null;
  project_id: string;
  /** Names of the sibling tasks this one builds on. */
  builds_on?: string[] | null;
  todos?: unknown[];
  todos_done?: number;
  todos_total?: number;
}

/** Collapse state. `collapsedByDefault` is inverted for the root node. */
export interface CollapseState {
  collapsedByDefault: boolean;
  toggled: Set<string>;
}

/** Everything the graph needs from the caller. */
export interface ChildTaskGraphInput {
  sessions: ChildSession[];
  /** Session id of the task whose children we are drawing. */
  rootId: string;
  /** Display label for the root node (usually the task's own name). */
  rootLabel: string;
  plan?: SwarmPlan | null;
  rootStatus?: string | null;
  expandedId?: string | null;
  onToggleTodos?: ((id: string) => void) | null;
  collapse?: CollapseState | null;
  onToggleChildren?: ((id: string) => void) | null;
}

/** What `buildChildTaskGraph` hands to the canvas. */
export interface ChildTaskGraphResult {
  nodes: TaskGraphNode[];
  edges: TaskGraphEdge[];
}

/* ------------------------------------------------------------------ *
 * Status helpers (module 59320)
 * ------------------------------------------------------------------ */

/** A finished session that still has busy children is shown as running. */
function hasActiveChildren(session: Pick<ChildSession, "session_status"> & { active_child_count?: number }): boolean {
  return !LIVE_STATUSES.has(session.session_status) && (session.active_child_count ?? 0) > 0;
}

/** Status as the badge should render it, not as the API reports it. */
function displayStatus(session: { session_status: string; active_child_count?: number }): string {
  return hasActiveChildren(session) ? "running" : session.session_status;
}

/** Bottom-up count of busy descendants, keyed by parent id. */
function countActiveChildren(sessions: ChildSession[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const session of [...sessions].reverse()) {
    const status = displayStatus({
      session_status: session.session_status,
      active_child_count: counts.get(session.session_id) ?? 0,
    });
    if (LIVE_STATUSES.has(status)) {
      const parent = session.parent_session_id as string;
      counts.set(parent, (counts.get(parent) ?? 0) + 1);
    }
  }
  return counts;
}

/* ------------------------------------------------------------------ *
 * Collapse helpers (module 35052)
 * ------------------------------------------------------------------ */

/**
 * The root is the odd one out: its `collapsedByDefault` is meaningless, only
 * an explicit toggle counts. Every other node flips the default.
 */
function isCollapsed(state: CollapseState, id: string): boolean {
  return id === CHILD_ROOT_ID ? state.toggled.has(id) : state.collapsedByDefault !== state.toggled.has(id);
}

/* ------------------------------------------------------------------ *
 * Name helpers (module 61780)
 * ------------------------------------------------------------------ */

/** First separator wins: `": "`, `" - "`, `" – "`, `" — "`. */
const LABEL_SEPARATOR = /^(.{1,60}?)(?::\s+|\s+[-–—]\s+)(?=\S)/;

/**
 * Longest prefix shared by *all* sibling names and ending in a separator.
 *
 * Siblings named "Sample 1: QC" / "Sample 2: QC" have no such prefix (they
 * diverge before the separator), but "Cohort A: QC" / "Cohort A: cluster" do.
 * Returns null unless every name shares it and is strictly longer than it.
 */
export function commonLabelPrefix(names: (string | null | undefined)[]): string | null {
  const present = names.filter((n): n is string => Boolean(n));
  if (present.length < 2 || present.length !== names.length) return null;
  const match = present[0].match(LABEL_SEPARATOR);
  if (!match) return null;
  const prefix = match[0];
  return present.every((n) => n.startsWith(prefix) && n.length > prefix.length) ? prefix : null;
}

/** Strip the shared prefix so the card shows only the distinguishing part. */
export function stripLabelPrefix(name: string, prefix: string | null): string {
  return prefix && name.startsWith(prefix) ? name.slice(prefix.length) : name;
}

/* ------------------------------------------------------------------ *
 * Plan ↔ session matching (module 35052)
 * ------------------------------------------------------------------ */

/**
 * A session belongs to a plan task when its `task_name` starts with the task
 * name *and* the next character is a boundary — so "QC gate" matches
 * "QC gate 3" and "QC gate: rerun", but not "QC gateway".
 */
function taskNameMatches(sessionTaskName: string | null | undefined, planTaskName: string): boolean {
  const a = sessionTaskName?.trim().toLowerCase();
  const b = planTaskName.trim().toLowerCase();
  if (!a?.startsWith(b)) return false;
  return a.length === b.length || /^[\s:\-–—_#(\[\d]/.test(a.slice(b.length));
}

/** Most specific (longest) matching `kind: "task"` plan entry wins. */
function matchPlanTask(session: ChildSession, plan: SwarmPlan): SwarmPlanTask | null {
  let best: SwarmPlanTask | null = null;
  for (const task of plan.tasks) {
    if (task.kind !== "task") continue;
    if (!taskNameMatches(session.task_name, task.name)) continue;
    if (!best || task.name.trim().length > best.name.trim().length) best = task;
  }
  return best;
}

/**
 * The part of `task_name` that distinguishes one instance from its siblings —
 * "Load and QC counts sample_a" -> "sample_a", "… 01" -> "1".
 *
 * Numeric suffixes are normalised through `Number` so "01" and "1" pair up.
 */
function sessionSuffix(session: ChildSession, task: SwarmPlanTask): string | null {
  const rest = (session.task_name ?? "")
    .trim()
    .slice(task.name.trim().length)
    .replace(/^[\s:\-–—_#(\[]+/, "")
    .replace(/[)\]]\s*$/, "")
    .trim()
    .toLowerCase();
  if (!rest) return null;
  return /^\d+$/.test(rest) ? String(Number(rest)) : rest;
}

/* ------------------------------------------------------------------ *
 * Fan-out pairing
 * ------------------------------------------------------------------ */

/**
 * Wire N sources to M targets.
 *
 * - 1×N or N×1: plain cross product.
 * - N×M: first try to pair by suffix (sample 1 → sample 1). Whatever is left
 *   over is zipped round-robin against the sources that were not consumed.
 *
 * The round-robin fallback is what keeps the graph connected when the backend
 * names things inconsistently — without it you would get isolated clusters.
 */
export function pairFanOut(
  sources: string[],
  targets: string[],
  suffixOf: Map<string, string>,
): [string, string][] {
  if (sources.length <= 1 || targets.length <= 1) {
    return sources.flatMap((s) => targets.map((t) => [s, t] as [string, string]));
  }

  const sourceBySuffix = new Map<string, string>();
  for (const source of sources) {
    const suffix = suffixOf.get(source);
    if (suffix === undefined || sourceBySuffix.has(suffix)) continue;
    sourceBySuffix.set(suffix, source);
  }

  const pairs: [string, string][] = [];
  const consumed = new Set<string>();
  const leftovers: string[] = [];

  for (const target of targets) {
    const suffix = suffixOf.get(target);
    const source = suffix === undefined ? undefined : sourceBySuffix.get(suffix);
    if (source) {
      pairs.push([source, target]);
      consumed.add(source);
    } else {
      leftovers.push(target);
    }
  }
  if (leftovers.length === 0) return pairs;

  const free = sources.filter((s) => !consumed.has(s));
  const pool = free.length > 0 ? free : sources;
  const rounds = Math.max(leftovers.length, free.length);
  for (let i = 0; i < rounds; i += 1) {
    pairs.push([pool[i % pool.length], leftovers[i % leftovers.length]]);
  }
  return pairs;
}

/* ------------------------------------------------------------------ *
 * Visibility
 * ------------------------------------------------------------------ */

/**
 * Sessions reachable from the root without crossing a collapsed node.
 *
 * Breadth-first, so the result is level order — not the order the API
 * returned. The root session itself is never included.
 */
function collectVisibleSessions(
  sessions: ChildSession[],
  rootId: string,
  childrenByParent: Map<string, ChildSession[]>,
  collapse: CollapseState | null,
): ChildSession[] {
  if (!collapse) return [...sessions];
  if (isCollapsed(collapse, CHILD_ROOT_ID)) return [];

  const out: ChildSession[] = [];
  const queue = [...(childrenByParent.get(rootId) ?? [])];
  while (queue.length > 0) {
    const session = queue.shift() as ChildSession;
    out.push(session);
    if (!isCollapsed(collapse, session.session_id)) {
      queue.push(...(childrenByParent.get(session.session_id) ?? []));
    }
  }
  return out;
}

/**
 * Keep placeholders whose parent chain is visible. Iterates to a fixed point
 * because a placeholder can sit several levels below another one.
 */
function filterPlaceholders(
  placeholders: Placeholder[],
  visibleIds: Set<string>,
  collapse: CollapseState | null,
): Placeholder[] {
  const expanded = (id: string) => !collapse || !isCollapsed(collapse, id);
  const keep = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const placeholder of placeholders) {
      if (keep.has(placeholder.id)) continue;
      const parentVisible =
        keep.has(placeholder.parentId) ||
        ((placeholder.parentId === CHILD_ROOT_ID || visibleIds.has(placeholder.parentId)) &&
          expanded(placeholder.parentId));
      if (parentVisible) {
        keep.add(placeholder.id);
        changed = true;
      }
    }
  }
  return placeholders.filter((p) => keep.has(p.id));
}

/* ------------------------------------------------------------------ *
 * Plan overlay
 * ------------------------------------------------------------------ */

interface Placeholder {
  id: string;
  name: string;
  role: string | null;
  note: string | null;
  stage: string | null;
  count: number;
  parentId: string;
}

interface ProcessNode {
  id: string;
  name: string;
  kind: "step" | "decision";
  note: string | null;
  stage: string | null;
  status: string | null;
}

interface PlanOverlay {
  placeholders: Placeholder[];
  process: ProcessNode[];
  /** session id -> stage, for the sessions that matched a plan task. */
  stageOf: Map<string, string>;
  edges: TaskGraphEdge[];
}

/**
 * Turn the plan into extra nodes and edges on top of the real sessions.
 *
 * Three node kinds come out of here:
 *   - `placeholders` — plan tasks with slots not yet filled by a session
 *   - `process`      — step / decision entries, which never have a session
 *   - `stageOf`      — stage labels for the sessions that did match
 */
function buildPlanOverlay(
  plan: SwarmPlan,
  sessions: ChildSession[],
  rootId: string,
  rootStatus: string | null,
): PlanOverlay {
  const matched = new Map<string, ChildSession[]>(plan.tasks.map((t) => [t.name, []]));
  const suffixOf = new Map<string, string>();

  for (const session of sessions) {
    const task = matchPlanTask(session, plan);
    if (!task) continue;
    matched.get(task.name)?.push(session);
    const suffix = sessionSuffix(session, task);
    if (suffix !== null) suffixOf.set(session.session_id, suffix);
  }

  // expected instances minus the ones that already exist
  const expected = effectiveCounts(plan);
  const missing = (task: SwarmPlanTask) =>
    (expected.get(task.name) ?? task.count) - (matched.get(task.name) ?? []).length;

  // a task keeps a placeholder id as long as one slot is still unfilled;
  // step/decision entries always get one, because they never have a session
  const idsByTask = new Map<string, string[]>();
  for (const task of plan.tasks) {
    const real = (matched.get(task.name) ?? []).map((s) => s.session_id);
    const placeholder =
      task.kind !== "task" || missing(task) > 0 ? [`${PLANNED_ID_PREFIX}${task.name}`] : [];
    idsByTask.set(task.name, [...real, ...placeholder]);
  }
  const idsOf = (name: string) => idsByTask.get(name) ?? [];

  const edges: TaskGraphEdge[] = [];
  const seen = new Set<string>();
  const push = (edge: TaskGraphEdge) => {
    if (seen.has(edge.id) || edge.source === edge.target) return;
    seen.add(edge.id);
    edges.push(edge);
  };

  for (const task of plan.tasks) {
    for (const dependency of task.builds_on) {
      for (const [source, target] of pairFanOut(idsOf(dependency.name), idsOf(task.name), suffixOf)) {
        push({ id: `uses:${source}->${target}`, source, target, kind: "uses", label: dependency.label ?? null });
      }
    }
    for (const source of idsOf(task.name)) {
      for (const branch of task.next) {
        for (const target of idsOf(branch.name)) {
          push({ id: `branch:${source}->${target}`, source, target, kind: "branch", label: branch.when ?? null });
        }
      }
    }
  }

  const stageOf = new Map<string, string>();
  for (const task of plan.tasks) {
    if (!task.stage) continue;
    for (const session of matched.get(task.name) ?? []) stageOf.set(session.session_id, task.stage);
  }

  const placeholders: Placeholder[] = plan.tasks
    .filter((t) => t.kind === "task" && missing(t) > 0)
    .map((t) => ({
      id: `${PLANNED_ID_PREFIX}${t.name}`,
      name: t.name,
      role: t.role ?? null,
      note: t.note ?? null,
      stage: t.stage ?? null,
      count: missing(t),
      parentId: (t.under && idsOf(t.under)[0]) || rootId,
    }));

  const statusOf = computeProcessStatus(plan, edges, sessions, idsOf, rootStatus);

  const process: ProcessNode[] = plan.tasks
    .filter((t) => t.kind !== "task")
    .map((t) => {
      const id = `${PLANNED_ID_PREFIX}${t.name}`;
      return {
        id,
        name: t.name,
        kind: t.kind as "step" | "decision",
        note: t.note ?? null,
        stage: t.stage ?? null,
        status: statusOf.get(id) ?? null,
      };
    });

  return { placeholders, process, stageOf, edges };
}

/**
 * Infer a status for every step/decision node, since no session backs them.
 *
 * The rules, in order:
 *   - completed if anything downstream already exists or is completed, or the
 *     whole run finished and every upstream dependency is done
 *   - running if every upstream is done and the run itself is still in flight
 *   - otherwise null, which the card renders as "Planned"
 *
 * "Upstream" only counts `uses` edges and `branch` edges coming from an
 * earlier task in the plan — a branch from a later task is a loop-back and
 * must not gate the status.
 */
function computeProcessStatus(
  plan: SwarmPlan,
  edges: TaskGraphEdge[],
  sessions: ChildSession[],
  idsOf: (name: string) => string[],
  rootStatus: string | null,
): Map<string, string | null> {
  const sessionStatus = new Map(sessions.map((s) => [s.session_id, s.session_status]));
  const rankOf = new Map<string, number>();
  plan.tasks.forEach((task, index) => {
    for (const id of idsOf(task.name)) rankOf.set(id, index);
  });

  const statusOf = new Map<string, string | null>();
  plan.tasks.forEach((task, index) => {
    if (task.kind === "task") return;
    const id = `${PLANNED_ID_PREFIX}${task.name}`;

    const incoming = edges.filter(
      (e) =>
        e.target === id &&
        (e.kind === "uses" ||
          (e.kind === "branch" && (rankOf.get(e.source) ?? Number.POSITIVE_INFINITY) < index)),
    );
    const outgoing = edges.filter(
      (e) =>
        e.source === id && (rankOf.get(e.target) ?? Number.POSITIVE_INFINITY) > index,
    );

    const upstreamDone = incoming.every(
      (e) => (sessionStatus.get(e.source) ?? statusOf.get(e.source)) === "completed",
    );
    const downstreamStarted = outgoing.some(
      (e) => sessionStatus.has(e.target) || statusOf.get(e.target) === "completed",
    );

    if (downstreamStarted || (rootStatus === "completed" && upstreamDone)) {
      statusOf.set(id, "completed");
    } else if (upstreamDone && rootStatus && PLANNING_ACTIVE_STATUSES.has(rootStatus)) {
      statusOf.set(id, "running");
    } else {
      statusOf.set(id, null);
    }
  });
  return statusOf;
}

/* ------------------------------------------------------------------ *
 * Edge helpers
 * ------------------------------------------------------------------ */

/** Containment edge. Its id is just `source->target` — no kind prefix. */
function startsEdge(source: string, target: string): TaskGraphEdge {
  return { id: `${source}->${target}`, source, target, kind: "starts", label: null };
}

/**
 * Drop edges with an endpoint that is not on the canvas, and merge duplicates
 * by id — keeping the first, but back-filling a label if the first was bare.
 */
function dedupeEdges(nodeIds: Set<string>, edges: TaskGraphEdge[]): TaskGraphEdge[] {
  const out = new Map<string, TaskGraphEdge>();
  for (const edge of edges) {
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) continue;
    const previous = out.get(edge.id);
    if (previous) {
      if (!previous.label && edge.label) out.set(edge.id, { ...previous, label: edge.label });
    } else {
      out.set(edge.id, edge);
    }
  }
  return [...out.values()];
}

/**
 * `uses` edges between real sessions, read off each session's `builds_on`.
 *
 * The dependency is named by plan task name, so it resolves either to a
 * sibling session spawned for that task, or to a synthetic node id.
 */
function sessionUsesEdges(
  visible: ChildSession[],
  childrenByParent: Map<string, ChildSession[]>,
  nodeIds: Set<string>,
  syntheticIdByName: Map<string, string>,
): TaskGraphEdge[] {
  const out: TaskGraphEdge[] = [];
  for (const session of visible) {
    if (!session.builds_on?.length) continue;
    const siblingByTaskName = new Map(
      (childrenByParent.get(session.parent_session_id as string) ?? [])
        .filter((s) => s.task_name)
        .map((s) => [s.task_name as string, s.session_id]),
    );
    for (const dependency of session.builds_on) {
      const source = siblingByTaskName.get(dependency) ?? syntheticIdByName.get(dependency);
      if (source && source !== session.session_id && nodeIds.has(source)) {
        out.push({ id: `uses:${source}->${session.session_id}`, source, target: session.session_id, kind: "uses", label: null });
      }
    }
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * The builder
 * ------------------------------------------------------------------ */

export function buildChildTaskGraph({
  sessions,
  rootId,
  rootLabel,
  plan = null,
  rootStatus = null,
  expandedId = null,
  onToggleTodos = null,
  collapse = null,
  onToggleChildren = null,
}: ChildTaskGraphInput): ChildTaskGraphResult {
  const childrenByParent = new Map<string, ChildSession[]>();
  for (const session of sessions) {
    const key = session.parent_session_id as string;
    const siblings = childrenByParent.get(key) ?? [];
    siblings.push(session);
    childrenByParent.set(key, siblings);
  }

  const visible = collectVisibleSessions(sessions, rootId, childrenByParent, collapse);
  const visibleIds = new Set(visible.map((s) => s.session_id));

  const activeChildren = countActiveChildren(sessions);
  const rootNodeStatus = rootStatus
    ? displayStatus({
        session_status: rootStatus,
        active_child_count: activeChildren.get(rootId) ?? 0,
      })
    : null;

  const overlay = plan ? buildPlanOverlay(plan, sessions, rootId, rootNodeStatus) : null;

  const placeholders = overlay ? filterPlaceholders(overlay.placeholders, visibleIds, collapse) : [];
  const rootExpanded = !collapse || !isCollapsed(collapse, CHILD_ROOT_ID);
  const process = overlay && rootExpanded ? overlay.process : [];

  // shared prefix per sibling group, so cards show "QC" instead of "Cohort A: QC"
  const prefixByParent = new Map<string, string | null>(
    [...childrenByParent].map(([parent, kids]) => [
      parent,
      commonLabelPrefix(kids.map((k) => k.session_name)),
    ]),
  );

  const rootChildCount = childrenByParent.get(rootId)?.length ?? 0;

  const rootNode: TaskGraphNode = {
    id: CHILD_ROOT_ID,
    data: {
      ...NODE_DEFAULTS,
      kind: "root",
      label: rootLabel,
      fullName: rootLabel,
      status: rootNodeStatus,
      childCount: rootChildCount,
      childrenCollapsed: !!collapse && isCollapsed(collapse, CHILD_ROOT_ID),
      onToggleChildren: onToggleChildren ? () => onToggleChildren(CHILD_ROOT_ID) : null,
      isRoot: true,
    },
    height: nodeHeight({ ...HEIGHT_DEFAULTS, kind: "root", childCount: rootChildCount }),
  };

  const sessionNodes: TaskGraphNode[] = visible.map((session) => {
    const childCount = childrenByParent.get(session.session_id)?.length ?? 0;
    const expanded = session.session_id === expandedId;
    return {
      id: session.session_id,
      data: {
        ...NODE_DEFAULTS,
        kind: "task",
        label: stripLabelPrefix(
          session.session_name ?? "",
          prefixByParent.get(session.parent_session_id as string) ?? null,
        ),
        fullName: session.session_name ?? "",
        role: session.role ?? null,
        stage: overlay?.stageOf.get(session.session_id) ?? null,
        status: displayStatus({
          session_status: session.session_status,
          active_child_count: activeChildren.get(session.session_id) ?? 0,
        }),
        todosDone: session.todos_done,
        todosTotal: session.todos_total,
        todos: session.todos ?? [],
        expanded,
        onToggleTodos: onToggleTodos ? () => onToggleTodos(session.session_id) : null,
        childCount,
        childrenCollapsed: !!collapse && isCollapsed(collapse, session.session_id),
        onToggleChildren: onToggleChildren ? () => onToggleChildren(session.session_id) : null,
        href: `/projects/${session.project_id}/tasks/${session.session_id}`,
      },
      height: nodeHeight({
        ...HEIGHT_DEFAULTS,
        kind: "task",
        role: session.role ?? null,
        todos: session.todos ?? [],
        expanded,
        childCount,
      }),
    };
  });

  const placeholderNodes: TaskGraphNode[] = placeholders.map((placeholder) => ({
    id: placeholder.id,
    data: {
      ...NODE_DEFAULTS,
      kind: "task",
      label: placeholder.name,
      fullName: placeholder.name,
      role: placeholder.role,
      note: placeholder.note,
      stage: placeholder.stage,
      planned: true,
      count: placeholder.count,
    },
    height: nodeHeight({ ...HEIGHT_DEFAULTS, kind: "task", role: placeholder.role, note: placeholder.note }),
  }));

  const processNodes: TaskGraphNode[] = process.map((entry) => ({
    id: entry.id,
    data: {
      ...NODE_DEFAULTS,
      kind: entry.kind,
      label: entry.name,
      fullName: entry.name,
      note: entry.note,
      stage: entry.stage,
      status: entry.status,
      planned: entry.status === null,
    },
    height: nodeHeight({ ...HEIGHT_DEFAULTS, kind: entry.kind, note: entry.note }),
  }));

  const nodes = [rootNode, ...sessionNodes, ...placeholderNodes, ...processNodes];
  const nodeIds = new Set(nodes.map((n) => n.id));
  const sessionIdSet = new Set(sessions.map((s) => s.session_id));
  const syntheticIdByName = new Map(
    [...placeholders, ...process].map((entry) => [entry.name, entry.id]),
  );

  const edges = dedupeEdges(nodeIds, [
    // containment: children hang off the root or off a real parent session
    ...visible.flatMap((session) => {
      const parent =
        session.parent_session_id === rootId ? CHILD_ROOT_ID : (session.parent_session_id as string);
      return parent === CHILD_ROOT_ID || sessionIdSet.has(parent)
        ? [startsEdge(parent, session.session_id)]
        : [];
    }),
    // placeholders hang off their plan parent (or the root)
    ...placeholders.map((placeholder) => startsEdge(placeholder.parentId, placeholder.id)),
    // a step/decision with no incoming plan edge still needs to be reachable
    ...process
      .filter((entry) => !overlay?.edges.some((e) => e.target === entry.id))
      .map((entry) => startsEdge(CHILD_ROOT_ID, entry.id)),
    ...sessionUsesEdges(visible, childrenByParent, nodeIds, syntheticIdByName),
    ...(overlay?.edges ?? []),
  ]);

  return { nodes, edges };
}
