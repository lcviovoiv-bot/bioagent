import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "fs/promises";
import { mkdir, mkdtemp, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { gunzipSync } from "zlib";
import { objectStoreMode, objectUri } from "../src/lib/object-store";
import {
  objectStoreVendor,
  readS3CompatConfig,
  signS3Request,
  objectUriForKey,
} from "../src/lib/object-store-s3";
import { parseFastq, qcFastq, runBulkRnaseqFastqLocal, trimFastq } from "../src/lib/pipelines/bulk-rnaseq-fastq";

describe("object store env drivers", () => {
  it("defaults to local blobs, not s3", () => {
    const prev = process.env.OBJECT_STORE;
    delete process.env.OBJECT_STORE;
    assert.equal(objectStoreMode(), "local");
    assert.equal(objectUri("a/b"), "bgostore://a/b");
    process.env.OBJECT_STORE = prev;
  });

  it("COS/OSS/S3 share the S3-compatible signer and refuse missing keys", () => {
    const keys = [
      "OBJECT_STORE",
      "COS_BUCKET",
      "S3_BUCKET",
      "COS_SECRET_ID",
      "S3_ACCESS_KEY_ID",
      "COS_SECRET_KEY",
      "COS_REGION",
      "OSS_BUCKET",
      "OSS_ACCESS_KEY_ID",
      "OSS_ACCESS_KEY_SECRET",
      "OSS_REGION",
    ] as const;
    const prev: Record<string, string | undefined> = {};
    for (const k of keys) prev[k] = process.env[k];
    try {
      process.env.OBJECT_STORE = "cos";
      delete process.env.COS_BUCKET;
      delete process.env.S3_BUCKET;
      delete process.env.COS_SECRET_ID;
      delete process.env.S3_ACCESS_KEY_ID;
      assert.equal(objectStoreVendor(), "cos");
      assert.throws(() => readS3CompatConfig(), /不会回落到 blobs\/object-store/);
      process.env.COS_BUCKET = "zhisheng";
      process.env.COS_SECRET_ID = "AKIDtest";
      process.env.COS_SECRET_KEY = "secretsecret";
      process.env.COS_REGION = "ap-guangzhou";
      const cfg = readS3CompatConfig();
      assert.equal(cfg.vendor, "cos");
      assert.equal(cfg.bucket, "zhisheng");
      assert.match(cfg.endpoint, /cos\.ap-guangzhou\.myqcloud\.com/);
      const signed = signS3Request({
        cfg,
        method: "PUT",
        objectKey: "u/p/d/reads.fastq.gz",
        now: new Date("2026-01-01T00:00:00Z"),
        expiresSec: 3600,
      });
      assert.match(signed.url, /X-Amz-Signature=/);
      assert.match(signed.url, /reads\.fastq\.gz/);
      assert.equal(objectUriForKey(cfg, "u/p/d/reads.fastq.gz"), "cos://zhisheng/u/p/d/reads.fastq.gz");
      process.env.OBJECT_STORE = "oss";
      process.env.OSS_BUCKET = "zhisheng";
      process.env.OSS_ACCESS_KEY_ID = "LTAI";
      process.env.OSS_ACCESS_KEY_SECRET = "osssecret";
      process.env.OSS_REGION = "cn-hangzhou";
      const oss = readS3CompatConfig();
      assert.equal(oss.vendor, "oss");
      assert.match(oss.endpoint, /aliyuncs\.com/);
    } finally {
      for (const k of keys) {
        if (prev[k] === undefined) delete process.env[k];
        else process.env[k] = prev[k];
      }
    }
  });
});

describe("local FASTQ path", () => {
  it("parses and trims FASTQ", () => {
    const text = `@a
ACGTNN
+
IIIIII
@b
ACGTACGT
+
IIIIIIII
`;
    const recs = parseFastq(text);
    assert.equal(recs.length, 2);
    const qc = qcFastq(recs);
    assert.equal(qc.nReads, 2);
    const trimmed = recs.map((r) => trimFastq(r)).filter(Boolean);
    assert.equal(trimmed.length, 2);
    assert.equal(trimmed[0]?.seq, "ACGT");
  });

  it("runs lite FASTQ path, logs stay free of Tianhe wording", async () => {
    const dir = await mkdtemp(join(tmpdir(), "fastq-"));
    await mkdir(join(dir, "in"), { recursive: true });
    await mkdir(join(dir, "out"), { recursive: true });
    // The plain-text demo FASTQs were replaced by .gz copies (6c9a690).
    const r1 = gunzipSync(await readFile(join(process.cwd(), "data/demo/sample_R1.fastq.gz")));
    const r2 = gunzipSync(await readFile(join(process.cwd(), "data/demo/sample_R2.fastq.gz")));
    await writeFile(join(dir, "in", "sample_R1.fastq"), r1);
    await writeFile(join(dir, "in", "sample_R2.fastq"), r2);
    const result = await runBulkRnaseqFastqLocal({ workDir: dir, cpus: 2 });
    assert.equal(result.mode, "lite");
    assert.equal(result.log.includes("Tianhe"), false);
    assert.equal(result.log.includes("天河"), false);
    assert.equal(result.log.includes("yhbatch 成功"), false);
    const counts = await readFile(join(dir, "out", "counts.txt"), "utf8");
    assert.match(counts, /QC-level read tally/);
    assert.equal(counts.includes("Tianhe"), false);
    const gate = await readFile(join(dir, "out", "pipeline-gate.txt"), "utf8");
    assert.match(gate, /QC-level read tally/);
    assert.equal(gate.includes("Tianhe"), false);
    const report = await readFile(join(dir, "out", "report.md"), "utf8");
    assert.equal(report.includes("天河"), false);
    assert.equal(report.includes("Tianhe"), false);
  });
});
