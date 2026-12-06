/**
 * C1（方案 T1）—— 本轮结果收集：分类配额 + 未登记回传 + 结果区文案真实性。
 *
 * 缺陷链（方案 §1 根因 1）：单一 8 条上限 + 图片优先排序 → 一轮 30 个产物只收
 * 8 张图、13 个表格一个都没登记；随后 `formatKernelResultSection` 把模型提到的
 * 表格判成「（未生成）」——文件明明就在内核工作目录里。少收与谎报互相放大。
 *
 * 测试分三层，全部走方案定稿的符号（**不猜别名**）：
 *   1. 纯函数层 `src/lib/agent/biomni/artifact-quota.ts`：
 *      `ARTIFACT_QUOTA_LIMITS` / `isPlotPath` / `selectArtifactsForTurn`
 *      —— 配额矩阵、三键全序确定性、点名保留位、skipped.reason；
 *   2. 采集层 `collectKernelTurnArtifactsDetailed` / `collectKernelTurnArtifacts`：
 *      对着本地假内核 + 临时 sqlite 跑真链路（照抄 `tests/result-dock-files.test.ts`
 *      的临时库模式，不碰仓库 dev.db）；
 *   3. 文案层 `formatKernelResultSection` 的判定表（已登记 ∪ 已存在为准）。
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

const repoRoot = process.cwd();
const temp = mkdtempSync(join(tmpdir(), "artifact-quota-"));
const dbPath = join(temp, "quota.db");

process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.DATABASE_URL = "file:" + dbPath.replaceAll("\\", "/");

const KERNEL_TOKEN = "artifact-quota-contract-token-0123456789";

type QuotaModule = typeof import("../src/lib/agent/biomni/artifact-quota");
type KernelModule = typeof import("../src/lib/agent/biomni/kernel-artifacts");
type Candidate = { path: string; size: number; mtimeMs: number };

let quota: QuotaModule | null = null;
let kernelMod: KernelModule;
let prisma: typeof import("../src/lib/db").prisma;

function requireQuota(): QuotaModule {
  assert.ok(
    quota,
    "缺少纯函数模块 src/lib/agent/biomni/artifact-quota.ts（方案 §2.1.1）：" +
      "必须导出 ARTIFACT_QUOTA_LIMITS / isPlotPath / selectArtifactsForTurn。",
  );
  return quota;
}

/* ------------------------------------------------------------------ *
 * 假内核：只负责「工作目录清单」与「按路径取字节」
 * ------------------------------------------------------------------ */
let inventory: Candidate[] = [];
const downloadedPaths: string[] = [];
let kernel: Server | null = null;
const BYTES = Buffer.from("artifact-quota-bytes");

let owner: { userId: string; projectId: string; conversationId: string };

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbPath).close();
  execFileSync(
    process.execPath,
    [
      join(repoRoot, "node_modules/prisma/build/index.js"),
      "db",
      "push",
      "--skip-generate",
      "--accept-data-loss",
      "--schema",
      join(repoRoot, "prisma/schema.prisma"),
    ],
    { cwd: temp, env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL }, stdio: "pipe", timeout: 180_000 },
  );
  // blob 根按 cwd 算（src/lib/files.ts:blobRoot），切到临时目录避免往仓库里写 blob。
  process.chdir(temp);

  ({ prisma } = await import("../src/lib/db"));
  kernelMod = (await import("../src/lib/agent/biomni/kernel-artifacts")) as KernelModule;
  try {
    quota = (await import("../src/lib/agent/biomni/artifact-quota")) as QuotaModule;
  } catch {
    quota = null;
  }

  const user = await prisma.user.create({
    data: { id: "quota-owner", nickname: "fixture", orgName: "local", phone: "13700002001" },
  });
  const project = await prisma.project.create({ data: { userId: user.id, name: "quota fixture" } });
  const conversation = await prisma.conversation.create({
    data: { userId: user.id, projectId: project.id, title: "一轮 30 个产物" },
  });
  owner = { userId: user.id, projectId: project.id, conversationId: conversation.id };

  kernel = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/v1/chat/a1/kernel/files") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ files: inventory }));
      return;
    }
    if (url.pathname === "/v1/chat/a1/kernel/file") {
      downloadedPaths.push(url.searchParams.get("path") ?? "");
      response.writeHead(200, { "content-type": "application/octet-stream", "content-length": String(BYTES.length) });
      response.end(BYTES);
      return;
    }
    response.writeHead(404).end();
  });
  await new Promise<void>((resolve) => kernel!.listen(0, "127.0.0.1", () => resolve()));
  process.env.BIOMNI_A1_KERNEL = "upstream";
  process.env.BIOMNI_A1_KERNEL_URL = "http://127.0.0.1:" + (kernel.address() as { port: number }).port;
  process.env.BIOMNI_A1_KERNEL_TOKEN = KERNEL_TOKEN;
});

after(async () => {
  try {
    await prisma?.$disconnect();
  } finally {
    if (kernel) await new Promise<void>((resolve) => kernel!.close(() => resolve()));
    kernel = null;
    process.chdir(repoRoot);
    try {
      await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      /* 临时目录由操作系统回收 */
    }
  }
});

/** 真链路：快照 → 配额 → 下载 → 登记，返回方案定义的三种事实。 */
async function collectTurn(options: { inputNames?: string[]; priorityNames?: string[] } = {}) {
  downloadedPaths.length = 0;
  const detailed = await kernelMod.collectKernelTurnArtifactsDetailed({
    userId: owner.userId,
    projectId: owner.projectId,
    conversationId: owner.conversationId,
    before: new Map(),
    inputNames: options.inputNames,
    priorityNames: options.priorityNames,
  });
  return { detailed, downloaded: [...downloadedPaths] };
}

/** 内核工作目录里「存在但没登记」的原因词表（封版口径）。 */
const UNREGISTERED_REASONS = new Set([
  "exists-not-registered",
  "too-large",
  "unsupported",
  "download-failed",
  "register-failed",
  // 本轮未改写、但更早某轮已登记过：只抑制「未生成」，engine 侧不会写进正文。
  "registered-earlier",
]);

function basename(path: string): string {
  return path.split("/").filter(Boolean).pop() ?? path;
}

/** 原因词表必须闭合：拼错一个字母就会让日志与文案分流失效。 */
function assertReasonVocabulary(entries: Array<{ name: string; reason: string }>) {
  for (const entry of entries) {
    assert.ok(
      UNREGISTERED_REASONS.has(entry.reason),
      `unregistered.reason 必须取自封版词表 [${[...UNREGISTERED_REASONS].join(" | ")}]，` +
        `${entry.name} 给了 ${JSON.stringify(entry.reason)}`,
    );
  }
}

function pad(index: number): string {
  return String(index).padStart(2, "0");
}

/** 表格/日志/数据类候选（output）。 */
function outputCandidates(count: number, prefix = "de_table"): Candidate[] {
  return Array.from({ length: count }, (_, index) => ({
    path: `/workspace/${prefix}_${pad(index + 1)}.csv`,
    size: 4096 + index,
    mtimeMs: 1_000 + index,
  }));
}

/** 图类候选（plot）。 */
function plotCandidates(count: number, prefix = "plot"): Candidate[] {
  return Array.from({ length: count }, (_, index) => ({
    path: `/workspace/${prefix}_${pad(index + 1)}.png`,
    size: 2048 + index,
    mtimeMs: 2_000 + index,
  }));
}

describe("C1 配额纯函数：分类上限互不挤占", () => {
  it("冻结后的五个配额值不得漂移", () => {
    const { ARTIFACT_QUOTA_LIMITS } = requireQuota();
    assert.deepEqual(
      { ...ARTIFACT_QUOTA_LIMITS },
      { maxTotal: 40, maxPlots: 24, maxOutputs: 40, maxPriority: 12, minPlots: 4 },
      "配额数值是封版基线（真实 run 30 个产物必须全量收下：13 交付 + 17 图）。改数值必须同步改契约与用例。",
    );
  });

  it("isPlotPath 只认图片扩展名", () => {
    const { isPlotPath } = requireQuota();
    for (const path of ["/workspace/a.png", "/workspace/b.SVG", "/workspace/c.jpg", "/workspace/d.webp", "/workspace/e.gif"]) {
      assert.equal(isPlotPath(path), true, `${path} 是图`);
    }
    for (const path of ["/workspace/de_calls.csv", "/workspace/dds_object.rds", "/workspace/run_info.txt", "/workspace/x.xlsx"]) {
      assert.equal(isPlotPath(path), false, `${path} 不是图（表格/数据/日志）`);
    }
  });

  it("30 个候选（13 表 + 17 图）→ 全部 30 个入选，skipped 为空（这一档不许再丢任何文件）", () => {
    const { selectArtifactsForTurn } = requireQuota();
    const outputs = outputCandidates(13);
    const plots = plotCandidates(17);
    const selection = selectArtifactsForTurn({ candidates: [...outputs, ...plots] });
    const selectedNames = new Set(selection.selected.map((entry) => basename(entry.path)));

    for (const output of outputs) {
      assert.ok(
        selectedNames.has(basename(output.path)),
        `${basename(output.path)} 是表格/数据类，必须全部入选；修复前 8 个名额被图占满，13 张表一个都不进。`,
      );
    }
    for (const plot of plots) {
      assert.ok(selectedNames.has(basename(plot.path)), `${basename(plot.path)} 属于真实 run 的 17 张图，必须全收`);
    }
    assert.equal(selection.selected.length, 30, `真实 run 的 30 个产物必须全量入选，实际 ${selection.selected.length}`);
    assert.equal(
      selection.skipped.length,
      0,
      `这一档（13 交付 + 17 图 = 30，未触及 maxTotal=40）不许再丢任何文件，实际被丢 ${selection.skipped.length} 个`,
    );
  });

  it("50 张表 → 恰好 40（maxOutputs 上限被触发）", () => {
    const { selectArtifactsForTurn } = requireQuota();
    const selection = selectArtifactsForTurn({ candidates: outputCandidates(50) });
    assert.equal(
      selection.selected.length,
      40,
      `只有表时按 maxOutputs=40 截断（极端 run 不该先砍表），实际 ${selection.selected.length}`,
    );
    assert.ok(selection.selected.length <= 40, "总数兜底 maxTotal=40 同时成立");
    assert.ok(selection.skipped.length >= 10, `被截断的 10 张表必须进 skipped，实际 ${selection.skipped.length}`);
  });

  it("30 张图 → 恰好 24（maxPlots 上限被触发）", () => {
    const { selectArtifactsForTurn } = requireQuota();
    const selection = selectArtifactsForTurn({ candidates: plotCandidates(30) });
    assert.equal(selection.selected.length, 24, `maxPlots=24，实际选出 ${selection.selected.length}`);
  });

  it("20 个交付 + 24 张图 = 44 → 总量收 40：交付全在、图砍到 20", () => {
    const { selectArtifactsForTurn } = requireQuota();
    const outputs = outputCandidates(20);
    const plots = plotCandidates(24);
    const selection = selectArtifactsForTurn({ candidates: [...outputs, ...plots] });
    const selectedNames = new Set(selection.selected.map((entry) => basename(entry.path)));
    const selectedOutputs = selection.selected.filter((entry) => !entry.path.endsWith(".png")).length;
    const selectedPlots = selection.selected.filter((entry) => entry.path.endsWith(".png")).length;

    assert.equal(selection.selected.length, 40, `maxTotal=40 是硬兜底，实际 ${selection.selected.length}`);
    assert.equal(selectedOutputs, 20, "交付类（表/数据）不得被图挤掉，20 个必须全在");
    assert.equal(selectedPlots, 20, `超兜底时砍图不砍表：图应剩 20 张（44-40=4 张落选），实际 ${selectedPlots}`);
    for (const output of outputs) {
      assert.ok(selectedNames.has(basename(output.path)), `${basename(output.path)} 必须入选`);
    }
    assert.equal(selection.skipped.length, 4, "只有 4 张图落选，且必须带 reason 进 skipped");
    for (const entry of selection.skipped) {
      assert.equal(entry.path.endsWith(".png"), true, "落选的只能是图：表没有被砍");
    }
  });

  it("1 张图 + 5 张表 → 表全部入选，图仍保留（minPlots 不被表挤空）", () => {
    const { selectArtifactsForTurn } = requireQuota();
    const outputs = outputCandidates(5);
    const plots = plotCandidates(1);
    const selection = selectArtifactsForTurn({ candidates: [...outputs, ...plots] });
    const names = new Set(selection.selected.map((entry) => basename(entry.path)));
    for (const output of outputs) assert.ok(names.has(basename(output.path)), `${basename(output.path)} 必须入选`);
    assert.equal(names.has("plot_01.png"), true, "结果区不能只剩表、一张图都没有（minPlots 约束）");
  });

  it("类内三键全序：mtime/size 相同则按 path 升序，两次调用结果一致", () => {
    const { selectArtifactsForTurn } = requireQuota();
    const tie: Candidate[] = [
      { path: "/workspace/b_result.csv", size: 10, mtimeMs: 5 },
      { path: "/workspace/a_result.csv", size: 10, mtimeMs: 5 },
    ];
    const limits = { maxOutputs: 1, maxTotal: 1 };
    const first = selectArtifactsForTurn({ candidates: tie, limits });
    const second = selectArtifactsForTurn({ candidates: [...tie].reverse(), limits });
    assert.equal(first.selected.length, 1);
    assert.equal(
      basename(first.selected[0].path),
      "a_result.csv",
      "mtime 与 size 打平时必须用 path 升序决胜，否则同一个 run 两次会收到不同子集",
    );
    assert.equal(
      basename(second.selected[0].path),
      "a_result.csv",
      "候选顺序变化不得改变结果（确定性）",
    );
  });

  it("limits 参数可覆盖单个配额（调用方按预算收紧）", () => {
    const { selectArtifactsForTurn } = requireQuota();
    const selection = selectArtifactsForTurn({ candidates: outputCandidates(5), limits: { maxOutputs: 2 } });
    assert.equal(selection.selected.length, 2, "传入的 limits.maxOutputs=2 必须生效");
  });
});

describe("C1 配额纯函数：点名保留位", () => {
  it("模型点名的表格即使 mtime 最旧也必须入选", () => {
    const { selectArtifactsForTurn } = requireQuota();
    const outputs = outputCandidates(45); // 45 > maxOutputs=40，纯按 mtime 倒序时最旧的 5 张会被截掉
    const named = ["de_table_01.csv", "de_table_02.csv", "de_table_03.csv"];
    const selection = selectArtifactsForTurn({ candidates: outputs, priorityNames: named });
    const names = new Set(selection.selected.map((entry) => basename(entry.path)));
    for (const name of named) {
      assert.ok(names.has(name), `${name} 在回复里被点名，配额截断时必须保住它（用户马上去找的那个文件）`);
    }
    assert.ok(selection.selected.length <= 40, `点名保留位不额外超发：仍是 ${selection.selected.length} 张`);
  });

  it("被点名但超出 maxPriority=12 的条目记 priority-dropped（与普通 quota 截断区分）", () => {
    const { selectArtifactsForTurn } = requireQuota();
    // named_01..named_12 较新，named_13 最旧；另有 40 张更新的表把 maxOutputs=40 吃满。
    const namedNew: Candidate[] = Array.from({ length: 12 }, (_, index) => ({
      path: `/workspace/named_${pad(index + 1)}.csv`,
      size: 100,
      mtimeMs: 2_000 + index,
    }));
    const namedOldest: Candidate = { path: "/workspace/named_13.csv", size: 100, mtimeMs: 1_000 };
    const unnamed: Candidate[] = Array.from({ length: 40 }, (_, index) => ({
      path: `/workspace/other_${pad(index + 1)}.csv`,
      size: 100,
      mtimeMs: 3_000 + index,
    }));
    const priorityNames = [...namedNew.map((entry) => basename(entry.path)), "named_13.csv"];

    const selection = selectArtifactsForTurn({
      candidates: [...namedNew, namedOldest, ...unnamed],
      priorityNames,
    });
    const dropped = selection.skipped.find((entry) => basename(entry.path) === "named_13.csv");
    assert.ok(dropped, "named_13.csv 既超出点名保留位、又最旧，必须进 skipped");
    assert.equal(
      dropped.reason,
      "priority-dropped",
      `被点名却因 maxPriority 落选的原因必须是 priority-dropped（日志要能区分），实际 ${String(dropped.reason)}`,
    );
    assert.equal(selection.selected.length, 40, "总量仍受 maxTotal=40 兜底");
  });
});

describe("C1 采集链路：兼容壳 + 未登记回传", () => {
  it("兼容壳 collectKernelTurnArtifacts 仍返回数组（既有测试断言 .length）", async () => {
    inventory = [{ path: "/workspace/compat_one.csv", size: BYTES.length, mtimeMs: 1 }];
    const result = (await kernelMod.collectKernelTurnArtifacts({
      userId: owner.userId,
      projectId: owner.projectId,
      conversationId: owner.conversationId,
      before: new Map(),
    })) as unknown;
    assert.equal(
      Array.isArray(result),
      true,
      `collectKernelTurnArtifacts 的返回值形状不得改变：tests/result-dock-files.test.ts:289/304 断言 .length。实际得到 ${JSON.stringify(result)?.slice(0, 120)}`,
    );
    assert.equal((result as unknown[]).length, 1, "一个可收产物 → 数组长度 1");
  });

  it("一轮 30 个产物（13 表含 .rds + 17 图）→ 30 个全部登记，一个都不丢", async () => {
    const tables: Candidate[] = Array.from({ length: 12 }, (_, index) => ({
      path: `/workspace/de_table_${pad(index + 1)}.csv`,
      size: BYTES.length,
      mtimeMs: 1_000 + index,
    }));
    const rds: Candidate = { path: "/workspace/dds_object.rds", size: BYTES.length, mtimeMs: 1_500 };
    const plots: Candidate[] = Array.from({ length: 17 }, (_, index) => ({
      path: `/workspace/plot_${pad(index + 1)}.png`,
      size: BYTES.length,
      mtimeMs: 2_000 + index,
    }));
    inventory = [...tables, rds, ...plots];

    const { detailed, downloaded } = await collectTurn();
    const names = detailed.artifacts.map((artifact) => artifact.name);

    for (const table of [...tables, rds]) {
      assert.ok(
        names.includes(basename(table.path)),
        `${basename(table.path)} 必须登记为结果文件（本次核心验收）；实收：${names.join(", ")}`,
      );
    }
    const plotCount = names.filter((name) => name.endsWith(".png")).length;
    assert.equal(plotCount, 17, `真实 run 的 17 张图必须全收（冻结值 maxPlots=24），实际 ${plotCount}`);
    assert.equal(names.length, 30, `30 个产物必须全部登记（冻结值 maxTotal=40），实际 ${names.length}`);
    assert.equal(
      detailed.unregistered.filter((entry) => entry.reason === "exists-not-registered").length,
      0,
      `这一档没有任何文件该被挡在结果区外，实际 unregistered=${JSON.stringify(detailed.unregistered)}`,
    );
    assert.equal(
      detailed.artifacts.find((artifact) => artifact.name === "dds_object.rds")?.mime,
      "application/octet-stream",
      ".rds 必须走 mimeFor 的新分支（否则预览/下载按二进制以外的口径处理）",
    );
    assertReasonVocabulary(detailed.unregistered);
    assert.equal(
      downloaded.length,
      detailed.artifacts.length,
      "下载与登记应当一一对应（被配额裁掉的条目连字节都不该取）",
    );
  });

  it("25MB 超限文件：不下载、其余照收、且以 too-large 进 unregistered（不是「未生成」）", async () => {
    const normal: Candidate = { path: "/workspace/de_calls.csv", size: BYTES.length, mtimeMs: 2 };
    const oversized: Candidate = { path: "/workspace/full_count_matrix.csv", size: 26 * 1024 * 1024, mtimeMs: 3 };
    inventory = [normal, oversized];

    const { detailed, downloaded } = await collectTurn();
    assert.deepEqual(detailed.artifacts.map((artifact) => artifact.name), ["de_calls.csv"]);
    assert.equal(downloaded.some((path) => path.endsWith("full_count_matrix.csv")), false, "超限文件连字节都不该下载");
    const unregistered = detailed.unregistered.find((entry) => entry.name === "full_count_matrix.csv");
    assert.ok(unregistered, "超限文件在盘上、已生成，必须出现在 unregistered 里（用于抑制「未生成」）");
    assert.equal(
      unregistered.reason,
      "too-large",
      `reason 词表冻结为 exists-not-registered | too-large | unsupported | download-failed | register-failed；` +
        `26MB 超限必须是 too-large，实际 ${String(unregistered.reason)}`,
    );
    assertReasonVocabulary(detailed.unregistered);
  });

  it("沙箱临时文件既不登记也不进 unregistered（不污染文案）", async () => {
    inventory = [
      { path: "/workspace/real_table.csv", size: BYTES.length, mtimeMs: 5 },
      { path: "/workspace/__pycache__/cached.csv", size: 32, mtimeMs: 6 },
      { path: "/workspace/.ipython/history.csv", size: 32, mtimeMs: 7 },
    ];
    const { detailed } = await collectTurn();
    assert.deepEqual(detailed.artifacts.map((artifact) => artifact.name), ["real_table.csv"]);
    const unregisteredNames = detailed.unregistered.map((entry) => entry.name);
    assert.equal(unregisteredNames.includes("cached.csv"), false, "__pycache__ 是沙箱垃圾，不该被当成结果");
    assert.equal(unregisteredNames.includes("history.csv"), false, "隐藏目录同理");
  });

  it("本轮暂存输入不算结果，也不进 unregistered", async () => {
    inventory = [
      { path: "/workspace/input_matrix.csv", size: BYTES.length, mtimeMs: 8 },
      { path: "/workspace/de_result.csv", size: BYTES.length, mtimeMs: 9 },
    ];
    const { detailed } = await collectTurn({ inputNames: ["input_matrix.csv"] });
    assert.deepEqual(detailed.artifacts.map((artifact) => artifact.name), ["de_result.csv"]);
    assert.equal(
      detailed.unregistered.some((entry) => entry.name === "input_matrix.csv"),
      false,
      "输入文件不是「已生成但没登记」的结果",
    );
  });
});

describe("C1 结果区文案：以「已登记 ∪ 已存在」为事实基准", () => {
  const SECTION = "【本轮结果文件（平台实际收集）】";
  const NOT_GENERATED = "（未生成）";
  const GENERATED_NOT_LISTED = "（已生成，本轮未纳入结果区）";

  it("unregistered 里点名的文件 → 标「已生成，本轮未纳入结果区」，绝不标「未生成」", () => {
    const section = kernelMod.formatKernelResultSection({
      reply: "差异表达完成，de_calls.csv 和 de_summary.csv 已生成。",
      artifacts: [{ name: "plot_01.png" }],
      unregisteredNames: ["de_calls.csv"],
    });
    assert.match(section, new RegExp(`- de_calls\\.csv${GENERATED_NOT_LISTED}`), "点名但没登记的文件要明确说明「已生成」");
    assert.equal(section.includes(`de_calls.csv${NOT_GENERATED}`), false, "磁盘上存在却被说成未生成 → 用户会重跑一遍同样的分析");
    assert.match(section, /- plot_01\.png$/m, "已登记的文件单独成行");
  });

  it("existingNames（更早轮已登记过）只压制「未生成」，不产生任何行", () => {
    const section = kernelMod.formatKernelResultSection({
      reply: "上一轮的 de_summary.csv 仍然可用。",
      artifacts: [],
      existingNames: ["de_summary.csv"],
    });
    assert.equal(section.includes("de_summary.csv"), false, "早前轮登记过的文件不该在正文里重复出现");
    assert.equal(section.includes(NOT_GENERATED), false, "也不该被标成未生成");
  });

  it("提到 + 确实不存在 + 非输入 → 仍然标「未生成」（既有断言不得改弱）", () => {
    const section = kernelMod.formatKernelResultSection({
      reply: "另外生成了 ghost_plot.png。",
      artifacts: [],
    });
    assert.match(section, /- ghost_plot\.png（未生成）/);
  });

  it("inputNames / knownInputNames 中的文件永不标未生成", () => {
    const section = kernelMod.formatKernelResultSection({
      reply: "读取了 input_matrix.csv 与 marker_genes.csv 后写出 de_result.csv。",
      artifacts: [{ name: "de_result.csv" }],
      inputNames: ["input_matrix.csv"],
      knownInputNames: ["marker_genes.csv"],
    });
    assert.equal(section.includes(`input_matrix.csv${NOT_GENERATED}`), false, "暂存输入不是结果");
    assert.equal(section.includes(`marker_genes.csv${NOT_GENERATED}`), false, "已知项目输入不是结果");
    assert.equal(section.includes(`de_result.csv${NOT_GENERATED}`), false, "已登记的结果不是未生成");
  });

  it("顺序：已登记 → 已生成未纳入 → 未生成", () => {
    const section = kernelMod.formatKernelResultSection({
      reply: "产出 a.png、b.csv、c.csv。",
      artifacts: [{ name: "a.png" }],
      unregisteredNames: ["b.csv"],
    });
    const lines = section.split("\n");
    assert.equal(lines[0], SECTION);
    assert.equal(lines[1], "- a.png");
    assert.equal(lines[2], `- b.csv${GENERATED_NOT_LISTED}`);
    assert.equal(lines[3], `- c.csv${NOT_GENERATED}`);
  });

  it("unregistered 行只对点名条目出行，且最多 12 条", () => {
    const unregisteredNames = Array.from({ length: 20 }, (_, index) => `extra_${pad(index + 1)}.csv`);
    const reply = `全部产物：${unregisteredNames.join("、")}。`;
    const section = kernelMod.formatKernelResultSection({ reply, artifacts: [], unregisteredNames });
    const emitted = (section.match(new RegExp(GENERATED_NOT_LISTED, "g")) || []).length;
    assert.ok(emitted > 0, "点名的未登记文件至少要出行");
    assert.ok(emitted <= 12, `「已生成未纳入结果区」最多 12 行（余量进日志），实际 ${emitted} 行——30 行清单会砸到用户脸上`);
    assert.equal(section.includes(NOT_GENERATED), false, "所有点名文件都在盘上，一个「未生成」都不该出现");
  });

  it("什么都没有时不追加空段（既有约定不变）", () => {
    assert.equal(kernelMod.formatKernelResultSection({ reply: "分析完成，没有产生文件。", artifacts: [] }), "");
    assert.equal(kernelMod.formatKernelResultSection({ reply: "你好。", artifacts: [], unregisteredNames: [] }), "");
  });
});

describe("C1 .rds 三处补齐", () => {
  it("点名识别正则认得出 dds_object.rds（旧正则会漏）", () => {
    assert.deepEqual(kernelMod.mentionedFileNames("已保存 dds_object.rds 和 de_calls.csv。"), [
      "dds_object.rds",
      "de_calls.csv",
    ]);
  });
});

/**
 * 红队自查（反向验证）：不新增语义，只把「没有人试过的那一面」跑一遍，
 * 确认极端输入下不炸、也不悄悄变成另一种行为。
 */
describe("C1 红队自查：极端输入的反向验证", () => {
  it("40 张表 + 0 张图 → 40 表 + 0 图，不抛错、不截成 0（已知取舍：minPlots 是声明式下界）", () => {
    const { selectArtifactsForTurn } = requireQuota();
    const candidates = outputCandidates(40);
    let selection: ReturnType<QuotaModule["selectArtifactsForTurn"]>;
    assert.doesNotThrow(() => {
      selection = selectArtifactsForTurn({ candidates });
    }, "全表无图不得抛错/崩");

    assert.equal(selection!.selected.length, 40, `40 张表必须全收，实际 ${selection!.selected.length}`);
    const plots = selection!.selected.filter((entry) => entry.path.endsWith(".png")).length;
    // 已知取舍：maxOutputs(=40) == maxTotal(=40)，表格先吃满名额，minPlots 在这一档不会生效。
    // 这条断言把「零图是设计取舍」写进测试，避免以后有人把它当缺陷重开。
    assert.equal(plots, 0, `冻结值下 40 张表可以零图（表格优先的显式取舍），实际 ${plots} 张图`);
    assert.equal(selection!.skipped.length, 0, "40 张表恰好等于上限，没有任何条目需要被丢弃");
  });

  it("20 个点名未登记文件 → 正文只出 12 行 + 一行「另有 8 个…」，不是 20 行", () => {
    const names = Array.from({ length: 20 }, (_, index) => `extra_${pad(index + 1)}.csv`);
    const section = kernelMod.formatKernelResultSection({
      reply: `全部产物：${names.join("、")}。`,
      artifacts: [],
      unregisteredNames: names,
    });
    const lines = section.split("\n");
    const detailLines = lines.filter((line) => line.endsWith("（已生成，本轮未纳入结果区）"));
    assert.equal(detailLines.length, 12, `明细行必须封顶 12 行，实际 ${detailLines.length} 行`);

    const overflow = lines.find((line) => /^另有\s*\d+\s*个/.test(line));
    assert.ok(overflow, `超出的 8 个不能凭空消失，必须有一行「另有 N 个…」交代总数；实际正文：\n${section}`);
    assert.match(overflow, /另有\s*8\s*个/, `溢出计数必须是 8（20-12），实际：${overflow}`);

    const emittedNames = names.filter((name) => section.includes(name));
    assert.equal(emittedNames.length, 12, `第 13~20 个文件名不得出现在正文，实际出现了 ${emittedNames.length} 个`);
    assert.equal(section.includes("（未生成）"), false, "全部都在盘上，一个「未生成」都不该出现");
    assert.equal(lines[0], "【本轮结果文件（平台实际收集）】", "标题仍在第一行");
  });
});
