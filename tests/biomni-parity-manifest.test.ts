import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

/**
 * Validates docs/biomni-parity/MANIFEST-20261105.json — the L1-L5 acceptance
 * source. The contract: one row per capture, per control, per API route, per
 * SSE frame, per matrix row and per kernel behaviour, with no duplicate ids and
 * no row that points at a file this checkout does not ship.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const MANIFEST = join(ROOT, "docs", "biomni-parity", "MANIFEST-20261105.json");
const INDEX = join(ROOT, "_ui_capture", "pages", "index.json");
const MATRIX = join(ROOT, "docs", "biomni-parity", "matrix.csv");

/**
 * 产品裁决退役的路由：计划层（AnalysisPlan 及 plan/confirm/lock）已彻底清除，
 * 快照里这 5 条仍被记录为历史证据。新增条目必须有同样的明确出处。
 */
const RETIRED_ROUTES = new Set([
  "src/app/api/plans/route.ts",
  "src/app/api/plans/[id]/route.ts",
  "src/app/api/plans/[id]/confirm/route.ts",
  "src/app/api/plans/[id]/lock/route.ts",
  "src/app/api/plans/[id]/attach-conversation/route.ts",
]);

/**
 * 页面路由扁平化：`src/app/workbench/<x>` 已搬到 `src/app/<x>`（工作台外壳仍在
 * `src/app/workbench`）。快照记的是搬家前的路径，这里给一条前缀映射；映射目标
 * 必须真实存在 —— 页面被删掉照样炸，映射不是免责。
 */
const ROUTE_MOVES: [string, string][] = [
  ["src/app/workbench/settings/", "src/app/settings/"],
  ["src/app/workbench/files/", "src/app/files/"],
  ["src/app/workbench/pipelines/", "src/app/pipelines/"],
  ["src/app/workbench/new/", "src/app/new/"],
  ["src/app/workbench/skills/", "src/app/skills/"],
];

/**
 * 计划层（AnalysisPlan / `src/lib/plan/`）已按产品裁决彻底清除，快照里仍留有
 * 历史引用。与 RETIRED_ROUTES 同口径：只登记已裁决退役的，其余缺失继续报错。
 */
const RETIRED_FILES = new Set(["src/lib/plan/platform-revision.ts"]);

/** 快照里的路径按「搬家前 → 搬家后」解析；任何一个候选存在即算命中。 */
function resolvesInThisCheckout(file: string): boolean {
  if (existsSync(join(ROOT, file))) return true;
  for (const [from, to] of ROUTE_MOVES) {
    if (file.startsWith(from) && existsSync(join(ROOT, to + file.slice(from.length)))) return true;
  }
  return false;
}

const STATUSES = ["full", "partial", "missing", "fail-closed"];const DOMAINS = ["ui.page", "ui.control", "ui.state", "api.route", "api.sse", "tool.matrix", "tool.audit", "tool.offline", "kernel.a1", "kernel.r"];

type Row = {
  id: string;
  domain: string;
  reference: string;
  bioagentFile: string;
  status: string;
  test: string;
  notes: string;
  gate?: string;
  state?: string;
};
const manifest = JSON.parse(readFileSync(MANIFEST, "utf8")) as {
  schema: string;
  generatedFor: string;
  sources: Record<string, string>;
  summary: { total: number; byStatus: Record<string, number>; byDomain: Record<string, number> };
  rows: Row[];
};
const rows = manifest.rows;

function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); out.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell); out.push(row); }
  return out;
}

const index = JSON.parse(readFileSync(INDEX, "utf8")) as { pages: { slug: string }[] };
const matrixRows = parseCsv(readFileSync(MATRIX, "utf8").replace(/^\uFEFF/, ""));
const header = matrixRows[0];
const toolCol = header.indexOf("tool");
const matrixTools = matrixRows.slice(1).filter((r) => r.length > 3 && r[toolCol]).map((r) => r[toolCol]);

describe("Biomni parity manifest", () => {
  it("is internally consistent with its own summary", () => {
    assert.equal(manifest.schema, "bioagent.biomni-parity-manifest/v1");
    assert.equal(manifest.generatedFor, "2026-11-05");
    assert.equal(manifest.summary.total, rows.length);
    const byStatus: Record<string, number> = {};
    const byDomain: Record<string, number> = {};
    for (const r of rows) {
      byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
      byDomain[r.domain] = (byDomain[r.domain] ?? 0) + 1;
    }
    assert.deepEqual({ ...byStatus }, { ...manifest.summary.byStatus });
    assert.deepEqual({ ...byDomain }, { ...manifest.summary.byDomain });
  });

  it("has unique ids and complete, well-formed rows", () => {
    const ids = new Set<string>();
    for (const r of rows) {
      assert.ok(r.id && typeof r.id === "string", "row without id");
      assert.ok(!ids.has(r.id), "duplicate id: " + r.id);
      ids.add(r.id);
      assert.ok(DOMAINS.includes(r.domain), "unknown domain " + r.domain + " in " + r.id);
      assert.ok(STATUSES.includes(r.status), "unknown status " + r.status + " in " + r.id);
      for (const field of ["reference", "bioagentFile", "test", "notes"] as const) {
        assert.equal(typeof r[field], "string", r.id + " has non-string " + field);
      }
      assert.ok(r.notes.length > 0, r.id + " has empty notes");
    }
  });

  it("lists every captured page exactly once", () => {
    const pageRows = rows.filter((r) => r.domain === "ui.page");
    assert.equal(pageRows.length, index.pages.length, "page row count must equal index.json pages");
    const slugs = pageRows.map((r) => r.id.replace(/^ui\.page\./, ""));
    assert.equal(new Set(slugs).size, slugs.length, "duplicate page id");
    for (const page of index.pages) {
      assert.equal(
        pageRows.filter((r) => r.id === "ui.page." + page.slug).length,
        1,
        "capture slug missing or duplicated: " + page.slug,
      );
    }
  });

  it("lists every matrix row exactly once, split into tools and audit findings", () => {
    const toolRows = rows.filter((r) => r.domain === "tool.matrix");
    const auditRows = rows.filter((r) => r.domain === "tool.audit");
    assert.equal(toolRows.length + auditRows.length, matrixTools.length, "264 source rows must all appear");
    assert.equal(toolRows.length, 224, "224 identifier tools");
    assert.equal(auditRows.length, 40, "40 rea-20261103 audit findings");

    const expectedTools = matrixTools.filter((t) => /^[A-Za-z][A-Za-z0-9_]*$/.test(t));
    assert.equal(expectedTools.length, 224);
    const ids = new Set(toolRows.map((r) => r.id));
    for (const tool of expectedTools) {
      assert.ok(ids.has("tool.matrix." + tool), "matrix tool missing: " + tool);
    }
    const auditNotes = auditRows.map((r) => r.notes);
    for (const statement of matrixTools.filter((t) => !/^[A-Za-z][A-Za-z0-9_]*$/.test(t))) {
      assert.equal(
        auditNotes.filter((n) => n.startsWith(statement)).length,
        1,
        "audit finding missing or duplicated: " + statement,
      );
    }
  });

  it("covers every API route and every chat SSE frame", () => {
    const routeFiles = new Set(rows.filter((r) => r.domain === "api.route").map((r) => r.reference));
    // 这份 11-05 快照是历史证据，不随产品改动重写；计划层（AnalysisPlan / plan /
    // confirm / lock）已按产品裁决彻底退役，快照里那 5 条仍然在册。退役路由必须显式
    // 列出，其余任何缺失继续报错——不能让「退役」变成「守卫失效」。
    for (const file of routeFiles) {
      if (RETIRED_ROUTES.has(file)) continue;
      assert.ok(existsSync(join(ROOT, file)), "route file missing: " + file);
    }
    // 退役目录不能偷偷回来：回来就必须同步快照与产品语义，否则这里先炸。
    for (const file of RETIRED_ROUTES) {
      assert.equal(existsSync(join(ROOT, file)), false, "retired route is back: " + file);
    }
    for (const file of RETIRED_FILES) {
      assert.equal(existsSync(join(ROOT, file)), false, "retired file is back: " + file);
    }
    const sse = rows.filter((r) => r.domain === "api.sse");
    assert.ok(sse.length >= 10, "expected the chat and agent-job SSE frames");
    for (const name of ["stage", "thinking", "reply", "cards", "done", "error"]) {
      assert.ok(sse.some((r) => r.id.endsWith("." + name)), "missing SSE frame: " + name);
    }
  });

  it("carries the gated tools, offline mirrors, R flags and UI default states", () => {
    const gated = rows.filter((r) => r.gate === "missing_dependency");
    assert.equal(gated.length, 9, "the nine missing_dependency tools must be present");
    // Status comes from matrix coverage (the product may have its own partial
    // mirror); the gate is what makes the upstream function unreachable.
    for (const r of gated) assert.match(r.notes, /gate=missing_dependency/, r.id + " must record its gate");

    const offline = rows.filter((r) => r.domain === "tool.offline");
    assert.equal(offline.length, 52);
    for (const r of offline) assert.equal(r.status, "full");

    const rFlags = rows.filter((r) => r.domain === "kernel.r").map((r) => r.id);
    for (const key of ["marker", "rscript-env", "tianhe-job-submit", "persistent-r-session"]) {
      assert.ok(rFlags.includes("kernel.r." + key), "missing R flag: " + key);
    }

    const states = rows.filter((r) => r.domain === "ui.state").map((r) => r.id);
    assert.ok(states.includes("ui.state.default-single-column"));
    assert.ok(states.includes("ui.state.plan-card-expand"));

    const kernel = rows.filter((r) => r.domain === "kernel.a1").map((r) => r.id);
    for (const key of ["protocol-tags", "loop-generate-execute", "capability-boundary", "tool-catalog"]) {
      assert.ok(kernel.includes("kernel.a1." + key), "missing kernel behaviour: " + key);
    }
  });

  it("points only at files that exist in this checkout", () => {
    const missing: string[] = [];
    for (const r of rows) {
      for (const ref of [r.reference, r.bioagentFile, r.test]) {
        if (!ref) continue;
        // matrix rows pack several paths with prose ("a.ts (NATIVE_IMPL.x) + b.ts")
        const paths = ref.match(/[A-Za-z0-9_\-./\[\]]+\.(tsx|ts|json|md|py|csv|css|mjs)/g) ?? [];
        for (const file of paths) {
          // matrix cells mix repo paths with runner-relative names; only repo-rooted paths are checkable
          if (!/^(src|services|docs|tests|prisma|control|config|scripts|deploy|public|data|upstream)\//.test(file)) continue;
          // 计划层退役的 5 条路由仍留在快照里（历史证据），不算「指向不存在的文件」。
          // 它们是否真的消失，由上一条用例的反向断言守着。
          if (RETIRED_ROUTES.has(file)) continue;
          // 计划层退役文件同上：真消失由反向断言（不存在 check）守着。
          if (RETIRED_FILES.has(file)) continue;
          if (!resolvesInThisCheckout(file)) missing.push(r.id + " -> " + file);
        }
      }
    }
    assert.deepEqual(missing, [], "manifest references files that do not exist");
  });
});
