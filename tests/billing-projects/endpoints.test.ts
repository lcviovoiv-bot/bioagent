/**
 * 项目 / 会话聚合端点的契约。
 *
 * 分两层断言：
 *  1. **行为**：状态派生、状态汇总、分页夹取、检索匹配、产物路径反解——这些是
 *     列表接口的判定核心，用纯函数测；
 *  2. **形状**：每个端点文件存在且导出了声明的 HTTP 方法。这一层防的不是逻辑
 *     bug，而是「路由文件写错名字 / 少一个 verbs」这类只在部署后才暴露的问题
 *     （Next 对 route.ts 的导出做静态校验，名字错了就是 404）。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import {
  SESSION_STATUSES,
  deriveSessionStatus,
  matchesSessionQuery,
  parseBooleanFlag,
  parsePagination,
  rollupSessionStatuses,
} from "../../src/app/api/agent/sessions/_lib/sessions";
import { conversationIdFromPath, isConversationArtifact } from "../../src/app/api/projects/_lib/paths";

const ENDPOINTS: Array<{ path: string; file: string; methods: string[] }> = [
  // 会话命名空间
  { path: "POST /api/conversations", file: "src/app/api/conversations/route.ts", methods: ["POST"] },
  { path: "POST /api/agent/sessions/create", file: "src/app/api/agent/sessions/create/route.ts", methods: ["POST"] },
  { path: "GET /api/agent/sessions/search", file: "src/app/api/agent/sessions/search/route.ts", methods: ["GET"] },
  { path: "GET /api/agent/user/sessions/status", file: "src/app/api/agent/user/sessions/status/route.ts", methods: ["GET"] },
  { path: "GET /api/agent/user/sessions/recent", file: "src/app/api/agent/user/sessions/recent/route.ts", methods: ["GET"] },
  { path: "GET /api/agent/projects/[id]/sessions", file: "src/app/api/agent/projects/[id]/sessions/route.ts", methods: ["GET"] },
  // 项目命名空间集合端点
  { path: "GET /api/projects/[id]/conversations", file: "src/app/api/projects/[id]/conversations/route.ts", methods: ["GET"] },
  { path: "GET /api/projects/[id]/results", file: "src/app/api/projects/[id]/results/route.ts", methods: ["GET"] },
  { path: "GET /api/projects/[id]/datasets", file: "src/app/api/projects/[id]/datasets/route.ts", methods: ["GET"] },
  // 会话生命周期
  { path: "POST /api/agent/[id]/archive", file: "src/app/api/agent/[id]/archive/route.ts", methods: ["POST"] },
  { path: "POST /api/agent/[id]/cancel", file: "src/app/api/agent/[id]/cancel/route.ts", methods: ["POST"] },
  { path: "POST /api/agent/[id]/force-cancel", file: "src/app/api/agent/[id]/force-cancel/route.ts", methods: ["POST"] },
  { path: "POST /api/agent/[id]/fork", file: "src/app/api/agent/[id]/fork/route.ts", methods: ["POST"] },
  { path: "GET /api/agent/[id]/forks", file: "src/app/api/agent/[id]/forks/route.ts", methods: ["GET"] },
  { path: "POST /api/agent/[id]/move", file: "src/app/api/agent/[id]/move/route.ts", methods: ["POST"] },
  { path: "POST /api/agent/[id]/ping", file: "src/app/api/agent/[id]/ping/route.ts", methods: ["POST"] },
  { path: "POST /api/agent/[id]/title", file: "src/app/api/agent/[id]/title/route.ts", methods: ["POST"] },
  { path: "POST /api/agent/[id]/visibility", file: "src/app/api/agent/[id]/visibility/route.ts", methods: ["POST"] },
  // 反馈 / NPS
  { path: "POST /api/feedback", file: "src/app/api/feedback/route.ts", methods: ["POST", "GET"] },
  { path: "POST /api/feedback/nps", file: "src/app/api/feedback/nps/route.ts", methods: ["POST", "GET"] },
];

test("every declared endpoint exists and exports its verbs", () => {
  const missing: string[] = [];
  const missingVerbs: string[] = [];

  for (const endpoint of ENDPOINTS) {
    if (!existsSync(endpoint.file)) {
      missing.push(endpoint.path);
      continue;
    }
    const text = readFileSync(endpoint.file, "utf8");
    for (const method of endpoint.methods) {
      const pattern = new RegExp(`export\\s+async\\s+function\\s+${method}\\b`);
      if (!pattern.test(text)) missingVerbs.push(`${endpoint.path} → ${method}`);
    }
  }

  assert.deepEqual(missing, [], "endpoint files are missing");
  assert.deepEqual(missingVerbs, [], "route modules must export the declared HTTP methods");
});

test("route modules must not export helpers (Next rejects unknown route exports at build)", () => {
  const offenders: string[] = [];
  for (const endpoint of ENDPOINTS) {
    const text = readFileSync(endpoint.file, "utf8");
    for (const match of text.matchAll(/^export\s+(?:const|function|async function|class|let|type)\s+([A-Za-z0-9_]+)/gm)) {
      const name = match[1];
      if (["GET", "POST", "PATCH", "PUT", "DELETE", "HEAD", "OPTIONS"].includes(name)) continue;
      offenders.push(`${endpoint.file}: export ${name}`);
    }
  }
  assert.deepEqual(offenders, [], "helpers belong in _lib/, not in route.ts");
});

test("status derivation collapses upstream's displayStatus onto our four signals", () => {
  // 归档压过一切：用户已把任务收起来，列表不该还显示 running。
  assert.equal(deriveSessionStatus({ archived: true, runStatuses: ["running"] }), "archived");
  assert.equal(deriveSessionStatus({ archived: false, runStatuses: ["running"] }), "running");
  assert.equal(deriveSessionStatus({ archived: false, runStatuses: ["queued"] }), "queued");
  assert.equal(deriveSessionStatus({ archived: false, runStatuses: ["approving"] }), "queued");
  assert.equal(deriveSessionStatus({ archived: false, runStatuses: ["paused"] }), "paused");
  assert.equal(deriveSessionStatus({ archived: false, runStatuses: ["failed"] }), "error");
  assert.equal(deriveSessionStatus({ archived: false, runStatuses: ["completed"] }), "done");
  assert.equal(deriveSessionStatus({ archived: false, runStatuses: [] }), "pending", "a shell with no run is not 'done'");
  // 运行优先于排队：同一个会话既有 running 又有 queued 的旧 run 时显示 running。
  assert.equal(deriveSessionStatus({ archived: false, runStatuses: ["queued", "running"] }), "running");
});

test("status rollup keeps 'awaiting first run' out of the active badge", () => {
  const rollup = rollupSessionStatuses(["running", "queued", "pending", "done", "archived"]);
  assert.equal(rollup.total, 5);
  assert.equal(rollup.running, 1);
  assert.equal(rollup.queued, 1);
  assert.equal(rollup.awaiting, 1);
  assert.equal(rollup.archived, 1);
  assert.equal(rollup.active, 2, "active = running + queued only");
  assert.deepEqual(Object.keys(rollup.byStatus).sort(), [...SESSION_STATUSES].sort());
});

test("pagination clamps instead of trusting the client", () => {
  assert.deepEqual(parsePagination(new URLSearchParams(""), { take: 20, max: 100 }), { take: 20, skip: 0 });
  assert.deepEqual(parsePagination(new URLSearchParams("take=500&skip=-3"), { take: 20, max: 100 }), { take: 100, skip: 0 });
  assert.deepEqual(parsePagination(new URLSearchParams("limit=5&offset=10"), { take: 20, max: 100 }), { take: 5, skip: 10 });
  assert.deepEqual(parsePagination(new URLSearchParams("take=abc"), { take: 20, max: 100 }), { take: 20, skip: 0 });
  assert.equal(parseBooleanFlag("1"), true);
  assert.equal(parseBooleanFlag("true"), true);
  assert.equal(parseBooleanFlag(null), false);
  assert.equal(parseBooleanFlag("0"), false);
});

test("search matches title/skill/preview, case-insensitively, and ignores a blank query", () => {
  const row = { title: "差异表达分析", skill: "bulk-rnaseq", preview: "帮我做 DESeq2" };
  assert.equal(matchesSessionQuery(row, "差异"), true);
  assert.equal(matchesSessionQuery(row, "deseq2"), true);
  assert.equal(matchesSessionQuery(row, "BULK"), true);
  assert.equal(matchesSessionQuery(row, "没有这个词"), false);
  assert.equal(matchesSessionQuery(row, "   "), true, "blank query means 'no filter', not 'no results'");
});

test("result paths resolve back to their conversation", () => {
  assert.equal(conversationIdFromPath("out/conv_123/report.html"), "conv_123");
  assert.equal(conversationIdFromPath("data/out/conv_123/tables/de.csv"), "conv_123");
  assert.equal(conversationIdFromPath("out/project_level/summary.csv"), "project_level");
  assert.equal(conversationIdFromPath("inputs/sample.fastq"), null);
  assert.equal(isConversationArtifact("data/out/conv_123/x.csv", "conv_123"), true);
  assert.equal(isConversationArtifact("data/out/conv_1234/x.csv", "conv_123"), false, "prefix match must not leak across ids");
});
