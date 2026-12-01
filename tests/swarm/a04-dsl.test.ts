/**
 * A04-W1 —— ```swarm DSL 的契约测试（对齐 INV-02 §1 E1-6、§4 第 5/6 条）。
 *
 * 三个复杂样本是这张卡要求必须钉住的边界：
 *   1. `under` 三层嵌套 + `count` 连乘（名额口径 = `effective(name)`）；
 *   2. `under` 成环（A→B→C→A）—— 计算总额时**截断**且不爆栈；
 *   3. `next` 的条件分支（`when`）产生 `branch` 边；
 *   4. 多余字段整份拒绝（`.strict()`），不裁剪。
 *
 * 另外验证"两个入口"（服务端 `src/lib/agent/swarm/dsl.ts` 与客户端
 * `src/components/swarm/swarm-dsl.ts`）对同一份输入结果**完全一致**——这是防止
 * 前后端各写一份解析器导致漂移的唯一自动手段。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  effectiveCount,
  extractSwarmBlocks,
  parseSwarmBlock,
  swarmTaskNames,
  swarmTotals,
} from "../../src/lib/agent/swarm/dsl";
import * as clientEntry from "../../src/components/swarm/swarm-dsl";

const FENCE = (body: string) => "```swarm\n" + body + "\n```";

/** 三层嵌套 + 连乘：10 器官系统 × 10 疾病 × 9 方面。 */
const ATLAS = {
  tasks: [
    { name: "organ systems", kind: "task", count: 10 },
    { name: "disease", kind: "task", under: "organ systems", count: 10 },
    { name: "aspect", kind: "step", under: "disease", count: 9 },
  ],
};

test("从整段 markdown 里取出 ```swarm 块并解析", () => {
  const message = ["这是我的计划：", FENCE(JSON.stringify(ATLAS)), "请批准。"].join("\n\n");
  const parsed = parseSwarmBlock(message);
  assert.equal(parsed.ok, true);
  assert.ok(parsed.plan);
  assert.equal(parsed.plan.tasks.length, 3);
  assert.equal(parsed.error, undefined);
});

test("多个块时取最后一个（后发的才是它最后认可的计划）", () => {
  const first = FENCE(JSON.stringify({ tasks: [{ name: "old" }] }));
  const second = FENCE(JSON.stringify({ tasks: [{ name: "new" }] }));
  const blocks = extractSwarmBlocks(`${first}\n\n${second}`);
  assert.equal(blocks.length, 2);
  const parsed = parseSwarmBlock(`${first}\n\n${second}`);
  assert.ok(parsed.plan);
  assert.equal(parsed.plan.tasks[0].name, "new");
});

test("没有块时是 no_block，而不是 schema_invalid（UI 去向不同）", () => {
  const parsed = parseSwarmBlock("这段回答完全不含计划块。");
  assert.equal(parsed.ok, false);
  assert.equal(parsed.error?.code, "no_block");
});

test("空块 -> empty_block；坏 JSON -> invalid_json", () => {
  assert.equal(parseSwarmBlock("```swarm\n\n```").error?.code, "empty_block");
  assert.equal(parseSwarmBlock(FENCE("{not json")).error?.code, "invalid_json");
});

test("裸 JSON（无围栏）也接受：回放与工具输出只贴 JSON", () => {
  const parsed = parseSwarmBlock(JSON.stringify({ tasks: [{ name: "only" }] }));
  assert.equal(parsed.ok, true);
  assert.ok(parsed.plan);
  assert.equal(parsed.plan.tasks[0].name, "only");
});

test("多余字段整份拒绝（.strict()），不裁剪", () => {
  const parsed = parseSwarmBlock(FENCE(JSON.stringify({ tasks: [{ name: "a", extra: 1 }] })));
  assert.equal(parsed.ok, false);
  assert.equal(parsed.error?.code, "schema_invalid");
  assert.equal(parsed.plan, null);
  assert.deepEqual(parsed.edges, []);
  assert.equal(parsed.total, 0);
});

test("tasks 为空 / count 越界都整份拒绝", () => {
  assert.equal(parseSwarmBlock(FENCE('{"tasks":[]}')).error?.code, "schema_invalid");
  assert.equal(parseSwarmBlock(FENCE('{"tasks":[{"name":"a","count":1001}]}')).error?.code, "schema_invalid");
  assert.equal(parseSwarmBlock(FENCE('{"tasks":[{"name":"a","count":0}]}')).error?.code, "schema_invalid");
});

test("样本 1：三层嵌套的 count 连乘", () => {
  const parsed = parseSwarmBlock(FENCE(JSON.stringify(ATLAS)));
  assert.ok(parsed.plan);
  const totals = swarmTotals(parsed.plan);
  assert.equal(totals.perNode["organ systems"], 10);
  assert.equal(totals.perNode.disease, 100);
  assert.equal(totals.perNode.aspect, 900);
  // 只有 kind === "task" 计进 headline（step 不起 agent）。
  assert.equal(totals.effective, 10 + 100);
  assert.equal(parsed.total, 110);
  assert.deepEqual(swarmTaskNames(parsed.plan), ["organ systems", "disease"]);
  assert.equal(totals.exceedsCap, false);
});

test("样本 2：under 成环（A->B->C->A）截断且不爆栈", () => {
  const cyclic = {
    tasks: [
      { name: "A", count: 2, under: "B" },
      { name: "B", count: 3, under: "C" },
      { name: "C", count: 5, under: "A" },
    ],
  };
  const parsed = parseSwarmBlock(FENCE(JSON.stringify(cyclic)));
  assert.ok(parsed.plan, "一个成环计划仍然可读（读侧容错）");
  const totals = swarmTotals(parsed.plan);
  // 每个节点沿链乘到"回到自己"为止：2×3×5。
  assert.equal(totals.perNode.A, 30);
  assert.equal(totals.perNode.B, 30);
  assert.equal(totals.perNode.C, 30);
  assert.equal(totals.effective, 90);
  // 关键：不抛 RangeError（栈溢出）。上面能跑到这里就说明没爆。
  assert.equal(Number.isFinite(totals.effective), true);
});

test("样本 2b：自指 under 不放大、不递归", () => {
  const parsed = parseSwarmBlock(FENCE(JSON.stringify({ tasks: [{ name: "self", count: 7, under: "self" }] })));
  assert.ok(parsed.plan);
  assert.equal(effectiveCount(parsed.plan, "self"), 7);
});

test("样本 3：next 的 when 产生带标签的 branch 边", () => {
  const plan = {
    tasks: [
      { name: "screen", count: 1, next: [{ name: "retry", when: "命中率 < 50%" }, "report"] },
      { name: "retry", count: 1 },
      { name: "report", count: 1 },
    ],
  };
  const parsed = parseSwarmBlock(FENCE(JSON.stringify(plan)));
  assert.ok(parsed.plan);
  const branches = parsed.edges.filter((edge) => edge.kind === "branch");
  assert.deepEqual(
    branches.map((edge) => [edge.source, edge.target, edge.label]),
    [
      ["screen", "retry", "命中率 < 50%"],
      ["screen", "report", null],
    ],
  );
});

test("边类型只有 starts / uses / branch", () => {
  const plan = {
    tasks: [
      { name: "a", count: 1 },
      { name: "b", count: 1, builds_on: [{ name: "a", label: "baseline" }] },
      { name: "c", kind: "step", builds_on: ["b"] },
    ],
  };
  const parsed = parseSwarmBlock(FENCE(JSON.stringify(plan)));
  assert.ok(parsed.plan);
  const kinds = new Set(parsed.edges.map((edge) => edge.kind));
  for (const kind of kinds) assert.ok(["starts", "uses", "branch"].includes(kind), kind);
  assert.ok(kinds.has("uses"));
  // step 有上游时不重复画 starts（避免图上双线）。
  assert.equal(parsed.edges.filter((edge) => edge.target === "c" && edge.kind === "starts").length, 0);
});

test("effectiveCount 的显式契约：未知节点 0，悬空 under 截断为自己的 count", () => {
  const parsed = parseSwarmBlock(
    FENCE(JSON.stringify({ tasks: [{ name: "a", count: 4, under: "ghost" }, { name: "b", count: 2, under: "a" }] })),
  );
  assert.ok(parsed.plan);
  assert.equal(effectiveCount(parsed.plan, "nope"), 0);
  assert.equal(effectiveCount(parsed.plan, "a"), 4);
  assert.equal(effectiveCount(parsed.plan, "b"), 8);
});

test("超过 1000 的总额被标出（exceedsCap），但计划本身仍可读", () => {
  const parsed = parseSwarmBlock(
    FENCE(JSON.stringify({ tasks: [{ name: "a", count: 1000 }, { name: "b", count: 1000 }] })),
  );
  assert.equal(parsed.ok, true);
  assert.ok(parsed.plan);
  assert.equal(swarmTotals(parsed.plan).exceedsCap, true);
});

test("两个入口对同一份输入结果完全一致（防前后端漂移）", () => {
  const inputs = [
    FENCE(JSON.stringify(ATLAS)),
    FENCE(JSON.stringify({ tasks: [{ name: "a", extra: 1 }] })),
    FENCE("{not json"),
    "没有块",
    JSON.stringify({ tasks: [{ name: "x", next: [{ name: "y", when: "cond" }] }, { name: "y" }] }),
  ];
  for (const input of inputs) {
    assert.deepEqual(
      JSON.parse(JSON.stringify(clientEntry.parseSwarmBlock(input))),
      JSON.parse(JSON.stringify(parseSwarmBlock(input))),
      `entries disagree for input: ${input.slice(0, 40)}`,
    );
  }
  // 常量也要一致，否则图上根节点名会对不上。
  assert.equal(clientEntry.PLAN_ROOT_ID, "__plan_root__");
  assert.equal(clientEntry.SWARM_SOURCE, "swarm");
  assert.equal(typeof clientEntry.effectiveCount, "function");
});

test("客户端入口不引用任何服务端模块（源码级检查）", () => {
  // 这个模块只是 re-export，一旦出现 `next/server` / `node:` / `prisma` 的 import，
  // 客户端包就会把服务端依赖一起拖进来（构建期报错或 edge 里 500）。
  const source = readFileSync("src/components/swarm/swarm-dsl.ts", "utf8");
  assert.equal(/from\s+["']next\//.test(source), false, "no next/* import");
  assert.equal(/from\s+["']node:/.test(source), false, "no node:* import");
  assert.equal(/from\s+["'][^"']*prisma/.test(source), false, "no prisma import");
  assert.equal(/from\s+["']@\//.test(source), false, "relative imports only (tests run outside Next aliasing)");
});
