import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assertPipelineSubmittable,
  catalogHonestyNote,
  pipelineIsBillable,
  productionComputeWired,
  userFacingPipelineId,
} from "../src/lib/pipelines/catalog";
import { formalNeedsOfSku, formalUseOfSku } from "../src/lib/pipelines/formal-use";
import { runCatalogLocalAnalysis } from "../src/lib/pipelines/local-analyze";
import { gpuWeightCatalogRefusal } from "../src/lib/pipelines/real/gpu-weight-ids";
import { buildYhbatchSpec } from "../src/lib/hpc/tianhe";
import { resolveApproveAdapter } from "../src/lib/hpc/approve-adapter";
import { executeRealRunner } from "../src/lib/pipelines/real/framework";
import { gpuWeightRefusal } from "../src/lib/pipelines/real/gpu-weights";

const OURS = ["protein-design-v1", "sc-foundation-v1"] as const;

describe("batch L GPU/weight fail-closed", () => {
  it("keeps filesystem weight checks off the client catalog graph", () => {
    const catalog = readFileSync(join(process.cwd(), "src/lib/pipelines/catalog.ts"), "utf8");
    const formal = readFileSync(join(process.cwd(), "src/lib/pipelines/formal-use.ts"), "utf8");
    const weights = readFileSync(join(process.cwd(), "src/lib/pipelines/real/gpu-weights.ts"), "utf8");
    const jobs = readFileSync(join(process.cwd(), "src/lib/hpc/jobs.ts"), "utf8");
    const local = readFileSync(join(process.cwd(), "src/lib/hpc/local.ts"), "utf8");
    const analyze = readFileSync(join(process.cwd(), "src/lib/pipelines/local-analyze.ts"), "utf8");
    assert.doesNotMatch(catalog, /gpu-weights/);
    assert.doesNotMatch(formal, /gpu-weights/);
    assert.match(catalog, /gpu-weight-ids/);
    assert.match(weights, /from "fs"/);
    assert.match(jobs, /gpuWeightRefusal/);
    assert.match(local, /gpuWeightRefusal/);
    assert.match(analyze, /gpuWeightRefusal/);
    for (const id of OURS) {
      assert.match(gpuWeightCatalogRefusal(id) || "", /GPU/);
      assert.match(gpuWeightCatalogRefusal(id) || "", /权重/);
      assert.match(gpuWeightCatalogRefusal(id) || "", /拒绝执行/);
    }
    assert.equal(gpuWeightCatalogRefusal("structure-query-v1"), null);
  });

  it("reports needs_env and does not bill or remap onto Biomni", () => {
    for (const id of OURS) {
      assert.equal(formalUseOfSku(id), "needs_env", id);
      assert.equal(productionComputeWired(id), true, id);
      assert.equal(pipelineIsBillable(id), true, id);
      assert.equal(userFacingPipelineId(id), id, id);
      const needs = formalNeedsOfSku(id);
      assert.ok(needs.includes("gpu"), id);
      assert.ok(needs.includes("model_download"), id);
      assert.match(catalogHonestyNote(id), /权重/);
      assert.doesNotMatch(catalogHonestyNote(id), /lite 可跑/);
    }
  });

  it("leaves database-query and structure-query to their owners", () => {
    // database-query-v1 is Batch E. Public query_* tools are already live.
    // structure-query-v1 is Batch I, so this PR does not add a structure complement.
    for (const id of ["database-query-v1", "structure-query-v1"] as const) {
      assert.equal(formalUseOfSku(id), "ready", id);
      assert.equal(gpuWeightRefusal(id), null, id);
      assert.equal(assertPipelineSubmittable(id).id, id);
    }
  });

  it("lets the client catalog submit, then the server refuses without GPU or weights", async () => {
    const prevStub = process.env.BIOMNI_ALLOW_STUB_PRODUCTION;
    process.env.BIOMNI_ALLOW_STUB_PRODUCTION = "1";
    try {
      for (const id of OURS) {
        assert.equal(assertPipelineSubmittable(id).id, id);
        const workDir = await mkdtemp(join(tmpdir(), `batchl-${id}-`));
        await mkdir(join(workDir, "in"), { recursive: true });
        await writeFile(join(workDir, "in", "counts.tsv"), "gene\ts1\ts2\nG1\t1\t2\n", "utf8");
        await assert.rejects(runCatalogLocalAnalysis({ pipelineId: id, workDir }), /拒绝执行/);
        assert.equal(existsSync(join(workDir, "out", "designs.fa")), false, id);
        assert.equal(existsSync(join(workDir, "out", "embeddings.tsv")), false, id);
        assert.equal(existsSync(join(workDir, "out", "cell_types.tsv")), false, id);
      }
    } finally {
      if (prevStub === undefined) delete process.env.BIOMNI_ALLOW_STUB_PRODUCTION;
      else process.env.BIOMNI_ALLOW_STUB_PRODUCTION = prevStub;
    }
  });

  it("still refuses when a dummy weight file and a GPU flag are present", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "batchl-weights-"));
    const weights = join(workDir, "weights.bin");
    await writeFile(weights, "not-a-model", "utf8");
    const env = {
      ...process.env,
      BIOMNI_GPU_PRESENT: "1",
      CUDA_VISIBLE_DEVICES: "0",
      BIOMNI_PROTEIN_DESIGN_WEIGHTS: weights,
      BIOMNI_SC_FOUNDATION_WEIGHTS: weights,
    };
    for (const id of OURS) {
      const message = gpuWeightRefusal(id, env);
      assert.match(message || "", /不能加载 CUDA|BIOMNI_TIANHE_GPU_QUEUE/);
      assert.match(message || "", /拒绝执行/);
    }
    const cpuOnly = gpuWeightRefusal("protein-design-v1", {
      ...env,
      BIOMNI_GPU_PRESENT: "1",
      CUDA_VISIBLE_DEVICES: "cpu",
    });
    assert.match(cpuOnly || "", /缺少/);
  });

  it("Tianhe analysis.py exits before writing a placeholder", () => {
    for (const id of OURS) {
      const workDir = spawnSync("mktemp", ["-d"], { encoding: "utf8" }).stdout.trim();
      const ran = spawnSync(
        "python3",
        [join(process.cwd(), "pipelines/tianhe/analysis.py"), "--data-dir", workDir, "--pipeline", id],
        { encoding: "utf8" },
      );
      assert.notEqual(ran.status, 0, id);
      assert.match(`${ran.stderr}\n${ran.stdout}`, /拒绝执行/, id);
      assert.equal(existsSync(join(workDir, "out", "result.tsv")), false, id);
      assert.equal(existsSync(join(workDir, "out", "REPORT.md")), false, id);
      assert.equal(existsSync(join(workDir, "out", "designs.fa")), false, id);
      assert.equal(existsSync(join(workDir, "out", "embeddings.tsv")), false, id);
      spawnSync("rm", ["-rf", workDir]);
    }
  });

  it("copies LigandMPNN sequences and scGPT-style embeddings only from the program", async () => {
    const saved = snapshotGpuEnv();
    const work = await mkdtemp(join(tmpdir(), "batchl-real-"));
    const weights = join(work, "weights.pt");
    const ligand = join(work, "run.py");
    const embed = join(work, "embed.py");
    await writeFile(weights, "checkpoint-bytes", "utf8");
    await writeFile(
      ligand,
      [
        "import sys",
        "from pathlib import Path",
        "out = Path(sys.argv[sys.argv.index('--out_folder') + 1])",
        "(out / 'seqs').mkdir(parents=True, exist_ok=True)",
        "(out / 'seqs' / 'design.fa').write_text('>design, score=1.25\\nACDEFGHIKLMNPQRSTVWY\\n', encoding='utf-8')",
        "print('>DECOY\\nMMMMMMMMMMMMMMMMMMMM')",
        "",
      ].join("\n"),
      "utf8",
    );
    await writeFile(
      embed,
      [
        "import sys",
        "from pathlib import Path",
        "out = Path(sys.argv[sys.argv.index('--out') + 1])",
        "out.mkdir(parents=True, exist_ok=True)",
        "(out / 'embeddings.tsv').write_text('cell\\td0\\td1\\nc1\\t0.125\\t-0.5\\n', encoding='utf-8')",
        "print('cell\\tlabel\\nc1\\tFoundation-lite')",
        "",
      ].join("\n"),
      "utf8",
    );
    const pdb = "ATOM      1  CA  ALA A   1       0.000   0.000   0.000  1.00  0.00           C\nEND\n";
    process.env.BIOMNI_GPU_PRESENT = "1";
    process.env.CUDA_VISIBLE_DEVICES = "0";
    process.env.BIOMNI_GPU_IN_PROCESS = "1";
    delete process.env.BIOMNI_TIANHE_GPU_QUEUE;
    try {
      process.env.BIOMNI_PROTEIN_DESIGN_WEIGHTS = weights;
      process.env.BIOMNI_LIGANDMPNN = ligand;
      const designDir = join(work, "design");
      await mkdir(join(designDir, "in"), { recursive: true });
      await writeFile(join(designDir, "in", "target.pdb"), pdb, "utf8");
      await executeRealRunner({ pipelineId: "protein-design-v1", workDir: designDir });
      const fasta = await readFile(join(designDir, "out", "designs.fa"), "utf8");
      const report = await readFile(join(designDir, "out", "REPORT.md"), "utf8");
      assert.match(fasta, /ACDEFGHIKLMNPQRSTVWY/);
      assert.doesNotMatch(fasta, /MMMMMMMMMMMMMMMMMMMM/);
      assert.match(report, /没有编造氨基酸序列/);
      assert.match(report, /run\.py/);

      const tianheDir = join(work, "tianhe-design");
      await mkdir(join(tianheDir, "in"), { recursive: true });
      await writeFile(join(tianheDir, "in", "target.pdb"), pdb, "utf8");
      const tianhe = spawnSync(
        "python3",
        [join(process.cwd(), "pipelines/tianhe/analysis.py"), "--data-dir", tianheDir, "--pipeline", "protein-design-v1"],
        { encoding: "utf8", env: process.env },
      );
      assert.equal(tianhe.status, 0, `${tianhe.stderr}\n${tianhe.stdout}`);
      const tianheFasta = await readFile(join(tianheDir, "out", "designs.fa"), "utf8");
      assert.match(tianheFasta, /ACDEFGHIKLMNPQRSTVWY/);
      assert.doesNotMatch(tianheFasta, /MMMMMMMMMMMMMMMMMMMM/);
      assert.match(await readFile(join(tianheDir, "out", "REPORT.md"), "utf8"), /run\.py/);

      process.env.BIOMNI_SC_FOUNDATION_WEIGHTS = weights;
      process.env.BIOMNI_SC_FOUNDATION = embed;
      const cellDir = join(work, "cells");
      await mkdir(join(cellDir, "in"), { recursive: true });
      await writeFile(join(cellDir, "in", "counts.tsv"), "gene\tc1\nG1\t3\n", "utf8");
      await executeRealRunner({ pipelineId: "sc-foundation-v1", workDir: cellDir });
      const embeddings = await readFile(join(cellDir, "out", "embeddings.tsv"), "utf8");
      const cellReport = await readFile(join(cellDir, "out", "REPORT.md"), "utf8");
      // Windows 上的 Python `write_text` 走文本模式，会把 `\n` 写成 `\r\n`。
      // 行尾是宿主机行为，不是 runner 的契约；比较内容前统一成 LF。
      assert.equal(embeddings.replace(/\r\n/g, "\n"), "cell\td0\td1\nc1\t0.125\t-0.5\n");
      assert.equal(existsSync(join(cellDir, "out", "cell_types.tsv")), false);
      assert.match(cellReport, /没有编造嵌入或细胞类型/);
      assert.match(cellReport, /embed\.py/);
      assert.doesNotMatch(cellReport, /c1\tFoundation-lite/);
    } finally {
      restoreGpuEnv(saved);
    }
  });

  it("does not keep a FASTA when the design program exits without sequences", async () => {
    const saved = snapshotGpuEnv();
    const work = await mkdtemp(join(tmpdir(), "batchl-empty-"));
    const weights = join(work, "weights.pt");
    const ligand = join(work, "run.py");
    await writeFile(weights, "checkpoint-bytes", "utf8");
    await writeFile(ligand, "import sys\nprint('>DECOY\\nACDEFGHIKLMNPQRSTVWY')\nsys.exit(0)\n", "utf8");
    process.env.BIOMNI_GPU_PRESENT = "1";
    process.env.CUDA_VISIBLE_DEVICES = "0";
    process.env.BIOMNI_GPU_IN_PROCESS = "1";
    process.env.BIOMNI_PROTEIN_DESIGN_WEIGHTS = weights;
    process.env.BIOMNI_LIGANDMPNN = ligand;
    delete process.env.BIOMNI_TIANHE_GPU_QUEUE;
    try {
      const designDir = join(work, "design");
      await mkdir(join(designDir, "in"), { recursive: true });
      await writeFile(join(designDir, "in", "target.pdb"), "ATOM      1  CA  ALA A   1       0.000   0.000   0.000  1.00  0.00           C\nEND\n", "utf8");
      await assert.rejects(executeRealRunner({ pipelineId: "protein-design-v1", workDir: designDir }), /拒绝执行/);
      assert.equal(existsSync(join(designDir, "out", "designs.fa")), false);
      assert.equal(existsSync(join(designDir, "out", "REPORT.md")), false);
    } finally {
      restoreGpuEnv(saved);
    }
  });

  it("refuses to run CUDA inside this process when only a Tianhe GPU queue is set", async () => {
    const saved = snapshotGpuEnv();
    const work = await mkdtemp(join(tmpdir(), "batchl-queue-"));
    const weights = join(work, "weights.pt");
    await writeFile(weights, "checkpoint-bytes", "utf8");
    process.env.BIOMNI_GPU_PRESENT = "1";
    process.env.BIOMNI_TIANHE_GPU_QUEUE = "gpu_a100";
    process.env.BIOMNI_PROTEIN_DESIGN_WEIGHTS = weights;
    process.env.BIOMNI_SC_FOUNDATION_WEIGHTS = weights;
    delete process.env.BIOMNI_GPU_IN_PROCESS;
    delete process.env.CUDA_VISIBLE_DEVICES;
    const prevAdapter = process.env.HPC_ADAPTER;
    const prevHost = process.env.HPC_GATEWAY_HOST;
    const prevKey = process.env.HPC_SSH_KEY;
    const prevAccount = process.env.HPC_HIS_ACCOUNT;
    try {
      for (const id of OURS) {
        const workDir = await mkdtemp(join(tmpdir(), `batchl-hold-${id}-`));
        await mkdir(join(workDir, "in"), { recursive: true });
        await writeFile(join(workDir, "in", "target.pdb"), "END\n", "utf8");
        await assert.rejects(executeRealRunner({ pipelineId: id, workDir }), /不能加载 CUDA/);
        assert.equal(existsSync(join(workDir, "out", "designs.fa")), false);
      }
      delete process.env.BIOMNI_TIANHE_GPU_QUEUE;
      assert.throws(
        () =>
          buildYhbatchSpec({
            jobId: "job_gpu",
            pipelineId: "protein-design-v1",
            cpus: 4,
            memMb: 8192,
            timeSec: 900,
            workDir: work,
            params: {},
            userId: "user-demo",
          }),
        /BIOMNI_TIANHE_GPU_QUEUE|ft_test/,
      );
      process.env.BIOMNI_TIANHE_GPU_QUEUE = "ft_test";
      assert.throws(
        () =>
          buildYhbatchSpec({
            jobId: "job_gpu",
            pipelineId: "protein-design-v1",
            cpus: 4,
            memMb: 8192,
            timeSec: 900,
            workDir: work,
            params: {},
            userId: "user-demo",
          }),
        /ft_test/,
      );
      process.env.BIOMNI_TIANHE_GPU_QUEUE = "gpu_a100";
      const spec = buildYhbatchSpec({
        jobId: "job_gpu",
        pipelineId: "protein-design-v1",
        cpus: 4,
        memMb: 8192,
        timeSec: 900,
        workDir: work,
        params: {},
        userId: "user-demo",
      });
      assert.equal(spec.queue, "gpu_a100");
      assert.match(spec.script, /run_task\.sh$/);
      assert.ok(spec.argv.includes("--gres"));
      assert.equal(spec.argv.includes("ft_test"), false);
      process.env.HPC_ADAPTER = "local";
      process.env.HPC_GATEWAY_HOST = "25.8.100.22";
      process.env.HPC_SSH_KEY = "/tmp/dummy-tianhe-key";
      process.env.HPC_HIS_ACCOUNT = "hnyy_lc";
      assert.equal(resolveApproveAdapter({ pipelineId: "protein-design-v1", chainOrchestration: false }), "tianhe-yh");
      process.env.HPC_ADAPTER = "mock";
      assert.equal(resolveApproveAdapter({ pipelineId: "protein-design-v1", chainOrchestration: false }), "mock");
    } finally {
      restoreGpuEnv(saved);
      if (prevAdapter === undefined) delete process.env.HPC_ADAPTER;
      else process.env.HPC_ADAPTER = prevAdapter;
      if (prevHost === undefined) delete process.env.HPC_GATEWAY_HOST;
      else process.env.HPC_GATEWAY_HOST = prevHost;
      if (prevKey === undefined) delete process.env.HPC_SSH_KEY;
      else process.env.HPC_SSH_KEY = prevKey;
      if (prevAccount === undefined) delete process.env.HPC_HIS_ACCOUNT;
      else process.env.HPC_HIS_ACCOUNT = prevAccount;
    }
  });
});

const GPU_KEYS = [
  "BIOMNI_GPU_PRESENT",
  "CUDA_VISIBLE_DEVICES",
  "BIOMNI_GPU_DEVICES",
  "BIOMNI_GPU_IN_PROCESS",
  "BIOMNI_TIANHE_GPU_QUEUE",
  "BIOMNI_PROTEIN_DESIGN_WEIGHTS",
  "BIOMNI_SC_FOUNDATION_WEIGHTS",
  "BIOMNI_LIGANDMPNN",
  "BIOMNI_SC_FOUNDATION",
] as const;

function snapshotGpuEnv(): Record<string, string | undefined> {
  return Object.fromEntries(GPU_KEYS.map((key) => [key, process.env[key]]));
}

function restoreGpuEnv(saved: Record<string, string | undefined>) {
  for (const key of GPU_KEYS) {
    const value = saved[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}
