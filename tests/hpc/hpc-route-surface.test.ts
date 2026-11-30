/**
 * The HTTP surface itself: 15 `/hpc-*` endpoints + `/queue` + `/pipelines/catalog`
 * + `/capabilities`.
 *
 * The handler tests exercise behaviour; this one proves the *routes* exist, are wired
 * to those handlers, and expose the verb upstream uses — because a handler that no
 * route file imports is dead code that passes every behavioural test.
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

type Endpoint = {
  /** Path under `src/app/api`. */
  file: string;
  method: "GET" | "POST" | "DELETE";
  /** Handler the route must import and call. */
  handler: string;
  note: string;
};

/** INV-05 §1.3 — the 15 HPC surfaces, verbatim. */
const HPC_ENDPOINTS: Endpoint[] = [
  { file: "agent/[id]/hpc-jobs/route.ts", method: "GET", handler: "listHpcJobs", note: "作业列表，裸数组" },
  {
    file: "agent/[id]/hpc-jobs/[jobId]/cancel/route.ts",
    method: "POST",
    handler: "cancelHpcJob",
    note: "运行中作业取消",
  },
  {
    file: "agent/[id]/hpc-jobs/[jobId]/logs/route.ts",
    method: "GET",
    handler: "hpcJobLogs",
    note: "作业日志 + 产物",
  },
  { file: "agent/[id]/hpc-limits/route.ts", method: "GET", handler: "hpcLimits", note: "配额 + 两个账号开关" },
  {
    file: "agent/[id]/hpc-pipelines/route.ts",
    method: "GET",
    handler: "listHpcPipelines",
    note: "流水线列表",
  },
  {
    file: "agent/[id]/hpc-pipelines/[pid]/cancel/route.ts",
    method: "POST",
    handler: "cancelHpcPipeline",
    note: "流水线取消",
  },
  {
    file: "agent/[id]/hpc-pipelines/[pid]/resume/route.ts",
    method: "POST",
    handler: "resumeHpcPipeline",
    note: "流水线续跑（-resume）",
  },
  { file: "agent/[id]/hpc-pipelines/[pid]/info/route.ts", method: "GET", handler: "hpcPipelineInfo", note: "运行信息" },
  { file: "agent/[id]/hpc-pipelines/[pid]/dag/route.ts", method: "GET", handler: "hpcPipelineDag", note: "DAG + 节点状态" },
  { file: "agent/[id]/hpc-pipelines/[pid]/logs/route.ts", method: "GET", handler: "hpcPipelineLogs", note: "运行日志" },
  {
    file: "agent/[id]/hpc-pipelines/[pid]/reports/route.ts",
    method: "GET",
    handler: "hpcPipelineReports",
    note: "报告清单",
  },
  {
    file: "agent/[id]/hpc-pipelines/[pid]/tasks/route.ts",
    method: "GET",
    handler: "hpcPipelineTasks",
    note: "任务列表（?process=）",
  },
  {
    file: "agent/[id]/hpc-pipelines/[pid]/tasks/[taskId]/log/route.ts",
    method: "GET",
    handler: "hpcPipelineTaskLog",
    note: "单任务日志",
  },
  {
    file: "agent/[id]/hpc-pipelines/[pid]/lineage/output/route.ts",
    method: "GET",
    handler: "hpcPipelineLineageOutput",
    note: "单产物溯源（?path=）",
  },
  {
    file: "agent/[id]/hpc-pipelines/[pid]/lineage/outputs/route.ts",
    method: "GET",
    handler: "hpcPipelineLineageOutputs",
    note: "产物清单（?process=）",
  },
];

/** INV-05 §1.5 + §1.2 + §4.6 — the three non-`/hpc-*` surfaces. */
const OTHER_ENDPOINTS: Endpoint[] = [
  { file: "queue/status/route.ts", method: "GET", handler: "", note: "队列状态（既有）" },
  { file: "queue/[sessionId]/route.ts", method: "DELETE", handler: "cancelQueuedSession", note: "排队取消" },
  { file: "pipelines/catalog/route.ts", method: "GET", handler: "pipelineCatalog", note: "nf-core 目录" },
  { file: "capabilities/route.ts", method: "GET", handler: "probeCapabilities", note: "运行时能力" },
];

function source(relative: string): string {
  const absolute = `${ROOT}src/app/api/${relative}`;
  assert.ok(existsSync(absolute), `路由文件不存在：src/app/api/${relative}`);
  return readFileSync(absolute, "utf8");
}

describe("route surface: 15 HPC endpoints", () => {
  it("declares exactly 15 /hpc-* endpoints", () => {
    assert.equal(HPC_ENDPOINTS.length, 15);
    const unique = new Set(HPC_ENDPOINTS.map((endpoint) => `${endpoint.method} ${endpoint.file}`));
    assert.equal(unique.size, 15);
  });

  for (const endpoint of HPC_ENDPOINTS) {
    it(`${endpoint.method} ${endpoint.file} (${endpoint.note})`, () => {
      const text = source(endpoint.file);
      assert.match(
        text,
        new RegExp(`export\\s+async\\s+function\\s+${endpoint.method}\\b`),
        `${endpoint.file} 没有导出 ${endpoint.method}`,
      );
      assert.match(text, new RegExp(`\\b${endpoint.handler}\\b`), `${endpoint.file} 没有接到 ${endpoint.handler}`);
      assert.match(text, /requireLinkedUser/, "每个路由都必须先解析登录用户");
    });
  }

  it("keeps the two cancel verbs on different resources", () => {
    // Cancelling a *queued* session is DELETE on the queue; cancelling a *running*
    // job is POST on the job. A route that exported both verbs would erase the split.
    const queueCancel = source("queue/[sessionId]/route.ts");
    assert.match(queueCancel, /export\s+async\s+function\s+DELETE/);
    assert.doesNotMatch(queueCancel, /export\s+async\s+function\s+(GET|POST|PUT|PATCH)\b/);

    const jobCancel = source("agent/[id]/hpc-jobs/[jobId]/cancel/route.ts");
    assert.match(jobCancel, /export\s+async\s+function\s+POST/);
    assert.doesNotMatch(jobCancel, /export\s+async\s+function\s+(GET|DELETE)\b/);

    const pipelineCancel = source("agent/[id]/hpc-pipelines/[pid]/cancel/route.ts");
    assert.match(pipelineCancel, /export\s+async\s+function\s+POST/);
    assert.doesNotMatch(pipelineCancel, /export\s+async\s+function\s+DELETE\b/);
  });

  it("keeps the read-only HPC surfaces read-only", () => {
    for (const relative of [
      "agent/[id]/hpc-jobs/route.ts",
      "agent/[id]/hpc-limits/route.ts",
      "agent/[id]/hpc-pipelines/route.ts",
      "agent/[id]/hpc-pipelines/[pid]/dag/route.ts",
      "agent/[id]/hpc-pipelines/[pid]/info/route.ts",
      "agent/[id]/hpc-pipelines/[pid]/logs/route.ts",
      "agent/[id]/hpc-pipelines/[pid]/reports/route.ts",
      "agent/[id]/hpc-pipelines/[pid]/tasks/route.ts",
      "agent/[id]/hpc-pipelines/[pid]/lineage/output/route.ts",
      "agent/[id]/hpc-pipelines/[pid]/lineage/outputs/route.ts",
    ]) {
      const text = source(relative);
      assert.doesNotMatch(
        text,
        /export\s+async\s+function\s+(POST|PUT|PATCH|DELETE)\b/,
        `${relative} 不应有写方法`,
      );
    }
  });

  it("does not expose a path-style pipeline task list (upstream 404s it)", () => {
    // Only `/tasks/{taskId}/log` is pathful; `/tasks/{taskId}` must not exist.
    assert.equal(existsSync(`${ROOT}src/app/api/agent/[id]/hpc-pipelines/[pid]/tasks/[taskId]/route.ts`), false);
  });
});

describe("route surface: queue / catalog / capabilities", () => {
  for (const endpoint of OTHER_ENDPOINTS) {
    it(`${endpoint.method} ${endpoint.file} (${endpoint.note})`, () => {
      const text = source(endpoint.file);
      assert.match(text, new RegExp(`export\\s+async\\s+function\\s+${endpoint.method}\\b`));
      if (endpoint.handler) assert.match(text, new RegExp(`\\b${endpoint.handler}\\b`));
    });
  }

  it("the capability endpoint is not a constant", () => {
    const text = source("capabilities/route.ts");
    // A hard-coded `false` is the regression this endpoint exists to remove.
    assert.doesNotMatch(text, /available:\s*false\b/);
    assert.match(text, /probeCapabilities/);
  });

  it("the queue status endpoint still answers GET", () => {
    const text = source("queue/status/route.ts");
    assert.match(text, /export\s+async\s+function\s+GET/);
  });
});
