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

/** Official upstream functions that must not be re-implemented as TS approximations. */
const OFFICIAL_COMPUTE_TOOLS = [
  "find_restriction_sites",
  "pcr_simple",
  "get_gene_set_enrichment_analysis_supported_database_list",
];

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
    const native = biomniToolSchemas().find((x) => x.function.name === "query_uniprot")!;
    assert.deepEqual(native.function.parameters.required, ["protein_id"]);
    const proposal = biomniToolSchemas({ includeRouted: true }).find((x) => x.function.name === "find_restriction_sites")!;
    assert.deepEqual(proposal.function.parameters.required, ["dna_sequence", "enzymes"]);
  });

  it("classifies PCR / restriction / enrichment as routed, never native", () => {
    for (const n of OFFICIAL_COMPUTE_TOOLS) {
      assert.equal(biomniTool(n)!.kind, "routed", `${n} must route to the official runtime`);
    }
    const readOnly = new Set(biomniToolSchemas().map((s) => s.function.name));
    for (const n of OFFICIAL_COMPUTE_TOOLS) {
      assert.equal(readOnly.has(n), false, `${n} must not be a read-only native schema`);
    }
  });

  it("describes the toolbox for the system prompt", () => {
    const digest = biomniCatalogDigest();
    assert.match(digest, /find_restriction_sites/);
    assert.match(digest, /run_python_repl/);
    assert.match(digest, /官方 A1/);
    assert.doesNotMatch(digest, /交给分析网关/);
  });
});

describe("biomni / official-compute tools are routed, not locally approximated", () => {
  it("never fabricates restriction sites from a local enzyme table", async () => {
    const out = await runBioAgentTool(
      "find_restriction_sites",
      JSON.stringify({ dna_sequence: "AAAAGAATTCAAAAGGATCCAAAA", enzymes: ["EcoRI", "BamHI"], is_circular: false }),
    );
    assert.match(out, /不能在对话中直接运行/);
    assert.doesNotMatch(out, /EcoRI（GAATTC）：5/);
    assert.doesNotMatch(out, /BamHI（GGATCC）：15/);
    assert.doesNotMatch(out, /未发现/);
  });

  it("never fabricates a PCR product with a local indexOf approximation", async () => {
    const out = await runBioAgentTool(
      "pcr_simple",
      JSON.stringify({ sequence: "GGGGAAAACCCC", forward_primer: "AAAA", reverse_primer: "GGGG" }),
    );
    assert.match(out, /不能在对话中直接运行/);
    assert.doesNotMatch(out, /产物长度/);
    assert.doesNotMatch(out, /GC 含量/);
  });

  it("never claims a fixed enrichment database list is live", async () => {
    const out = await runBioAgentTool("get_gene_set_enrichment_analysis_supported_database_list", "{}");
    assert.match(out, /不能在对话中直接运行/);
    assert.doesNotMatch(out, /KEGG_2021_Human/);
    assert.doesNotMatch(out, /MSigDB_Hallmark_2020/);
  });

  it("returns the oligo annealing protocol", async () => {
    assert.match(await runBioAgentTool("get_oligo_annealing_protocol", "{}"), /退火/);
  });

  it("lists sequence differences", async () => {
    const out = await runBioAgentTool(
      "find_sequence_mutations",
      JSON.stringify({ query_sequence: "ATCG", reference_sequence: "ATGG" }),
    );
    assert.match(out, /位置 3：G → C/);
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

  it("binds the official-compute tools to their real SKUs", () => {
    assert.equal(biomniTool("find_restriction_sites")!.pipelineId, "molbio-clone-v1");
    assert.equal(biomniTool("pcr_simple")!.pipelineId, "molbio-clone-v1");
    assert.equal(biomniTool("get_gene_set_enrichment_analysis_supported_database_list")!.pipelineId, "enrichment-v1");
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
    assert.match(out, /gse_id/);
    assert.equal(called, false);
  });
});

describe("biomni / dispatch safety", () => {
  it("rejects invalid native arguments before any network operation", async () => {
    let calls = 0;
    const fetchImpl = (async () => { calls++; throw new Error("unexpected fetch"); }) as typeof fetch;
    const cases: [string, unknown][] = [
      ["query_uniprot", { protein_id: { accession: "P00533" } }],
      ["query_uniprot", { protein_id: ["P00533"] }],
      ["query_uniprot", { protein_id: null }],
      ["query_uniprot", { protein_id: "   " }],
      ["query_uniprot", { protein_id: "P00533", data_lake_path: "/private" }],
      ["query_pubmed", { query: "TP53", max_papers: "5" }],
      ["query_pubmed", { query: "TP53", max_papers: 1.5 }],
      ["query_pubmed", { query: "TP53", max_papers: Number.MAX_SAFE_INTEGER + 1 }],
      ["query_pubmed", { query: "TP53", max_papers: null }],
      ["describe_biomni_data_lake_file", { file_id: "example.txt", preview: "false" }],
    ];
    for (const [name, args] of cases) {
      assert.match(await runBioAgentTool(name, JSON.stringify(args), { fetchImpl }), /^错误：/, JSON.stringify(args));
    }
    assert.equal(calls, 0);
  });

  it("rejects unknown fields even for zero-parameter native tools", async () => {
    for (const args of ['{"extra":true}', '{"__proto__":{}}', '{"constructor":"ignored"}']) {
      assert.match(await runBioAgentTool("get_oligo_annealing_protocol", args), /未声明/);
    }
    assert.doesNotMatch(await runBioAgentTool("get_oligo_annealing_protocol", "{}"), /^错误：/);
  });

  it("keeps native optional empty queries and omitted values callable", async () => {
    for (const args of [{}, { query: "" }, { query: "", limit: 1 }]) {
      assert.doesNotMatch(await runBioAgentTool("list_official_biomni_tools", JSON.stringify(args)), /^错误：/);
    }
  });

  it("rejects malformed owned routed calls before creating any proposal", async () => {
    let proposals = 0;
    const ctx = { userId: "test", projectId: "test", onProposal: async () => { proposals++; } };
    for (const args of [
      { dna_sequence: "ACGT", enzymes: ["EcoRI"], extra: true },
      { dna_sequence: "ACGT", enzymes: [] },
      { dna_sequence: "ACGT", enzymes: [" "] },
      { dna_sequence: "ACGT", enzymes: [42] },
      { dna_sequence: "ACGT", enzymes: ["EcoRI"], is_circular: "false" },
    ]) {
      const out = await runBioAgentTool("find_restriction_sites", JSON.stringify(args), ctx);
      assert.match(out, /未声明|请先补充/);
      assert.doesNotMatch(out, /暂时无法创建|已生成/);
    }
    assert.equal(proposals, 0);
  });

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
