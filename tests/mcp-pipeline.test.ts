import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildAllowList,
  checkAllowList,
  createGate,
  createLedger,
  propagateError,
  recordCall,
  registerIfApproved,
  runPipeline,
  submitReview,
} from "@/lib/agent/biomni/mcp-pipeline";
import type { ToolCandidate } from "@/lib/agent/biomni/mcp-pipeline";

const CAND: ToolCandidate = {
  server: "mcp_servers.ncbi",
  name: "esearch",
  description: "NCBI E-utilities search",
  parameters: { term: { type: "string" } },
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
