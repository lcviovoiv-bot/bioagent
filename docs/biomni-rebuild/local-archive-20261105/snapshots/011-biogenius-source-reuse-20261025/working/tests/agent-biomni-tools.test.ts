import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getPipeline } from "../src/lib/pipelines/catalog";
import {
  BIOAGENT_TOOLS,
  biomniCatalogDigest,
  biomniTool,
  biomniToolNames,
  biomniToolSchemas,
  runBiomniTool as runBioAgentTool,
} from "../src/lib/agent/biomni/registry";

describe("biomni / registry shape", () => {
  it("has unique tool names and a valid kind for each", () => {
    const names = BIOAGENT_TOOLS.map((t) => t.name);
    assert.equal(new Set(names).size, names.length);
    for (const t of BIOAGENT_TOOLS) {
      assert.ok(["native", "routed"].includes(t.kind), `${t.name} kind`);
      assert.ok(t.module.length > 0, `${t.name} module`);
      assert.ok(t.summary.length > 0, `${t.name} summary`);
    }
  });

  it("keeps the upstream function names for auditability", () => {
    // These names must match upstream/biomni/biomni/tool/*.py verbatim.
    for (const n of [
      "query_uniprot",
      "query_alphafold",
      "query_pdb",
      "find_restriction_sites",
      "pcr_simple",
      "run_python_repl",
    ]) {
      assert.ok(biomniTool(n), `missing ${n}`);
    }
  });

  it("does not claim a routed tool merely needs network", () => {
    for (const t of BIOAGENT_TOOLS.filter((x) => x.kind === "routed")) {
      assert.ok(t.needs?.length, `${t.name} must declare what it needs`);
      assert.ok(t.needs!.some((n) => n !== "network"), `${t.name} must need more than network`);
    }
  });

  it("exposes tool schemas for native tools only", () => {
    const schemas = biomniToolSchemas();
    assert.equal(schemas.length, BIOAGENT_TOOLS.filter((t) => t.kind === "native").length);
    const exposed = new Set(schemas.map((s) => s.function.name));
    for (const t of BIOAGENT_TOOLS.filter((x) => x.kind === "routed")) {
      assert.equal(exposed.has(t.name), false, `${t.name} must not be directly callable`);
    }
    for (const s of schemas) {
      assert.equal(s.type, "function");
      assert.equal(s.function.parameters.type, "object");
    }
  });

  it("marks required params as required in the schema", () => {
    const s = biomniToolSchemas().find((x) => x.function.name === "find_restriction_sites")!;
    assert.deepEqual(s.function.parameters.required, ["dna_sequence"]);
  });

  it("describes the toolbox for the system prompt", () => {
    const digest = biomniCatalogDigest();
    assert.match(digest, /find_restriction_sites/);
    assert.match(digest, /run_python_repl/);
    assert.match(digest, /官方 A1/);
    assert.doesNotMatch(digest, /交给分析网关/);
  });
});

describe("biomni / native pure tools", () => {
  it("lists enrichment databases", async () => {
    const out = await runBioAgentTool("get_gene_set_enrichment_analysis_supported_database_list", "{}");
    assert.match(out, /KEGG_2021_Human/);
    assert.match(out, /MSigDB_Hallmark_2020/);
  });

  it("returns the oligo annealing protocol", async () => {
    assert.match(await runBioAgentTool("get_oligo_annealing_protocol", "{}"), /退火/);
  });

  it("finds restriction sites with 1-based coordinates", async () => {
    const seq = "AAAAGAATTCAAAAGGATCCAAAA";
    const out = await runBioAgentTool(
      "find_restriction_sites",
      JSON.stringify({ dna_sequence: seq, enzymes: ["EcoRI", "BamHI"], is_circular: false }),
    );
    assert.match(out, /EcoRI（GAATTC）：5/);
    assert.match(out, /BamHI（GGATCC）：15/);
    assert.match(out, /24 bp/);
  });

  it("reports no sites rather than inventing one", async () => {
    const out = await runBioAgentTool(
      "find_restriction_sites",
      JSON.stringify({ dna_sequence: "AAAAAAAA", enzymes: ["EcoRI", "BamHI"], is_circular: false }),
    );
    assert.match(out, /未发现/);
  });

  it("runs a simple PCR and sizes the product", async () => {
    const out = await runBioAgentTool(
      "pcr_simple",
      JSON.stringify({ sequence: "GGGGAAAACCCC", forward_primer: "AAAA", reverse_primer: "GGGG" }),
    );
    assert.match(out, /产物长度：8 bp/);
    assert.match(out, /GC 含量：/);
  });

  it("reports a primer that does not bind instead of returning an empty product", async () => {
    const out = await runBioAgentTool(
      "pcr_simple",
      JSON.stringify({ sequence: "GGGGAAAACCCC", forward_primer: "TTTTT", reverse_primer: "GGGG" }),
    );
    assert.match(out, /未在模板中找到/);
  });

  it("lists sequence differences", async () => {
    const out = await runBioAgentTool(
      "find_sequence_mutations",
      JSON.stringify({ query_sequence: "ATCG", reference_sequence: "ATGG" }),
    );
    assert.match(out, /位置 3：G → C/);
  });

  it("rejects an unknown enzyme by name", async () => {
    const out = await runBioAgentTool(
      "find_restriction_sites",
      JSON.stringify({ dna_sequence: "AAAA", enzymes: ["NotARealEnzyme"] }),
    );
    assert.match(out, /未知酶/);
  });
});

describe("biomni / routed tools are honest and now reachable", () => {
  it("binds every routed tool to a runnable SKU", () => {
    const routed = BIOAGENT_TOOLS.filter((t) => t.kind === "routed");
    assert.ok(routed.length >= 5);
    for (const t of routed) {
      assert.ok(t.pipelineId, `${t.name} must name the SKU that can run it`);
    }
    // Every bound SKU has to actually exist in the catalogue.
    for (const t of routed) assert.ok(getPipeline(t.pipelineId!), `${t.pipelineId} is not a pipeline`);
  });

  it("explains what it needs when there is no project to draft into", async () => {
    const out = await runBioAgentTool("create_scvi_embeddings_scRNA", "{}");
    assert.match(out, /不能在对话中直接运行/);
    assert.match(out, /工作台/);
    assert.doesNotMatch(out, /已起草|已完成|跑完/);
  });

  it("never claims a result before the user confirms", async () => {
    const out = await runBioAgentTool("run_python_repl", JSON.stringify({ command: "print(1)" }));
    assert.doesNotMatch(out, /执行结果|已完成|输出为/);
  });
});

describe("biomni / network tools", () => {
  const stub = (payload: unknown): typeof fetch =>
    (async () => ({ ok: true, json: async () => payload, text: async () => "" })) as unknown as typeof fetch;

  it("parses a UniProt record through the injected fetch", async () => {
    const out = await runBioAgentTool(
      "query_uniprot",
      JSON.stringify({ protein_id: "P00533" }),
      {
        fetchImpl: stub({
          primaryAccession: "P00533",
          proteinDescription: { recommendedName: { fullName: { value: "Epidermal growth factor receptor" } } },
          genes: [{ geneName: { value: "EGFR" } }],
          organism: { scientificName: "Homo sapiens" },
          sequence: { length: 1210 },
        }),
      },
    );
    assert.match(out, /P00533/);
    assert.match(out, /EGFR/);
    assert.match(out, /1210 aa/);
  });

  it("surfaces an HTTP failure as a string, never a throw", async () => {
    const failing = (async () => ({ ok: false, status: 503, json: async () => ({}), text: async () => "" })) as unknown as typeof fetch;
    const out = await runBioAgentTool("query_uniprot", JSON.stringify({ protein_id: "P00533" }), { fetchImpl: failing });
    assert.equal(typeof out, "string");
    assert.match(out, /执行失败/);
    assert.match(out, /HTTP 503/);
  });

  it("does not touch the network when a required argument is missing", async () => {
    let called = false;
    const spy = (async () => {
      called = true;
      return { ok: true, json: async () => ({}), text: async () => "" };
    }) as unknown as typeof fetch;
    const out = await runBioAgentTool("query_geo", "{}", { fetchImpl: spy });
    assert.match(out, /GSE/);
    assert.equal(called, false);
  });
});

describe("biomni / dispatch safety", () => {
  it("rejects an unknown tool name with the real list", async () => {
    const out = await runBioAgentTool("definitely_not_a_tool", "{}");
    assert.match(out, /未知/);
    assert.match(out, /find_restriction_sites/);
  });

  it("degrades on malformed JSON arguments", async () => {
    const out = await runBioAgentTool("find_restriction_sites", "{not json");
    assert.match(out, /有效 JSON/);
  });

  it("never throws for any registered tool", async () => {
    for (const name of biomniToolNames()) {
      const out = await runBioAgentTool(name, "{}", {
        fetchImpl: (async () => {
          throw new Error("no network in tests");
        }) as unknown as typeof fetch,
      });
      assert.equal(typeof out, "string", name);
      assert.ok(out.length > 0, name);
    }
  });
});
