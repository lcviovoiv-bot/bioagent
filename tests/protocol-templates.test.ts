import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bacterialTransformationProtocol,
  goldenGateAssemblyProtocol,
  oligoAnnealingProtocol,
  overlapLength,
  reverseComplement,
} from "@/lib/pipelines/real/protocol-templates";

test("reverseComplement 与 overlapLength", () => {
  assert.equal(reverseComplement("ATGC"), "GCAT");
  // 两条寡核苷酸完全互补时返回全长
  assert.equal(overlapLength("TTTTGATC", "GATCAAAA"), 8);
  // 只有 4 nt 重叠时返回 4
  assert.equal(overlapLength("AAAAGATC", "GATC"), 4);
  assert.equal(overlapLength("AAAA", "TTTT"), 4);
  assert.equal(overlapLength("AAAA", "AAAA"), 0);
});

test("寡核苷酸退火：按重叠长度给出退火温度与步骤", () => {
  const protocol = oligoAnnealingProtocol({
    primer1: "CGCGCGCGGATCCTTTT",
    primer2: "AAAAGGATCCGCGCGCG",
    concentrationUm: 10,
  });
  assert.equal(protocol.id, "oligo-annealing");
  assert.equal(protocol.steps.length, 5);
  assert.match(protocol.summary, /95 °C/);
  const anneal = protocol.steps.find((s) => s.title === "退火");
  assert.ok(anneal && typeof anneal.temperatureC === "number" && anneal.temperatureC >= 25);
  assert.deepEqual(protocol.warnings, []);
});

test("寡核苷酸退火：无重叠时给出警告但仍出方案", () => {
  const protocol = oligoAnnealingProtocol({ primer1: "AAAAAAAAAAAAAAAA", primer2: "AAAAAAAAAAAAAAAA" });
  assert.equal(protocol.warnings.length, 1);
  assert.match(protocol.warnings[0], /没有找到/);
  const anneal = protocol.steps.find((s) => s.title === "退火");
  assert.equal(anneal?.temperatureC, 37);
});

test("寡核苷酸退火：浓度越界 fail-closed", () => {
  assert.throws(() => oligoAnnealingProtocol({ primer1: "AAAA", primer2: "TTTT", concentrationUm: 0 }), /concentration_out_of_range/);
});

test("Golden Gate：按长度等比缩放各片段质量", () => {
  const protocol = goldenGateAssemblyProtocol({
    insertLengths: [500, 250],
    vectorLength: 5000,
    vectorMassNg: 100,
    enzyme: "BsaI",
  });
  assert.equal(protocol.id, "golden-gate-assembly");
  assert.match(protocol.steps[0].detail, /片段1 10 ng/);
  assert.match(protocol.steps[0].detail, /片段2 5 ng/);
  assert.match(protocol.steps[1].detail, /37 °C 5 分钟/);
  assert.match(protocol.steps[2].detail, /60 °C/);
});

test("Golden Gate：BsmBI 用 55 °C、片段过多给警告", () => {
  const protocol = goldenGateAssemblyProtocol({
    insertLengths: [100, 200, 300, 400, 500, 600, 700],
    vectorLength: 4000,
    enzyme: "BsmBI",
  });
  assert.match(protocol.steps[1].detail, /55 °C/);
  assert.ok(protocol.warnings.some((w) => w.includes("超过 6 个")));
});

test("Golden Gate：非法输入 fail-closed", () => {
  assert.throws(() => goldenGateAssemblyProtocol({ insertLengths: [], vectorLength: 5000 }), /insert_lengths_empty/);
  assert.throws(() => goldenGateAssemblyProtocol({ insertLengths: [100], vectorLength: 0 }), /vector_length_invalid/);
  assert.throws(() => goldenGateAssemblyProtocol({ insertLengths: [100], vectorLength: 5000, cycles: 0 }), /cycles_out_of_range/);
});

test("细菌转化：热激与电转步骤不同", () => {
  const heat = bacterialTransformationProtocol({ antibiotic: "Kanamycin" });
  assert.equal(heat.steps.length, 5);
  assert.ok(heat.steps.some((s) => s.temperatureC === 42));
  assert.match(heat.summary, /42 °C 热激/);

  const electro = bacterialTransformationProtocol({ antibiotic: "Ampicillin", method: "electroporation" });
  assert.ok(electro.steps.some((s) => s.detail.includes("1.8 kV")));
  assert.match(electro.summary, /1.8 kV/);
});

test("细菌转化：重复序列与大质粒的警告", () => {
  const protocol = bacterialTransformationProtocol({
    antibiotic: "Carbenicillin",
    hasRepeats: true,
    plasmidLengthBp: 15000,
  });
  assert.equal(protocol.warnings.length, 2);
  assert.ok(protocol.warnings.some((w) => w.includes("Stbl3")));
  assert.ok(protocol.warnings.some((w) => w.includes("15000 bp")));
  assert.throws(() => bacterialTransformationProtocol({ antibiotic: "  " }), /antibiotic_required/);
});
