/**
 * 验收 2 — 整目录上传 + 统计复算（报告原文：上传 `研究汇总/`，回显 `A/2/1`、`B/4/1`，
 * 逆方差固定效应合并均值差 MD=3.00，95% CI 1.614–4.386）。
 *
 * 走的是真链路，不是模拟：
 *   `uploadFiles()`（`src/lib/uploads/client.ts`，浏览器里的那个函数）
 *     → `POST /api/files`（Route Handler，真实实现）
 *     → `saveDirectUpload()`（真实落库 + 落盘）
 *     → `GET /api/files/[...path]`（真实读回）
 *
 * 目录这一环靠 `File.webkitRelativePath`：浏览器 `<input webkitdirectory>` 会给每个
 * File 填这个属性，客户端把它作为 `relativePath` 表单字段发出，服务端用
 * `uploadDisplayName()` 保留子目录前缀。本测试用 Node 的 File 复刻这个属性，
 * 因此覆盖的是「客户端到服务端」的完整契约，而不是手写一个 relativePath 字段。
 *
 * 统计部分没有产品代码可调（`src/` 下没有 meta-analysis 模块），所以按验收要求
 * **独立复算**：从读回的原始行计算，断言与报告值一致。
 *
 * 表结构：`study,md,se`。两行研究各自 MD 与标准误：
 *   A: 2, 1 → 权重 1/1² = 1
 *   B: 4, 1 → 权重 1/1² = 1
 *   合并 = (1×2 + 1×4) / 2 = 3.00
 *   SE = 1/√2 = 0.70711；95% CI = 3 ± 1.959964×0.70711 = 1.614 … 4.386
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PrismaClient } from "@prisma/client";

const directory = mkdtempSync(join(tmpdir(), "accept-directory-"));
const dbFile = join(directory, "directory.db");
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.DATABASE_URL = "file:" + dbFile.replaceAll("\\", "/");

const OWNER = "u-accept-directory";
const ROOT = "研究汇总";

let prisma: PrismaClient;
let token = "";
let projectId = "";
let uploadRoute: typeof import("../src/app/api/files/route");
let downloadRoute: typeof import("../src/app/api/files/[...path]/route");
let uploadFiles: typeof import("../src/lib/uploads/client").uploadFiles;

/** A browser file: same bytes, plus the `webkitRelativePath` a directory picker sets. */
function pickedFile(relativePath: string, content: string, type = "text/plain"): File {
  const name = relativePath.split("/").at(-1) ?? relativePath;
  const file = new File([content], name, { type });
  Object.defineProperty(file, "webkitRelativePath", { value: relativePath, configurable: true });
  return file;
}

/**
 * Route the client's `fetch` at the real handlers. Auth headers are added here
 * only because Node has no `localStorage` for `authHeaders()` to read; the request
 * body (including `relativePath`) is whatever `uploadFiles()` produced.
 */
function installFetchShim(): () => void {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const pathname = new URL(url, "http://localhost").pathname;
    const headers = new Headers(init?.headers ?? {});
    if (!headers.has("x-auth-token")) headers.set("x-auth-token", token);
    const request = new Request("http://localhost" + pathname, { ...init, headers });
    if (pathname === "/api/files") return uploadRoute.POST(request);
    const filePrefix = "/api/files/";
    if (pathname.startsWith(filePrefix)) {
      const relPath = decodeURIComponent(pathname.slice(filePrefix.length));
      return downloadRoute.GET(request, { params: Promise.resolve({ path: relPath.split("/") }) });
    }
    return realFetch(input, init);
  }) as typeof fetch;
  return () => {
    globalThis.fetch = realFetch;
  };
}

async function readBack(relPath: string): Promise<string> {
  const response = await downloadRoute.GET(
    new Request("http://localhost/api/files/" + relPath, { headers: new Headers({ "x-auth-token": token }) }),
    { params: Promise.resolve({ path: relPath.split("/") }) },
  );
  assert.equal(response.status, 200, await response.clone().text());
  return response.text();
}

/** Inverse-variance fixed-effect pooled mean difference with a normal 95% CI. */
function poolMeanDifference(rows: { md: number; se: number }[]) {
  assert.ok(rows.length > 0);
  for (const row of rows) {
    assert.ok(Number.isFinite(row.md), "md must be a finite number");
    assert.ok(Number.isFinite(row.se) && row.se > 0, "se must be a positive finite number");
  }
  const weights = rows.map((row) => 1 / (row.se * row.se));
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const md = rows.reduce((sum, row, i) => sum + weights[i] * row.md, 0) / totalWeight;
  const se = Math.sqrt(1 / totalWeight);
  const z = 1.959963984540054;
  return { md, se, low: md - z * se, high: md + z * se };
}

before(async () => {
  new DatabaseSync(dbFile).close();
  execFileSync(
    process.execPath,
    [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"],
    { env: { ...process.env }, stdio: "pipe" },
  );
  prisma = new PrismaClient();
  await prisma.user.create({
    data: { id: OWNER, nickname: OWNER, orgName: "acceptance", phone: "13900009502" },
  });
  projectId = (await prisma.project.create({ data: { userId: OWNER, name: "acceptance" } })).id;
  token = await (await import("../src/lib/auth")).createUserSession(OWNER);
  uploadRoute = await import("../src/app/api/files/route");
  downloadRoute = await import("../src/app/api/files/[...path]/route");
  ({ uploadFiles } = await import("../src/lib/uploads/client"));
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  try {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* OS reclaims */
  }
  try {
    rmSync(join(process.cwd(), "blobs", OWNER), { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});

describe("整目录上传：子目录结构随文件一起到达服务端", () => {
  it("上传 研究汇总/（studies.csv + 数据说明.txt），两个文件都落库且保留相对路径", async () => {
    const restore = installFetchShim();
    try {
      const csv = [
        "study,md,se",
        "A,2,1",
        "B,4,1",
        "",
      ].join("\n");
      const notes = [
        "数据说明",
        "文件 studies.csv 含两行研究：A 与 B。",
        "md = 组间均值差，se = 其标准误。",
        "",
      ].join("\n");

      const result = await uploadFiles(
        [pickedFile(`${ROOT}/studies.csv`, csv, "text/csv"), pickedFile(`${ROOT}/数据说明.txt`, notes)],
        { projectId },
      );

      assert.deepEqual(result.failed, [], "目录上传不应有失败项");
      assert.equal(result.uploaded.length, 2);

      // 服务端保存的展示名保留目录前缀 —— 这正是「整目录上传」可辨认的证据。
      const rows = await prisma.projectFile.findMany({
        where: { projectId, name: { startsWith: ROOT + "/" } },
        orderBy: { name: "asc" },
      });
      assert.deepEqual(rows.map((row) => row.name).sort(), [`${ROOT}/studies.csv`, `${ROOT}/数据说明.txt`]);
      for (const row of rows) {
        assert.equal(row.uploadMethod, "direct");
        assert.equal(row.byteFidelity, "exact", "磁盘上的字节就是用户给的字节");
      }

      // 目录内容原样读回。
      const csvBack = await readBack(result.uploaded.find((file) => file.name === "studies.csv")!.relPath!);
      const notesBack = await readBack(result.uploaded.find((file) => file.name === "数据说明.txt")!.relPath!);
      assert.equal(csvBack, csv);
      assert.equal(notesBack, notes);
    } finally {
      restore();
    }
  });
});

describe("回显原始数据并独立复算合并效应量", () => {
  it("读回两行 A/2/1、B/4/1，复算 MD=3.00、95% CI 1.614–4.386", async () => {
    const row = await prisma.projectFile.findFirstOrThrow({
      where: { projectId, name: `${ROOT}/studies.csv` },
    });
    const text = await readBack(row.relPath);

    // 用产品自己的表格解码器读回，而不是 split(",") 假装解析。
    const { decodeTable } = await import("../src/lib/data/table-decode");
    const table = decodeTable(text);
    assert.deepEqual(table.headers, ["study", "md", "se"]);
    assert.deepEqual(table.rows, [["A", "2", "1"], ["B", "4", "1"]]);

    // 回显：两行原始数据，逐字段。
    const echo = table.rows.map((cells) => cells.join("/"));
    assert.deepEqual(echo, ["A/2/1", "B/4/1"]);

    const mdIndex = table.headers.indexOf("md");
    const seIndex = table.headers.indexOf("se");
    const studies = table.rows.map((cells) => ({ md: Number(cells[mdIndex]), se: Number(cells[seIndex]) }));
    const pooled = poolMeanDifference(studies);

    assert.equal(pooled.md.toFixed(2), "3.00");
    assert.equal(pooled.low.toFixed(3), "1.614");
    assert.equal(pooled.high.toFixed(3), "4.386");
    // 也断言未取整的数值，防止「四舍五入到正确」掩盖公式错误。
    assert.ok(Math.abs(pooled.md - 3) < 1e-12);
    assert.ok(Math.abs(pooled.se - Math.SQRT1_2) < 1e-12);
    assert.ok(Math.abs(pooled.low - 1.614096) < 1e-5);
    assert.ok(Math.abs(pooled.high - 4.385904) < 1e-5);
  });

  it("统计口径是可证伪的：把 B 的 se 改成 2，结果就不再是 3.00 / 1.614–4.386", () => {
    const baseline = poolMeanDifference([{ md: 2, se: 1 }, { md: 4, se: 1 }]);
    assert.equal(baseline.md.toFixed(2), "3.00");

    const perturbed = poolMeanDifference([{ md: 2, se: 1 }, { md: 4, se: 2 }]);
    assert.notEqual(perturbed.md.toFixed(2), "3.00");
    assert.notEqual(`${perturbed.low.toFixed(3)}–${perturbed.high.toFixed(3)}`, "1.614–4.386");
  });
});

describe("同名文件放在两个子目录：附件标识必须可区分", () => {
  it("研究汇总/a/notes.txt 与 研究汇总/b/notes.txt 内容相同，仍是两个可区分附件", async () => {
    const restore = installFetchShim();
    try {
      const content = "同一份内容\n";
      const result = await uploadFiles(
        [pickedFile(`${ROOT}/a/notes.txt`, content), pickedFile(`${ROOT}/b/notes.txt`, content)],
        { projectId },
      );
      assert.deepEqual(result.failed, []);
      assert.equal(result.uploaded.length, 2);

      const rows = await prisma.projectFile.findMany({
        where: { projectId, name: { in: [`${ROOT}/a/notes.txt`, `${ROOT}/b/notes.txt`] } },
        orderBy: { name: "asc" },
      });
      assert.equal(rows.length, 2, "两个子目录各有一行，不能合并成一行");
      assert.notEqual(rows[0].id, rows[1].id, "附件 id 不同");
      assert.notEqual(rows[0].relPath, rows[1].relPath, "落盘路径不同，删一个不会影响另一个");
      assert.equal(rows[0].sha256, rows[1].sha256, "内容相同时 sha256 相同 —— 区分靠的是路径/名字，不是内容");

      assert.equal(await readBack(rows[0].relPath), content);
      assert.equal(await readBack(rows[1].relPath), content);
    } finally {
      restore();
    }
  });
});
