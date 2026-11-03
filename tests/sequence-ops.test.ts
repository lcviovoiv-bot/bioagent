import { test } from "node:test";
import assert from "node:assert/strict";
import {
  alignPrimer,
  designPrimer,
  gcContent,
  meltingTemp,
  normalizeDna,
  pcrAmplify,
  restrictionDigest,
  reverseComplement,
} from "@/lib/pipelines/real/runners/sequence-ops";

test("reverseComplement 与 gcContent", () => {
  assert.equal(reverseComplement("ATGC"), "GCAT");
  assert.equal(reverseComplement("AAAC"), "GTTT");
  assert.equal(gcContent("GGCCAATT"), 0.5);
  assert.equal(gcContent(""), 0);
  assert.throws(() => normalizeDna("ACGTX"), /invalid_dna_alphabet/);
});

test("meltingTemp：GC 含量高的序列 Tm 更高", () => {
  const gcRich = meltingTemp("GCGCGCGCGCGCGCGCGCGC");
  const atRich = meltingTemp("ATATATATATATATATATAT");
  assert.ok(gcRich > atRich, `${gcRich} 应高于 ${atRich}`);
  assert.ok(gcRich > 60 && gcRich < 90);
});

test("designPrimer 落在窗口内且满足 GC 约束", () => {
  const template =
    "ATGGCGTACGTTAGCCATGGCTAGCTAGGCTAACGTTAGGCATCGATCGTAGCTAGCATCGATCGATCGTAGCTAGCTAGCATCGATCGTAGCTAGC";
  const candidate = designPrimer(template, 0, template.length, { targetTm: 60 });
  assert.ok(candidate.start >= 0);
  assert.ok(candidate.end <= template.length);
  assert.ok(candidate.sequence.length >= 18 && candidate.sequence.length <= 27);
  assert.ok(candidate.gc >= 0.4 && candidate.gc <= 0.6);
  assert.equal(candidate.sequence, template.slice(candidate.start, candidate.end));
});

test("designPrimer 窗口过小会拒绝", () => {
  assert.throws(() => designPrimer("ACGTACGTACGT", 0, 10, { minLength: 18 }), /primer_window_too_small/);
});

test("pcrAmplify 线性模板给出正确产物", () => {
  const template = "CCCCACGTACGTAAAAGGGGTTTT";
  const result = pcrAmplify(template, "ACGTACGT", "TTTT");
  assert.equal(result.product, "ACGTACGTAAAA");
  assert.equal(result.start, 4);
  assert.equal(result.end, 16);
  assert.equal(result.forwardMatches, 0);
  assert.equal(result.reverseMatches, 0);
});

test("pcrAmplify 环状模板跨原点", () => {
  const template = "AAAAGGGGTTTT";
  const result = pcrAmplify(template, "TTTT", "TTTT", { circular: true });
  assert.equal(result.product, "TTTTAAAA");
  assert.equal(result.start, 8);
  assert.equal(result.end, 4);
});

test("pcrAmplify 缺引物时 fail-closed", () => {
  assert.throws(() => pcrAmplify("ACGTACGTACGT", "TTTTGGGG", "CCCCAAAA"), /forward_primer_not_found/);
  assert.throws(() => pcrAmplify("ACGTACGTACGT", "ACGT", "AAAA"), /reverse_primer_not_found/);
});

test("restrictionDigest 线性 EcoRI 切两段", () => {
  const result = restrictionDigest("AAAGAATTCAAA", "EcoRI");
  assert.deepEqual(result.cutPositions, [4]);
  assert.equal(result.fragments.length, 2);
  assert.deepEqual(result.fragments.map((f) => f.length), [4, 8]);
  assert.equal(result.fragments[0].sequence, "AAAG");
  assert.equal(result.fragments[1].sequence, "AATTCAAA");
});

test("restrictionDigest 环状单酶切仍是全长", () => {
  const result = restrictionDigest("GAATTC", "EcoRI", { circular: true });
  assert.deepEqual(result.cutPositions, [1]);
  assert.equal(result.fragments.length, 1);
  assert.equal(result.fragments[0].length, 6);
});

test("restrictionDigest 无位点返回整段", () => {
  const result = restrictionDigest("ACGTACGT", "EcoRI");
  assert.deepEqual(result.cutPositions, []);
  assert.equal(result.fragments.length, 1);
  assert.equal(result.fragments[0].length, 8);
});

test("restrictionDigest 未知酶 fail-closed", () => {
  assert.throws(() => restrictionDigest("ACGT", "NotAnEnzyme"), /unknown_enzyme/);
});

test("alignPrimer 同时识别正反链", () => {
  const forward = alignPrimer("ACGT", "TTACGTAA");
  assert.equal(forward.strand, "forward");
  assert.equal(forward.position, 2);

  const reverse = alignPrimer("AAAC", "GGGTTTCCC");
  assert.equal(reverse.strand, "reverse");
  assert.equal(reverse.position, 2);
});

test("alignPrimer 环状模板可跨原点命中", () => {
  const hit = alignPrimer("CCTT", "TTGGCC", { circular: true });
  assert.equal(hit.position, 4);
  assert.equal(hit.mismatches, 0);
});
