import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_EFFICIENT_THREADS,
  QOS_MAX_RUNNING,
  balanceShards,
  effectiveThreads,
  planScatter,
} from "@/lib/hpc/parallelism";
import { buildYhbatchSpec } from "@/lib/hpc/tianhe";

describe("effectiveThreads", () => {
  it("brings a wide request down to the efficient ceiling", () => {
    assert.equal(effectiveThreads(64, "ft_test"), MAX_EFFICIENT_THREADS);
    assert.equal(effectiveThreads(32, "mt_test"), MAX_EFFICIENT_THREADS);
  });
  it("keeps small requests and never returns less than one", () => {
    assert.equal(effectiveThreads(4, "ft_test"), 4);
    assert.equal(effectiveThreads(0, "ft_test"), 1);
    assert.equal(effectiveThreads(Number.NaN, "ft_test"), 1);
  });
});

describe("planScatter", () => {
  // Measured on the E. coli BAM: one task 115.7 s, fixed cost per shard about 25 s.
  it("does not scatter a job too short to amortise shard start-up", () => {
    const p = planScatter({ workSec: 30, units: 20, queue: "ft_test" });
    assert.equal(p.shards, 1);
    assert.match(p.reason, /unscattered/);
  });
  it("stops adding shards where efficiency would fall below the floor", () => {
    const p = planScatter({ workSec: 115.7, units: 1, queue: "ft_test" });
    assert.equal(p.shards, 1, "a single contig cannot be split");
    const many = planScatter({ workSec: 115.7, units: 24, queue: "ft_test" });
    assert.ok(many.shards >= 2 && many.shards <= 4, `got ${many.shards}`);
    assert.ok(many.efficiency >= 0.6);
  });
  it("lets a human-genome sized workload use the whole running ceiling", () => {
    const p = planScatter({ workSec: 4 * 3600, units: 24, queue: "ft_test" });
    assert.equal(p.shards, QOS_MAX_RUNNING);
    assert.ok(p.efficiency > 0.95);
  });
  it("leaves room under the 20-job submit limit when jobs are already queued", () => {
    const p = planScatter({ workSec: 4 * 3600, units: 24, queue: "ft_test", reservedJobs: 16 });
    assert.ok(p.shards <= 3, `got ${p.shards}`);
    const none = planScatter({ workSec: 4 * 3600, units: 24, queue: "ft_test", reservedJobs: 25 });
    assert.equal(none.shards, 1);
  });
  it("never uses more shards than there are intervals", () => {
    assert.equal(planScatter({ workSec: 4 * 3600, units: 3, queue: "ft_test" }).shards, 3);
  });
});

describe("balanceShards", () => {
  it("spreads weight so no shard is a straggler", () => {
    const chroms = [248, 242, 198, 190, 181, 171, 159, 145, 138, 134].map((w, i) => ({ item: `chr${i + 1}`, weight: w }));
    const groups = balanceShards(chroms, 3);
    assert.equal(groups.length, 3);
    assert.equal(groups.flat().length, 10);
    const totals = groups.map((g) => g.reduce((s, name) => s + chroms.find((c) => c.item === name)!.weight, 0));
    assert.ok(Math.max(...totals) - Math.min(...totals) <= 10, `totals ${totals}`);
  });
  it("returns no empty groups when there are fewer items than shards", () => {
    assert.deepEqual(balanceShards([{ item: "a", weight: 1 }], 5), [["a"]]);
  });
});

describe("yhbatch submission uses the efficient thread count", () => {
  it("asks for 16 cores, not 64, and the positional cpus agree with -n", () => {
    const spec = buildYhbatchSpec({
      jobId: "j1",
      userId: "u1",
      pipelineId: "wgs-v1",
      cpus: 64,
      memMb: 65536,
      timeSec: 3600,
      workDir: "/tmp/x",
      queue: "ft_test",
      params: { queue: "ft_test", userId: "u1" },
    } as never);
    assert.equal(spec.cpus, 16);
    assert.equal(spec.argv[spec.argv.indexOf("-n") + 1], "16");
    assert.ok(spec.argv.includes("16"));
    assert.ok(!spec.argv.includes("64"));
  });
});
