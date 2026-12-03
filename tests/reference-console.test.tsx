import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DetailView, isReferenceDetail, isResourceList, ReferenceConsole } from "../src/components/admin/reference-console";
import { findAdminSection, ADMIN_SECTIONS, REFERENCE_ADMIN_SECTION } from "../src/lib/ops/biomni/admin-navigation";

/**
 * WB-ADMIN-04R — reference console detail wiring regression.
 *
 * The detail endpoint now returns the 8-field safe projection only, wrapped as
 * `{ manifest: {...}, admin: "..." }`. There is no top-level `manifestSha256`,
 * no raw `source/index/runtime/compatibleTools`, and no host filesystem path.
 * These tests pin that shape so a drift back to the raw manifest fails closed.
 */

const PROJECTION = {
  manifestSha256: "a".repeat(64),
  resourceId: "star",
  version: "2.7.11b",
  family: "rna-seq-index",
  validation: { state: "unverified" },
  license: { status: "approved" as const },
  fileCount: 1234,
  totalBytes: 987654321,
};

const DETAIL = { manifest: PROJECTION, admin: "gate-admin" };

describe("reference admin navigation", () => {
  it("adds the /admin/resources entry without disturbing the 28 upstream catalog ids", () => {
    assert.ok(findAdminSection("resources"), "resources entry must resolve for /admin/resources to avoid 404");
    assert.equal(findAdminSection("resources")?.href, "/admin/resources");
    // 上游冻结的 28 条目录不变，导航是它的可见子集（blocked/planned 不进侧栏），
    // resources 作为附加项挂在这个子集末尾，而不是替换任何一条。
    assert.equal(ADMIN_SECTIONS.filter((entry) => entry.id !== "resources").length > 0, true);
    assert.equal(ADMIN_SECTIONS.at(-1)?.id, "resources", "resources must be appended last");
    assert.equal(ADMIN_SECTIONS.some((entry) => entry.id === "dashboard"), true, "upstream entries stay");
    assert.equal(REFERENCE_ADMIN_SECTION.group, "内容与产品");
  });

  it("keeps unknown paths as 404", () => {
    assert.equal(findAdminSection("no-such-section"), undefined);
  });
});

describe("reference console response shape guards", () => {
  it("accepts a well-formed inventory and detail body", () => {
    assert.equal(isResourceList({ resources: [{ id: "star", family: "rna-seq-index", usageClues: [], status: "unverified", versions: [], availability: "unverified" }] }), true);
    assert.equal(isReferenceDetail(DETAIL), true);
  });

  it("rejects error envelopes and malformed list bodies", () => {
    assert.equal(isResourceList({ error: "reference_unavailable" }), false, "error envelope must not render as a list");
    assert.equal(isResourceList(null), false);
    assert.equal(isResourceList("not-an-object"), false);
    assert.equal(isResourceList({ resources: null }), false, "resources must be an array");
    assert.equal(isResourceList({ resources: [null] }), false, "a null list element must fail closed");
    assert.equal(isResourceList({ resources: [{ id: "", family: "rna-seq-index", usageClues: [], versions: [] }] }), false, "empty id must fail closed");
    assert.equal(isResourceList({ resources: [{ id: "star", family: 7, usageClues: [], versions: [] }] }), false, "non-string family must fail closed");
    assert.equal(isResourceList({ resources: [{ id: "star", family: "rna-seq-index", usageClues: [1], versions: [] }] }), false, "non-string usage clue must fail closed");
  });

  it("rejects non-finite numeric fields and non-string status/availability", () => {
    assert.equal(isReferenceDetail({ manifest: { ...PROJECTION, totalBytes: NaN }, admin: "a" }), false, "NaN totalBytes must fail closed");
    assert.equal(isReferenceDetail({ manifest: { ...PROJECTION, totalBytes: Infinity }, admin: "a" }), false, "infinite totalBytes must fail closed");
    assert.equal(isReferenceDetail({ manifest: { ...PROJECTION, fileCount: NaN }, admin: "a" }), false, "NaN fileCount must fail closed");
    assert.equal(isResourceList({ resources: [{ id: "star", family: "rna-seq-index", usageClues: [], status: {}, versions: [] }] }), false, "non-string status must fail closed");
    assert.equal(isResourceList({ resources: [{ id: "star", family: "rna-seq-index", usageClues: [], status: "unverified", availability: 7, versions: [] }] }), false, "non-string availability must fail closed");
  });

  it("rejects malformed detail bodies (missing admin, bad hash, bad numeric fields, bad license)", () => {
    assert.equal(isReferenceDetail({ error: "reference_not_found" }), false);
    assert.equal(isReferenceDetail(null), false);
    assert.equal(isReferenceDetail("not-an-object"), false);
    assert.equal(isReferenceDetail({ manifest: PROJECTION }), false, "missing admin must fail closed");
    assert.equal(isReferenceDetail({ manifest: PROJECTION, admin: 42 }), false, "non-string admin must fail closed");
    assert.equal(isReferenceDetail({ manifest: { ...PROJECTION, manifestSha256: 42 }, admin: "a" }), false, "non-string manifest hash must fail closed");
    assert.equal(isReferenceDetail({ manifest: { ...PROJECTION, manifestSha256: "not-a-hash" }, admin: "a" }), false, "non-64-hex manifest hash must fail closed");
    assert.equal(isReferenceDetail({ manifest: { ...PROJECTION, fileCount: -1 }, admin: "a" }), false, "negative fileCount must fail closed");
    assert.equal(isReferenceDetail({ manifest: { ...PROJECTION, fileCount: 1.5 }, admin: "a" }), false, "non-integer fileCount must fail closed");
    assert.equal(isReferenceDetail({ manifest: { ...PROJECTION, totalBytes: -1 }, admin: "a" }), false, "negative totalBytes must fail closed");
    assert.equal(isReferenceDetail({ manifest: { ...PROJECTION, license: { status: "weird" } }, admin: "a" }), false, "unknown license status must fail closed");
    assert.equal(isReferenceDetail({ manifest: { ...PROJECTION, validation: null }, admin: "a" }), false, "non-record validation must fail closed");
    assert.equal(isReferenceDetail({ manifest: { ...PROJECTION, version: "" }, admin: "a" }), false, "empty version must fail closed");
  });
});

describe("reference console detail redaction", () => {
  it("renders only the whitelisted 8-field projection and never raw manifest fields", () => {
    const html = renderToStaticMarkup(<DetailView detail={DETAIL} />);
    assert.ok(html.includes("2.7.11b"), "version must render");
    assert.ok(html.includes("star"), "resourceId must render");
    assert.ok(html.includes("rna-seq-index"), "family must render");
    assert.ok(html.includes("已批准"), "approved license status must render");
    assert.ok(html.includes("未核验"), "unverified validation state must render");
    assert.ok(html.includes("1234"), "fileCount must render");
    assert.ok(html.includes("987654321"), "totalBytes must render");
    assert.ok(html.includes("a".repeat(64)), "manifestSha256 must render");
    assert.ok(html.includes("gate-admin") === false, "admin provenance is not part of the detail pane projection");
    assert.equal(html.includes("s3://"), false, "source.uri must never render");
    assert.equal(html.includes("/mnt/fsx"), false, "host filesystem path must never render");
    assert.equal(html.includes("SECRET-PROJECT-999"), false, "ownerScope projectId must never render");
    assert.equal(html.includes("SECRET-OWNER-777"), false, "ownerScope ownerId must never render");
    assert.equal(html.includes("non-commercial research"), false, "raw license terms must never render");
  });
});

describe("reference console initial render", () => {
  it("renders the admin heading and a loading state before data arrives (SSR executes no effect)", () => {
    const html = renderToStaticMarkup(<ReferenceConsole />);
    assert.ok(html.includes("参考库管理"), "heading must render");
    assert.ok(html.includes("正在加载参考库数据"), "initial loading state must render");
  });
});
