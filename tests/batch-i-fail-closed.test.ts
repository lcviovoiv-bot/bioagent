import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getPipeline } from "../src/lib/pipelines/catalog";
import { formalNeedsOfSku, formalUseOfSku } from "../src/lib/pipelines/formal-use";
import { stageServerRunnerDemo } from "../src/lib/pipelines/real/demo";
import { assertInputBudget } from "../src/lib/pipelines/real/budget";
import { executeRealRunner } from "../src/lib/pipelines/real/framework";
import { isHeavyTianheRunner, isLightInProcessRunner, isServerRealRunner } from "../src/lib/pipelines/real/ids";
import { hasRealRunner } from "../src/lib/pipelines/real/registry";
import {
  collectPublicHits,
  missingEdgeCredential,
  parsePharmacologyPayload,
  parseStructurePayload,
  pharmacologyQueryUrl,
  requestsCellAgentModel,
  requestsDocking,
  requestsLocalAdmetModel,
  structureQueryUrl,
} from "../src/lib/pipelines/real/runners/batch-i";

const ALREADY_WIRED = [
  "longread-v1",
  "gwas-v1",
  "heritability-v1",
  "protocols-lookup-v1",
  "literature-search-v1",
  "database-query-v1",
  "st-agent-v1",
  "spatial-agent-v1",
  "chromatin-state-v1",
  "infercnv-v1",
  "hic-v1",
  "scatac-multiome-v1",
  "spatial-deconv-v1",
  "ngs-analysis-v1",
  "tme-immune-v1",
  "cancer-cnv-v1",
  "enhancer-gene-v1",
];

async function runDemo(id: string, params: Record<string, unknown> = {}) {
  const workDir = await mkdtemp(join(tmpdir(), `batch-i-${id}-`));
  await stageServerRunnerDemo(id, join(workDir, "in"));
  try {
    await executeRealRunner({ pipelineId: id, workDir, params });
    return workDir;
  } catch (error) {
    await rm(workDir, { recursive: true, force: true });
    throw error;
  }
}

describe("batch I fail-closed runners", () => {
  it("keeps the four SKUs in-process and leaves Batches E–H wired", () => {
    for (const id of ["sc-cellagent-v1", "tooluniverse-bus-v1", "structure-query-v1", "pharmacology-admet-v1"]) {
      assert.equal(hasRealRunner(id), true, id);
      assert.equal(isLightInProcessRunner(id), true, id);
      assert.equal(isHeavyTianheRunner(id), false, id);
      assert.equal(getPipeline(id).requiresTianhe, "local", id);
      assert.equal(formalUseOfSku(id), "ready", id);
    }
    assert.deepEqual(formalNeedsOfSku("structure-query-v1"), ["public_api"]);
    assert.deepEqual(formalNeedsOfSku("pharmacology-admet-v1"), ["public_api"]);
    assert.deepEqual(formalNeedsOfSku("sc-cellagent-v1"), []);
    for (const id of ALREADY_WIRED) assert.equal(hasRealRunner(id), true, id);
    assert.equal(hasRealRunner("sc-foundation-v1"), true);
    assert.equal(isServerRealRunner("sc-foundation-v1"), false);
  });

  it("forwards sc-cellagent to live annotation and fails the language-model path", async () => {
    assert.equal(requestsCellAgentModel({ mode: "llm" }), true);
    const workDir = await runDemo("sc-cellagent-v1");
    const labels = await readFile(join(workDir, "out", "cellagent.labels.tsv"), "utf8");
    const workflow = await readFile(join(workDir, "out", "workflow.tsv"), "utf8");
    assert.match(labels, /T_cell/);
    assert.match(workflow, /sc-annotation-v1\tok/);
    assert.equal(labels.includes("占位"), false);
    await rm(workDir, { recursive: true, force: true });
    await assert.rejects(() => runDemo("sc-cellagent-v1", { mode: "llm" }), /needs_env/);
    await assert.rejects(() => runDemo("sc-cellagent-v1", { tool: "openai" }), /不返回占位标签/);
  });

  it("routes the bus to a registered runner and fails missing credentials or unknown SKUs", async () => {
    const workDir = await runDemo("tooluniverse-bus-v1");
    const routes = await readFile(join(workDir, "out", "routes_result.tsv"), "utf8");
    const labels = await readFile(join(workDir, "out", "markers.labels.tsv"), "utf8");
    assert.match(routes, /markers\tsc-annotation-v1\tok/);
    assert.match(labels, /T_cell/);
    await rm(workDir, { recursive: true, force: true });

    const saved = {
      llm: process.env.LLM_API_KEY,
      deepseek: process.env.DEEPSEEK_API_KEY,
      cell: process.env.CELLAGENT_API_KEY,
      dbs: process.env.BIOGENIUS_EXTERNAL_DBS,
    };
    delete process.env.LLM_API_KEY;
    delete process.env.DEEPSEEK_API_KEY;
    delete process.env.CELLAGENT_API_KEY;
    delete process.env.BIOGENIUS_EXTERNAL_DBS;
    try {
      assert.match(missingEdgeCredential("api_key") || "", /needs_env/);
      const blocked = await mkdtemp(join(tmpdir(), "batch-i-bus-key-"));
      await stageServerRunnerDemo("tooluniverse-bus-v1", join(blocked, "in"));
      const { writeFile } = await import("node:fs/promises");
      await writeFile(join(blocked, "in", "routes.tsv"), "edge\tsku\tcred\nllm\tsc-annotation-v1\tapi_key\n", "utf8");
      await assert.rejects(() => executeRealRunner({ pipelineId: "tooluniverse-bus-v1", workDir: blocked }), /needs_env/);
      await writeFile(join(blocked, "in", "routes.tsv"), "edge\tsku\tcred\nmissing\tsc-foundation-v1\tnone\n", "utf8");
      await assert.rejects(() => executeRealRunner({ pipelineId: "tooluniverse-bus-v1", workDir: blocked }), /没有已注册/);
      await writeFile(join(blocked, "in", "routes.tsv"), "edge\tsku\tcred\npdb\tstructure-query-v1\tnone\n", "utf8");
      await assert.rejects(() => executeRealRunner({ pipelineId: "tooluniverse-bus-v1", workDir: blocked }), /needs_env|BIOGENIUS_EXTERNAL_DBS/);
      await rm(blocked, { recursive: true, force: true });
    } finally {
      if (saved.llm) process.env.LLM_API_KEY = saved.llm;
      if (saved.deepseek) process.env.DEEPSEEK_API_KEY = saved.deepseek;
      if (saved.cell) process.env.CELLAGENT_API_KEY = saved.cell;
      if (saved.dbs === undefined) delete process.env.BIOGENIUS_EXTERNAL_DBS;
      else process.env.BIOGENIUS_EXTERNAL_DBS = saved.dbs;
    }
  });

  it("builds PDB and AlphaFold URLs, parses payloads, and refuses docking without an engine", async () => {
    assert.equal(requestsDocking({ tool: "diffdock" }), true);
    assert.match(structureQueryUrl("pdb", "4hhb"), /data\.rcsb\.org\/rest\/v1\/core\/entry\/4HHB$/);
    assert.match(structureQueryUrl("alphafold", "p04637"), /alphafold\.ebi\.ac\.uk\/api\/prediction\/P04637$/);
    const pdb = parseStructurePayload(
      "pdb",
      "4HHB",
      JSON.stringify({
        struct: { title: "HEMOGLOBIN" },
        exptl: [{ method: "X-RAY DIFFRACTION" }],
        rcsb_entry_info: { resolution_combined: [1.74] },
      }),
    );
    assert.equal(pdb.title, "HEMOGLOBIN");
    assert.match(pdb.detail, /1\.74 A/);
    const af = parseStructurePayload(
      "alphafold",
      "P04637",
      JSON.stringify([{ entryId: "AF-P04637-F1", modelEntityId: "AF-P04637-F1", uniprotAccession: "P04637", globalMetricValue: 75.06, uniprotDescription: "Cellular tumor antigen p53" }]),
    );
    assert.equal(af.title, "AF-P04637-F1");
    assert.equal(af.detail, "pLDDT 75.06");
    const afEntity = parseStructurePayload("alphafold", "P04637", JSON.stringify([{ modelEntityId: "AF-P04637-F1", globalMetricValue: 75.06 }]));
    assert.equal(afEntity.title, "AF-P04637-F1");
    assert.throws(() => parseStructurePayload("alphafold", "P04637", "[]"), /不写入占位结构/);
    const hits = await collectPublicHits(
      [{ source: "pdb", id: "4HHB" }],
      structureQueryUrl,
      parseStructurePayload,
      async () => ({ status: 200, body: JSON.stringify({ struct: { title: "HEMOGLOBIN" }, exptl: [{ method: "X-RAY DIFFRACTION" }] }) }),
      1000,
    );
    assert.equal(hits[0].accession, "4HHB");
    await assert.rejects(
      () => collectPublicHits([{ source: "pdb", id: "4HHB" }], structureQueryUrl, parseStructurePayload, async () => ({ status: 404, body: "" }), 1000),
      /HTTP 404/,
    );
    await assert.rejects(
      () => collectPublicHits([{ source: "pdb", id: "4HHB" }], structureQueryUrl, parseStructurePayload, async () => ({ status: 302, body: "" }), 1000),
      /重定向/,
    );
    const prev = process.env.BIOGENIUS_EXTERNAL_DBS;
    process.env.BIOGENIUS_EXTERNAL_DBS = "1";
    try {
      await assert.rejects(() => runDemo("structure-query-v1", { mode: "vina" }), /没有对接引擎/);
    } finally {
      if (prev === undefined) delete process.env.BIOGENIUS_EXTERNAL_DBS;
      else process.env.BIOGENIUS_EXTERNAL_DBS = prev;
    }
    delete process.env.BIOGENIUS_EXTERNAL_DBS;
    assert.doesNotThrow(() =>
      assertInputBudget("structure-query-v1", [
        { name: "query.tsv", bytes: 32, text: "source\tid\npdb\t4HHB\n" },
        { name: "biomni-grna.csv", bytes: 400, text: `id\n${Array.from({ length: 24 }, (_, i) => `g${i}`).join("\n")}\n` },
      ]),
    );
    await assert.rejects(() => runDemo("structure-query-v1"), /BIOGENIUS_EXTERNAL_DBS/);
  });

  it("builds openFDA URLs, parses payloads, and refuses a missing local ADMET model", async () => {
    assert.equal(requestsLocalAdmetModel({ mode: "local_model" }), true);
    assert.match(pharmacologyQueryUrl("fda", "aspirin"), /api\.fda\.gov\/drug\/event\.json/);
    assert.match(pharmacologyQueryUrl("ddi", "warfarin"), /api\.fda\.gov\/drug\/label\.json/);
    assert.match(pharmacologyQueryUrl("ddi", "warfarin"), /openfda\.generic_name/);
    const fda = parsePharmacologyPayload("fda", "aspirin", JSON.stringify({ results: [{ term: "FATIGUE", count: 38661 }] }));
    assert.equal(fda.title, "FATIGUE");
    assert.equal(fda.detail, "count 38661");
    const ddi = parsePharmacologyPayload(
      "ddi",
      "warfarin",
      JSON.stringify({
        results: [{ drug_interactions: ["7 DRUG INTERACTIONS Concomitant use of drugs that increase bleeding risk with warfarin sodium."] }],
      }),
    );
    assert.match(ddi.title, /bleeding risk/);
    assert.equal(ddi.detail, "openFDA label");
    assert.throws(() => parsePharmacologyPayload("fda", "aspirin", JSON.stringify({ results: [] })), /不写入占位反应/);
    assert.throws(() => parsePharmacologyPayload("ddi", "warfarin", JSON.stringify({ results: [{ drug_interactions: [] }] })), /不写入占位 DDI/);
    assert.throws(() => pharmacologyQueryUrl("admet", "aspirin"), /不在药物查询白名单/);
    const prev = process.env.BIOGENIUS_EXTERNAL_DBS;
    process.env.BIOGENIUS_EXTERNAL_DBS = "1";
    try {
      await assert.rejects(() => runDemo("pharmacology-admet-v1", { mode: "admet" }), /本地 ADMET 模型未安装/);
    } finally {
      if (prev === undefined) delete process.env.BIOGENIUS_EXTERNAL_DBS;
      else process.env.BIOGENIUS_EXTERNAL_DBS = prev;
    }
    delete process.env.BIOGENIUS_EXTERNAL_DBS;
    await assert.rejects(() => runDemo("pharmacology-admet-v1"), /BIOGENIUS_EXTERNAL_DBS/);
  });
});
