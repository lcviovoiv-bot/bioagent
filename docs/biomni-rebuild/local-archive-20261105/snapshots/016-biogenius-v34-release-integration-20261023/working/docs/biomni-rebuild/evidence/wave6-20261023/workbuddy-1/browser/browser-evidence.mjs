/**
 * WB-ACTIVE-UI-08 真实浏览器证据（Playwright-core + 系统 Chrome）。
 *
 * 用法（先在 worktree 根目录跑 seed-browser.ts 生成 seed-output.json）：
 *   node docs/biomni-rebuild/evidence/wave6-20261023/workbuddy-1/browser/browser-evidence.mjs \
 *     docs/biomni-rebuild/evidence/wave6-20261023/workbuddy-1/browser/seed-output.json
 *
 * 覆盖：双击去重（网络延迟注入）、桌面渲染+正常提交→submitted+重载恢复、
 * 390 宽渲染、console/network 抓取。只针对本地合成会话（无模型/无费用）。
 */
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

// playwright-core 安装在独立目录（避免污染共享 node_modules），用 createRequire 定向解析。
const PLAYWRIGHT_DIR =
  process.env.BIOGENIUS_PLAYWRIGHT_DIR || "E:/workbuddy/biogenius/evidence-tools";
const requireFromTools = createRequire(join(PLAYWRIGHT_DIR, "package.json"));
const { chromium } = requireFromTools("playwright-core");

const CHROME = process.env.BIOGENIUS_CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const BASE_URL = process.env.BIOGENIUS_BASE_URL || "http://127.0.0.1:43127";

const here = dirname(fileURLToPath(import.meta.url));
const seedPath = process.argv[2] || join(here, "seed-output.json");
const outDir = process.env.BIOGENIUS_EVIDENCE_OUT || join(here, "..", "screenshots");
const seed = JSON.parse(readFileSync(seedPath, "utf8"));

mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const consoleLines = [];
const networkLines = [];
const clarifPosts = [];

function attachProbes(page, tag) {
  page.on("console", (msg) => {
    if (msg.type() === "error" || /error|failed|uncaught/i.test(msg.text())) {
      consoleLines.push(`[${tag}] ${msg.type()}: ${msg.text()}`);
    }
  });
  page.on("request", (req) => {
    if (req.url().includes("/api/chat")) {
      networkLines.push(`[${tag}] REQ ${req.method()} ${req.url()}`);
      if (req.method() === "POST") {
        try {
          const body = JSON.parse(req.postData() || "{}");
          if (body.clarification) {
            clarifPosts.push({ tag, cardId: body.clarification.cardId, submissionId: body.clarification.submissionId });
          }
        } catch {
          /* ignore */
        }
      }
    }
  });
  page.on("response", (resp) => {
    if (resp.url().includes("/api/chat")) {
      networkLines.push(`[${tag}] RES ${resp.status()} ${resp.url()}`);
    }
  });
}

async function gotoTask(page, conversationId, cardId) {
  await page.addInitScript(({ userId, token }) => {
    localStorage.setItem("zs_userId", userId);
    localStorage.setItem("zs_token", token);
  }, { userId: seed.userId, token: seed.token });
  await page.goto(`${BASE_URL}/workbench/t/${encodeURIComponent(conversationId)}`, {
    waitUntil: "domcontentloaded",
    timeout: 180000,
  });
  const card = page.locator(`[data-clarification-card="${cardId}"]`);
  await card.waitFor({ timeout: 90000 });
  return card;
}

const results = {};

// 1. 双击去重：对首个 POST 注入 1.5s 延迟，连点两次，统计实际发出的澄清 POST 数。
{
  const context = await browser.newContext();
  const page = await context.newPage();
  const c = seed.conversations.doubleclick;
  let delayed = false;
  await page.route("**/api/chat", async (route) => {
    if (route.request().method() === "POST" && !delayed) {
      delayed = true;
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    await route.continue();
  });
  attachProbes(page, "doubleclick");
  const card = await gotoTask(page, c.conversationId, c.cardId);
  await card.getByRole("button", { name: "Counts 矩阵" }).click();
  await card.getByRole("button", { name: "tissue" }).click();
  const submit = card.getByRole("button", { name: "提交" });
  await submit.click();
  // 第二击落在 in-flight 窗口内：按钮已禁用 + ref 守卫，不应再发请求。
  await submit.click({ force: true }).catch(() => undefined);
  await page.waitForTimeout(2500);
  results.doubleClick = {
    clarifPostCountForThisTag: clarifPosts.filter((p) => p.tag === "doubleclick").length,
    expectedOne: clarifPosts.filter((p) => p.tag === "doubleclick").length === 1,
  };
  await context.close();
}

// 2. 桌面渲染 + 正常提交 + 重载恢复。
{
  const context = await browser.newContext();
  const page = await context.newPage();
  const c = seed.conversations.desktop;
  attachProbes(page, "desktop");
  await page.setViewportSize({ width: 1440, height: 900 });
  const card = await gotoTask(page, c.conversationId, c.cardId);
  await page.waitForTimeout(500);
  results.desktopPending = {
    status: await card.getAttribute("data-clarification-status"),
    hasTitle: (await card.getByText("补充分析细节").count()) > 0,
    hasCountsOption: (await card.getByText("Counts 矩阵").count()) > 0,
    hasSubmit: (await card.getByRole("button", { name: "提交" }).count()) > 0,
  };
  await page.screenshot({ path: join(outDir, "desktop-workbench-t-pending.png") });

  await card.getByRole("button", { name: "Counts 矩阵" }).click();
  await card.getByRole("button", { name: "tissue" }).click();
  await card.getByRole("button", { name: "提交" }).click();
  await page.waitForFunction(
    (cardId) => document.querySelector(`[data-clarification-card="${cardId}"]`)?.getAttribute("data-clarification-status") === "submitted",
    c.cardId,
    { timeout: 90000 },
  );
  results.desktopSubmit = { submitted: true };
  await page.screenshot({ path: join(outDir, "desktop-workbench-t-submitted.png") });

  await page.reload({ waitUntil: "domcontentloaded", timeout: 180000 });
  const reloaded = page.locator(`[data-clarification-card="${c.cardId}"]`);
  await reloaded.waitFor({ timeout: 90000 });
  await page.waitForFunction(
    (cardId) => document.querySelector(`[data-clarification-card="${cardId}"]`)?.getAttribute("data-clarification-status") === "submitted",
    c.cardId,
    { timeout: 90000 },
  );
  results.reloadRecovery = { submittedAfterReload: true };
  await context.close();
}

// 3. 390 宽渲染（pending 问卷）：整页 + 澄清卡元素截图（窄屏下侧栏会盖住聊天区）。
{
  const context = await browser.newContext();
  const page = await context.newPage();
  const c = seed.conversations.mobile;
  attachProbes(page, "mobile");
  await page.setViewportSize({ width: 390, height: 844 });
  const card = await gotoTask(page, c.conversationId, c.cardId);
  await page.waitForTimeout(500);
  results.mobile390 = {
    status: await card.getAttribute("data-clarification-status"),
    width: await page.evaluate(() => window.innerWidth),
    hasSubmit: (await card.getByRole("button", { name: "提交" }).count()) > 0,
  };
  await page.screenshot({ path: join(outDir, "mobile-390-workbench-t.png"), fullPage: true });
  await card.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await card.screenshot({ path: join(outDir, "mobile-390-clarification-card.png") });
  await page.screenshot({ path: join(outDir, "mobile-390-viewport-after-scroll.png") });
  // 记录 390 宽下卡片的真实几何：PR203 外壳（非本包独占文件）在窄屏下把聊天区
  // 挤成窄条，卡仍挂载且可交互（hasSubmit/status 断言），几何如实记录。
  results.mobile390.cardRect = await card.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
  });
  await context.close();
}

const summary = { seed, results, consoleLines, networkLines, clarifPostCount: clarifPosts.length, clarifPosts };
writeFileSync(join(outDir, "browser-evidence-summary.json"), JSON.stringify(summary, null, 2), "utf8");
process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
await browser.close();
