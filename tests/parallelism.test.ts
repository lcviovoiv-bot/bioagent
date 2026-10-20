import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_EFFICIENT_THREADS,
  NODE_FIXED_COST_SEC,
  NODE_QUEUE_WAIT_SEC,
  NODE_STARTUP_SEC,
  QOS_MAX_RUNNING,
  balanceShards,
  effectiveThreads,
  planHaplotypeCalling,
  planScatter,
} from "@/lib/hpc/parallelism";
import { genomeBases } from "@/lib/genomes/reference";
import { buildYhbatchSpec, yhbatchRemoteCommand } from "@/lib/hpc/tianhe";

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

describe("planHaplotypeCalling", () => {
  const human = { genomeBases: genomeBases("human", "GRCh38")!, contigs: 24, queue: "ft_test", cpus: 16 };

  it("keeps the measured idle start-up and the unmeasured queue buffer in the 180 s node cost", () => {
    assert.equal(NODE_STARTUP_SEC, 30);
    assert.equal(NODE_QUEUE_WAIT_SEC, 150);
    assert.equal(NODE_FIXED_COST_SEC, 180);
  });

  it("spreads a human genome over the eight-node ceiling and calls planScatter for the in-node shards", () => {
    const p = planHaplotypeCalling(human);
    assert.equal(p.nodes, 8);
    assert.equal(p.shardsPerNode, 4, "16 cores / 4 threads per shard");
    assert.ok(p.nodeEfficiency >= 0.75);
  });
  it("keeps a bacterial genome on one node", () => {
    const p = planHaplotypeCalling({ genomeBases: genomeBases("ecoli", "K-12")!, contigs: 1, queue: "ft_test", cpus: 16 });
    assert.equal(p.nodes, 1);
  });
  it("adds nodes only while efficiency holds (50 Mb stays on one node, 100 Mb takes two, 400 Mb five)", () => {
    assert.equal(planHaplotypeCalling({ ...human, genomeBases: 50_000_000, contigs: 20 }).nodes, 1);
    assert.equal(planHaplotypeCalling({ ...human, genomeBases: 100_000_000, contigs: 20 }).nodes, 2);
    const mid = planHaplotypeCalling({ ...human, genomeBases: 400_000_000, contigs: 20 });
    assert.equal(mid.nodes, 5);
    assert.ok(mid.nodeEfficiency >= 0.75);
  });
  it("shrinks when the shared account has few free submit slots", () => {
    assert.equal(planHaplotypeCalling({ ...human, reservedJobs: 16 }).nodes, 3);
    assert.equal(planHaplotypeCalling({ ...human, reservedJobs: 19 }).nodes, 1);
    assert.equal(planHaplotypeCalling({ ...human, reservedJobs: 40 }).nodes, 1);
  });
  it("does not scatter a capture-BED exome", () => {
    const p = planHaplotypeCalling({ ...human, hasCaptureBed: true });
    assert.equal(p.nodes, 1);
    assert.match(p.reason, /capture BED/);
  });
});

describe("genomeBases", () => {
  it("knows every catalog build and returns null otherwise", () => {
    assert.equal(genomeBases("human", "GRCh38"), 3_099_000_000);
    assert.equal(genomeBases("ecoli", "K-12"), 4_600_000);
    assert.equal(genomeBases("human", "hg19"), null);
  });
});

describe("planned node count reaches the cluster", () => {
  const base = {
    jobId: "j2",
    userId: "u1",
    pipelineId: "wgs-v1",
    cpus: 16,
    memMb: 65536,
    timeSec: 3600,
    workDir: "/tmp/x",
    queue: "ft_test",
  };
  it("forwards params.scatter.nodes as ZS_HC_NODES", () => {
    const spec = buildYhbatchSpec({ ...base, params: { queue: "ft_test", userId: "u1", scatter: { nodes: 5 } } } as never);
    assert.equal(spec.hcNodes, 5);
    assert.match(yhbatchRemoteCommand(spec), /ZS_HC_NODES=5\b/);
  });
  it("clamps to the 8-node ceiling and ignores a missing or malformed plan", () => {
    const wide = buildYhbatchSpec({ ...base, params: { queue: "ft_test", userId: "u1", scatter: { nodes: 99 } } } as never);
    assert.equal(wide.hcNodes, 8);
    for (const scatter of [undefined, null, {}, { nodes: "4" }, { nodes: 2.5 }]) {
      const spec = buildYhbatchSpec({ ...base, params: { queue: "ft_test", userId: "u1", scatter } } as never);
      assert.equal(spec.hcNodes, undefined);
      assert.doesNotMatch(yhbatchRemoteCommand(spec), /ZS_HC_NODES/);
    }
  });
});