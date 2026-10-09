import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeGenomeBundle } from "../src/lib/genomes/stage";
import { getPipeline } from "../src/lib/pipelines/catalog";
import { formalNeedsOfSku, formalUseOfSku } from "../src/lib/pipelines/formal-use";
import { stageServerRunnerDemo } from "../src/lib/pipelines/real/demo";
import { executeRealRunner } from "../src/lib/pipelines/real/framework";
import { isHeavyTianheRunner, isLightInProcessRunner } from "../src/lib/pipelines/real/ids";
import { getRealRunner } from "../src/lib/pipelines/real/registry";
import { resolveStAgentSteps, ST_AGENT_STEP_IDS } from "../src/lib/pipelines/real/runners/batch-f";
import { RunnerUserError } from "../src/lib/pipelines/real/types";

async function workDirWith(files: Record<string, string>) {
  const workDir = await mkdtemp(join(tmpdir(), "batch-f-"));
  await mkdir(join(workDir, "in"), { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    await writeFile(join(workDir, "in", name), text, "utf8");
  }
  return workDir;
}

describe("batch F fail-closed runners", () => {
  it("pins heavy table SKUs to Tianhe and light SKUs to the process", () => {
    for (const id of ["chromatin-state-v1"]) {
      assert.equal(isHeavyTianheRunner(id), true, id);
      assert.equal(getPipeline(id).requiresTianhe, "tianhe", id);
      assert.equal(getPipeline(id).defaultQueue, "ft_test", id);
      assert.equal(formalUseOfSku(id), "ready", id);
    }
    for (const id of ["literature-search-v1", "st-agent-v1"]) {
      assert.equal(isLightInProcessRunner(id), true, id);
      assert.equal(isHeavyTianheRunner(id), false, id);
      assert.equal(getPipeline(id).requiresTianhe, "local", id);
      assert.equal(formalUseOfSku(id), "ready", id);
    }
    assert.deepEqual(formalNeedsOfSku("literature-search-v1"), ["public_api"]);
    assert.equal(getPipeline("st-agent-v1").externalDeps?.includes("api_key"), false);
    assert.equal(getPipeline("spatial-agent-v1").externalDeps?.includes("api_key"), false);
  });

  it("refuses FASTQ and ChromHMM for chromatin state", async () => {
    const cases = [
      ["chromatin-state-v1", "sample.fastq", /ChromHMM|BAM|FASTQ/],
    ] as const;
    for (const [id, name, needle] of cases) {
      const workDir = await workDirWith({ [name]: "not-a-real-read" });
      await assert.rejects(() => executeRealRunner({ pipelineId: id, workDir }), (error: unknown) => {
        assert.ok(error instanceof RunnerUserError);
        assert.match((error as Error).message, needle);
        return true;
      });
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("fails closed when PubMed is disabled and does not invent papers", async () => {
    const prev = process.env.BIOGENIUS_EXTERNAL_DBS;
    delete process.env.BIOGENIUS_EXTERNAL_DBS;
    const workDir = await mkdtemp(join(tmpdir(), "batch-f-lit-"));
    try {
      assert.equal(await stageServerRunnerDemo("literature-search-v1", join(workDir, "in")), true);
      await assert.rejects(() => executeRealRunner({ pipelineId: "literature-search-v1", workDir }), (error: unknown) => {
        assert.ok(error instanceof RunnerUserError);
        assert.match((error as Error).message, /E-utilities|不返回占位/);
        return true;
      });
    } finally {
      if (prev === undefined) delete process.env.BIOGENIUS_EXTERNAL_DBS;
      else process.env.BIOGENIUS_EXTERNAL_DBS = prev;
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("reads PubMed with GET esearch and efetch only", async () => {
    const prev = process.env.BIOGENIUS_EXTERNAL_DBS;
    process.env.BIOGENIUS_EXTERNAL_DBS = "1";
    const original = globalThis.fetch;
    const urls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      urls.push(url);
      assert.equal(init?.method, undefined);
      assert.equal(init?.body, undefined);
      if (url.includes("esearch.fcgi")) {
        return new Response(JSON.stringify({ esearchresult: { count: "1", idlist: ["321"] } }), { status: 200 });
      }
      if (url.includes("efetch.fcgi")) {
        return new Response(
          "<PubmedArticle><PMID>321</PMID><ArticleTitle>TP53 review</ArticleTitle><Title>Nature</Title><PubDate><Year>2020</Year></PubDate><AbstractText>Apoptosis via TP53.</AbstractText></PubmedArticle>",
          { status: 200 },
        );
      }
      throw new Error(`unexpected ${url}`);
    }) as typeof fetch;
    const workDir = await mkdtemp(join(tmpdir(), "batch-f-pubmed-"));
    try {
      await stageServerRunnerDemo("literature-search-v1", join(workDir, "in"));
      await executeRealRunner({ pipelineId: "literature-search-v1", workDir });
      const papers = await readFile(join(workDir, "out", "papers.tsv"), "utf8");
      assert.match(papers, /321\tTP53 review\tNature\t2020\tApoptosis via TP53/);
      assert.equal(urls.some((url) => url.includes("esearch.fcgi")), true);
      assert.equal(urls.some((url) => url.includes("efetch.fcgi")), true);
      assert.equal(urls.some((url) => /scholar|arxiv/i.test(url)), false);
      await assert.rejects(
        () => executeRealRunner({ pipelineId: "literature-search-v1", workDir, params: { database: "arxiv" } }),
        /Scholar|arXiv|PubMed/,
      );
    } finally {
      globalThis.fetch = original;
      if (prev === undefined) delete process.env.BIOGENIUS_EXTERNAL_DBS;
      else process.env.BIOGENIUS_EXTERNAL_DBS = prev;
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("fails the spatial chain when a live step or an unwired expert is missing", async () => {
    assert.deepEqual(
      resolveStAgentSteps(getRealRunner).map((runner) => runner.pipelineId),
      [...ST_AGENT_STEP_IDS],
    );
    assert.equal(ST_AGENT_STEP_IDS.includes("spatial-deconv-v1" as never), false);
    assert.throws(() => resolveStAgentSteps(() => undefined), /缺少已上线步骤/);
    const workDir = await mkdtemp(join(tmpdir(), "batch-f-st-"));
    assert.equal(await stageServerRunnerDemo("st-agent-v1", join(workDir, "in")), true);
    await assert.rejects(
      () =>
        executeRealRunner({
          pipelineId: "st-agent-v1",
          workDir,
          params: { chainSteps: [{ sku: "spatial-deconv-v1" }] },
        }),
      /spatial-deconv-v1/,
    );
    await assert.rejects(
      () => executeRealRunner({ pipelineId: "st-agent-v1", workDir, params: { method: "rctd" } }),
      /spatial-r|RCTD/,
    );
    await rm(workDir, { recursive: true, force: true });
  });

  it("run_task.sh refuses a BAM-only chromatin job", async () => {
    const script = join(process.cwd(), "pipelines/tianhe/run_task.sh");
    const workDir = await mkdtemp(join(tmpdir(), "batch-f-bam-"));
    try {
      await mkdir(join(workDir, "in"), { recursive: true });
      await writeFile(join(workDir, "in", "sample.bam"), "not-a-bam", "utf8");
      await writeGenomeBundle(workDir, { species: "human", build: "GRCh38", label: "Human GRCh38", source: "explicit" }, "chromatin-state-v1");
      const env = { ...process.env };
      for (const key of ["ZS_SCRATCH_DIR", "ZS_PIPELINE_ID", "ZS_JOB_ID", "ZS_USER_ID", "ZS_SCRATCH_ROOT"]) delete env[key];
      const ran = spawnSync(
        "bash",
        [script, "job_chrom", "user_chrom", "1", "512", "00:05:00", "ft_test", workDir, "ignored", "/tmp/unused-ref", "human", "GRCh38"],
        { encoding: "utf8", env },
      );
      assert.notEqual(ran.status, 0);
      assert.match(`${ran.stdout}\n${ran.stderr}`, /BAM|ChromHMM|FASTQ/);
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });
});
