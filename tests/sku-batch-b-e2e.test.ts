import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { existsSync } from "node:fs";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { biogeniusCheckStep, biogeniusConfirm, biogeniusDebugStep, biogeniusExecuteStep, biogeniusPlan, biogeniusStatus } from "../src/lib/biogenius/client";
import { BIOGENIUS_DEMO_TEMPLATE_ID, biogeniusDemoChainSteps } from "../src/lib/biogenius/demo-plan";
import { writeGenomeBundle } from "../src/lib/genomes/stage";
import { runLocalPipeline } from "../src/lib/hpc/local";
import { stageServerRunnerDemo } from "../src/lib/pipelines/real/demo";

/**
 * Production-entry hits for the six online SKUs Batch A left open.
 *
 * HTTP SKUs go through runLocalPipeline. Fetch is the real client call;
 * the body is a committed recording (tests/fixtures/sku-batch-b/http),
 * minimized from live responses captured 2026-10-17. PubMed esearch/efetch
 * are the full bodies. The others keep the fields the runners parse.
 *
 * plot-pro-v1 goes through pipelines/tianhe/run_task.sh.
 * kind=pca draws the real Python template. CI has no ggplot2 env.
 * render.py still refuses to start unless ZS_VIZ_PREFIX contains both
 * Rscript and Python, so the prefix's Rscript is a probe that prints a
 * version and draws nothing. panel, volcano, heatmap, box, and survival
 * use that same entry and must 拒绝执行: the probe does not print
 * ZS_R_STATUS ok, and the test does not accept an SVG from it.
 *
 * biogenius-v1 starts integrations/biogenius/gateway.py (the same app as
 * `npm run biogenius:gateway`) with a test token and no LLM key, then
 * drives the demo template through plan → confirm → execute/debug/check.
 *
 * Ledger: docs/sku-e2e-gap-ledger.md
 */

const FIXTURES = join(process.cwd(), "tests/fixtures/sku-batch-b/http");
const GATEWAY_TOKEN = "ci-batch-b-gateway-token";

type LocalHit = {
  id: string;
  file: string;
  needle: RegExp;
  /** Replace the catalog demo query so every allowlisted host is replayed. */
  query?: string;
};

const LOCAL: LocalHit[] = [
  {
    id: "literature-search-v1",
    file: "papers.tsv",
    needle: /42883129\tCRISPR\/Cas9-Directed PEPD/,
  },
  {
    id: "database-query-v1",
    file: "hits.tsv",
    needle: /uniprot\tP04637\tP04637\tCellular tumor antigen p53\tHomo sapiens[\s\S]*geo\t200316129\tGSE316129[\s\S]*clinvar\t4982772\tVCV004982772\tNM_000546\.6\(TP53\)/,
    query: "database-query.tsv",
  },
  {
    id: "structure-query-v1",
    file: "structures.tsv",
    needle: /pdb\t4HHB\t4HHB\tTHE CRYSTAL STRUCTURE OF HUMAN DEOXYHAEMOGLOBIN[\s\S]*alphafold\tP04637\tP04637\tAF-P04637-F1\tpLDDT 75\.06/,
  },
  {
    id: "pharmacology-admet-v1",
    file: "safety.tsv",
    needle: /fda\taspirin\taspirin\tFATIGUE\tcount 38666[\s\S]*ddi\twarfarin\twarfarin\t7 DRUG INTERACTIONS[\s\S]*openFDA label/,
  },
];

function fixtureFor(url: URL): string | null {
  const host = url.hostname;
  const path = url.pathname;
  const db = url.searchParams.get("db");
  if (host === "eutils.ncbi.nlm.nih.gov" && path.endsWith("/esearch.fcgi") && db === "pubmed") return "pubmed-esearch.json";
  if (host === "eutils.ncbi.nlm.nih.gov" && path.endsWith("/efetch.fcgi") && db === "pubmed") return "pubmed-efetch.xml";
  if (host === "rest.uniprot.org" && path.includes("/uniprotkb/P04637")) return "uniprot-P04637.json";
  if (host === "eutils.ncbi.nlm.nih.gov" && path.endsWith("/esummary.fcgi") && db === "gds" && url.searchParams.get("id") === "200316129") {
    return "geo-200316129.json";
  }
  if (host === "eutils.ncbi.nlm.nih.gov" && path.endsWith("/esummary.fcgi") && db === "clinvar" && url.searchParams.get("id") === "4982772") {
    return "clinvar-4982772.json";
  }
  if (host === "data.rcsb.org" && path.includes("/core/entry/4HHB")) return "pdb-4HHB.json";
  if (host === "alphafold.ebi.ac.uk" && path.includes("/api/prediction/P04637")) return "alphafold-P04637.json";
  if (host === "api.fda.gov" && path === "/drug/event.json" && (url.searchParams.get("search") || "").includes("aspirin")) {
    return "openfda-event-aspirin.json";
  }
  if (host === "api.fda.gov" && path === "/drug/label.json" && (url.searchParams.get("search") || "").includes("warfarin")) {
    return "openfda-label-warfarin.json";
  }
  return null;
}

function installRecordedFetch() {
  const original = globalThis.fetch;
  const seen: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw);
    seen.push(url.href);
    const method = (init?.method || "GET").toUpperCase();
    assert.equal(method, "GET", url.href);
    assert.equal(init?.body, undefined, url.href);
    const name = fixtureFor(url);
    assert.ok(name, `no recorded fixture for ${url.href}`);
    const body = await readFile(join(FIXTURES, name!), "utf8");
    const type = name!.endsWith(".xml") ? "application/xml" : "application/json";
    return new Response(body, { status: 200, headers: { "Content-Type": type } });
  }) as typeof fetch;
  return {
    seen,
    restore() {
      globalThis.fetch = original;
    },
  };
}

async function assertLocalArtifact(workDir: string, id: string, file: string, needle: RegExp) {
  const body = await readFile(join(workDir, "out", file), "utf8");
  assert.match(body, needle, `${id} ${file}`);
  const report = await readFile(join(workDir, "out", "REPORT.md"), "utf8");
  assert.match(report, new RegExp(id));
  assert.equal(report.includes("即将上线"), false, `${id} report`);
  const log = await readFile(join(workDir, "out", "task.log"), "utf8");
  assert.match(log, /\[local\] submit/);
  const index = JSON.parse(await readFile(join(workDir, "out", "outputs.json"), "utf8")) as { pipelineId: string };
  assert.equal(index.pipelineId, id);
}

function pythonImports(statement: string): boolean {
  return spawnSync("python3", ["-c", statement], { encoding: "utf8" }).status === 0;
}

function pipInstall(args: string[]) {
  const ran = spawnSync("python3", ["-m", "pip", "install", "--user", ...args], { encoding: "utf8" });
  assert.equal(ran.status, 0, `${ran.stdout}\n${ran.stderr}`.slice(-2500));
}

async function ensureVizPrefix(dir: string) {
  if (!pythonImports("import numpy, matplotlib, pypdf")) {
    pipInstall(["numpy", "matplotlib", "pypdf"]);
  }
  assert.equal(pythonImports("import numpy, matplotlib, pypdf"), true, "numpy, matplotlib, and pypdf are required to draw PCA");
  await mkdir(join(dir, "bin"), { recursive: true });
  const python = join(dir, "bin", "python");
  const rscript = join(dir, "bin", "Rscript");
  await writeFile(python, "#!/bin/sh\nexec /usr/bin/python3 \"$@\"\n");
  await writeFile(
    rscript,
    "#!/bin/sh\n# Probe only. Does not draw. render.py requires this path to exist before Python PCA runs.\nprintf '%s\\n' 'R version 4.4.0 (2024-04-24) -- CI probe, not a figure engine'\nexit 0\n",
  );
  await chmod(python, 0o755);
  await chmod(rscript, 0o755);
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function waitForHealth(base: string, child: ChildProcess) {
  let detail = "";
  for (let i = 0; i < 50; i++) {
    if (child.exitCode !== null) break;
    try {
      const res = await fetch(`${base}/health`);
      if (res.ok) return;
      detail = `HTTP ${res.status}`;
    } catch (error) {
      detail = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`gateway did not become healthy (${detail})`);
}

describe("batch B SKU happy-path e2e", () => {
  for (const item of LOCAL) {
    it(`local adapter path ${item.id}`, async () => {
      const workDir = await mkdtemp(join(tmpdir(), `sku-b-${item.id}-`));
      const prev = process.env.BIOGENIUS_EXTERNAL_DBS;
      process.env.BIOGENIUS_EXTERNAL_DBS = "1";
      const replay = installRecordedFetch();
      try {
        assert.equal(await stageServerRunnerDemo(item.id, join(workDir, "in")), true, item.id);
        if (item.query) {
          await copyFile(join(process.cwd(), "tests/fixtures/sku-batch-b", item.query), join(workDir, "in", "query.tsv"));
        }
        const log = await runLocalPipeline({
          jobId: `job_${item.id}`,
          pipelineId: item.id,
          cpus: 1,
          memMb: 512,
          timeSec: 300,
          workDir,
          params: {},
          userId: "user_e2e",
        });
        assert.match(log, /\[local\] submit/, item.id);
        assert.ok(replay.seen.length >= 1, `${item.id} made no HTTP call`);
        await assertLocalArtifact(workDir, item.id, item.file, item.needle);
      } finally {
        replay.restore();
        if (prev === undefined) delete process.env.BIOGENIUS_EXTERNAL_DBS;
        else process.env.BIOGENIUS_EXTERNAL_DBS = prev;
        await rm(workDir, { recursive: true, force: true });
      }
    });
  }

  it("run_task.sh plot-pro-v1 kind=pca", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "sku-b-plot-pro-"));
    const prefix = await mkdtemp(join(tmpdir(), "zs-viz-ci-"));
    try {
      await ensureVizPrefix(prefix);
      await mkdir(join(workDir, "in"), { recursive: true });
      await copyFile(join(process.cwd(), "data/demo/skus/plot-pro-v1/expression.tsv"), join(workDir, "in", "counts.tsv"));
      await writeFile(
        join(workDir, "in", "metadata.tsv"),
        "sample\tgroup\nC1\tctrl\nC2\tctrl\nC3\tctrl\nC4\tctrl\nT1\ttreat\nT2\ttreat\nT3\ttreat\nT4\ttreat\n",
      );
      await writeGenomeBundle(
        workDir,
        { species: "human", build: "GRCh38", label: "Human GRCh38", source: "explicit" },
        "plot-pro-v1",
        { figure: { kind: "pca" } },
      );
      const env = { ...process.env, ZS_VIZ_PREFIX: prefix };
      for (const key of ["ZS_SCRATCH_DIR", "ZS_PIPELINE_ID", "ZS_JOB_ID", "ZS_USER_ID", "ZS_SCRATCH_ROOT", "ZS_PLOT_KIND"]) {
        delete env[key];
      }
      const ran = spawnSync(
        "bash",
        [
          join(process.cwd(), "pipelines/tianhe/run_task.sh"),
          "job_plot-pro-v1",
          "user_e2e",
          "1",
          "512",
          "00:05:00",
          "ft_test",
          workDir,
          "ignored",
          "/tmp/unused-ref",
          "human",
          "GRCh38",
        ],
        { encoding: "utf8", env },
      );
      assert.equal(ran.status, 0, `${ran.stdout}\n${ran.stderr}`);
      const scores = await readFile(join(workDir, "out", "figures", "pca.result.tsv"), "utf8");
      assert.match(scores, /^sample\tPC1\tPC2/m);
      assert.match(scores, /^C1\t[0-9.eE+-]+\t/m);
      assert.match(scores, /^T1\t[0-9.eE+-]+\t.*\ttreat$/m);
      const svg = await readFile(join(workDir, "out", "figures", "pca.svg"), "utf8");
      assert.match(svg, /<svg/);
      assert.match(svg, /PC1/);
      const qa = JSON.parse(await readFile(join(workDir, "out", "figures", "qa.json"), "utf8")) as { pass: boolean };
      assert.equal(qa.pass, true);
      const rendered = JSON.parse(await readFile(join(workDir, "out", "figures", "render.json"), "utf8")) as { drawn: string[] };
      assert.deepEqual(rendered.drawn, ["pca"]);
      const envRecord = JSON.parse(await readFile(join(workDir, "out", "figures", "environment", "environment.json"), "utf8")) as {
        r: string[];
        python: string[];
      };
      assert.match(envRecord.r.join("\n"), /CI probe, not a figure engine/);
      assert.match(envRecord.python.join("\n"), /numpy/);
      const index = JSON.parse(await readFile(join(workDir, "out", "outputs.json"), "utf8")) as { pipelineId: string };
      assert.equal(index.pipelineId, "plot-pro-v1");
      const report = await readFile(join(workDir, "out", "REPORT.md"), "utf8");
      assert.match(report, /图种 pca/);
      const log = await stat(join(workDir, "out", "task.log"));
      assert.ok(log.size > 0);
    } finally {
      await rm(workDir, { recursive: true, force: true });
      await rm(prefix, { recursive: true, force: true });
    }
  });

  it("run_task.sh plot-pro R kinds fail closed without figure packages", async () => {
    const prefix = await mkdtemp(join(tmpdir(), "zs-viz-ci-"));
    const demo = join(process.cwd(), "data/demo/skus/plot-pro-v1");
    const meta = "sample\tgroup\nC1\tctrl\nC2\tctrl\nC3\tctrl\nC4\tctrl\nT1\ttreat\nT2\ttreat\nT3\ttreat\nT4\ttreat\n";
    const cases = [
      { kind: "volcano", deg: true },
      { kind: "heatmap", counts: true },
      { kind: "box", counts: true, meta: true },
      { kind: "survival", survival: true },
      { kind: "panel", deg: true, counts: true, meta: true, survival: true },
    ] as const;
    try {
      await ensureVizPrefix(prefix);
      for (const item of cases) {
        const workDir = await mkdtemp(join(tmpdir(), `sku-b-plot-${item.kind}-`));
        try {
          await mkdir(join(workDir, "in"), { recursive: true });
          if ("deg" in item && item.deg) await copyFile(join(demo, "deg.tsv"), join(workDir, "in", "deg.tsv"));
          if ("counts" in item && item.counts) await copyFile(join(demo, "expression.tsv"), join(workDir, "in", "counts.tsv"));
          if ("meta" in item && item.meta) await writeFile(join(workDir, "in", "metadata.tsv"), meta);
          if ("survival" in item && item.survival) await copyFile(join(demo, "survival.tsv"), join(workDir, "in", "survival.tsv"));
          await writeGenomeBundle(
            workDir,
            { species: "human", build: "GRCh38", label: "Human GRCh38", source: "explicit" },
            "plot-pro-v1",
            { figure: { kind: item.kind } },
          );
          const env = { ...process.env, ZS_VIZ_PREFIX: prefix };
          for (const key of ["ZS_SCRATCH_DIR", "ZS_PIPELINE_ID", "ZS_JOB_ID", "ZS_USER_ID", "ZS_SCRATCH_ROOT", "ZS_PLOT_KIND"]) {
            delete env[key];
          }
          const ran = spawnSync(
            "bash",
            [
              join(process.cwd(), "pipelines/tianhe/run_task.sh"),
              `job_plot-${item.kind}`,
              "user_e2e",
              "1",
              "512",
              "00:05:00",
              "ft_test",
              workDir,
              "ignored",
              "/tmp/unused-ref",
              "human",
              "GRCh38",
            ],
            { encoding: "utf8", env },
          );
          const taskLog = existsSync(join(workDir, "out", "task.log"))
            ? await readFile(join(workDir, "out", "task.log"), "utf8")
            : "";
          const blob = `${ran.stdout}\n${ran.stderr}\n${taskLog}`;
          assert.notEqual(ran.status, 0, `${item.kind}\n${blob}`);
          assert.match(blob, /拒绝执行/, item.kind);
          assert.match(blob, new RegExp(`kind=${item.kind}`), item.kind);
          assert.match(blob, /CI probe, not a figure engine/, item.kind);
          assert.equal(existsSync(join(workDir, "out", "REPORT.md")), false, `${item.kind} wrote REPORT.md`);
          assert.equal(existsSync(join(workDir, "out", "outputs.json")), false, `${item.kind} wrote outputs.json`);
          for (const name of ["volcano.svg", "heatmap.svg", "box.svg", "km.svg", "pca.svg", "bar.svg"]) {
            assert.equal(existsSync(join(workDir, "out", "figures", name)), false, `${item.kind} wrote ${name}`);
          }
          if (item.kind === "panel") {
            assert.match(blob, /volcano、heatmap、box、survival/);
          }
        } finally {
          await rm(workDir, { recursive: true, force: true });
        }
      }
    } finally {
      await rm(prefix, { recursive: true, force: true });
    }
  });

  it("biogenius-v1 gateway demo confirm completes", { timeout: 180_000 }, async () => {
    if (!pythonImports("import fastapi, uvicorn, langchain, langchain_openai, langchain_community, langgraph")) {
      pipInstall(["-r", join(process.cwd(), "integrations/biogenius/requirements.txt")]);
    }
    const port = await freePort();
    const base = `http://127.0.0.1:${port}`;
    const workDir = await mkdtemp(join(tmpdir(), "sku-b-biogenius-"));
    const prevGateway = process.env.BIOGENIUS_GATEWAY;
    const prevToken = process.env.BIOGENIUS_GATEWAY_TOKEN;
    const logs: Buffer[] = [];
    const child = spawn("python3", ["-m", "uvicorn", "gateway:app", "--host", "127.0.0.1", "--port", String(port)], {
      cwd: join(process.cwd(), "integrations/biogenius"),
      env: {
        ...process.env,
        BIOGENIUS_GATEWAY_TOKEN: GATEWAY_TOKEN,
        BIOGENIUS_WORK_DIR_ROOTS: workDir,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout?.on("data", (chunk: Buffer) => logs.push(chunk));
    child.stderr?.on("data", (chunk: Buffer) => logs.push(chunk));
    process.env.BIOGENIUS_GATEWAY = base;
    process.env.BIOGENIUS_GATEWAY_TOKEN = GATEWAY_TOKEN;
    try {
      await waitForHealth(base, child);
      const planned = await biogeniusPlan({
        goal: "BioGenius Biomni demo (template PLAN, no LLM)",
        files: ["./data/demo-counts.tsv: gene-by-sample count matrix"],
        chainTemplateId: BIOGENIUS_DEMO_TEMPLATE_ID,
        chainSteps: biogeniusDemoChainSteps(),
      });
      assert.equal(planned.status, "planned");
      const steps = planned.plan.plan || [];
      assert.ok(steps.length >= 2);
      assert.match(steps.map((step) => step.tools || "").join("\n"), /plot-agent-v1/);
      assert.match(steps.map((step) => step.tools || "").join("\n"), /enrichment-v1/);
      const confirmed = await biogeniusConfirm({ taskId: planned.taskId, confirmToken: "confirm-ci-batch-b" });
      assert.equal(confirmed.workflowStage, "execute");
      assert.equal(confirmed.confirmToken, "confirm-ci-batch-b");
      for (let index = 0; index < steps.length; index++) {
        const step = index + 1;
        const executed = await biogeniusExecuteStep({ taskId: planned.taskId, step, workDir });
        assert.equal(executed.passed, true, `execute ${step}`);
        const debugged = await biogeniusDebugStep({ taskId: planned.taskId, step });
        assert.equal(debugged.passed, true, `debug ${step}`);
        const checked = await biogeniusCheckStep({ taskId: planned.taskId, step, workDir });
        assert.equal(checked.passed, true, `check ${step}`);
      }
      const saved = JSON.parse(await readFile(join(workDir, "out", "PLAN.json"), "utf8")) as { chainTemplateId?: string };
      assert.equal(saved.chainTemplateId, BIOGENIUS_DEMO_TEMPLATE_ID);
      const status = await biogeniusStatus(planned.taskId);
      assert.equal(status.status, "completed");
      const enrichment = await readFile(join(workDir, "out", "results", "enrichment_results.tsv"), "utf8");
      assert.match(enrichment, /APOPTOSIS\tHallmark/);
      assert.match(enrichment, /GeneL/);
      const report = await stat(join(workDir, "out", "REPORT.md"));
      assert.ok(report.size > 0);
    } catch (error) {
      const tail = Buffer.concat(logs).toString("utf8").slice(-2000);
      throw new Error(`${error instanceof Error ? error.message : String(error)}\n${tail}`);
    } finally {
      child.kill("SIGTERM");
      if (prevGateway === undefined) delete process.env.BIOGENIUS_GATEWAY;
      else process.env.BIOGENIUS_GATEWAY = prevGateway;
      if (prevToken === undefined) delete process.env.BIOGENIUS_GATEWAY_TOKEN;
      else process.env.BIOGENIUS_GATEWAY_TOKEN = prevToken;
      await rm(workDir, { recursive: true, force: true });
    }
  });
});
