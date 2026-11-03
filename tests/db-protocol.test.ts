import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  DB_PROTOCOLS,
  DOMAIN_SAMPLES,
  allDbDomains,
  auditDbProtocols,
  dbProtocol,
  dbProtocolsByDomain,
  refuseUntrustedPkl,
} from "@/lib/agent/biomni/db-protocol";

describe("DB_PROTOCOLS (33 databases, traceable source)", () => {
  it("covers exactly 33 databases", () => {
    assert.equal(DB_PROTOCOLS.length, 33);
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
    const r = auditDbProtocols(DB_PROTOCOLS.map((d) => `${d.id}.pkl`));
    assert.equal(r.ok, true);
    assert.equal(r.missingEntry.length, 0);
    assert.equal(r.orphanEntry.length, 0);
  });

  it("reports a pkl with no entry", () => {
    const r = auditDbProtocols([...DB_PROTOCOLS.map((d) => `${d.id}.pkl`), "surprise.pkl"]);
    assert.equal(r.ok, false);
    assert.deepEqual(r.missingEntry, ["surprise"]);
  });

  it("reports an entry whose pkl is gone", () => {
    const names = DB_PROTOCOLS.map((d) => `${d.id}.pkl`).filter((n) => n !== "uniprot.pkl");
    const r = auditDbProtocols(names);
    assert.equal(r.ok, false);
    assert.deepEqual(r.orphanEntry, ["uniprot"]);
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
