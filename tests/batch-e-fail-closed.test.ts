import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeGenomeBundle } from "../src/lib/genomes/stage";
import { HUMAN_GENETICS_REFUSAL } from "../src/lib/pipelines/catalog";
import { formalUseOfSku } from "../src/lib/pipelines/formal-use";
import { heavyInProcessRefusal } from "../src/lib/pipelines/real/budget";
import { stageServerRunnerDemo } from "../src/lib/pipelines/real/demo";
import { executeRealRunner } from "../src/lib/pipelines/real/framework";
import { isHeavyTianheRunner, isLightInProcessRunner } from "../src/lib/pipelines/real/ids";
import { databaseQueryUrl, parseDatabasePayload } from "../src/lib/pipelines/real/runners/database-query";
import { RunnerUserError } from "../src/lib/pipelines/real/types";

const HEAVY = ["spatial-deconv-v1", "cancer-cnv-v1", "enhancer-gene-v1"];
const LIGHT = ["ngs-analysis-v1", "tme-immune-v1", "database-query-v1"];

async function runDemo(id: string, params: Record<string, unknown> = {}) {
  const workDir = await mkdtemp(join(tmpdir(), `batch-e-${id}-`));
  assert.equal(await stageServerRunnerDemo(id, join(workDir, "in")), true, id);
  await executeRealRunner({ pipelineId: id, workDir, params });
  const out = async (name: string) => readFile(join(workDir, "out", name), "utf8");
  return { workDir, out };
}

describe("batch E fail-closed SKUs", () => {
  it("keeps signature and interval SKUs on Tianhe and the other three in process", () => {
    for (const id of HEAVY) {
      assert.equal(isHeavyTianheRunner(id), true, id);
      assert.equal(formalUseOfSku(id), "ready", id);
      assert.match(heavyInProcessRefusal(id, { NODE_ENV: "production" }) || "", /1\.9 GB/);
    }
    for (const id of LIGHT) {
      assert.equal(isLightInProcessRunner(id), true, id);
      assert.equal(isHeavyTianheRunner(id), false, id);
      assert.equal(formalUseOfSku(id), "ready", id);
      assert.equal(heavyInProcessRefusal(id, { NODE_ENV: "production" }), null, id);
    }
  });

  it("projects the demo spot onto T_cell and refuses RCTD", async () => {
    const { workDir, out } = await runDemo("spatial-deconv-v1");
    const row = (await out("fractions.tsv")).split("\n").find((line) => line.startsWith("spot_T\t"));
    assert.ok(row, "spot_T");
    assert.ok(Number(row.split("\t")[1]) > 0.8, row);
    assert.match(await out("REPORT.md"), /非负最小二乘|NNLS|真实统计/);
    assert.equal(/RCTD 完成|SPOTlight 完成/.test(await out("REPORT.md")), false);
    await rm(workDir, { recursive: true, force: true });

    const mapped = await runDemo("spatial-deconv-v1", { mode: "mapping" });
    assert.match(await mapped.out("assignments.tsv"), /spot_T\tT_cell/);
    await rm(mapped.workDir, { recursive: true, force: true });

    await assert.rejects(
      () => runDemo("spatial-deconv-v1", { method: "rctd" }),
      (error: unknown) => {
        assert.ok(error instanceof RunnerUserError);
        assert.match((error as Error).message, /RCTD|spatial-r/);
        return true;
      },
    );
  });

  it("routes peaks to chipseq, blocks human WES, and does not run heavy tables in production", async () => {
    const { workDir, out } = await runDemo("ngs-analysis-v1");
    assert.match(await out("route.tsv"), /chipseq-v1\tpeaks\tyes/);
    assert.match(await out("peaks_summary.tsv"), /TP53_promoter/);
    await rm(workDir, { recursive: true, force: true });

    const wes = await mkdtemp(join(tmpdir(), "batch-e-wes-"));
    await mkdir(join(wes, "in"), { recursive: true });
    await assert.rejects(
      () => executeRealRunner({ pipelineId: "ngs-analysis-v1", workDir: wes, params: { species: "human", assay: "wes" } }),
      new RegExp(HUMAN_GENETICS_REFUSAL.slice(0, 8)),
    );
    await assert.rejects(
      () => executeRealRunner({ pipelineId: "ngs-analysis-v1", workDir: wes, params: { species: "mouse", assay: "wgs" } }),
      /wes-v1|wgs-v1/,
    );
    await rm(wes, { recursive: true, force: true });

    const prev = process.env.NODE_ENV;
    const allow = process.env.BIOGENIUS_ALLOW_SERVER_ANALYSIS;
    process.env.NODE_ENV = "production";
    delete process.env.BIOGENIUS_ALLOW_SERVER_ANALYSIS;
    try {
      await assert.rejects(() => runDemo("ngs-analysis-v1"), /chipseq-v1/);
    } finally {
      process.env.NODE_ENV = prev;
      if (allow === undefined) delete process.env.BIOGENIUS_ALLOW_SERVER_ANALYSIS;
      else process.env.BIOGENIUS_ALLOW_SERVER_ANALYSIS = allow;
    }
  });

  it("scores immune hot/cold from the offline signature and refuses CIBERSORTx", async () => {
    const { workDir, out } = await runDemo("tme-immune-v1");
    const table = await out("immune_phenotype.tsv");
    assert.match(table, /^hot1\t.*\timmune_hot$/m);
    assert.match(table, /^cold1\t.*\timmune_cold$/m);
    assert.equal(/CIBERSORT/.test(table), false);
    await rm(workDir, { recursive: true, force: true });
    await assert.rejects(() => runDemo("tme-immune-v1", { method: "cibersortx" }), /CIBERSORTx/);
  });

  it("accepts a UniProt payload and fails on 4xx, timeout, and a non-whitelist source", async () => {
    const url = databaseQueryUrl("uniprot", "P04637");
    assert.equal(new URL(url).hostname, "rest.uniprot.org");
    assert.throws(() => databaseQueryUrl("kegg", "hsa04115"), /白名单/);
    const hit = parseDatabasePayload(
      "uniprot",
      "P04637",
      JSON.stringify({
        primaryAccession: "P04637",
        uniProtkbId: "P53_HUMAN",
        organism: { scientificName: "Homo sapiens" },
        proteinDescription: { recommendedName: { fullName: { value: "Cellular tumor antigen p53" } } },
      }),
    );
    assert.equal(hit.accession, "P04637");
    assert.match(hit.title, /p53/);

    const workDir = await mkdtemp(join(tmpdir(), "batch-e-db-"));
    await mkdir(join(workDir, "in"), { recursive: true });
    await writeFile(join(workDir, "in", "query.tsv"), "source\tid\nuniprot\tP04637\n", "utf8");
    const fetchMock = mock.method(globalThis, "fetch", async () => new Response("missing", { status: 404 }));
    try {
      await assert.rejects(() => executeRealRunner({ pipelineId: "database-query-v1", workDir }), /HTTP 404/);
    } finally {
      fetchMock.mock.restore();
    }

    const hang = mock.method(globalThis, "fetch", (_url: string | URL | Request, init?: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        });
      });
    });
    try {
      await assert.rejects(
        () => executeRealRunner({ pipelineId: "database-query-v1", workDir, params: { timeoutMs: 200 } }),
        /超时/,
      );
    } finally {
      hang.mock.restore();
    }

    await writeFile(join(workDir, "in", "query.tsv"), "source\tid\nkegg\thsa04115\n", "utf8");
    await assert.rejects(() => executeRealRunner({ pipelineId: "database-query-v1", workDir }), /白名单/);
    await rm(workDir, { recursive: true, force: true });
  });

  it("classifies a focal segment, links TP53, and refuses ABC / NMF / RCTD on the Tianhe script", async () => {
    const cnv = await runDemo("cancer-cnv-v1");
    assert.match(await cnv.out("focal.tsv"), /chr17\t7660000\t7662000/);
    assert.equal((await cnv.out("focal.tsv")).includes("chr1\t1000"), false);
    await rm(cnv.workDir, { recursive: true, force: true });

    const link = await runDemo("enhancer-gene-v1");
    assert.match(await link.out("links.tsv"), /TP53_enh\tchr17\t7660000\t7660200\tTP53\t8202/);
    assert.equal((await link.out("links.tsv")).includes("far_enh"), false);
    await rm(link.workDir, { recursive: true, force: true });

    const script = join(process.cwd(), "pipelines/tianhe/analysis.py");
    const workDir = await mkdtemp(join(tmpdir(), "batch-e-py-"));
    await stageServerRunnerDemo("spatial-deconv-v1", join(workDir, "in"));
    await writeGenomeBundle(workDir, { species: "human", build: "GRCh38", label: "Human GRCh38", source: "explicit" }, "spatial-deconv-v1");
    const blocked = spawnSync("python3", [script, "--data-dir", workDir, "--pipeline", "spatial-deconv-v1"], {
      encoding: "utf8",
      env: { ...process.env, ZS_METHOD: "spotlight" },
    });
    assert.notEqual(blocked.status, 0);
    assert.match(`${blocked.stdout}\n${blocked.stderr}`, /SPOTlight|spatial-r/);

    const shell = join(process.cwd(), "pipelines/tianhe/run_task.sh");
    const env = { ...process.env };
    for (const key of ["ZS_SCRATCH_DIR", "ZS_PIPELINE_ID", "ZS_JOB_ID", "ZS_USER_ID", "ZS_SCRATCH_ROOT", "ZS_METHOD"]) delete env[key];
    const ran = spawnSync(
      "bash",
      [shell, "job_e", "user_e", "1", "512", "00:05:00", "ft_test", workDir, "ignored", "/tmp/unused-ref", "human", "GRCh38"],
      { encoding: "utf8", env },
    );
    assert.equal(ran.status, 0, `${ran.stdout}\n${ran.stderr}`);
    const fractions = await readFile(join(workDir, "out", "fractions.tsv"), "utf8");
    const spot = fractions.split("\n").find((line) => line.startsWith("spot_T\t"));
    assert.ok(spot);
    assert.ok(Number(spot.split("\t")[1]) > 0.8, spot);

    await mkdir(join(workDir, "in"), { recursive: true });
    await writeFile(join(workDir, "code", "task.json"), JSON.stringify({ pipelineId: "enhancer-gene-v1", method: "abc" }));
    const abc = spawnSync("python3", [script, "--data-dir", workDir, "--pipeline", "enhancer-gene-v1"], { encoding: "utf8" });
    assert.notEqual(abc.status, 0);
    assert.match(`${abc.stdout}\n${abc.stderr}`, /ABC/);
    await rm(workDir, { recursive: true, force: true });
  });
});
