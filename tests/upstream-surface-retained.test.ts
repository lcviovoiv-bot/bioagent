/**
 * 「biomni 上有的内容不能删」——上游能力面的保留契约。
 *
 * 清理死代码时最容易误伤的不是自己的代码，而是「没有 import 调用方、却是上游唯一载体」的账本：
 * 上游 224 条官方工具描述、22 个学科模块、HPC 工具目录、A1 内核、数据湖目录、Target Atlas 采集数据。
 * 它们不参与编译期依赖图，删掉不会让 `tsc` 报错，只会让能力悄悄消失。
 *
 * 因此本文件只断言三件事：
 *   1. 上游每一条官方工具仍然能被 `biomniTool()` 命中（路由不丢，不只是文件还在）；
 *   2. 上游快照与 HPC 目录仍在磁盘上且可解析（不是空壳）；
 *   3. 上游能力的运行时载体（A1 内核、数据湖目录、Atlas 采集包）仍随仓库发布。
 *
 * 不锁具体条数：上游 patrol 会增补工具，锁死条数会把「增长」判成失败。
 *
 * 2026-12-02 补提交说明：本文件与 docs/biomni-parity/integration-backlog-20261202.json
 * 此前只存在于某个工作区副本里（untracked），CI 上没有任何护栏，于是「零引用＝待接线」
 * 被当成「零引用＝死代码」反复重演。入库即为此。
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { OFFICIAL_BIOMNI_TOOLS } from "../src/lib/agent/biomni/official-source";
import { biomniTool } from "../src/lib/agent/biomni/registry";
import { HPC_TOOL_CATALOG, getHpcTool } from "../src/lib/hpc/tool-catalog";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const has = (rel: string) => existsSync(join(ROOT, rel));
const BACKLOG = "docs/biomni-parity/integration-backlog-20261202.json";

test("every upstream tool still resolves through the registry", () => {
  assert.ok(OFFICIAL_BIOMNI_TOOLS.length >= 224, `上游工具少于 224 条：${OFFICIAL_BIOMNI_TOOLS.length}`);
  const missing = OFFICIAL_BIOMNI_TOOLS.filter((t) => !biomniTool(t.name)).map((t) => `${t.module}.${t.name}`);
  assert.deepEqual(missing, [], `以下上游工具没有路由：${missing.slice(0, 10).join(", ")}`);
  const modules = new Set(OFFICIAL_BIOMNI_TOOLS.map((t) => t.module));
  assert.ok(modules.size >= 22, `上游学科模块少于 22 个：${modules.size}`);
});

test("the upstream snapshot itself still ships", () => {
  for (const rel of [
    "upstream/biomni/biomni/tool/genomics.py",
    "upstream/biomni/biomni/tool/protocols.py",
    "upstream/biomni/biomni/tool/tool_registry.py",
    "upstream/biomni/biomni/config.py",
    "upstream/biomni/biomni/agent/a1.py",
    "upstream/biomni/biomni/model/retriever.py",
  ]) {
    assert.ok(has(rel), `上游文件被删除：${rel}`);
  }
});

test("the HPC tool catalogue is still a live registry, not a stub", () => {
  assert.ok(HPC_TOOL_CATALOG.length >= 68, `HPC 工具目录少于 68 条：${HPC_TOOL_CATALOG.length}`);
  // 三个代表覆盖三条不同分支：新增 dev 工具、GPU 加速、结构预测。
  for (const id of ["gnina", "gromacs-gpu", "alphafold-v2"]) {
    assert.ok(getHpcTool(id), `HPC 工具查不到：${id}`);
  }
});

test("the integration backlog is still on disk", () => {
  // biomni 上已有、bioagent 尚未整合的 22 个文件。它们不参与编译期依赖图，
  // 删掉不会报错——所以在这里按清单逐个点名，缺一个就红。
  const backlog = JSON.parse(readFileSync(join(ROOT, BACKLOG), "utf8"));
  const files: string[] = backlog.groups.flatMap((g: { files: string[] }) => g.files);
  assert.equal(files.length, 22, `待整合清单条数变了：${files.length}`);
  assert.deepEqual(files.filter((rel) => !has(rel)), [], "待整合文件被删除");
});

test("every backlog group carries a reviewed status", () => {
  // 没有 status 的账本会退化成「一堆文件名」，读的人分不清「待接」「已决」「禁止接」，
  // 于是同一批前提被反复重新论证——这正是 2026-12-02 那次误判的成因。
  const backlog = JSON.parse(readFileSync(join(ROOT, BACKLOG), "utf8"));
  const legend = new Set(Object.keys(backlog.statusLegend ?? {}));
  assert.ok(legend.size >= 4, "statusLegend 缺失或过短");
  for (const group of backlog.groups as Array<{ id: string; status?: string }>) {
    assert.ok(group.status, `分组 ${group.id} 缺少 status`);
    assert.ok(legend.has(group.status as string), `分组 ${group.id} 的 status 未在 statusLegend 里定义：${group.status}`);
  }
  assert.ok(backlog.lastReviewed, "账本缺少 lastReviewed，无法判断是否过期");
});

test("the runtime carriers of upstream capabilities are still published", () => {
  const lake = JSON.parse(readFileSync(join(ROOT, "src/lib/agent/biomni/data-lake-catalog.json"), "utf8"));
  assert.ok(Array.isArray(lake) && lake.length > 0, "数据湖目录为空");

  assert.ok(has("services/biomni-worker/a1_kernel_server.py"), "A1 内核被删除");

  for (const rel of ["public/bioagent-apps/atlas/app-query-data.json", "public/bioagent-apps/mjff/index.html"]) {
    assert.ok(has(rel), `采集包被删除：${rel}`);
  }
  const atlasBytes = statSync(join(ROOT, "public/bioagent-apps/atlas/app-query-data.json")).size;
  assert.ok(atlasBytes > 1_000_000, `Atlas 采集数据疑似被裁剪：${atlasBytes} bytes`);
});
