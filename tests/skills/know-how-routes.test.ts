/**
 * `/api/know-how/*` 端点契约测试。
 *
 * 为什么要注入 actor 而不是走真登录：认证是唯一会把这条只读路由拖进 Prisma 的
 * 依赖，读面的验收不该以起数据库为前置。`setActorResolver` 只替换「请求 → 身份」
 * 这一步，路由、状态机、落盘、判权全部走真实代码路径。
 *
 * 覆盖：读面 5 条 + 状态机 6 条 + fork + 导入 2 条 + apply-result-folder，
 * 以及「官方包只读」「别人的私有包看不见」「审核人才能发布」三条红线。
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setActorResolver } from "../../src/lib/skills/know-how-actor";
import * as allSkillsRoute from "../../src/app/api/know-how/all-skills/route";
import * as skillRoute from "../../src/app/api/know-how/skills/[id]/route";
import * as filesRoute from "../../src/app/api/know-how/skills/[id]/files/route";
import * as fileRoute from "../../src/app/api/know-how/skills/[id]/files/[...path]/route";
import * as entrypointRoute from "../../src/app/api/know-how/skills/[id]/entrypoint/route";
import * as statusRoute from "../../src/app/api/know-how/skills/[id]/status/route";
import * as requestPublication from "../../src/app/api/know-how/skills/[id]/request-publication/route";
import * as cancelPublication from "../../src/app/api/know-how/skills/[id]/cancel-publication-request/route";
import * as requestRepublication from "../../src/app/api/know-how/skills/[id]/request-republication/route";
import * as unpublishRoute from "../../src/app/api/know-how/skills/[id]/unpublish/route";
import * as makePrivateRoute from "../../src/app/api/know-how/skills/[id]/make-private/route";
import * as forkRoute from "../../src/app/api/know-how/skills/[id]/fork/route";
import * as importFolder from "../../src/app/api/know-how/imports/folder/route";
import * as importResultFolder from "../../src/app/api/know-how/imports/result-folder/route";
import * as applyResultFolderRoute from "../../src/app/api/know-how/skills/[id]/apply-result-folder/route";

const STORE = mkdtempSync(join(tmpdir(), "knowhow-store-"));

function as(userId: string | null): void {
  setActorResolver(async () => ({ userId }));
}

function params(id: string) {
  return { params: Promise.resolve({ id }) };
}

function req(path: string, init?: RequestInit): Request {
  return new Request(`http://localhost${path}`, init);
}

function post(path: string, body: unknown): Request {
  return req(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

before(() => {
  process.env.BIOMNI_KNOWHOW_STORE_DIR = STORE;
  process.env.BIOMNI_KNOWHOW_REVIEWER_IDS = "reviewer-1";
  delete process.env.BIOMNI_KNOWHOW_IMPORT_ROOT;
  as(null);
});

after(() => {
  setActorResolver(null);
  delete process.env.BIOMNI_KNOWHOW_STORE_DIR;
  delete process.env.BIOMNI_KNOWHOW_REVIEWER_IDS;
  rmSync(STORE, { recursive: true, force: true });
});

describe("know-how: GET /all-skills", () => {
  it("匿名可见 101 个已发布技能", async () => {
    as(null);
    const response = await allSkillsRoute.GET(req("/api/know-how/all-skills"));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.skills.length, 101);
    assert.equal(body.counts.total, 101);
    assert.equal(body.counts.published, 101);
    assert.equal(body.authenticated, false);
    assert.deepEqual(body.invalid, []);
    const sample = body.skills[0];
    for (const key of ["id", "entrypoint", "status", "files", "bytes", "language", "gates"]) {
      assert.ok(key in sample, `摘要缺字段 ${key}`);
    }
  });

  it("status 过滤与非法 status 的 400", async () => {
    as(null);
    const filtered = await allSkillsRoute.GET(
      req("/api/know-how/all-skills?status=pending_publication"),
    );
    assert.equal(filtered.status, 200);
    assert.equal((await filtered.json()).counts.pending, 0);

    const bad = await allSkillsRoute.GET(req("/api/know-how/all-skills?status=archived"));
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).reason, "invalid_status");
  });

  it("source=store 只回覆盖层（当前为空）", async () => {
    as(null);
    const response = await allSkillsRoute.GET(req("/api/know-how/all-skills?source=store"));
    const body = await response.json();
    assert.equal(body.counts.store, 0);
    assert.equal(body.skills.length, 0);
  });
});

describe("know-how: 读面（skills / files / entrypoint）", () => {
  it("GET /skills/[id] 给摘要 + 根目录树 + 契约", async () => {
    as(null);
    const response = await skillRoute.GET(req("/api/know-how/skills/survival-analysis-clinical"), params("survival-analysis-clinical"));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.skill.id, "survival-analysis-clinical");
    assert.equal(body.source, "official");
    assert.ok(body.contract);
    assert.ok(body.contract.gates.length >= 4);
    assert.equal(body.files.some((node: { name: string }) => node.name === "scripts"), true);
  });

  it("未知技能 404，路径穿越 400", async () => {
    as(null);
    const missing = await skillRoute.GET(req("/api/know-how/skills/nope"), params("nope"));
    assert.equal(missing.status, 404);

    const traversal = await fileRoute.GET(
      req("/api/know-how/skills/bulk-rnaseq-counts-to-de-deseq2/files/../../etc/passwd"),
      { params: Promise.resolve({ id: "bulk-rnaseq-counts-to-de-deseq2", path: ["..", "..", "etc", "passwd"] }) },
    );
    assert.equal(traversal.status, 400);
    assert.equal((await traversal.json()).reason, "invalid_path");
  });

  it("GET /files 读根与子目录", async () => {
    as(null);
    const root = await filesRoute.GET(
      req("/api/know-how/skills/bulk-rnaseq-counts-to-de-deseq2/files"),
      params("bulk-rnaseq-counts-to-de-deseq2"),
    );
    assert.equal(root.status, 200);
    const rootBody = await root.json();
    // 目录在前、文件在后：根目录只剩契约文件（`contract.json`）这一个文件。
    assert.deepEqual(rootBody.tree.map((n: { name: string }) => n.name), ["references", "scripts", "contract.json"]);
    assert.equal(rootBody.hasContract, true);

    const sub = await filesRoute.GET(
      req("/api/know-how/skills/bulk-rnaseq-counts-to-de-deseq2/files?path=scripts"),
      params("bulk-rnaseq-counts-to-de-deseq2"),
    );
    const subBody = await sub.json();
    assert.ok(subBody.files.length >= 8);
    assert.ok(subBody.files.every((f: { path: string }) => f.path.startsWith("scripts/")));

    const missingDir = await filesRoute.GET(
      req("/api/know-how/skills/bulk-rnaseq-counts-to-de-deseq2/files?path=nope"),
      params("bulk-rnaseq-counts-to-de-deseq2"),
    );
    assert.equal(missingDir.status, 404);
  });

  it("GET /files/[...path] 回正文；raw=1 回 text/plain；目录给出提示", async () => {
    as(null);
    const json = await fileRoute.GET(
      req("/api/know-how/skills/bulk-rnaseq-counts-to-de-deseq2/files/scripts/basic_workflow.R"),
      { params: Promise.resolve({ id: "bulk-rnaseq-counts-to-de-deseq2", path: ["scripts", "basic_workflow.R"] }) },
    );
    assert.equal(json.status, 200);
    const body = await json.json();
    assert.equal(body.path, "scripts/basic_workflow.R");
    assert.equal(body.language, "R");
    assert.ok(body.text.includes("DESeq2"));

    const raw = await fileRoute.GET(
      req("/api/know-how/skills/bulk-rnaseq-counts-to-de-deseq2/files/scripts/basic_workflow.R?raw=1"),
      { params: Promise.resolve({ id: "bulk-rnaseq-counts-to-de-deseq2", path: ["scripts", "basic_workflow.R"] }) },
    );
    assert.equal(raw.headers.get("content-type"), "text/plain; charset=utf-8");
    assert.ok((await raw.text()).includes("DESeq2"));

    const dir = await fileRoute.GET(
      req("/api/know-how/skills/bulk-rnaseq-counts-to-de-deseq2/files/scripts"),
      { params: Promise.resolve({ id: "bulk-rnaseq-counts-to-de-deseq2", path: ["scripts"] }) },
    );
    assert.equal(dir.status, 404);
    assert.equal((await dir.json()).reason, "is_directory");
  });

  it("GET /entrypoint 只给指针，include=text 才带正文", async () => {
    as(null);
    const pointer = await entrypointRoute.GET(
      req("/api/know-how/skills/scrnaseq-seurat-core-analysis/entrypoint"),
      params("scrnaseq-seurat-core-analysis"),
    );
    assert.equal(pointer.status, 200);
    const body = await pointer.json();
    assert.equal(body.entrypoint, "scripts/run_skill.py");
    assert.equal(body.language, "python");
    assert.equal(body.runnable, true);
    assert.equal(body.text, undefined);

    const withText = await entrypointRoute.GET(
      req("/api/know-how/skills/scrnaseq-seurat-core-analysis/entrypoint?include=text"),
      params("scrnaseq-seurat-core-analysis"),
    );
    assert.ok((await withText.json()).text.includes("契约执行器"));
  });
});

describe("know-how: 状态机与权限红线", () => {
  const SKILL_ID = "a09-route-test-skill";
  const FILES = {
    "SKILL.md": "# 测试技能\n",
    "scripts/run.R": 'cat("hi")\n',
  };

  it("未登录导入 → 401", async () => {
    as(null);
    const response = await importFolder.POST(post("/api/know-how/imports/folder", { id: SKILL_ID, files: FILES }));
    assert.equal(response.status, 401);
  });

  it("内联 files 导入 → 201 private，owner 是导入者", async () => {
    as("user-a");
    const response = await importFolder.POST(post("/api/know-how/imports/folder", { id: SKILL_ID, files: FILES }));
    assert.equal(response.status, 201);
    const body = await response.json();
    assert.equal(body.skill.id, SKILL_ID);
    assert.equal(body.skill.status, "private");
    assert.equal(body.imported, 2);
    assert.equal(body.skill.entrypoint, "SKILL.md");
  });

  it("导入时直接置 published 被拒（403），必须走申请", async () => {
    as("user-a");
    const response = await importFolder.POST(
      post("/api/know-how/imports/folder", { id: `${SKILL_ID}-pub`, files: FILES, status: "published" }),
    );
    assert.equal(response.status, 403);
    assert.equal((await response.json()).reason, "not_reviewer");
  });

  it("非法 id 与空载荷被拒（422 / 400）", async () => {
    as("user-a");
    const badId = await importFolder.POST(post("/api/know-how/imports/folder", { id: "../x", files: FILES }));
    assert.equal(badId.status, 422);
    const empty = await importFolder.POST(post("/api/know-how/imports/folder", { id: "x", files: {} }));
    assert.equal(empty.status, 400);
    assert.equal((await empty.json()).reason, "no_input");
  });

  it("目录导入在未配置白名单时拒绝读本地文件", async () => {
    as("user-a");
    const response = await importFolder.POST(post("/api/know-how/imports/folder", { folder: "C:/Windows" }));
    assert.equal(response.status, 400);
    assert.equal((await response.json()).reason, "root_not_allowed");
  });

  it("私有包：owner 能读，别人 403，匿名 401", async () => {
    as("user-a");
    const own = await skillRoute.GET(req(`/api/know-how/skills/${SKILL_ID}`), params(SKILL_ID));
    assert.equal(own.status, 200);

    as("user-b");
    const other = await skillRoute.GET(req(`/api/know-how/skills/${SKILL_ID}`), params(SKILL_ID));
    assert.equal(other.status, 403);

    as(null);
    const anon = await skillRoute.GET(req(`/api/know-how/skills/${SKILL_ID}`), params(SKILL_ID));
    assert.equal(anon.status, 401);
  });

  it("非 owner 改状态 403；官方包（owner 为空）不可写", async () => {
    as("user-b");
    const foreign = await requestPublication.POST(
      post(`/api/know-how/skills/${SKILL_ID}/request-publication`, {}),
      params(SKILL_ID),
    );
    assert.equal(foreign.status, 403);

    as("reviewer-1");
    const official = await requestPublication.POST(
      post("/api/know-how/skills/bulk-rnaseq-counts-to-de-deseq2/request-publication", {}),
      params("bulk-rnaseq-counts-to-de-deseq2"),
    );
    assert.equal(official.status, 403);
    assert.equal((await official.json()).reason, "not_owner");
  });

  it("申请 → 撤销 → 再申请 → 非审核人发布 403 → 审核人发布 200", async () => {
    as("user-a");
    const requested = await requestPublication.POST(post(`/api/know-how/skills/${SKILL_ID}/request-publication`, {}), params(SKILL_ID));
    assert.equal(requested.status, 200);
    assert.equal((await requested.json()).status, "pending_publication");

    const cancelled = await cancelPublication.POST(post(`/api/know-how/skills/${SKILL_ID}/cancel-publication-request`, {}), params(SKILL_ID));
    assert.equal(cancelled.status, 200);
    assert.equal((await cancelled.json()).status, "private");

    await requestPublication.POST(post(`/api/know-how/skills/${SKILL_ID}/request-publication`, {}), params(SKILL_ID));

    const notReviewer = await statusRoute.POST(post(`/api/know-how/skills/${SKILL_ID}/status`, { status: "published" }), params(SKILL_ID));
    assert.equal(notReviewer.status, 403);
    assert.equal((await notReviewer.json()).reason, "not_reviewer");

    as("reviewer-1");
    const approved = await statusRoute.POST(post(`/api/know-how/skills/${SKILL_ID}/status`, { status: "published" }), params(SKILL_ID));
    assert.equal(approved.status, 200);
    assert.equal((await approved.json()).status, "published");

    as(null);
    const visible = await skillRoute.GET(req(`/api/know-how/skills/${SKILL_ID}`), params(SKILL_ID));
    assert.equal(visible.status, 200);
  });

  it("已发布后再申请发布是 409（该走 republication）", async () => {
    as("user-a");
    const response = await requestPublication.POST(post(`/api/know-how/skills/${SKILL_ID}/request-publication`, {}), params(SKILL_ID));
    assert.equal(response.status, 409);
    const republish = await requestRepublication.POST(
      post(`/api/know-how/skills/${SKILL_ID}/request-republication`, {}),
      params(SKILL_ID),
    );
    assert.equal(republish.status, 200);
    assert.equal((await republish.json()).status, "pending_publication");
  });

  it("下架与转私有都能回到 private", async () => {
    as("reviewer-1");
    await statusRoute.POST(post(`/api/know-how/skills/${SKILL_ID}/status`, { status: "published" }), params(SKILL_ID));

    as("user-a");
    const unpublished = await unpublishRoute.POST(post(`/api/know-how/skills/${SKILL_ID}/unpublish`, {}), params(SKILL_ID));
    assert.equal(unpublished.status, 200);
    assert.equal((await unpublished.json()).status, "private");

    const again = await makePrivateRoute.POST(post(`/api/know-how/skills/${SKILL_ID}/make-private`, {}), params(SKILL_ID));
    assert.equal(again.status, 200);
    assert.equal((await again.json()).changed, false);
  });

  it("status POST 的非法值 400", async () => {
    as("user-a");
    const response = await statusRoute.POST(post(`/api/know-how/skills/${SKILL_ID}/status`, { status: "archived" }), params(SKILL_ID));
    assert.equal(response.status, 400);
  });

  it("fork 落 private 副本，id 冲突自动递增", async () => {
    as("user-a");
    const first = await forkRoute.POST(post(`/api/know-how/skills/${SKILL_ID}/fork`, {}), params(SKILL_ID));
    assert.equal(first.status, 201);
    const body = await first.json();
    assert.equal(body.skill.status, "private");
    assert.equal(body.forkedFrom, SKILL_ID);
    assert.equal(body.skill.owner, "user-a");

    const second = await forkRoute.POST(post(`/api/know-how/skills/${SKILL_ID}/fork`, {}), params(SKILL_ID));
    const secondBody = await second.json();
    assert.notEqual(secondBody.skill.id, body.skill.id);
  });

  it("fork 官方包也落到调用者名下（只读真值不被改）", async () => {
    as("user-b");
    const response = await forkRoute.POST(
      post("/api/know-how/skills/survival-analysis-clinical/fork", {}),
      params("survival-analysis-clinical"),
    );
    assert.equal(response.status, 201);
    const body = await response.json();
    assert.equal(body.skill.owner, "user-b");
    assert.equal(body.skill.status, "private");

    as(null);
    const original = await skillRoute.GET(
      req("/api/know-how/skills/survival-analysis-clinical"),
      params("survival-analysis-clinical"),
    );
    assert.equal((await original.json()).source, "official");
  });
});

describe("know-how: 导入与应用结果文件夹", () => {
  it("apply-result-folder：交付齐全 + 指标达标 → 200 ok", async () => {
    as(null);
    const response = await applyResultFolderRoute.POST(
      post("/api/know-how/skills/survival-analysis-clinical/apply-result-folder", {
        paths: ["survival_summary.csv", "cox_coefficients.csv", "km_overall.png", "ph_assumption_test.csv"],
        metrics: {
          n_patients: 80,
          min_events_per_group: 15,
          ph_test_p_min: 0.33,
          median_followup_months: 18,
          censoring_reported: 1,
        },
      }),
      params("survival-analysis-clinical"),
    );
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.ok, true);
    assert.deepEqual(body.missing, []);
    assert.deepEqual(body.blockedBy, []);
    assert.equal(body.source, "inline");
  });

  it("apply-result-folder：缺交付物 + 指标不达标 → 422 且列出阻断项", async () => {
    as(null);
    const response = await applyResultFolderRoute.POST(
      post("/api/know-how/skills/survival-analysis-clinical/apply-result-folder", {
        paths: ["survival_summary.csv"],
        metrics: { n_patients: 12, min_events_per_group: 3, ph_test_p_min: 0.01, median_followup_months: 2, censoring_reported: 0 },
      }),
      params("survival-analysis-clinical"),
    );
    assert.equal(response.status, 422);
    const body = await response.json();
    assert.equal(body.ok, false);
    assert.ok(body.missing.length >= 2);
    assert.ok(body.blockedBy.includes("ph_assumption"));
    assert.ok(body.blockedBy.includes("events_per_group"));
  });

  it("apply-result-folder：路径穿越的 path 被丢弃而不是读取", async () => {
    as(null);
    const response = await applyResultFolderRoute.POST(
      post("/api/know-how/skills/survival-analysis-clinical/apply-result-folder", {
        paths: ["../../etc/passwd", "survival_summary.csv"],
      }),
      params("survival-analysis-clinical"),
    );
    const body = await response.json();
    assert.deepEqual(body.present, ["survival_summary.csv"]);
  });

  it("apply-result-folder：空载荷 400", async () => {
    as(null);
    const response = await applyResultFolderRoute.POST(
      post("/api/know-how/skills/survival-analysis-clinical/apply-result-folder", {}),
      params("survival-analysis-clinical"),
    );
    assert.equal(response.status, 400);
    assert.equal((await response.json()).reason, "no_input");
  });

  it("imports/result-folder 只回清单时 201，带 skillId 时 200 + report", async () => {
    as(null);
    const manifest = await importResultFolder.POST(
      post("/api/know-how/imports/result-folder", { paths: ["a/b.csv", "c.png"] }),
    );
    assert.equal(manifest.status, 201);
    const manifestBody = await manifest.json();
    assert.deepEqual(manifestBody.manifest.paths, ["a/b.csv", "c.png"]);

    const withSkill = await importResultFolder.POST(
      post("/api/know-how/imports/result-folder", {
        paths: ["survival_summary.csv", "cox_coefficients.csv", "km_overall.png", "ph_assumption_test.csv"],
        skillId: "survival-analysis-clinical",
        metrics: { n_patients: 60, min_events_per_group: 12, ph_test_p_min: 0.5, median_followup_months: 12, censoring_reported: 1 },
      }),
    );
    assert.equal(withSkill.status, 200);
    assert.equal((await withSkill.json()).report.ok, true);
  });

  it("folder 形态在配置了白名单后可用", async () => {
    const root = mkdtempSync(join(tmpdir(), "knowhow-import-"));
    mkdirSync(join(root, "results"), { recursive: true });
    writeFileSync(join(root, "results", "x.csv"), "a,b\n1,2\n", "utf-8");
    process.env.BIOMNI_KNOWHOW_IMPORT_ROOT = root;
    try {
      as(null);
      const response = await importResultFolder.POST(
        post("/api/know-how/imports/result-folder", { folder: join(root, "results") }),
      );
      assert.equal(response.status, 201);
      const body = await response.json();
      assert.deepEqual(body.manifest.paths, ["x.csv"]);
      assert.equal(body.manifest.source, "folder");

      const outside = await importResultFolder.POST(
        post("/api/know-how/imports/result-folder", { folder: tmpdir() }),
      );
      assert.equal(outside.status, 400);
      assert.equal((await outside.json()).reason, "root_not_allowed");
    } finally {
      delete process.env.BIOMNI_KNOWHOW_IMPORT_ROOT;
      rmSync(root, { recursive: true, force: true });
    }
  });
});
