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

/**
 * NOTE: nothing in the platform calls `planScatter` yet. The decision that actually runs on the
 * cluster is made in `pipelines/tianhe/analysis.py` (`_scatter_shards` inside a node,
 * `_node_fanout` across nodes, which is stricter: 75% efficiency and 180 s per extra node).
 * This model documents the shard-level trade-off and is covered by tests; keep it in step with
 * the Python constants if either changes.
 */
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
