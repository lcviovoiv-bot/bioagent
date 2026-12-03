import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";

import type { PrismaClient } from "@prisma/client";
import type { GET as SearchGet } from "../src/app/api/files/search/route";

/**
 * 文件搜索（对齐上游 `GET /v2/agent/files/uploads/search`）。
 *
 * 钉住的是：
 *   - 只搜文件名与相对路径，大小写不敏感，空查询回 200 空数组；
 *   - 片段取自项目相对路径（不含归属人 id）；
 *   - 逐条过 `resolveProjectFileAccess`：跨用户搜不到，共享项目成员搜得到；
 *   - 运行态 `execution_trace*.ipynb` 不出现；
 *   - 显式 projectId 不可读 → 404（不泄露存在性）；limit 生效。
 */
const tmpBase = process.env.BIOMNI_TEST_TMP || (existsSync("E:/tmp") ? "E:/tmp" : tmpdir());
const testDirectory = mkdtempSync(join(tmpBase, "biomni-files-search-"));
const dbFile = join(testDirectory, "files-search.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOMNI_CONTROL_PROXY = "0";

const suffix = randomUUID().slice(0, 8);
const OWNER = `u-sec-owner-${suffix}`;
const MEMBER = `u-sec-member-${suffix}`;
const OUTSIDER = `u-sec-outsider-${suffix}`;
const OTHER = `u-sec-other-${suffix}`;
const PROJECT = `p-sec-${suffix}`;
const OTHER_PROJECT = `p-sec-other-${suffix}`;

let prisma: PrismaClient;
let searchGet: typeof SearchGet;
let ownerToken = "";
let memberToken = "";
let outsiderToken = "";

type Item = {
  fileId: string;
  name: string;
  path: string;
  projectId: string;
  projectName: string;
  size: number;
  mime: string;
  updatedAt: string;
  snippet: string;
};
type Body = { results: Item[]; truncated: boolean };

function fileRow(input: {
  id: string;
  projectId?: string;
  relPath: string;
  name?: string;
  kind?: string;
  createdAt?: Date;
}) {
  return prisma.projectFile.create({
    data: {
      id: input.id,
      projectId: input.projectId ?? PROJECT,
      kind: input.kind ?? "data",
      name: input.name ?? input.relPath.split("/").pop() ?? "f",
      relPath: input.relPath,
      mime: "text/plain",
      size: BigInt(7),
      sourceRef: "",
      uploadMethod: "direct",
      byteFidelity: "exact",
      ...(input.createdAt ? { createdAt: input.createdAt } : {}),
    },
  });
}

function auth(token: string) {
  return { authorization: "Bearer " + token };
}

async function search(
  token: string,
  params: { q?: string; projectId?: string; limit?: number | string },
) {
  const qs = new URLSearchParams();
  if (params.q !== undefined) qs.set("q", params.q);
  if (params.projectId) qs.set("projectId", params.projectId);
  if (params.limit !== undefined) qs.set("limit", String(params.limit));
  return searchGet(new Request(`http://localhost/api/files/search?${qs.toString()}`, { headers: auth(token) }));
}

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "pipe",
  });

  prisma = (await import("../src/lib/db")).prisma;
  searchGet = (await import("../src/app/api/files/search/route")).GET;

  for (const [id, phone] of [
    [OWNER, "13600000201"],
    [MEMBER, "13600000202"],
    [OUTSIDER, "13600000203"],
    [OTHER, "13600000204"],
  ] as const) {
    await prisma.user.create({ data: { id, nickname: id, orgName: "test", phone } });
  }
  await prisma.project.create({ data: { id: PROJECT, userId: OWNER, name: "搜索项目" } });
  await prisma.project.create({ data: { id: OTHER_PROJECT, userId: OTHER, name: "别人的项目" } });
  await prisma.projectMember.create({ data: { projectId: PROJECT, userId: MEMBER, role: "editor" } });

  // ① 文件名命中（大小写不敏感）：name 含 Counts_Matrix。
  await fileRow({
    id: "f-name",
    relPath: `${OWNER}/${PROJECT}/in/Counts_Matrix.tsv`,
    name: "Counts_Matrix.tsv",
    createdAt: new Date("2026-11-20T00:00:00.000Z"),
  });
  // ② 路径命中：关键字只在目录名里，片段要含关键词。
  await fileRow({
    id: "f-path",
    relPath: `${OWNER}/${PROJECT}/in/sequencing/run-report.txt`,
    name: "run-report.txt",
    createdAt: new Date("2026-11-19T00:00:00.000Z"),
  });
  // ⑥ 运行态 notebook：任何搜索都不出现。
  await fileRow({
    id: "f-hidden",
    relPath: `${OWNER}/${PROJECT}/out/shared-task/execution_trace_1.ipynb`,
    name: "execution_trace_1.ipynb",
  });
  // ⑧ limit 截断：再加两条同关键词文件。
  await fileRow({
    id: "f-limit-a",
    relPath: `${OWNER}/${PROJECT}/in/limit_alpha.csv`,
    name: "limit_alpha.csv",
    createdAt: new Date("2026-11-18T00:00:00.000Z"),
  });
  await fileRow({
    id: "f-limit-b",
    relPath: `${OWNER}/${PROJECT}/in/limit_beta.csv`,
    name: "limit_beta.csv",
    createdAt: new Date("2026-11-17T00:00:00.000Z"),
  });
  // ④ 别人的私有项目文件：OUTSIDER / OWNER 都搜不到。
  await fileRow({
    id: "f-foreign",
    projectId: OTHER_PROJECT,
    relPath: `${OTHER}/${OTHER_PROJECT}/in/secret_counts.tsv`,
    name: "secret_counts.tsv",
  });

  const { createUserSession } = await import("../src/lib/auth");
  ownerToken = await createUserSession(OWNER);
  memberToken = await createUserSession(MEMBER);
  outsiderToken = await createUserSession(OUTSIDER);
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  try { rmSync(testDirectory, { recursive: true, force: true }); } catch { /* safe-delete shim may refuse */ }
  try { rmSync(join(process.cwd(), "blobs", OWNER), { recursive: true, force: true }); } catch { /* ignore */ }
});

describe("GET /api/files/search", () => {
  it("① 文件名命中，大小写不敏感", async () => {
    const res = await search(ownerToken, { q: "counts_matrix" });
    assert.equal(res.status, 200);
    assert.match(res.headers.get("cache-control") ?? "", /no-store/);
    const body = (await res.json()) as Body;
    assert.equal(body.truncated, false);
    const hit = body.results.find((item) => item.fileId === "f-name");
    assert.ok(hit, "应命中 Counts_Matrix.tsv");
    assert.equal(hit.name, "Counts_Matrix.tsv");
    assert.equal(hit.path, "in/Counts_Matrix.tsv");
    assert.equal(hit.projectName, "搜索项目");
    // 路径不含归属人 id 段。
    assert.ok(!hit.path.includes(OWNER));
    assert.ok(!hit.snippet.includes(OWNER));
  });

  it("② 路径命中时 snippet 含关键词", async () => {
    const res = await search(ownerToken, { q: "sequencing" });
    const body = (await res.json()) as Body;
    const hit = body.results.find((item) => item.fileId === "f-path");
    assert.ok(hit, "应通过目录名命中");
    assert.equal(hit.name, "run-report.txt");
    assert.equal(hit.path, "in/sequencing/run-report.txt");
    assert.ok(hit.snippet.includes("sequencing"));
  });

  it("③ 空／纯空白 q → 200 空数组", async () => {
    for (const q of ["", "   "]) {
      const res = await search(ownerToken, { q });
      assert.equal(res.status, 200);
      const body = (await res.json()) as Body;
      assert.deepEqual(body.results, []);
      assert.equal(body.truncated, false);
    }
  });

  it("④ 跨用户隔离：别人搜不到我的文件", async () => {
    const outsider = (await (await search(outsiderToken, { q: "Counts_Matrix" })).json()) as Body;
    assert.deepEqual(outsider.results, []);
    // OWNER 也搜不到 OTHER 私有项目里的同名关键字。
    const owner = (await (await search(ownerToken, { q: "secret_counts" })).json()) as Body;
    assert.deepEqual(owner.results, []);
  });

  it("⑤ 共享项目成员能搜到归属人的文件", async () => {
    const res = await search(memberToken, { q: "run-report" });
    const body = (await res.json()) as Body;
    assert.ok(body.results.some((item) => item.fileId === "f-path"));
  });

  it("⑥ 隐藏的 execution_trace*.ipynb 不出现", async () => {
    const res = await search(ownerToken, { q: "execution_trace" });
    const body = (await res.json()) as Body;
    assert.deepEqual(body.results, []);
  });

  it("⑦ projectId 不可读 → 404；格式非法 → 400", async () => {
    const denied = await search(outsiderToken, { q: "counts", projectId: PROJECT });
    assert.equal(denied.status, 404);
    const malformed = await search(ownerToken, { q: "counts", projectId: "bad id!" });
    assert.equal(malformed.status, 400);
    // 可读项目 + 项目内查询正常。
    const ok = await search(ownerToken, { q: "counts", projectId: PROJECT });
    assert.equal(ok.status, 200);
  });

  it("⑧ limit 截断生效，且名字命中优先于路径命中", async () => {
    const limited = (await (await search(ownerToken, { q: "limit_", limit: 1 })).json()) as Body;
    assert.equal(limited.results.length, 1);

    // "in/" 只出现在路径里；"limit_alpha" 同时命中名字 —— 名字命中排前面。
    const ordered = (await (await search(ownerToken, { q: "limit_alpha" })).json()) as Body;
    assert.equal(ordered.results[0]?.fileId, "f-limit-a");
  });
});
