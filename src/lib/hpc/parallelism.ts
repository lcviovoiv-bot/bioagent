/**
 * Parallelism policy for Tianhe jobs, derived from measurements on the cluster
 * (see docs/tianhe-plot-pro-validation.md, "Parallelism").
 *
 * Measured facts this encodes:
 * - Both partitions (`ft_test`, `mt_test`) share one QOS: at most 20 submitted
 *   jobs, 8 running jobs and 8 nodes per user. Job-array tasks count as jobs.
 * - `ft_test` nodes have 64 cores, `mt_test` nodes 16. Per-core speed on `mt_test`
 *   is about 23% lower (CPU microbenchmark, 35.2 s vs 28.6 s).
 * - bwa mem on one `ft_test` node: 84% efficiency at 8 threads, 61% at 16, and it
 *   gets slower at 32 and 64 threads (17.0 s, 23.2 s vs 15.9 s at 16).
 * - GATK HaplotypeCaller scattered by interval over single-node shards: each shard
 *   pays a fixed start-up cost (~25 s JVM, reference and index load), so scatter
 *   only pays when a shard still has much more work than that.
 */

export const QOS_MAX_SUBMITTED = 20;
export const QOS_MAX_RUNNING = 8;
export const QOS_MAX_NODES = 8;

/** Threads one task can use before efficiency collapses (bwa/samtools/most CLI tools). */
export const MAX_EFFICIENT_THREADS = 16;

/** Fixed per-shard cost in seconds that scatter has to amortise. */
export const SHARD_FIXED_COST_SEC = 25;

/** Smallest efficiency a scatter plan may accept: below this, extra shards waste core-hours. */
export const MIN_SCATTER_EFFICIENCY = 0.6;

const QUEUE_CORES: Record<string, number> = { ft_test: 64, mt_test: 16 };

export function coresPerNode(queue: string): number {
  return QUEUE_CORES[queue] ?? 16;
}

/**
 * Threads to request for one single-node task. A request above the efficient
 * ceiling is brought down to it; the node's core count is a hard upper bound.
 */
export function effectiveThreads(requested: number, queue: string): number {
  const asked = Number.isFinite(requested) ? Math.floor(requested) : 1;
  return Math.max(1, Math.min(asked, MAX_EFFICIENT_THREADS, coresPerNode(queue)));
}

/** Threads one HaplotypeCaller shard runs with, and the most shards one node runs at once. */
export const HC_SHARD_THREADS = 4;
export const HC_MAX_SHARDS_PER_NODE = 8;

/**
 * Bases one thread of HaplotypeCaller covers per second on aarch64 without native PairHMM
 * (E. coli: 4.6 Mb in 106 s on 4 cores, so about 11 kb/s per core). Mirrors
 * `_HC_BASES_PER_CORE_SEC` in pipelines/tianhe/analysis.py.
 */
export const HC_BASES_PER_CORE_SEC = 11_000;

/**
 * Measured helper start-up on an idle Tianhe queue (~30 s). Mirrors `_NODE_STARTUP_SEC`.
 * Busy-queue wait is still unmeasured; it is modelled separately below.
 */
export const NODE_STARTUP_SEC = 30;

/**
 * Reserved seconds for helper queue wait under load. Not measured yet; default keeps the
 * previous 180 s total (30 + 150). analysis.py accepts `ZS_HC_NODE_QUEUE_SEC` / `ZS_HC_NODE_COST_SEC`.
 */
export const NODE_QUEUE_WAIT_SEC = 150;

/** Cost of one extra node. Mirrors `_NODE_FIXED_COST_SEC` (startup + queue buffer). */
export const NODE_FIXED_COST_SEC = NODE_STARTUP_SEC + NODE_QUEUE_WAIT_SEC;

/** Floor for adding a node; stricter than MIN_SCATTER_EFFICIENCY. Mirrors `_MIN_NODE_EFFICIENCY`. */
export const MIN_NODE_EFFICIENCY = 0.75;

export type ScatterPlan = {
  /** Number of single-node shards (1 means run unscattered). */
  shards: number;
  /** Threads each shard runs with. */
  threadsPerShard: number;
  /** Predicted speedup over one unscattered task, and parallel efficiency. */
  speedup: number;
  efficiency: number;
  reason: string;
};

/**
 * Pick the number of interval shards for a scatter-capable step.
 *
 * `workSec` is the single-task wall time of the scatterable step, `units` the
 * number of independent intervals (contigs or windows) available to split, and
 * `reservedJobs` the jobs this user already has submitted. Efficiency follows
 * W / (W + K * t0): each shard adds the fixed cost once.
 */
export function planScatter(input: {
  workSec: number;
  units: number;
  queue: string;
  requestedThreads?: number;
  reservedJobs?: number;
}): ScatterPlan {
  const threads = effectiveThreads(input.requestedThreads ?? 4, input.queue);
  const work = Math.max(0, input.workSec);
  const free = Math.max(1, QOS_MAX_SUBMITTED - Math.max(0, Math.floor(input.reservedJobs ?? 0)) - 1);
  const ceiling = Math.max(1, Math.min(QOS_MAX_RUNNING, QOS_MAX_NODES, free, Math.floor(input.units) || 1));
  let best = 1;
  for (let k = 2; k <= ceiling; k++) {
    const efficiency = work / (work + k * SHARD_FIXED_COST_SEC);
    if (efficiency < MIN_SCATTER_EFFICIENCY) break;
    best = k;
  }
  const wall = best === 1 ? work : work / best + SHARD_FIXED_COST_SEC;
  const speedup = work > 0 ? work / (best === 1 ? work : wall) : 1;
  const efficiency = best === 1 ? 1 : work / (work + best * SHARD_FIXED_COST_SEC);
  const reason =
    best === 1
      ? work <= 0
        ? "no measurable work to split"
        : `unscattered: ${Math.round(work)} s of work does not amortise ${SHARD_FIXED_COST_SEC} s per shard`
      : best === ceiling
        ? `scattered ${best} ways, limited by the ${ceiling}-job running/submit ceiling or the ${Math.floor(input.units)} available intervals`
        : `scattered ${best} ways; one more shard would drop efficiency below ${Math.round(MIN_SCATTER_EFFICIENCY * 100)}%`;
  return { shards: best, threadsPerShard: threads, speedup, efficiency, reason };
}

/**
 * Split `n` items (for example contig names, ordered by length) into `k` groups
 * with near-equal total weight, so no shard becomes the straggler.
 */
export function balanceShards<T>(items: Array<{ item: T; weight: number }>, k: number): T[][] {
  const groups = Math.max(1, Math.min(Math.floor(k), items.length || 1));
  const bins = Array.from({ length: groups }, () => ({ total: 0, items: [] as Array<{ item: T; weight: number }> }));
  for (const entry of [...items].sort((a, b) => b.weight - a.weight)) {
    bins.sort((a, b) => a.total - b.total);
    bins[0].total += entry.weight;
    bins[0].items.push(entry);
  }
  // Greedy placement can leave the heaviest shard well above the mean. Try every
  // single-item move and pair swap between any two shards and keep a change only
  // when it strictly improves (largest shard, then sum of squares), so the loop
  // terminates and the straggler shrinks toward the optimum.
  const score = () => {
    const totals = bins.map((b) => b.total);
    return [Math.max(...totals), totals.reduce((s, t) => s + t * t, 0)] as const;
  };
  const better = (a: readonly [number, number], b: readonly [number, number]) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
  for (let guard = 0; guard < 10_000; guard++) {
    const current = score();
    let applied = false;
    search: for (let x = 0; x < bins.length; x++) {
      for (let y = 0; y < bins.length; y++) {
        if (x === y) continue;
        const from = bins[x];
        const to = bins[y];
        for (let i = 0; i < from.items.length; i++) {
          const a = from.items[i];
          // Move a from x to y.
          from.total -= a.weight; to.total += a.weight;
          if (better(score(), current)) {
            from.items.splice(i, 1); to.items.push(a); applied = true; break search;
          }
          from.total += a.weight; to.total -= a.weight;
          for (let j = 0; j < to.items.length; j++) {
            const b = to.items[j];
            from.total += b.weight - a.weight; to.total += a.weight - b.weight;
            if (better(score(), current)) {
              from.items[i] = b; to.items[j] = a; applied = true; break search;
            }
            from.total -= b.weight - a.weight; to.total -= a.weight - b.weight;
          }
        }
      }
    }
    if (!applied) break;
  }  return bins.map((b) => b.items.map((e) => e.item)).filter((g) => g.length > 0);
}

export type HaplotypePlan = {
  /** Single-node shards run at once inside each node (from planScatter). */
  shardsPerNode: number;
  /** Nodes the calling is spread over, the leader job included. */
  nodes: number;
  /** Predicted single-node wall time of the calling step, in seconds. */
  singleNodeSec: number;
  /** Predicted efficiency of the chosen node count (1 for one node). */
  nodeEfficiency: number;
  reason: string;
};

/**
 * Decide how a germline HaplotypeCaller job is spread, before it is submitted.
 *
 * Inside a node the shard count comes from `planScatter`. Across nodes a helper job is added
 * only while `W / (W + (n - 1) * NODE_FIXED_COST_SEC)` stays at or above MIN_NODE_EFFICIENCY, and
 * never beyond the 8-node ceiling or the submit slots still free (`reservedJobs` already counts
 * the leader). `contigs` is the number of independent intervals; a capture BED disables scatter.
 */
export function planHaplotypeCalling(input: {
  genomeBases: number;
  contigs: number;
  queue: string;
  cpus: number;
  reservedJobs?: number;
  hasCaptureBed?: boolean;
}): HaplotypePlan {
  const cpus = effectiveThreads(input.cpus, input.queue);
  if (input.hasCaptureBed || input.genomeBases <= 0 || input.contigs < 2) {
    return {
      shardsPerNode: 1,
      nodes: 1,
      singleNodeSec: 0,
      nodeEfficiency: 1,
      reason: input.hasCaptureBed ? "capture BED: calling is not scattered" : "nothing to split",
    };
  }
  const threads = Math.max(1, Math.min(cpus, HC_SHARD_THREADS * HC_MAX_SHARDS_PER_NODE));
  const workSec = input.genomeBases / (HC_BASES_PER_CORE_SEC * threads);
  const inNode = planScatter({
    workSec,
    units: input.contigs,
    queue: input.queue,
    requestedThreads: HC_SHARD_THREADS,
    // The in-node shard count is bounded by cpus, not by submit slots, so no jobs are reserved here.
    reservedJobs: 0,
  });
  const shardsPerNode = Math.max(1, Math.min(inNode.shards, Math.floor(cpus / HC_SHARD_THREADS), HC_MAX_SHARDS_PER_NODE));
  const free = Math.max(0, QOS_MAX_SUBMITTED - Math.max(0, Math.floor(input.reservedJobs ?? 0)) - 2);
  const ceiling = Math.max(1, Math.min(QOS_MAX_NODES, Math.floor(input.contigs), free + 1));
  let nodes = 1;
  for (let n = 2; n <= ceiling; n++) {
    if (workSec / (workSec + (n - 1) * NODE_FIXED_COST_SEC) < MIN_NODE_EFFICIENCY) break;
    nodes = n;
  }
  const nodeEfficiency = nodes === 1 ? 1 : workSec / (workSec + (nodes - 1) * NODE_FIXED_COST_SEC);
  const reason =
    nodes === 1
      ? `one node: ${Math.round(workSec)} s of calling does not repay ${NODE_FIXED_COST_SEC} s per extra node`
      : nodes === ceiling
        ? `${nodes} nodes, limited by the ${QOS_MAX_NODES}-node ceiling, the free submit slots or the ${input.contigs} contigs`
        : `${nodes} nodes; one more would drop efficiency below ${Math.round(MIN_NODE_EFFICIENCY * 100)}%`;
  return { shardsPerNode, nodes, singleNodeSec: workSec, nodeEfficiency, reason };
}