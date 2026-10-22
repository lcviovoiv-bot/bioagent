import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DATA_LAKE_MANIFEST,
  DATA_LAKE_QUOTA,
  classifyDataLakeAccess,
  computeLakeFileHash,
  dataLakeManifestSummary,
  findManifestEntry,
  formatOf,
  isDialogueExpandable,
  isUntrustedPickle,
  validateDataLakeManifest,
  verifyLakeManifest,
  type DataLakeResourceManifest,
} from "../src/lib/agent/biomni/data-lake-manifest";

const prev = process.env.BIOMNI_DATA_LAKE_PATH;

function withLake<T>(dir: string | undefined, fn: () => T): T {
  if (dir === undefined) delete process.env.BIOMNI_DATA_LAKE_PATH;
  else process.env.BIOMNI_DATA_LAKE_PATH = dir;
  try {
    return fn();
  } finally {
    if (prev === undefined) delete process.env.BIOMNI_DATA_LAKE_PATH;
    else process.env.BIOMNI_DATA_LAKE_PATH = prev;
  }
}

describe("biomni data lake manifest contract", () => {
  it("ships a 76-entry manifest with null hashes (honest, not fabricated)", () => {
    assert.equal(DATA_LAKE_MANIFEST.schemaVersion, 1);
    assert.equal(DATA_LAKE_MANIFEST.verified, false);
    assert.equal(DATA_LAKE_MANIFEST.resources.length, 76);
    assert.equal(DATA_LAKE_MANIFEST.resources.every((r) => r.sha256 === null), true);
    assert.equal(DATA_LAKE_MANIFEST.resources.every((r) => r.sizeBytes === null), true);
    assert.equal(DATA_LAKE_MANIFEST.resources.every((r) => r.license === null), true);
  });

  it("validates the manifest contract and flags violations", () => {
    assert.deepEqual(validateDataLakeManifest(), []);
    // schema version drift
    assert.ok(validateDataLakeManifest({ ...DATA_LAKE_MANIFEST, schemaVersion: 2 }).some((e) => e.includes("schemaVersion")));
    // bad sha256 shape
    const badHash = structuredClone(DATA_LAKE_MANIFEST);
    badHash.resources[0].sha256 = "not-a-hash";
    assert.ok(validateDataLakeManifest(badHash).some((e) => e.includes("sha256")));
    // duplicate id
    const dup = structuredClone(DATA_LAKE_MANIFEST);
    dup.resources[1] = { ...dup.resources[0] };
    assert.ok(validateDataLakeManifest(dup).some((e) => e.includes("duplicate id")));
    // pkl must be untrusted
    const badPkl = structuredClone(DATA_LAKE_MANIFEST);
    const p = badPkl.resources.find((r) => r.format === "pkl")!;
    p.untrusted = false;
    assert.ok(validateDataLakeManifest(badPkl).some((e) => e.includes("untrusted")));
  });

  it("classifies format and pickle-untrusted by extension", () => {
    assert.equal(formatOf("txgnn_prediction.pkl"), "pkl");
    assert.equal(formatOf("DepMap_Model.csv"), "csv");
    assert.equal(formatOf("proteinatlas.tsv"), "tsv");
    assert.equal(formatOf("go-plus.json"), "json");
    assert.equal(formatOf("hp.obo"), "obo");
    assert.equal(formatOf("gene_info.parquet"), "parquet");
    assert.equal(isUntrustedPickle("txgnn_prediction.pkl"), true);
    assert.equal(isUntrustedPickle("DepMap_Model.csv"), false);
    assert.equal(isDialogueExpandable(findManifestEntry("DepMap_Model.csv")!), true);
    assert.equal(isDialogueExpandable(findManifestEntry("txgnn_prediction.pkl")!), false);
  });
});

describe("biomni data lake access classification", () => {
  it("blocks unknown ids", async () => {
    const out = await classifyDataLakeAccess("definitely-not-real.xyz");
    assert.equal(out.kind, "blocked");
    assert.equal(out.reason, "not_in_catalog");
  });

  it("blocks pickle files as untrusted regardless of mount state", async () => {
    const out = await classifyDataLakeAccess("txgnn_prediction.pkl");
    assert.equal(out.kind, "blocked");
    assert.equal(out.reason, "pkl_untrusted");
  });

  it("blocks text resources when the lake is unmounted", async () => {
    const out = await withLake(undefined, () => classifyDataLakeAccess("DepMap_Model.csv"));
    assert.equal(out.kind, "blocked");
    assert.equal(out.reason, "unmounted");
  });

  it("blocks a missing file when the lake is mounted but empty", async () => {
    const dir = mkdtempSync(join(tmpdir(), "biomni-lake-"));
    const out = await withLake(dir, () => classifyDataLakeAccess("DepMap_Model.csv"));
    assert.equal(out.kind, "blocked");
    assert.equal(out.reason, "missing_file");
  });

  it("reports unverified when the file exists but no hash is locked", async () => {
    const dir = mkdtempSync(join(tmpdir(), "biomni-lake-"));
    writeFileSync(join(dir, "DepMap_Model.csv"), "cell,dep\nA,1\n", "utf8");
    const out = await withLake(dir, () => classifyDataLakeAccess("DepMap_Model.csv"));
    assert.equal(out.kind, "blocked");
    assert.equal(out.reason, "unverified");
  });

  it("allows access only when actual hash and size match", async () => {
    const dir = mkdtempSync(join(tmpdir(), "biomni-lake-"));
    writeFileSync(join(dir, "DepMap_Model.csv"), "cell,dep\nA,1\n", "utf8");
    const hash = await withLake(dir, () => computeLakeFileHash("DepMap_Model.csv"));
    assert.ok(hash && hash.length === 64);
    const entry: DataLakeResourceManifest = {
      ...findManifestEntry("DepMap_Model.csv")!,
      sha256: hash,
      sizeBytes: 13,
    };
    const out = await withLake(dir, () => classifyDataLakeAccess("DepMap_Model.csv", [entry]));
    assert.equal(out.kind, "accessible");
    assert.equal((await withLake(dir, () => classifyDataLakeAccess("DepMap_Model.csv", [{ ...entry, sha256: "0".repeat(64) }]))).kind, "blocked");
    assert.equal((await withLake(dir, () => classifyDataLakeAccess("DepMap_Model.csv", [{ ...entry, sizeBytes: 14 }]))).kind, "blocked");
  });

  it("refuses a symlink pointing outside the lake", async () => {
    const dir = mkdtempSync(join(tmpdir(), "biomni-lake-"));
    const outside = join(mkdtempSync(join(tmpdir(), "biomni-outside-")), "DepMap_Model.csv");
    writeFileSync(outside, "cell,dep\nA,1\n", "utf8");
    try { symlinkSync(outside, join(dir, "DepMap_Model.csv")); } catch (error) {
      if (process.platform === "win32") return; // Symlink creation can be disabled by the host policy.
      throw error;
    }
    const out = await withLake(dir, () => classifyDataLakeAccess("DepMap_Model.csv", [{
      ...findManifestEntry("DepMap_Model.csv")!, sha256: "0".repeat(64), sizeBytes: 13,
    }]));
    assert.equal(out.kind, "blocked");
  });
});

describe("biomni data lake hash and verification", () => {
  it("computes a streamed real sha256 for a mounted file and none for an unmounted one", async () => {
    const dir = mkdtempSync(join(tmpdir(), "biomni-lake-"));
    writeFileSync(join(dir, "sgRNA_KO_SP_human.txt"), "guide\tgene\nAAAA\tTP53\n", "utf8");
    const hash = await withLake(dir, () => computeLakeFileHash("sgRNA_KO_SP_human.txt"));
    assert.ok(hash && /^[0-9a-f]{64}$/.test(hash));
    assert.equal(await withLake(undefined, () => computeLakeFileHash("sgRNA_KO_SP_human.txt")), undefined);
  });

  it("honestly reports all resources unverified when unmounted", async () => {
    const v = await withLake(undefined, () => verifyLakeManifest());
    assert.equal(v.verified, false);
    assert.equal(v.matched, 0);
    assert.equal(v.mismatched.length, 0);
    assert.equal(v.unverified.length, 76);
  });

  it("verifies mounted files against a supplied hash and size manifest", async () => {
    const dir = mkdtempSync(join(tmpdir(), "biomni-lake-"));
    writeFileSync(join(dir, "sgRNA_KO_SP_human.txt"), "guide\tgene\nAAAA\tTP53\n", "utf8");
    const hash = (await withLake(dir, () => computeLakeFileHash("sgRNA_KO_SP_human.txt")))!;
    const entry: DataLakeResourceManifest = {
      ...findManifestEntry("sgRNA_KO_SP_human.txt")!,
      sha256: hash,
      sizeBytes: 21,
    };
    const ok = await withLake(dir, () => verifyLakeManifest({ resources: [entry] }));
    assert.equal(ok.verified, true);
    assert.equal(ok.matched, 1);

    const bad: DataLakeResourceManifest = { ...entry, sha256: "0".repeat(64) };
    const mismatch = await withLake(dir, () => verifyLakeManifest({ resources: [bad] }));
    assert.deepEqual(mismatch.mismatched, ["sgRNA_KO_SP_human.txt"]);
    const badSize = await withLake(dir, () => verifyLakeManifest({ resources: [{ ...entry, sizeBytes: 1 }] }));
    assert.deepEqual(badSize.mismatched, ["sgRNA_KO_SP_human.txt"]);
  });

  it("exposes quota and a summary", () => {
    assert.ok(DATA_LAKE_QUOTA.previewMaxChars > 0);
    assert.ok(DATA_LAKE_QUOTA.downloadMaxBytes > DATA_LAKE_QUOTA.previewMaxBytes);
    const summary = dataLakeManifestSummary();
    assert.match(summary, /76 项/);
    assert.match(summary, /pickle/);
  });
});
