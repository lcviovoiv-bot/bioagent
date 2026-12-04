import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  DB_PROTOCOLS,
  DB_TOOL_SPECS,
  DOMAIN_SAMPLES,
  allDbDomains,
  auditDbProtocols,
  auditToolProtocols,
  dbProtocol,
  dbProtocolsByDomain,
  dbToolSpec,
  dbToolSpecByToolName,
  refuseUntrustedPkl,
} from "@/lib/agent/biomni/db-protocol";
import { BIOAGENT_TOOLS } from "@/lib/agent/biomni/registry";

/** Upstream `schema_db` ships a pkl for every protocol except native-only ones. */
const PKL_NAMES = DB_PROTOCOLS.filter((d) => d.pklBacked !== false).map((d) => `${d.id}.pkl`);
// Only the native REST-backed database tools are paired with a pkl protocol:
// DB_TOOL_SPECS describes how BioAgent itself talks to a database (URL, auth,
// pkl schema). Upstream `tool/database.py` functions also live in module
// "database" but are `routed` — they run inside the A1 sandbox with upstream
// code and never load a pkl here, so they are out of this invariant's scope.
const DATABASE_TOOLS = BIOAGENT_TOOLS.filter((t) => t.module === "database" && t.kind === "native");

describe("DB_PROTOCOLS (33 pkl-backed databases, traceable source)", () => {
  it("covers 33 pkl-backed databases plus the native alphafold protocol", () => {
    assert.equal(DB_PROTOCOLS.length, 34);
    assert.equal(DB_PROTOCOLS.filter((d) => d.pklBacked !== false).length, 33);
  });

  it("has unique ids and every id has a public apiBase", () => {
    const ids = DB_PROTOCOLS.map((d) => d.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const d of DB_PROTOCOLS) {
      assert.ok(d.apiBase.startsWith("https://"), `${d.id} apiBase must be https`);
      assert.ok(d.domain, `${d.id} domain`);
      assert.ok(d.category, `${d.id} category`);
    }
  });

  it("marks only auth-gated databases as authRequired", () => {
    const auth = DB_PROTOCOLS.filter((d) => d.authRequired).map((d) => d.id);
    assert.deepEqual(auth, ["iucn"]);
  });
});

describe("dbProtocol / dbProtocolsByDomain / allDbDomains", () => {
  it("looks up a known database", () => {
    const u = dbProtocol("uniprot");
    assert.ok(u);
    assert.equal(u?.name, "UniProt");
  });

  it("returns undefined for an unknown database", () => {
    assert.equal(dbProtocol("nope"), undefined);
  });

  it("groups by domain", () => {
    assert.ok(dbProtocolsByDomain("protein").length >= 3);
    const domains = allDbDomains();
    assert.ok(domains.includes("protein"));
    assert.ok(domains.includes("genomics"));
  });
});

describe("DOMAIN_SAMPLES (per-domain success/failure)", () => {
  it("has a success and failure for every domain present in the table", () => {
    const domains = allDbDomains();
    const sampleDomains = new Set(DOMAIN_SAMPLES.map((s) => s.domain));
    for (const d of domains) {
      assert.ok(sampleDomains.has(d), `missing sample for domain ${d}`);
    }
  });

  it("every failure sample carries a reason", () => {
    for (const s of DOMAIN_SAMPLES) {
      assert.ok(s.success.length > 0);
      assert.ok(s.failure.length > 0);
      assert.ok(s.failureReason.length > 0);
    }
  });
});

describe("auditDbProtocols (no drift from upstream schema_db)", () => {
  it("is ok when upstream pkl names match the table exactly", () => {
    const r = auditDbProtocols(PKL_NAMES);
    assert.equal(r.ok, true);
    assert.equal(r.missingEntry.length, 0);
    assert.equal(r.orphanEntry.length, 0);
  });

  it("reports a pkl with no entry", () => {
    const r = auditDbProtocols([...PKL_NAMES, "surprise.pkl"]);
    assert.equal(r.ok, false);
    assert.deepEqual(r.missingEntry, ["surprise"]);
  });

  it("reports an entry whose pkl is gone", () => {
    const names = PKL_NAMES.filter((n) => n !== "uniprot.pkl");
    const r = auditDbProtocols(names);
    assert.equal(r.ok, false);
    assert.deepEqual(r.orphanEntry, ["uniprot"]);
  });

  it("does not treat the native-only alphafold protocol as a pkl entry", () => {
    const r = auditDbProtocols([...PKL_NAMES, "alphafold.pkl"]);
    assert.deepEqual(r.missingEntry, ["alphafold"]);
    assert.deepEqual(r.orphanEntry, []);
  });
});

describe("refuseUntrustedPkl (never deserialize)", () => {
  it("refuses a pickle-protocol-4 stream", () => {
    // \x80\x04 = pickle protocol 4
    const msg = refuseUntrustedPkl("uniprot", new Uint8Array([0x80, 0x04, 0x95]));
    assert.match(msg, /拒绝反序列化/);
    assert.match(msg, /UniProt/);
  });

  it("refuses a non-pickle stream too", () => {
    const msg = refuseUntrustedPkl("foo", new Uint8Array([0x00, 0x01]));
    assert.match(msg, /拒绝加载/);
  });
});

describe("alphafold protocol entry (native tool, no upstream pkl)", () => {
  it("is traceable to the public AlphaFold API and marked non-pkl", () => {
    const af = dbProtocol("alphafold");
    assert.ok(af);
    assert.equal(af.pklBacked, false);
    assert.equal(af.domain, "structure");
    assert.ok(af.apiBase.startsWith("https://"));
    assert.equal(af.authRequired, false);
  });

  it("has a domain sample (structure already covers it)", () => {
    const af = dbProtocol("alphafold")!;
    assert.ok(DOMAIN_SAMPLES.some((s) => s.domain === af.domain));
  });
});

describe("DB_TOOL_SPECS (registry tool ↔ protocol mapping)", () => {
  it("maps every spec to a real protocol and a native database tool", () => {
    assert.equal(DB_TOOL_SPECS.length, DATABASE_TOOLS.length);
    for (const spec of DB_TOOL_SPECS) {
      assert.ok(dbProtocol(spec.protocolId), `${spec.protocolId} missing from DB_PROTOCOLS`);
      const tool = BIOAGENT_TOOLS.find((t) => t.name === spec.toolName);
      assert.ok(tool, `${spec.toolName} missing from BIOAGENT_TOOLS`);
      assert.equal(tool.kind, "native");
      assert.equal(tool.module, "database");
      assert.equal(dbToolSpec(spec.protocolId), spec);
      assert.equal(dbToolSpecByToolName(spec.toolName), spec);
    }
    assert.equal(dbToolSpec("nope"), undefined);
    assert.equal(dbToolSpecByToolName("query_nope"), undefined);
  });

  it("keeps spec params deep-equal to the registry tool params (no fork)", () => {
    for (const spec of DB_TOOL_SPECS) {
      const tool = BIOAGENT_TOOLS.find((t) => t.name === spec.toolName)!;
      assert.deepEqual(spec.params, tool.params, `${spec.toolName} params drifted from the protocol table`);
    }
  });

  it("audits the registry's database tools as fully mapped (alphafold fixed)", () => {
    const r = auditToolProtocols(DATABASE_TOOLS);
    assert.deepEqual(r.unmappedTool, []);
    assert.deepEqual(r.unusedProtocol, []);
    assert.equal(r.ok, true);
  });

  it("negative: reports a database tool that has no protocol", () => {
    const r = auditToolProtocols([...DATABASE_TOOLS, { name: "query_unknown_db" }]);
    assert.equal(r.ok, false);
    assert.deepEqual(r.unmappedTool, ["query_unknown_db"]);
    assert.deepEqual(r.unusedProtocol, []);
  });

  it("negative: reports a mapping whose tool disappeared as an unused protocol", () => {
    const r = auditToolProtocols(DATABASE_TOOLS.filter((t) => t.name !== "query_alphafold"));
    assert.equal(r.ok, false);
    assert.deepEqual(r.unmappedTool, []);
    assert.deepEqual(r.unusedProtocol, ["alphafold"]);
  });
});
