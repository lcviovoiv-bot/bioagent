/**
 * Swarm plan contract.
 *
 * Upstream Biomni carries the entire swarm plan as one JSON string (`swarm_plan`)
 * on the task payload; there is no plan write endpoint anywhere in the web bundle
 * (81 `/v2` paths, none with `plan`), so the plan language itself is the only
 * contract a client can copy. This module keeps the field names, the four edge
 * rules and the nested-count arithmetic byte-for-byte compatible with that
 * language, so a plan written here renders upstream and vice versa.
 *
 * Two directions, two strictness levels:
 *
 * - **Read** (`parseSwarmPlan`) is tolerant in exactly the upstream way: unknown
 *   keys fail the whole plan, dangling/self references are dropped silently, a
 *   malformed plan degrades to `null` and the UI simply renders nothing.
 * - **Write** (`validatePlanForWrite`) is strict. The writer is us, so a duplicate
 *   node name, a dangling `under`, a cycle or an over-cap swarm is a bug worth
 *   rejecting at the boundary — not something to swallow and discover after 500
 *   agents have been scheduled.
 *
 * Nothing here starts a run. It is the data layer the orchestrator will write and
 * the task graph will read.
 */
import { z } from "zod";

/** Fence language tag in an assistant message, also the graph's `source` tag. */
export const SWARM_SOURCE = "swarm" as const;

/** Synthetic root every `starts` edge falls back to. */
export const PLAN_ROOT_ID = "__plan_root__" as const;

/** Node kinds. `task` is a scheduling unit (runs agents); `step` / `decision` are not. */
export const SWARM_KINDS = ["task", "step", "decision"] as const;
export type SwarmKind = (typeof SWARM_KINDS)[number];

/** Edge kinds rendered by the graph. */
export type SwarmEdgeKind = "starts" | "uses" | "branch";

/** Per-node fan-out ceiling, same 1..1000 bound as upstream. */
export const MAX_NODE_COUNT = 1000;

/**
 * Swarm size ceiling (public beta limit: "up to 1000 agents").
 * Capacity is counted the same way upstream counts its headline number: the sum
 * of effective counts over `task`-kind nodes only.
 */
export const MAX_AGENTS_PER_SWARM = 1000;

/**
 * Upstream runs 10 agents at a time inside a swarm. This is the only concurrency
 * fact the blog states, so it is the default the scheduler shape is built around.
 */
export const MAX_CONCURRENT_AGENTS = 10;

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
    /** Doubles as the graph node id, so it must be unique within a plan. */
    name: z.string().min(1),
    kind: z.enum(SWARM_KINDS).default("task"),
    role: z.string().nullish(),
    note: z.string().nullish(),
    output: z.string().nullish(),
    stage: z.string().nullish(),
    /** Upstream nodes whose results this node consumes -> `uses` edges. */
    builds_on: z.array(BuildsOnItem).default([]),
    /** Parent node; decides where the `starts` edge originates. */
    under: z.string().nullish(),
    /** Fan-out factor (one node per sample / disease / candidate); 1..1000. */
    count: z.number().int().min(1).max(MAX_NODE_COUNT).default(1),
    /** Outgoing decision branches -> `branch` edges. */
    next: z.array(NextItem).default([]),
  })
  .strict();

/**
 * The schema itself is exported so that callers which must *explain* a rejection
 * (the DSL block parser, the plan editor) can read `error.issues` instead of
 * re-declaring the shape. Re-declaring it is how two validators drift apart.
 */
export const SwarmPlanSchema = z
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

/** Parse the raw `swarm_plan` JSON string. Malformed input -> null (upstream behaviour). */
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
 * Build graph edges. Rules, in order:
 *  1. `task` always hangs off its `under` parent (or the synthetic root) with a
 *     `starts` edge — a task is a scheduling unit, not a data dependency.
 *  2. `step` / `decision` only get a `starts` edge when they have no upstream at
 *     all; otherwise their entry is the `uses` edges, so the graph does not double-draw.
 *  3. Every declared `builds_on` becomes a `uses` edge (label carried through).
 *  4. Every declared `next` becomes a `branch` edge, labelled with `when`.
 * Self-references and unknown names are dropped silently (read-side tolerance).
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
 * Effective count per node: a node nested under another multiplies its own `count`
 * by every ancestor's `count` — a `count: 3` step under a `count: 5` task really
 * runs 15 times. Cycles are guarded by a visited set, matching upstream.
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

/** Headline number: effective count of `task`-kind nodes only (upstream `# tasks`). */
export function countPlanTasks(plan: SwarmPlan): number {
  const counts = effectiveCounts(plan);
  return plan.tasks
    .filter((t) => t.kind === "task")
    .reduce((sum, t) => sum + (counts.get(t.name) ?? 0), 0);
}

export interface SwarmSize {
  /** Declared nodes, before fan-out. */
  declaredNodes: number;
  /** Effective agents the plan asks for (task-kind only). */
  effectiveAgents: number;
  /** Effective agents over the beta ceiling. */
  exceedsCap: boolean;
  /** Effective count per node, including step/decision nodes. */
  perNode: Map<string, number>;
}

export function sizeSwarm(plan: SwarmPlan): SwarmSize {
  const effectiveAgents = countPlanTasks(plan);
  return {
    declaredNodes: plan.tasks.length,
    effectiveAgents,
    exceedsCap: effectiveAgents > MAX_AGENTS_PER_SWARM,
    perNode: effectiveCounts(plan),
  };
}

/**
 * How many scheduling waves a swarm of `total` agents needs at `cap` concurrent
 * slots, plus how full the last wave is. Pure arithmetic on the stated limit — it
 * is the shape the scheduler must honour, not a throughput claim.
 */
export function concurrencyWaves(
  total: number,
  cap: number = MAX_CONCURRENT_AGENTS,
): { waves: number; lastWave: number; cap: number } {
  const size = Math.max(1, Math.floor(cap));
  const count = Math.max(0, Math.floor(total));
  if (count === 0) return { waves: 0, lastWave: 0, cap: size };
  return { waves: Math.ceil(count / size), lastWave: count % size || size, cap: size };
}

export type PlanWriteErrorCode =
  | "schema_invalid"
  | "duplicate_name"
  | "dangling_under"
  | "dangling_builds_on"
  | "dangling_next"
  | "self_reference"
  | "under_cycle"
  | "exceeds_capacity"
  | "blank_name";

export interface PlanWriteError {
  code: PlanWriteErrorCode;
  /** Node the error hangs off, when it is node-scoped. */
  node?: string;
  message: string;
}

export type PlanWriteValidation =
  | { ok: true; plan: SwarmPlan; size: SwarmSize }
  | { ok: false; errors: PlanWriteError[] };

/**
 * Strict validation for the write side (orchestrator -> storage).
 *
 * The read side deliberately tolerates the same defects upstream tolerates; a
 * writer that emits them would produce a plan that renders with missing edges and
 * silently schedules the wrong number of agents.
 */
export function validatePlanForWrite(input: unknown): PlanWriteValidation {
  const parsed = SwarmPlanSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      errors: [
        {
          code: "schema_invalid",
          message: `plan does not match the swarm schema: ${parsed.error.issues
            .slice(0, 3)
            .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
            .join("; ")}`,
        },
      ],
    };
  }

  const plan = parsed.data;
  const errors: PlanWriteError[] = [];
  const seen = new Map<string, number>();

  for (const task of plan.tasks) {
    if (!task.name.trim()) {
      errors.push({ code: "blank_name", node: task.name, message: "node name is blank" });
      continue;
    }
    const hits = seen.get(task.name) ?? 0;
    seen.set(task.name, hits + 1);
    if (hits > 0) {
      errors.push({
        code: "duplicate_name",
        node: task.name,
        message: `node name "${task.name}" is declared more than once; it is also the graph node id`,
      });
    }
  }

  const names = new Set(plan.tasks.map((t) => t.name));
  for (const task of plan.tasks) {
    if (task.under && !names.has(task.under)) {
      errors.push({
        code: "dangling_under",
        node: task.name,
        message: `under "${task.under}" is not a node in this plan`,
      });
    }
    for (const dep of task.builds_on) {
      if (dep.name === task.name) {
        errors.push({
          code: "self_reference",
          node: task.name,
          message: `builds_on points at itself; the edge would be dropped on read`,
        });
      } else if (!names.has(dep.name)) {
        errors.push({
          code: "dangling_builds_on",
          node: task.name,
          message: `builds_on "${dep.name}" is not a node in this plan`,
        });
      }
    }
    for (const nxt of task.next) {
      if (!names.has(nxt.name)) {
        errors.push({
          code: "dangling_next",
          node: task.name,
          message: `next "${nxt.name}" is not a node in this plan`,
        });
      }
    }
  }

  for (const cycle of findUnderCycles(plan)) {
    errors.push({
      code: "under_cycle",
      node: cycle[0],
      message: `under chain loops: ${cycle.join(" -> ")}`,
    });
  }

  const size = sizeSwarm(plan);
  if (size.exceedsCap) {
    errors.push({
      code: "exceeds_capacity",
      message: `plan asks for ${size.effectiveAgents} agents; the ceiling is ${MAX_AGENTS_PER_SWARM}`,
    });
  }

  return errors.length > 0 ? { ok: false, errors } : { ok: true, plan, size };
}

/** Every distinct `under` cycle, each reported once from its smallest name. */
export function findUnderCycles(plan: SwarmPlan): string[][] {
  const byName = new Map(plan.tasks.map((t) => [t.name, t]));
  const cycles: string[][] = [];
  const reported = new Set<string>();

  for (const start of plan.tasks) {
    const path: string[] = [];
    const index = new Map<string, number>();
    let cursor: SwarmPlanTask | undefined = start;

    while (cursor) {
      const at = index.get(cursor.name);
      if (at !== undefined) {
        const loop = path.slice(at);
        const key = [...loop].sort().join("|");
        if (!reported.has(key)) {
          reported.add(key);
          cycles.push([...loop, cursor.name]);
        }
        break;
      }
      path.push(cursor.name);
      index.set(cursor.name, path.length - 1);
      cursor = cursor.under ? byName.get(cursor.under) : undefined;
    }
  }

  return cycles;
}

/** Serialize back to the exact string shape stored on the task payload. */
export function stringifySwarmPlan(plan: SwarmPlan): string {
  return JSON.stringify(plan);
}
