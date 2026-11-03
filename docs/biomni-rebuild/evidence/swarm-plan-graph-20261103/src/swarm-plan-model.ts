/**
 * Swarm plan data model — reconstructed from the Biomni web bundle.
 *
 * Source: chunk 5978 (module 11409), build deployed 2026-11-03 ~09:48 CST.
 * This module did NOT exist in the previous build (08:02 snapshot) — the whole
 * plan parser / edge builder / counter is new.
 *
 * Original exports (minified -> readable):
 *   p3 -> parseSwarmPlan      (string -> plan | null)
 *   Fs -> safeParseSwarmPlan  (unknown -> plan | null)
 *   IA -> buildSwarmEdges
 *   V3 -> effectiveCounts
 *   i6 -> countPlanTasks
 *   Ku -> PLAN_ROOT_ID
 *   Iu -> SWARM_SOURCE ("swarm")
 */
import { z } from "zod";

/** Where the plan came from; used as the graph's `source` tag. */
export const SWARM_SOURCE = "swarm" as const;

/** Synthetic root node every task graph hangs off. */
export const PLAN_ROOT_ID = "__plan_root__" as const;

/** Node kinds rendered by the swarm graph. */
export const SWARM_KINDS = ["task", "step", "decision"] as const;
export type SwarmKind = (typeof SWARM_KINDS)[number];

/** Edge kinds rendered by the swarm graph. */
export type SwarmEdgeKind = "starts" | "uses" | "branch";

const BuildsOnItem = z
  .union([
    z.string(),
    z.object({ name: z.string().min(1), label: z.string().nullish() }).strict(),
  ])
  .transform((v) => (typeof v === "string" ? { name: v, label: null } : v));

const NextItem = z
  .union([
    z.string(),
    z.object({ name: z.string().min(1), when: z.string().nullish() }).strict(),
  ])
  .transform((v) => (typeof v === "string" ? { name: v, when: null } : v));

const PlanTask = z
  .object({
    name: z.string().min(1),
    kind: z.enum(SWARM_KINDS).default("task"),
    role: z.string().nullish(),
    note: z.string().nullish(),
    output: z.string().nullish(),
    stage: z.string().nullish(),
    /** Upstream tasks whose results this task consumes. */
    builds_on: z.array(BuildsOnItem).default([]),
    /** Parent task id; decides where the `starts` edge originates. */
    under: z.string().nullish(),
    /** Fan-out factor (e.g. one task per sample); 1..1000. */
    count: z.number().int().min(1).max(1000).default(1),
    /** Outgoing decision branches. */
    next: z.array(NextItem).default([]),
  })
  .strict();

const SwarmPlanSchema = z
  .object({
    tasks: z.array(PlanTask).min(1),
    /** Loop condition rendered as "repeats if {condition}". */
    repeat_if: z.string().nullish(),
  })
  .strict();

export type SwarmPlanTask = z.infer<typeof PlanTask>;
export type SwarmPlan = z.infer<typeof SwarmPlanSchema>;

export interface SwarmEdge {
  source: string;
  target: string;
  kind: SwarmEdgeKind;
  label: string | null;
}

/**
 * Parse the raw `swarm_plan` field that ships on the task/session payload.
 * The backend stores it as a JSON string; malformed input degrades to null
 * and the graph simply does not render (no error surface for the user).
 */
export function parseSwarmPlan(source: string): SwarmPlan | null {
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    return null;
  }
  return safeParseSwarmPlan(value);
}

export function safeParseSwarmPlan(value: unknown): SwarmPlan | null {
  const parsed = SwarmPlanSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * Build the graph edges. Rules, in order:
 *  1. `task` kind always hangs off its `under` parent (or the synthetic root)
 *     with a `starts` edge — a task is a scheduling unit, not a data dependency.
 *  2. `step` / `decision` kinds only get a `starts` edge when they have no
 *     upstream dependency at all; otherwise the `uses` edge is their entry.
 *  3. Every declared `builds_on` becomes a `uses` edge (label carried through).
 *  4. Every declared `next` becomes a `branch` edge, labelled with `when`.
 * Self-references and unknown names are dropped silently.
 */
export function buildSwarmEdges(plan: SwarmPlan): SwarmEdge[] {
  const names = new Set(plan.tasks.map((t) => t.name));
  const edges: SwarmEdge[] = [];

  for (const task of plan.tasks) {
    const deps = task.builds_on.filter((d) => names.has(d.name) && d.name !== task.name);

    if (task.kind === "task") {
      const source = task.under && names.has(task.under) ? task.under : PLAN_ROOT_ID;
      edges.push({ source, target: task.name, kind: "starts", label: null });
    } else if (deps.length === 0) {
      edges.push({ source: PLAN_ROOT_ID, target: task.name, kind: "starts", label: null });
    }

    for (const dep of deps) {
      edges.push({ source: dep.name, target: task.name, kind: "uses", label: dep.label ?? null });
    }

    for (const nxt of task.next) {
      if (names.has(nxt.name)) {
        edges.push({ source: task.name, target: nxt.name, kind: "branch", label: nxt.when ?? null });
      }
    }
  }

  return edges;
}

/**
 * Effective task count per node: a task nested under another multiplies its own
 * `count` by every ancestor's `count` (a `count: 3` step under a `count: 5` task
 * really runs 15 times). Cycles are guarded by a visited set.
 */
export function effectiveCounts(plan: SwarmPlan): Map<string, number> {
  const byName = new Map(plan.tasks.map((t) => [t.name, t]));

  const walk = (task: SwarmPlanTask, seen: Set<string>): number => {
    const parent = task.under ? byName.get(task.under) : undefined;
    if (!parent || seen.has(parent.name)) return task.count;
    return task.count * walk(parent, new Set([...seen, task.name]));
  };

  return new Map(plan.tasks.map((t) => [t.name, walk(t, new Set([t.name]))]));
}

/** Headline number in the panel header: effective count of `task`-kind nodes only. */
export function countPlanTasks(plan: SwarmPlan): number {
  const counts = effectiveCounts(plan);
  return plan.tasks
    .filter((t) => t.kind === "task")
    .reduce((sum, t) => sum + (counts.get(t.name) ?? 0), 0);
}
