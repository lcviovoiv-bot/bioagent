import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { manifestPath, resolveGenome, tianheRunTaskScript } from "../src/lib/genomes/reference";
import { buildYhbatchSpec } from "../src/lib/hpc/tianhe";
import { getPipeline, pipelineRuntimePin } from "../src/lib/pipelines/catalog";
import { isTransientGatewayFailure, shouldRetryGatewayCommand } from "../src/lib/hpc/gateway";

describe("genome reference selection", () => {
  it("reads mouse from a project name and human from SRR390728", () => {
    const mouse = resolveGenome({ projectName: "小鼠 RNA-Seq", pipelineId: "bulk-rnaseq-fastq-v1" });
    assert.equal(mouse.species, "mouse");
    assert.equal(mouse.build, "GRCm39");
    assert.equal(mouse.source, "project");
    const human = resolveGenome({
      species: "mouse",
      speciesSource: "default",
      fileNames: ["SRR390728_1.fastq.gz", "SRR390728_2.fastq.gz"],
      pipelineId: "bulk-rnaseq-fastq-v1",
    });
    assert.equal(human.species, "human");
    assert.equal(human.build, "GRCh38");
    assert.equal(human.source, "accession");
    const query = resolveGenome({
      species: "human",
      speciesSource: "query",
      projectName: "小鼠 RNA-Seq",
      pipelineId: "bulk-rnaseq-fastq-v1",
    });
    assert.equal(query.species, "human");
    assert.equal(query.source, "query");
  });

  it("sends phase-1 analyses to the synced Tianhe runner, not the FASTQ script", () => {
    const pin = pipelineRuntimePin(getPipeline("scrna-seq-v1"));
    assert.equal(pin.script, tianheRunTaskScript());
    assert.equal(pin.queue, "ft_test");
    assert.equal(getPipeline("plot-agent-v1").requiresTianhe, "local");
    assert.equal(getPipeline("bulk-rnaseq-v1").requiresTianhe, "local");
    const spec = buildYhbatchSpec({
      jobId: "job_mouse",
      pipelineId: "bulk-rnaseq-fastq-v1",
      cpus: 4,
      memMb: 8192,
      timeSec: 600,
      workDir: "/tmp/x",
      params: { projectName: "小鼠 RNA-Seq" },
      userId: "user-demo",
      queue: "ft_test",
    });
    assert.equal(spec.species, "mouse");
    assert.equal(spec.genomeBuild, "GRCm39");
  });
});

describe("reference manifest addressing", () => {
  it("builds data://reference paths with forward slashes and no doubled separator", () => {
    assert.equal(
      manifestPath("human", "GRCh38", "/vol8/home/hnyy_lc/zhisheng-test/ref/"),
      "/vol8/home/hnyy_lc/zhisheng-test/ref/human/GRCh38/manifest.json",
    );
    assert.equal(
      manifestPath("mouse", "GRCm39", "C:\\refs\\"),
      "C:/refs/mouse/GRCm39/manifest.json",
    );
  });

  it("refuses traversal and absolute segments that arrive as request data", () => {
    assert.throws(() => manifestPath("../../etc", "GRCh38", "/srv/ref"), /data_path_traversal/);
    assert.throws(() => manifestPath("human", "../../secret", "/srv/ref"), /data_path_traversal/);
    assert.throws(() => manifestPath("/etc", "GRCh38", "/srv/ref"), /data_path_absolute/);
  });
});

describe("reference manifest and task.log", () => {
  it("selects STAR and GTF from manifest.json and records task.log", async () => {
    const root = await mkdtemp(join(tmpdir(), "ref-"));
    const data = await mkdtemp(join(tmpdir(), "job-"));
    try {
      const build = join(root, "human", "GRCh38");
      await mkdir(join(build, "star"), { recursive: true });
      await mkdir(join(build, "gtf"), { recursive: true });
      await writeFile(join(build, "gtf", "genes.gtf"), "chr1\t.\tgene\t1\t10\t.\t+\t.\tgene_id \"GAPDH\";\n");
      await writeFile(
        join(build, "manifest.json"),
        JSON.stringify({
          species: "human",
          build: "GRCh38",
          fasta: "fasta/genome.fa",
          gtf: "gtf/genes.gtf",
          star: "star",
          hisat2: "hisat2",
          salmon: "salmon",
          bwa: "bwa",
        }),
      );
      await mkdir(join(data, "code"), { recursive: true });
      await writeFile(
        join(data, "code", "genome.json"),
        JSON.stringify({ species: "human", build: "GRCh38", genomeBuild: "GRCh38", refRoot: root }),
      );
      const resolved = spawnSync(
        "bash",
        [join(process.cwd(), "pipelines/submit_rna_seq.star.sh")],
        {
          env: {
            ...process.env,
            ZS_RESOLVE_ONLY: "1",
            ZS_JOB_ID: "job_ref",
            ZS_USER_ID: "user_ref",
            ZS_SCRATCH_DIR: data,
            ZS_REF_ROOT: root,
            PATH: process.env.PATH,
          },
          encoding: "utf8",
        },
      );
      assert.equal(resolved.status, 0, resolved.stderr || resolved.stdout);
      const log = await readFile(join(data, "out", "task.log"), "utf8");
      assert.match(log, /task\.log|STAR genomeDir/);
      assert.match(log, new RegExp(join(build, "star").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      assert.match(log, /genes\.gtf/);
      assert.match(await readFile(join(process.cwd(), "pipelines/submit_rna_seq.star.sh"), "utf8"), /length_required 20/);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(data, { recursive: true, force: true });
    }
  });

  it("fails clearly when the species index is missing and does not fall back to E. coli", async () => {
    const root = await mkdtemp(join(tmpdir(), "ref-missing-"));
    const data = await mkdtemp(join(tmpdir(), "job-missing-"));
    try {
      await mkdir(join(root, "star_index"), { recursive: true });
      await writeFile(join(root, "genes.gtf"), "legacy\n");
      const missing = spawnSync("python3", [join(process.cwd(), "pipelines/tianhe/reference.py"), "--format", "shell"], {
        env: {
          ...process.env,
          ZS_SPECIES: "human",
          ZS_GENOME_BUILD: "GRCh38",
          ZS_REF_ROOT: root,
          ZS_SCRATCH_DIR: data,
        },
        encoding: "utf8",
      });
      assert.notEqual(missing.status, 0);
      assert.match(missing.stderr, /manifest\.json/);
      assert.match(missing.stderr, /不会回退到大肠杆菌/);
      const legacy = spawnSync("python3", [join(process.cwd(), "pipelines/tianhe/reference.py"), "--format", "json"], {
        env: { ...process.env, ZS_SPECIES: "ecoli", ZS_GENOME_BUILD: "K-12", ZS_REF_ROOT: root },
        encoding: "utf8",
      });
      assert.equal(legacy.status, 0, legacy.stderr);
      const parsed = JSON.parse(legacy.stdout);
      assert.equal(parsed.legacy, true);
      assert.match(parsed.star, /star_index$/);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(data, { recursive: true, force: true });
    }
  });
});

describe("gateway retry", () => {
  it("retries link drops and refuses to resubmit a job id that already came back", () => {
    assert.equal(
      isTransientGatewayFailure({ code: 255, stdout: "", stderr: "Connection reset by peer" }),
      true,
    );
    assert.equal(isTransientGatewayFailure({ code: 1, stdout: "no FASTQ", stderr: "" }), false);
    assert.equal(
      shouldRetryGatewayCommand("yhbatch -p ft_test run.sh", {
        code: 255,
        stdout: "Submitted batch job 99",
        stderr: "Connection reset by peer",
      }),
      false,
    );
    assert.equal(
      shouldRetryGatewayCommand("yhqueue -u hnyy_lc", { code: 124, stdout: "", stderr: "timeout" }),
      true,
    );
  });
});
