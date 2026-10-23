import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DetailView, isReferenceDetail, isResourceList, ReferenceConsole } from "../src/components/admin/reference-console";
import { findAdminSection, ADMIN_SECTIONS, REFERENCE_ADMIN_SECTION } from "../src/lib/ops/biomni/admin-navigation";

const MANIFEST = {
  schemaVersion: 1,
  resourceId: "star",
  version: "2.7.11b",
  source: { name: "GENCODE", version: "47", uri: "s3://private-bucket/gencode.tar.gz", license: "custom" },
  species: "Homo sapiens",
  assembly: "GRCh38",
  annotationRelease: "47",
  index: { name: "GRCh38_v2.7.11b", version: "2.7.11b", builder: "STAR" },
  compatibleTools: [{ id: "star", version: "2.7.11b", indexName: "GRCh38_v2.7.11b" }],
  files: [{ path: "/mnt/fsx/dbs/star/GRCh38/genome.tar", bytes: 1234, sha256: "a".repeat(64) }],
  runtime: { accelerator: "cpu" as const, minimumMemoryBytes: null, minimumDiskBytes: null },
  license: { status: "approved" as const, terms: "non-commercial research" },
  ownerScope: { kind: "project" as const, projectId: "SECRET-PROJECT-999", ownerId: "SECRET-OWNER-777" },
  validation: { state: "unverified", checksumsVerifiedAt: null, toolValidatedAt: null, gpuValidatedAt: null, evidence: null },
};

describe("reference admin navigation", () => {
  it("adds the /admin/resources entry without disturbing the 28 upstream catalog ids", () => {
    assert.ok(findAdminSection("resources"), "resources entry must resolve for /admin/resources to avoid 404");
    assert.equal(findAdminSection("resources")?.href, "/admin/resources");
    // The frozen 28-entry upstream catalog is untouched; resources is additive.
    assert.ok(ADMIN_SECTIONS.length >= 29, "resources must be appended, not replacing existing entries");
    assert.equal(REFERENCE_ADMIN_SECTION.group, "内容与产品");
  });

  it("keeps unknown paths as 404", () => {
    assert.equal(findAdminSection("no-such-section"), undefined);
  });
});

describe("reference console response shape guards", () => {
  it("accepts a well-formed inventory and detail body", () => {
    assert.equal(isResourceList({ resources: [{ id: "star", family: "rna-seq-index", usageClues: [], status: "unverified", versions: [], availability: "unverified" }] }), true);
    assert.equal(isReferenceDetail({ manifest: MANIFEST, manifestSha256: "a".repeat(64) }), true);
  });

  it("rejects error envelopes and malformed bodies", () => {
    assert.equal(isResourceList({ error: "reference_unavailable" }), false, "error envelope must not render as a list");
    assert.equal(isResourceList(null), false);
    assert.equal(isResourceList("not-an-object"), false);
    assert.equal(isReferenceDetail({ error: "reference_not_found" }), false);
    assert.equal(isReferenceDetail(null), false);
    assert.equal(isReferenceDetail({ manifest: MANIFEST, manifestSha256: 42 }), false, "non-string manifest hash must fail closed");
    assert.equal(isReferenceDetail({ manifest: { resourceId: "star" }, manifestSha256: "a".repeat(64) }), false, "missing version must fail closed");
  });
});

describe("reference console detail redaction", () => {
  it("renders whitelisted manifest fields and never a source URI, owner scope or host path", () => {
    const html = renderToStaticMarkup(<DetailView detail={{ manifest: MANIFEST as never, manifestSha256: "a".repeat(64) }} />);
    assert.ok(html.includes("2.7.11b"), "version must render");
    assert.ok(html.includes("GRCh38"), "assembly must render");
    assert.ok(html.includes("Homo sapiens"), "species must render");
    assert.ok(html.includes("已核验") || html.includes("未核验"), "validation state must render");
    assert.equal(html.includes("s3://private-bucket"), false, "source.uri must never render");
    assert.equal(html.includes("/mnt/fsx"), false, "host filesystem path must never render");
    assert.equal(html.includes("SECRET-PROJECT-999"), false, "ownerScope projectId must never render");
    assert.equal(html.includes("SECRET-OWNER-777"), false, "ownerScope ownerId must never render");
    assert.equal(html.includes("non-commercial research"), false, "raw license terms must never render");
  });
});

describe("reference console initial render", () => {
  it("renders the admin heading and a loading state before data arrives", () => {
    const html = renderToStaticMarkup(<ReferenceConsole />);
    assert.ok(html.includes("参考库管理"), "heading must render");
    assert.ok(html.includes("正在加载参考库数据"), "initial loading state must render");
  });
});
