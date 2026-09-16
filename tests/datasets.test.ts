import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { normalizeExternalPath, inferObjectKind } from "../src/lib/datasets";
import { signUploadToken, verifyUploadToken, buildObjectKey } from "../src/lib/object-store";

describe("normalizeExternalPath", () => {
  it("prefixes absolute paths as hpc://", () => {
    assert.equal(normalizeExternalPath("/data/wgs/R1.fastq.gz"), "hpc:///data/wgs/R1.fastq.gz");
  });

  it("keeps existing URI schemes", () => {
    assert.equal(normalizeExternalPath("s3://bucket/key"), "s3://bucket/key");
    assert.equal(normalizeExternalPath("hpc:///mnt/data/a.fq"), "hpc:///mnt/data/a.fq");
  });

  it("rejects relative paths", () => {
    assert.throws(() => normalizeExternalPath("relative/file.fq"), /绝对路径/);
  });
});

describe("inferObjectKind", () => {
  it("detects fastq and bam", () => {
    assert.equal(inferObjectKind("sample_R1.fastq.gz"), "fastq");
    assert.equal(inferObjectKind("aln.bam"), "bam");
  });
});

describe("upload token", () => {
  it("round-trips and rejects tampering", () => {
    const token = signUploadToken({
      userId: "user-demo",
      objectKey: "user-demo/p/d/a.fastq.gz",
      datasetId: "ds1",
      expiresAt: Date.now() + 60_000,
    });
    const v = verifyUploadToken(token);
    assert.ok(v);
    assert.equal(v!.objectKey, "user-demo/p/d/a.fastq.gz");
    assert.equal(verifyUploadToken(token.slice(0, -2) + "ab"), null);
  });
});

describe("buildObjectKey", () => {
  it("sanitizes filenames", () => {
    assert.match(buildObjectKey("u", "p", "d", "bad name.fq.gz"), /bad_name\.fq\.gz$/);
  });
});
