import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  describeStagedInput,
  isTabularStagedName,
  stageTabularInput,
  writeStageManifest,
} from "../src/lib/hpc/stage-tabular";

/**
 * Staging is where "keep the upload's bytes" and "runners open in/metadata.tsv
 * with a tab split" have to coexist. These cases pin that only the staged copy
 * is transcribed and that the provenance note explains the sha256 difference.
 */
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const CSV = Buffer.from("id,group,value\ns1,ctrl,1.5\ns2,trt,2.5\n");
const TSV = Buffer.from("id\tgroup\tvalue\ns1\tctrl\t1.5\n");
const SEMICOLON_BOM = Buffer.from("\uFEFFsample;note\nA;\"line1\r\nline2\"\n", "utf8");

let root: string;
before(() => {
  root = mkdtempSync(join(tmpdir(), "stage-tabular-"));
});
after(async () => {
  await rm(root, { recursive: true, force: true }).catch(() => undefined);
});

describe("staging a tabular input", () => {
  it("transcribes a comma upload into in/<stable name> and leaves the source sha alone", async () => {
    const destIn = join(root, "comma", "in");
    const { mkdirSync } = await import("node:fs");
    mkdirSync(destIn, { recursive: true });

    const staged = await stageTabularInput(destIn, "counts.tsv", CSV, { kind: "file", name: "raw_counts.csv" });

    assert.equal(readFileSync(join(destIn, "counts.tsv"), "utf8"), "id\tgroup\tvalue\ns1\tctrl\t1.5\ns2\ttrt\t2.5\n");
    assert.equal(staged.transcoded, true);
    assert.equal(staged.declaredDelimiter, ",");
    // The note must point at the upload's hash, not at the transcription.
    assert.equal(staged.note.sourceSha256, sha256(CSV));
    assert.equal(staged.note.stagedSha256, sha256(staged.bytes));
    assert.notEqual(staged.note.sourceSha256, staged.note.stagedSha256);
    assert.equal(staged.note.rows, 2);
    assert.equal(staged.note.columns, 3);
  });

  it("drops the BOM and keeps a quoted CRLF inside its cell", async () => {
    const destIn = join(root, "bom", "in");
    const { mkdirSync } = await import("node:fs");
    mkdirSync(destIn, { recursive: true });

    const staged = await stageTabularInput(destIn, "metadata.tsv", SEMICOLON_BOM, { kind: "file", name: "meta.csv" });
    const text = readFileSync(join(destIn, "metadata.tsv"), "utf8");

    assert.equal(staged.note.bom, true);
    assert.equal(staged.note.declaredDelimiter, ";");
    assert.ok(!text.startsWith("\uFEFF"), "a BOM inside a tab file breaks the first header name");
    assert.equal(text, 'sample\tnote\nA\t"line1\r\nline2"\n');
  });

  it("writes a canonical TSV through byte-for-byte", async () => {
    const destIn = join(root, "exact", "in");
    const { mkdirSync } = await import("node:fs");
    mkdirSync(destIn, { recursive: true });

    const staged = await stageTabularInput(destIn, "counts.tsv", TSV, { kind: "file", name: "counts.tsv" });

    assert.equal(staged.transcoded, false);
    assert.deepEqual(readFileSync(join(destIn, "counts.tsv")), TSV);
    assert.equal(staged.note.sourceSha256, staged.note.stagedSha256);
  });

  it("never touches a non-tabular input such as FASTQ", async () => {
    const destIn = join(root, "fastq", "in");
    const { mkdirSync } = await import("node:fs");
    mkdirSync(destIn, { recursive: true });
    const reads = Buffer.from("@r1\nACGT\n+\nIIII\n");

    const staged = await stageTabularInput(destIn, "sample_R1.fastq.gz", reads, { kind: "object", name: "r1.fq" });

    assert.equal(staged.transcoded, false);
    assert.equal(staged.declaredDelimiter, undefined);
    assert.deepEqual(readFileSync(join(destIn, "sample_R1.fastq.gz")), reads);
  });

  it("keeps a headerless or empty file exactly as uploaded", async () => {
    const destIn = join(root, "empty", "in");
    const { mkdirSync } = await import("node:fs");
    mkdirSync(destIn, { recursive: true });
    const empty = Buffer.from("");

    const staged = await stageTabularInput(destIn, "table.tsv", empty, { kind: "file", name: "empty.tsv" });

    assert.equal(staged.transcoded, false);
    assert.equal(readFileSync(join(destIn, "table.tsv"), "utf8"), "");
  });

  it("keeps a tab inside a field from shifting later columns", async () => {
    const destIn = join(root, "inner-tab", "in");
    const { mkdirSync } = await import("node:fs");
    mkdirSync(destIn, { recursive: true });

    await stageTabularInput(destIn, "table.tsv", Buffer.from('a,b\n"x\ty",z\n'), { kind: "file", name: "t.csv" });

    assert.equal(readFileSync(join(destIn, "table.tsv"), "utf8"), 'a\tb\n"x\ty"\tz\n');
  });

  it("records every staged input in .stage.json", async () => {
    const destIn = join(root, "manifest", "in");
    const { mkdirSync } = await import("node:fs");
    mkdirSync(destIn, { recursive: true });

    const notes = [
      (await stageTabularInput(destIn, "counts.tsv", CSV, { kind: "file", name: "raw_counts.csv" })).note,
      describeStagedInput("sample_R1.fastq.gz", { kind: "object", name: "r1.fq" }, Buffer.from("@r1\nACGT\n")),
    ];
    await writeStageManifest(destIn, "bulk-rnaseq-v1", notes);

    const manifest = JSON.parse(readFileSync(join(destIn, ".stage.json"), "utf8"));
    assert.equal(manifest.version, 1);
    assert.equal(manifest.pipelineId, "bulk-rnaseq-v1");
    assert.equal(manifest.transcoded, true);
    assert.deepEqual(manifest.inputs.map((i: { name: string }) => i.name), ["counts.tsv", "sample_R1.fastq.gz"]);
    assert.equal(manifest.inputs[0].declaredDelimiter, ",");
    assert.equal(manifest.inputs[1].transcoded, false);
  });

  it("recognises only tabular staged names", () => {
    assert.equal(isTabularStagedName("counts.tsv"), true);
    assert.equal(isTabularStagedName("table.CSV"), true);
    assert.equal(isTabularStagedName("sample_R1.fastq.gz"), false);
    assert.equal(isTabularStagedName("plot.png"), false);
  });
});
