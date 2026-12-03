/**
 * 对齐报告第 ⑨ 项 · 隐私补验（2026-11-27）。
 *
 * 上一轮 grep `src/app` 未命中 `privacy` 的结论是错的：`src/app/privacy` 与
 * `src/app/terms` 都存在，且页脚/注册页/工作台设置都链到它们。这一轮钉住：
 *   1. 隐私政策页 + 服务条款页存在，且覆盖 PIPL 要求的主要小节；
 *   2. 政策里的「账户注销与数据删除」入口真的可达（页面 + 接受申请的 API）；
 *   3. 注销申请 API 的输入校验与幂等（重复申请返回同一 requestId）；
 *   4. 隐私偏好 `improveExperience` 能落库、能读回；
 * 同时记录两处缺口（只记录不修）：
 *   - 注销只是「待处理工单」，没有自助删除执行路径；
 *   - `improveExperience` 落库后没有任何服务端消费方（开关是空转的），也没有数据导出。
 */
import { ownedDbDir, ownedDbUrl } from "./support/owned-db-env";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { PrismaClient } from "@prisma/client";

process.env.DATABASE_URL = ownedDbUrl;
process.env.BIOMNI_SETTINGS_SECRET = "item9-privacy-secret-0123456789abcdef";

const U = "u-item9-privacy";
let session = "";
type Json = Record<string, unknown>;

function request(path: string, init: { method?: string; body?: unknown; session?: string } = {}): Request {
  const headers: Record<string, string> = { "x-user-id": U };
  headers["x-auth-token"] = init.session ?? session;
  if (init.body !== undefined) headers["content-type"] = "application/json";
  return new Request("http://localhost" + path, {
    method: init.method ?? "GET",
    headers,
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
}

function readSource(path: string): string {
  return readFileSync(resolve(path), "utf8");
}

/** 递归收集 src 下的源码文件，用于「没有消费方」这类否定断言。 */
function sourceFiles(dir = "src"): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) out.push(...sourceFiles(full));
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full.replaceAll("\\", "/"));
  }
  return out;
}

before(async () => {
  execFileSync(
    process.execPath,
    [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"],
    { env: { ...process.env }, stdio: "pipe" },
  );
  const prisma = new PrismaClient();
  await prisma.user.create({
    data: { id: U, nickname: "item9-privacy", orgName: "item9", phone: "13900009301", wallet: { create: { availableFen: 0, frozenFen: 0 } } },
  });
  await prisma.$disconnect();
  const auth = await import("../src/lib/auth");
  session = await auth.createUserSession(U);
});

after(() => {
  try { rmSync(ownedDbDir, { recursive: true, force: true }); } catch { /* sqlite handle */ }
});

describe("隐私政策 / 服务条款页面", () => {
  it("路由与正文都在，覆盖 PIPL 的主要小节", () => {
    assert.ok(existsSync("src/app/privacy/page.tsx"));
    assert.ok(existsSync("src/app/terms/page.tsx"));
    assert.ok(existsSync("src/app/account/delete/page.tsx"));
    const page = readSource("src/app/privacy/page.tsx");
    for (const heading of [
      "适用范围", "我们收集的信息", "使用目的", "存储与保留",
      "共享与委托处理", "安全措施", "你的权利", "未成年人", "政策更新与联系",
    ]) {
      assert.ok(page.includes(heading), `隐私政策缺小节：${heading}`);
    }
  });

  it("政策里的账户注销入口指向真实路由，且双向互链", () => {
    const privacy = readSource("src/app/privacy/page.tsx");
    assert.ok(privacy.includes('href="/account/delete"'), "隐私政策必须给出注销入口");
    assert.ok(privacy.includes('href="/terms"'), "隐私政策必须链到服务条款");
    const terms = readSource("src/app/terms/page.tsx");
    assert.ok(terms.includes('href="/account/delete"'), "服务条款必须给出注销入口");
    // 公众可发现：页脚与注册页都有入口。
    assert.ok(readSource("src/components/layout/public-site.tsx").includes('href="/privacy"'));
    assert.ok(readSource("src/app/register/page.tsx").includes('href="/privacy"'));
  });
});

describe("注销申请 API", () => {
  it("必须输入“注销”确认；错误确认 400 且不落工单", async () => {
    const { POST } = await import("../src/app/api/account/deletion-request/route");
    const prisma = new PrismaClient();
    const before = await prisma.feedback.count({ where: { userId: U, category: "account_deletion" } });
    const bad = await POST(request("/api/account/deletion-request", { method: "POST", body: { confirmation: "delete" } }));
    assert.equal(bad.status, 400);
    const empty = await POST(request("/api/account/deletion-request", { method: "POST", body: {} }));
    assert.equal(empty.status, 400);
    const after = await prisma.feedback.count({ where: { userId: U, category: "account_deletion" } });
    assert.equal(after, before, "校验失败不得落工单");
    await prisma.$disconnect();
  });

  it("成功申请落一条带冷静期的 queued 注销作业，重复提交幂等返回同一 requestId（A08 升级）", async () => {
    const { POST } = await import("../src/app/api/account/deletion-request/route");
    const first = await POST(request("/api/account/deletion-request", { method: "POST", body: { confirmation: "注销", reason: "item9" } }));
    assert.equal(first.status, 202, await first.clone().text());
    const one = (await first.json()) as { requestId: string; status: string; duplicate: boolean; cooling_off_days: number };
    assert.match(one.requestId, /^del_[a-z0-9]+$/i);
    assert.equal(one.status, "queued");
    assert.equal(one.duplicate, false);
    assert.ok(one.cooling_off_days >= 1);

    const second = await POST(request("/api/account/deletion-request", { method: "POST", body: { confirmation: "注销" } }));
    assert.equal(second.status, 200, await second.clone().text());
    const two = (await second.json()) as { requestId: string; duplicate: boolean };
    assert.equal(two.requestId, one.requestId);
    assert.equal(two.duplicate, true);
  });

  it("记下来的缺口：没有任何代码消费 account_deletion 工单（无自助删除执行）", () => {
    const hits = sourceFiles()
      .filter((file) => !file.endsWith("src/app/api/account/deletion-request/route.ts"))
      .filter((file) => readSource(file).includes("account_deletion"));
    assert.deepEqual(hits, [], "若出现消费方，说明自助删除已接上，请更新本结论");
    // 也不存在 user.delete / 匿名化执行路径。
    const deletions = sourceFiles("src/lib").filter((file) => /\buser\.delete\b|anonymizeUser/.test(readSource(file)));
    assert.deepEqual(deletions, []);
  });
});

describe("隐私偏好与导出", () => {
  it("improveExperience 能落库并读回（默认 true）", async () => {
    const { GET, PUT } = await import("../src/app/api/settings/privacy/route");
    const initial = await GET(request("/api/settings/privacy"));
    assert.equal(initial.status, 200);
    assert.equal(((await initial.json()) as Json).improveExperience, true);

    const written = await PUT(request("/api/settings/privacy", { method: "PUT", body: { improveExperience: false } }));
    assert.equal(written.status, 200, await written.clone().text());
    assert.equal(((await written.json()) as Json).improveExperience, false);

    const readBack = await GET(request("/api/settings/privacy"));
    assert.equal(((await readBack.json()) as Json).improveExperience, false);

    const bad = await PUT(request("/api/settings/privacy", { method: "PUT", body: { improveExperience: "no" } }));
    assert.equal(bad.status, 400);
  });

  it("A08 已补齐：improveExperience 已接入服务端合规消费方", () => {
    const consumers = sourceFiles()
      .filter((file) => file !== "src/lib/settings/privacy.ts")
      .filter((file) => !file.startsWith("src/app/api/settings/privacy/"))
      .filter((file) => !file.startsWith("src/components/"))
      .filter((file) => readSource(file).includes("improveExperience"));
    assert.ok(consumers.includes("src/app/api/account/_lib/consent.ts"), `expected consent.ts consumer, got ${JSON.stringify(consumers)}`);
  });

  it("A08 已补齐：提供数据导出（PIPL 可携带/复制权）路由", () => {
    const routes = sourceFiles("src/app/api").map((file) => file.replaceAll("\\", "/"));
    assert.equal(routes.some((file) => /export|download-my-data/i.test(file)), true);
  });
});
