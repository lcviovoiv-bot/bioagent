import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { executeRealRunner } from "@/lib/pipelines/real/framework";

async function runProtocols(inputs: Record<string, string>, params: Record<string, unknown> = {}) {
  const workDir = await mkdtemp(join(tmpdir(), "protocols-plan-"));
  await mkdir(join(workDir, "in"), { recursive: true });
  for (const [name, contents] of Object.entries(inputs)) {
    await writeFile(join(workDir, "in", name), contents, "utf8");
  }
  await executeRealRunner({ pipelineId: "protocols-lookup-v1", workDir, params });
  const out = (name: string) => readFile(join(workDir, "out", name), "utf8");
  return { workDir, out };
}

describe("protocols-lookup-v1 plan.json", () => {
  it("anneal：生成寡核苷酸退火方案", async () => {
    const { workDir, out } = await runProtocols({
      "plan.json": JSON.stringify({
        kind: "anneal",
        primer1: "CGCGCGCGGATCCTTTT",
        primer2: "AAAAGGATCCGCGCGCG",
        concentrationUm: 10,
      }),
    });
    try {
      const plan = await out("protocol_plan.md");
      assert.match(plan, /^# 寡核苷酸退火（不磷酸化）/);
      assert.match(plan, /95 °C/);
      assert.match(plan, /## 步骤/);
      assert.match(plan, /1\. \*\*稀释\*\*/);
      assert.match(plan, /5\. \*\*保存\*\*/);
      assert.match(plan, /51 °C/);
      assert.doesNotMatch(plan, /## 注意/);
      assert.match(await out("outputs.json"), /protocol_plan\.md/);
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("golden-gate：按载体与片段长度生成组装方案", async () => {
    const { workDir, out } = await runProtocols({
      "plan.json": JSON.stringify({
        kind: "golden-gate",
        insertLengths: [500, 250],
        vectorLength: 5000,
        enzyme: "BsaI",
        vectorMassNg: 100,
      }),
    });
    try {
      const plan = await out("protocol_plan.md");
      assert.match(plan, /^# Golden Gate 组装（BsaI）/);
      assert.match(plan, /载体 100 ng（5000 bp）/);
      assert.match(plan, /插入 2 段共 750 bp/);
      assert.match(plan, /片段1 10 ng/);
      assert.match(plan, /片段2 5 ng/);
      assert.match(plan, /37 °C 5 分钟/);
      assert.doesNotMatch(plan, /## 注意/);
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("transform：生成转化方案并保留注意事项", async () => {
    const { workDir, out } = await runProtocols({
      "plan.json": JSON.stringify({
        kind: "transform",
        antibiotic: "Kanamycin",
        method: "heat-shock",
        plasmidLengthBp: 15000,
        hasRepeats: true,
      }),
    });
    try {
      const plan = await out("protocol_plan.md");
      assert.match(plan, /^# 细菌转化（热激，Kanamycin 筛选）/);
      assert.match(plan, /42 °C 水浴 45 秒/);
      assert.match(plan, /## 注意/);
      assert.match(plan, /Stbl3/);
      assert.match(plan, /15000 bp/);
      assert.equal((plan.match(/^\d+\. \*\*/gm) ?? []).length, 5);
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("没有 plan.json 时仍走原有的离线索引检索", async () => {
    const { workDir, out } = await runProtocols({ "query.txt": "gibson\n" });
    try {
      const hits = await out("protocols.tsv");
      assert.match(hits, /P001/);
      assert.doesNotMatch(hits, /P002/);
      await assert.rejects(() => out("protocol_plan.md"), /ENOENT/);
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("空查询且没有 plan.json 时 fail-closed", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "protocols-plan-empty-"));
    await mkdir(join(workDir, "in"), { recursive: true });
    try {
      await assert.rejects(() => executeRealRunner({ pipelineId: "protocols-lookup-v1", workDir }), /需要查询词/);
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("拒绝未知 kind、非对象 JSON 与非数字参数", async () => {
    await rejectsProtocols({ "plan.json": JSON.stringify({ kind: "pcr" }) }, /kind 必须是 anneal、golden-gate 或 transform/);
    await rejectsProtocols({ "plan.json": "[]" }, /合法的 JSON 对象/);
    await rejectsProtocols(
      { "plan.json": JSON.stringify({ kind: "anneal", primer1: "AAAA", primer2: "TTTT", concentrationUm: "many" }) },
      /concentrationUm 必须是数字/,
    );
  });
});

async function rejectsProtocols(inputs: Record<string, string>, pattern: RegExp) {
  const workDir = await mkdtemp(join(tmpdir(), "protocols-plan-bad-"));
  await mkdir(join(workDir, "in"), { recursive: true });
  try {
    for (const [name, contents] of Object.entries(inputs)) {
      await writeFile(join(workDir, "in", name), contents, "utf8");
    }
    await assert.rejects(() => executeRealRunner({ pipelineId: "protocols-lookup-v1", workDir }), pattern);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}
