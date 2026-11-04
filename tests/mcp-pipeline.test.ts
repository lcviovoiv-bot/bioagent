import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  assertCandidateSchema,
  buildAllowList,
  candidateDigest,
  checkAllowList,
  createGate,
  createLedger,
  propagateError,
  recordCall,
  registerIfApproved,
  runPipeline,
  submitReview,
  toToolMeta,
} from "@/lib/agent/biomni/mcp-pipeline";
import type { ToolCandidate } from "@/lib/agent/biomni/mcp-pipeline";
import { biomniTool, biomniToolSchemas, registerMcpCandidate, runBiomniTool } from "@/lib/agent/biomni/registry";

const CAND: ToolCandidate = {
  server: "mcp_servers.ncbi",
  name: "esearch",
  description: "NCBI E-utilities search",
  parameters: { term: { type: "string" } },
  required: ["term"],
};

const MCP_CAND: ToolCandidate = {
  server: "mcp_servers.ebi",
  name: "search_ebi",
  description: "Search EBI public data",
  parameters: {
    term: { type: "string", description: "检索词" },
    limit: { type: "integer", description: "返回条数" },
  },
  required: ["term"],
};

describe("buildAllowList (bidirectional)", () => {
  it("builds forward + reverse maps", () => {
    const { allow, conflicts } = buildAllowList({ "mcp_servers.ncbi": ["esearch", "efetch"] });
    assert.deepEqual(allow.servers["mcp_servers.ncbi"], ["esearch", "efetch"]);
    assert.equal(allow.toolToServer["esearch"], "mcp_servers.ncbi");
    assert.equal(conflicts.length, 0);
  });

  it("detects a tool bound to two servers", () => {
    const { conflicts } = buildAllowList({
      a: ["shared"],
      b: ["shared"],
    });
    assert.equal(conflicts.length, 1);
    assert.match(conflicts[0], /shared/);
  });
});

describe("checkAllowList (bidirectional)", () => {
  const allow = buildAllowList({ "mcp_servers.ncbi": ["esearch"] }).allow;

  it("allows a listed tool on its declared server", () => {
    assert.equal(checkAllowList(CAND, allow).allowed, true);
  });

  it("rejects an unlisted server", () => {
    assert.equal(checkAllowList({ ...CAND, server: "mcp_servers.rogue" }, allow).allowed, false);
  });

  it("rejects a tool not in its server's allowed set", () => {
    assert.equal(checkAllowList({ ...CAND, name: "efetch" }, allow).allowed, false);
  });

  it("rejects when the reverse binding disagrees", () => {
    const allow2 = buildAllowList({ "mcp_servers.ncbi": ["esearch"], "mcp_servers.other": [] }).allow;
    // Force a mismatch: toolToServer says other, server says ncbi.
    allow2.toolToServer["esearch"] = "mcp_servers.other";
    assert.equal(checkAllowList(CAND, allow2).allowed, false);
  });
});

describe("call ledger & error propagation", () => {
  it("records success and failure, counting failures", () => {
    let l = createLedger();
    l = recordCall(l, "s", "ok", null, "t0", "t1");
    l = recordCall(l, "s", "bad", "boom", "t2", null);
    assert.equal(l.total, 2);
    assert.equal(l.failures, 1);
    assert.equal(l.records[1].error, "boom");
  });

  it("propagates an error as a structured message (never swallowed)", () => {
    const msg = propagateError("mcp_servers.ncbi", "esearch", "subprocess exit 1");
    assert.match(msg, /mcp_servers\.ncbi\/esearch/);
    assert.match(msg, /subprocess exit 1/);
  });
});

describe("review gate (generated code reviewed before registration)", () => {
  it("does not register without a review", () => {
    const gate = createGate(CAND, true);
    const r = registerIfApproved(gate);
    assert.equal(r.ok, false);
    assert.match(r.reason, /尚未审核/);
  });

  it("does not register a rejected review", () => {
    let gate = createGate(CAND, true);
    gate = submitReview(gate, { reviewer: "human", state: "rejected", reason: "untrusted", at: "t" });
    const r = registerIfApproved(gate);
    assert.equal(r.ok, false);
    assert.match(r.reason, /rejected/);
  });

  it("registers only after approval", () => {
    let gate = createGate(CAND, true);
    gate = submitReview(gate, { reviewer: "human", state: "approved", at: "t" });
    const r = registerIfApproved(gate);
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.registration.state, "registered");
      assert.equal(r.registration.namespaceKey, "mcp_servers.ncbi.esearch");
    }
  });

  it("fails closed when the allow-list rejected the candidate", () => {
    let gate = createGate(CAND, false);
    gate = submitReview(gate, { reviewer: "human", state: "approved", at: "t" });
    const r = registerIfApproved(gate);
    assert.equal(r.ok, false);
    assert.match(r.reason, /白名单/);
  });
});

describe("runPipeline (end-to-end)", () => {
  it("produces an auditable result per candidate", () => {
    const allow = buildAllowList({ "mcp_servers.ncbi": ["esearch"] }).allow;
    const results = runPipeline(
      [
        CAND,
        { ...CAND, name: "unlisted" },
        { ...CAND, server: "mcp_servers.rogue" },
      ],
      allow,
      (server, name) => (name === "esearch" ? { reviewer: "human", state: "approved", at: "t" } : null),
    );
    assert.equal(results.length, 3);

    const approved = results.find((r) => r.name === "esearch")!;
    assert.equal(approved.allowed, true);
    assert.equal(approved.review, "approved");
    assert.equal(approved.registered, true);

    const unlisted = results.find((r) => r.name === "unlisted")!;
    assert.equal(unlisted.allowed, false);
    assert.equal(unlisted.registered, false);

    const rogue = results.find((r) => r.server === "mcp_servers.rogue")!;
    assert.equal(rogue.allowed, false);
  });
});

describe("assertCandidateSchema (five registry types, fail closed)", () => {
  it("accepts string/integer/number/boolean/string[] and string arrays", () => {
    const r = assertCandidateSchema({
      ...MCP_CAND,
      parameters: {
        s: { type: "string", description: "s" },
        i: { type: "integer", description: "i" },
        n: { type: "number", description: "n" },
        b: { type: "boolean", description: "b" },
        xs: { type: "string[]", description: "xs" },
        ys: { type: "array", items: { type: "string" }, description: "ys" },
      },
      required: ["s", "xs"],
    });
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.deepEqual(r.params.map((p) => p.type), ["string", "integer", "number", "boolean", "string[]", "string[]"]);
    assert.deepEqual(r.params.filter((p) => p.required).map((p) => p.name), ["s", "xs"]);
  });

  it("negative: rejects object / non-string array and names the parameter", () => {
    const objectParam = assertCandidateSchema({
      ...MCP_CAND,
      parameters: { blob: { type: "object", description: "任意结构" } },
      required: [],
    });
    assert.equal(objectParam.ok, false);
    if (!objectParam.ok) {
      assert.match(objectParam.reason, /schema_type_unsupported/);
      assert.match(objectParam.reason, /blob/);
    }

    const numberArray = assertCandidateSchema({
      ...MCP_CAND,
      parameters: { xs: { type: "array", items: { type: "number" }, description: "x" } },
      required: [],
    });
    assert.equal(numberArray.ok, false);
    if (!numberArray.ok) assert.match(numberArray.reason, /xs/);
  });

  it("negative: rejects a parameter without description and an unknown required name", () => {
    const noDescription = assertCandidateSchema(CAND);
    assert.equal(noDescription.ok, false);
    if (!noDescription.ok) {
      assert.match(noDescription.reason, /description/);
      assert.match(noDescription.reason, /term/);
    }

    const unknownRequired = assertCandidateSchema({ ...MCP_CAND, required: ["term", "typo"] });
    assert.equal(unknownRequired.ok, false);
    if (!unknownRequired.ok) assert.match(unknownRequired.reason, /typo/);
  });
});

describe("toToolMeta + candidateDigest (candidate → registry contract)", () => {
  it("converts to a routed meta the registry accepts; schema budget unchanged", async () => {
    const meta = toToolMeta(MCP_CAND, { pipelineId: "mcp-ebi-v1" });
    assert.equal(meta.kind, "routed");
    assert.equal(meta.pipelineId, "mcp-ebi-v1");
    assert.deepEqual(
      meta.params.map((p) => [p.name, p.type, p.required === true]),
      [["term", "string", true], ["limit", "integer", false]],
    );

    const readOnlyBefore = biomniToolSchemas().length;
    const routedBefore = biomniToolSchemas({ includeRouted: true }).length;
    const reg = registerMcpCandidate({ ...MCP_CAND, name: "search_ebi_meta" }, { pipelineId: "mcp-ebi-v1" });
    assert.equal(reg.ok, true);

    const registered = biomniTool("search_ebi_meta");
    assert.ok(registered);
    assert.equal(registered.kind, "routed");
    assert.equal(registered.module, "mcp:mcp_servers.ebi");
    assert.equal(biomniToolSchemas().length, readOnlyBefore, "candidates must not widen the function-schema budget");
    assert.equal(biomniToolSchemas({ includeRouted: true }).length, routedBefore);

    // Dispatch resolves the candidate as a routed tool (proposal, never in-chat).
    const out = await runBiomniTool("search_ebi_meta", JSON.stringify({ term: "p53" }));
    assert.match(out, /不能在对话中直接运行/);
  });

  it("binds the digest to canonical content (key order fixed, edits observable)", () => {
    const a = candidateDigest({
      ...MCP_CAND,
      parameters: { term: { type: "string", description: "d" }, limit: { type: "integer", description: "l" } },
      required: ["term"],
    });
    const b = candidateDigest({
      ...MCP_CAND,
      parameters: { limit: { type: "integer", description: "l" }, term: { type: "string", description: "d" } },
      required: ["term"],
    });
    assert.match(a, /^[0-9a-f]{64}$/);
    assert.equal(a, b);

    const changed = candidateDigest({
      ...MCP_CAND,
      parameters: {
        term: { type: "string", description: "d", default: "TP53" },
        limit: { type: "integer", description: "l" },
      },
      required: ["term"],
    });
    assert.notEqual(a, changed);
  });
});

describe("registerMcpCandidate (single entry point into ALL_BIOAGENT_TOOLS)", () => {
  it("negative: rejects duplicate candidates and native-name conflicts", () => {
    const first = registerMcpCandidate({ ...MCP_CAND, name: "search_ebi_dup" }, { pipelineId: "mcp-ebi-v1" });
    assert.equal(first.ok, true);

    const again = registerMcpCandidate({ ...MCP_CAND, name: "search_ebi_dup" }, { pipelineId: "mcp-ebi-v1" });
    assert.equal(again.ok, false);
    if (!again.ok) assert.match(again.reason, /tool_name_conflict/);

    const nativeConflict = registerMcpCandidate({ ...MCP_CAND, name: "query_uniprot" }, { pipelineId: "mcp-ebi-v1" });
    assert.equal(nativeConflict.ok, false);
    if (!nativeConflict.ok) assert.match(nativeConflict.reason, /tool_name_conflict/);
  });

  it("negative: rejects an invalid schema before it can enter the registry", () => {
    const r = registerMcpCandidate(
      { ...MCP_CAND, name: "search_ebi_bad", parameters: { blob: { type: "object", description: "x" } }, required: [] },
      { pipelineId: "mcp-ebi-v1" },
    );
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.reason, /schema_type_unsupported/);
    assert.equal(biomniTool("search_ebi_bad"), undefined);
  });
});
