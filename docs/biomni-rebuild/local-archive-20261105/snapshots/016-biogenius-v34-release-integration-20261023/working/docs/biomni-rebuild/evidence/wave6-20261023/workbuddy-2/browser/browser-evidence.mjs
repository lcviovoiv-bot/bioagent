/**
 * WB-ADMIN-BROWSER-08 真实浏览器交互验收（Playwright-core + 系统 Chrome）。
 *
 * 前置（在 worktree 根目录依次执行）：
 *   1) node .../make-reference-fixture.mjs       —— 生成真实参考库注册表 fixture
 *   2) node node_modules/tsx/dist/cli.mjs .../seed-admin-browser.ts —— 生成一次性 SQLite
 *   3) next dev --webpack（DATABASE_URL=file:prisma/admin-browser-evidence.db
 *      BIOMNI_REFERENCE_REGISTRY_ROOT=<fixtures>/reference-registry）
 *   4) node .../browser-evidence.mjs
 *
 * 覆盖：真实登录流、普通入口→resources→普通入口反复导航（hook 顺序/effects/网络）、
 * 显式 version/hash 详情可达（真实后端 8 字段投影）、刷新、错误与无数据、
 * 桌面+390 宽搜索/分页/CSV/统计窗口/`dailyLimitFen=null`、账户失效/403/乱序/切入口
 * 清除旧私有数据。仅模拟网络的步骤在 results 里明确标 `mock: true`。
 */
import { readFileSync, mkdirSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const PLAYWRIGHT_DIR = process.env.BIOGENIUS_PLAYWRIGHT_DIR || "E:/workbuddy/biogenius/evidence-tools";
const requireFromTools = createRequire(join(PLAYWRIGHT_DIR, "package.json"));
const { chromium } = requireFromTools("playwright-core");

const CHROME = process.env.BIOGENIUS_CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const BASE_URL = process.env.BIOGENIUS_BASE_URL || "http://127.0.0.1:43128";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = process.env.BIOGENIUS_EVIDENCE_OUT || join(here, "..", "screenshots");
const seed = JSON.parse(readFileSync(join(here, "seed-output.json"), "utf8"));
const fixture = JSON.parse(readFileSync(join(here, "reference-fixture-output.json"), "utf8"));

mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const consoleLines = [];
const networkLines = [];
const detailResponses = [];
const csvDownloads = [];

function attachProbes(page, tag) {
  page.on("console", (msg) => {
    const text = msg.text();
    if (msg.type() === "error" || /error|failed|uncaught|invalid hook|hooks/i.test(text)) {
      consoleLines.push(`[${tag}] ${msg.type()}: ${text}`);
    }
  });
  page.on("request", (req) => {
    const u = req.url();
    if (/\/api\/ops\/(biomni\/console|references|biomni\/catalog|login|logout)/.test(u)) {
      networkLines.push(`[${tag}] REQ ${req.method()} ${u.replace(BASE_URL, "")}`);
    }
  });
  page.on("response", async (resp) => {
    const u = resp.url();
    if (/\/api\/ops\/biomni\/console|\/api\/ops\/references|\/api\/ops\/biomni\/catalog|\/api\/ops\/login/.test(u)) {
      networkLines.push(`[${tag}] RES ${resp.status()} ${u.replace(BASE_URL, "")}`);
    }
    if (/\/api\/ops\/references\/star/.test(u) && resp.status() === 200) {
      try {
        detailResponses.push({ tag, status: resp.status(), body: await resp.text() });
      } catch { /* ignore */ }
    }
  });
}

async function loginAsAdmin(context, page) {
  await page.goto(`${BASE_URL}/admin/dashboard`, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.getByRole("heading", { name: /平台管理员登录|需要平台管理员权限/ }).waitFor({ timeout: 60000 });
  await page.getByLabel("管理员账户").fill(seed.admin.username);
  await page.getByLabel("密码").fill(seed.admin.password);
  await page.getByRole("button", { name: "登录管理后台" }).click();
  await page.locator('section[aria-label="统计口径"]').waitFor({ timeout: 60000 });
}

async function waitConsoleData(page) {
  await page.locator('section[aria-label="统计口径"]').waitFor({ timeout: 60000 });
}

const results = {};
const screenshots = [];
// 任一场景抛错时也把已收集到的结果落盘，避免整轮证据丢失。
process.on("uncaughtException", (err) => {
  const partial = { seed, fixture: { resourceId: fixture.resourceId, version: fixture.version, manifestSha256: fixture.manifestSha256 }, results, screenshots, consoleLines, networkLines, csvDownloads, fatalError: String(err && err.stack || err) };
  writeFileSync(join(outDir, "browser-evidence-summary.json"), JSON.stringify(partial, null, 2), "utf8");
  browser.close().catch(() => {}).finally(() => process.exit(1));
});
function shot(page, name) {
  const p = join(outDir, name);
  return page.screenshot({ path: p, fullPage: true }).then(() => { screenshots.push(p); });
}

// ─────────────────────────────────────────────────────────────────────────────
// A. 真实登录流 + 真实 dashboard 数据（保存 storageState 供后续复用）
// ─────────────────────────────────────────────────────────────────────────────
let storageState;
{
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  attachProbes(page, "A-login");
  await page.goto(`${BASE_URL}/admin/dashboard`, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.getByRole("heading", { name: /平台管理员登录|需要平台管理员权限/ }).waitFor({ timeout: 60000 });
  results.login = { formShownBeforeAuth: true, saw401BeforeLogin: networkLines.some((l) => l.includes("A-login") && l.includes("RES 401") && l.includes("biomni/console")) };
  await page.getByLabel("管理员账户").fill(seed.admin.username);
  await page.getByLabel("密码").fill(seed.admin.password);
  await page.getByRole("button", { name: "登录管理后台" }).click();
  await waitConsoleData(page);
  results.login.postLoginDataRendered = await page.locator('section[aria-label="统计指标"]').count();
  results.login.windowLabel = await page.locator('section[aria-label="统计口径"]').innerText();
  results.login.metricLabels = await page.locator('section[aria-label="统计指标"]').innerText();
  await shot(page, "A-dashboard-desktop.png");
  storageState = await context.storageState();
  await context.close();
}

async function authedPage(viewport) {
  const context = await browser.newContext({ storageState, viewport });
  const page = await context.newPage();
  return { context, page };
}

// ─────────────────────────────────────────────────────────────────────────────
// B. 普通入口 → resources → 普通入口反复导航（hook 顺序 / effects / 网络）
// ─────────────────────────────────────────────────────────────────────────────
{
  const { context, page } = await authedPage({ width: 1440, height: 900 });
  attachProbes(page, "B-nav");
  await page.goto(`${BASE_URL}/admin/dashboard`, { waitUntil: "domcontentloaded", timeout: 180000 });
  await waitConsoleData(page);
  const dashboardHeading = await page.getByRole("heading", { name: "运行总览" }).count();
  // 切到 resources（真实列表：10 项未核验资源）。
  await page.goto(`${BASE_URL}/admin/resources`, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.getByRole("heading", { name: "参考库管理" }).waitFor({ timeout: 60000 });
  await page.getByText("已登记 10 项资源").waitFor({ timeout: 60000 });
  results.navResources = {
    dashboardHeading,
    resourcesHeading: await page.getByRole("heading", { name: "参考库管理" }).count(),
    listCountText: await page.getByText("已登记 10 项资源").count(),
  };
  // 无版本/hash 的资源点「查看详情」→ 诚实未核验提示（不发详情请求）。
  await page.getByRole("button", { name: "查看详情" }).first().click();
  await page.getByText("该资源尚无固定版本与 manifest 校验记录").waitFor({ timeout: 30000 });
  results.navResources.unverifiedDetailShown = await page.getByText("该资源尚无固定版本与 manifest 校验记录").count();
  await shot(page, "B-resources-unverified-detail.png");
  // 切回普通入口（dashboard），再切一次 enterprise-orgs 验证 effects 反复执行。
  await page.goto(`${BASE_URL}/admin/dashboard`, { waitUntil: "domcontentloaded", timeout: 180000 });
  await waitConsoleData(page);
  await page.goto(`${BASE_URL}/admin/enterprise-orgs`, { waitUntil: "domcontentloaded", timeout: 180000 });
  await waitConsoleData(page);
  await page.getByText("共 28 条记录").waitFor({ timeout: 30000 });
  results.navBackAndForth = { enterpriseOrgsRecords: await page.getByText("共 28 条记录").count() };
  // hook 顺序：无 React hooks 报错。
  results.navHooks = {
    hookOrderErrors: consoleLines.filter((l) => l.includes("B-nav") && (/invalid hook|Rendered more hooks|Rendered fewer hooks|hooks order/i.test(l))).length,
  };
  await shot(page, "B-enterprise-orgs.png");
  await context.close();
}

// ─────────────────────────────────────────────────────────────────────────────
// C. 显式 version/hash 详情可达（list mock 注入 + 真实后端 8 字段投影）
// ─────────────────────────────────────────────────────────────────────────────
{
  const { context, page } = await authedPage({ width: 1440, height: 900 });
  attachProbes(page, "C-detail");
  // mock：仅把 list 响应里 star 资源的 version/manifestSha256 补上（当前 listReferenceInventory 不返回它们）。
  await page.route("**/api/ops/references", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const body = { resources: [
      { id: "star", family: "rna-seq-index", usageClues: ["GRCh38_v2.7.11b"], usageClueCount: 1, status: "unverified", versions: [], availability: "unverified", version: fixture.version, manifestSha256: fixture.manifestSha256 },
    ], admin: "gate-admin" };
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto(`${BASE_URL}/admin/resources`, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.getByRole("heading", { name: "参考库管理" }).waitFor({ timeout: 60000 });
  await page.getByText("已登记 1 项资源").waitFor({ timeout: 30000 });
  await page.getByRole("button", { name: "查看详情" }).click();
  const detail = page.locator('section[aria-label="资源详情"]');
  await detail.waitFor({ timeout: 30000 });
  await detail.getByText("2.7.11b").waitFor({ timeout: 60000 });
  const detailText = await detail.innerText();
  results.detailReachable = {
    mockListInjection: true,
    detailFetchFired: networkLines.some((l) => l.includes("C-detail") && l.includes("REQ GET /api/ops/references/star")),
    detailFetchOk: networkLines.some((l) => l.includes("C-detail") && l.includes("RES 200 /api/ops/references/star")),
    hasVersion: detailText.includes("2.7.11b"),
    hasResourceId: detailText.includes("star"),
    hasFamily: detailText.includes("rna-seq-index"),
    hasLicenseApproved: detailText.includes("已批准"),
    hasValidationAvailable: detailText.includes("可用"),
    hasFileCount: detailText.includes("1"),
    hasTotalBytes: detailText.includes(String(fixture.file.bytes)),
    hasManifestSha256: detailText.includes(fixture.manifestSha256),
  };
  // 敏感字段不得出现在渲染的详情里。
  const markers = [fixture.sensitiveMarkers.sourceUri, fixture.sensitiveMarkers.ownerProjectId, fixture.sensitiveMarkers.ownerId, fixture.sensitiveMarkers.licenseTerms, "/mnt/fsx"];
  results.detailReachable.sensitiveRendered = markers.filter((m) => detailText.includes(m));
  await shot(page, "C-resources-detail-8field.png");
  await context.close();
}

// 详情响应体（真实后端）不得包含敏感字段 —— 逐字符检查 API 响应。
{
  const raw = detailResponses.filter((d) => d.tag === "C-detail").map((d) => d.body).join("\n");
  const markers = [fixture.sensitiveMarkers.sourceUri, fixture.sensitiveMarkers.ownerProjectId, fixture.sensitiveMarkers.ownerId, fixture.sensitiveMarkers.licenseTerms, "hostDirectory", "/mnt/fsx"];
  results.detailResponseSensitiveLeak = markers.filter((m) => raw.includes(m));
  results.detailResponseFields = raw ? Object.keys(JSON.parse(raw)) : [];
}

// ─────────────────────────────────────────────────────────────────────────────
// D. 刷新后状态（list 重新请求 + 状态保留）
// ─────────────────────────────────────────────────────────────────────────────
{
  const { context, page } = await authedPage({ width: 1440, height: 900 });
  attachProbes(page, "D-refresh");
  await page.goto(`${BASE_URL}/admin/resources`, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.getByRole("heading", { name: "参考库管理" }).waitFor({ timeout: 60000 });
  await page.getByText("已登记 10 项资源").waitFor({ timeout: 30000 });
  await page.getByRole("button", { name: "刷新" }).click();
  await page.getByText("已登记 10 项资源").waitFor({ timeout: 30000 });
  results.refresh = {
    refetchFired: networkLines.filter((l) => l.includes("D-refresh") && l.includes("REQ GET /api/ops/references")).length >= 2,
    listStillRendered: await page.getByText("已登记 10 项资源").count(),
  };
  await context.close();
}

// ─────────────────────────────────────────────────────────────────────────────
// E. 错误与无数据（403/401/无数据/畸形 payload/详情 409）
// ─────────────────────────────────────────────────────────────────────────────
{
  // E1 无数据：list mock 返回空数组。
  const { context, page } = await authedPage({ width: 1440, height: 900 });
  attachProbes(page, "E-empty");
  await page.route("**/api/ops/references", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ resources: [], admin: "gate-admin" }) }));
  await page.goto(`${BASE_URL}/admin/resources`, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.getByText("暂无已登记资源").waitFor({ timeout: 30000 });
  results.emptyList = { mock: true, emptyStateShown: await page.getByText("暂无已登记资源").count() };
  await shot(page, "E-resources-empty.png");
  await context.close();
}
{
  // E2 畸形 payload：list mock 返回错误信封 → UI 拒绝渲染。
  const { context, page } = await authedPage({ width: 1440, height: 900 });
  attachProbes(page, "E-malformed");
  await page.route("**/api/ops/references", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ error: "reference_unavailable" }) }));
  await page.goto(`${BASE_URL}/admin/resources`, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.getByText("后台返回了无法识别的参考库数据").waitFor({ timeout: 30000 });
  results.malformedList = { mock: true, errorShown: await page.getByText("后台返回了无法识别的参考库数据").count() };
  await shot(page, "E-resources-malformed.png");
  await context.close();
}
{
  // E3 详情 409：真实详情端点校验失败 → 错误提示，不崩溃。
  const { context, page } = await authedPage({ width: 1440, height: 900 });
  attachProbes(page, "E-detail-error");
  await page.route("**/api/ops/references", (route) => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify({ resources: [{ id: "star", family: "rna-seq-index", usageClues: [], status: "unverified", versions: [], availability: "unverified", version: "9.9.9", manifestSha256: "a".repeat(64) }], admin: "gate-admin" }),
  }));
  // 真实详情端点会因 9.9.9 不存在而返回 409（registry manifest_hash_mismatch / missing_file）。
  await page.goto(`${BASE_URL}/admin/resources`, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.getByRole("heading", { name: "参考库管理" }).waitFor({ timeout: 60000 });
  await page.getByRole("button", { name: "查看详情" }).click();
  await page.getByText("参考库详情暂时不可用，请重试。").waitFor({ timeout: 60000 });
  results.detailError = {
    realBackend409: networkLines.some((l) => l.includes("E-detail-error") && l.includes("RES 409 /api/ops/references/star")),
    errorShown: await page.getByText("参考库详情暂时不可用，请重试。").count(),
  };
  await shot(page, "E-detail-409.png");
  await context.close();
}

// ─────────────────────────────────────────────────────────────────────────────
// F. 账户失效 / 403 / 乱序 / 切入口清除旧私有数据
// ─────────────────────────────────────────────────────────────────────────────
{
  // F1 403：控制台返回 403 → 清空数据 + 登录表单（需要平台管理员权限）。
  const { context, page } = await authedPage({ width: 1440, height: 900 });
  attachProbes(page, "F-403");
  await page.goto(`${BASE_URL}/admin/dashboard`, { waitUntil: "domcontentloaded", timeout: 180000 });
  await waitConsoleData(page);
  await page.route("**/api/ops/biomni/console**", (route) => route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "ops_requires_super" }) }));
  await page.getByRole("button", { name: "刷新" }).click();
  await page.getByRole("heading", { name: "需要平台管理员权限" }).waitFor({ timeout: 30000 });
  results.forbidden403 = {
    mock: true,
    loginShown: await page.getByRole("heading", { name: "需要平台管理员权限" }).count(),
    oldDataCleared: (await page.locator('section[aria-label="统计指标"]').count()) === 0,
  };
  await shot(page, "F-403-clears-data.png");
  await context.close();
}
{
  // F2 401：控制台返回 401 → 清空数据 + 普通登录表单。
  const { context, page } = await authedPage({ width: 1440, height: 900 });
  attachProbes(page, "F-401");
  await page.goto(`${BASE_URL}/admin/dashboard`, { waitUntil: "domcontentloaded", timeout: 180000 });
  await waitConsoleData(page);
  await page.route("**/api/ops/biomni/console**", (route) => route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: "unauthenticated" }) }));
  await page.getByRole("button", { name: "刷新" }).click();
  await page.getByRole("heading", { name: "平台管理员登录" }).waitFor({ timeout: 30000 });
  results.unauthorized401 = {
    mock: true,
    loginShown: await page.getByRole("heading", { name: "平台管理员登录" }).count(),
    oldDataCleared: (await page.locator('section[aria-label="统计指标"]').count()) === 0,
  };
  await context.close();
}
{
  // F3 乱序：参考库详情请求的 generation 守卫 —— 慢的 star 详情不得覆盖更快的 boltz 详情。
  const { context, page } = await authedPage({ width: 1440, height: 900 });
  attachProbes(page, "F-out-of-order");
  const starProjection = { manifestSha256: "a".repeat(64), resourceId: "star", version: "2.7.11b", family: "rna-seq-index", validation: { state: "available" }, license: { status: "approved" }, fileCount: 1, totalBytes: 4096 };
  const boltzProjection = { manifestSha256: "b".repeat(64), resourceId: "boltz", version: "1.2.3", family: "protein-structure", validation: { state: "available" }, license: { status: "approved" }, fileCount: 2, totalBytes: 8192 };
  await page.route("**/api/ops/references", (route) => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify({ resources: [
      { id: "star", family: "rna-seq-index", usageClues: [], status: "unverified", versions: [], availability: "unverified", version: "2.7.11b", manifestSha256: "a".repeat(64) },
      { id: "boltz", family: "protein-structure", usageClues: [], status: "unverified", versions: [], availability: "unverified", version: "1.2.3", manifestSha256: "b".repeat(64) },
    ], admin: "gate-admin" }),
  }));
  await page.route("**/api/ops/references/star**", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 3000)); // star 详情慢
    try { await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ manifest: starProjection, admin: "gate-admin" }) }); } catch { /* 客户端已 abort */ }
  });
  await page.route("**/api/ops/references/boltz**", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({ manifest: boltzProjection, admin: "gate-admin" }),
  }));
  await page.goto(`${BASE_URL}/admin/resources`, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.getByRole("heading", { name: "参考库管理" }).waitFor({ timeout: 60000 });
  await page.getByText("已登记 2 项资源").waitFor({ timeout: 30000 });
  // 先点 star（慢 3s），再立刻点 boltz（快）→ boltz 先渲染，star 迟到不得回填。
  await page.getByRole("button", { name: "查看详情" }).first().click();
  await page.getByRole("button", { name: "查看详情" }).nth(1).click();
  const detail = page.locator('section[aria-label="资源详情"]');
  await detail.getByText("1.2.3").waitFor({ timeout: 15000 });
  await page.waitForTimeout(3500); // 等 star 慢响应到达
  const detailText = await detail.innerText();
  results.outOfOrder = {
    mock: true,
    boltzRenderedFirst: detailText.includes("1.2.3"),
    staleStarBackfilled: detailText.includes("2.7.11b"),
    fastResponseWon: detailText.includes("1.2.3") && !detailText.includes("2.7.11b"),
  };
  await shot(page, "F-out-of-order.png");
  await context.close();
}
{
  // F4 切入口：dashboard → resources → dashboard，旧私有数据/detail 不串页。
  const { context, page } = await authedPage({ width: 1440, height: 900 });
  attachProbes(page, "F-switch");
  await page.goto(`${BASE_URL}/admin/dashboard`, { waitUntil: "domcontentloaded", timeout: 180000 });
  await waitConsoleData(page);
  await page.goto(`${BASE_URL}/admin/resources`, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.getByRole("heading", { name: "参考库管理" }).waitFor({ timeout: 60000 });
  const dashboardMetricLeakOnResources = await page.locator('section[aria-label="统计指标"]').count();
  await page.goto(`${BASE_URL}/admin/dashboard`, { waitUntil: "domcontentloaded", timeout: 180000 });
  await waitConsoleData(page);
  const resourcesLeakOnDashboard = await page.getByRole("heading", { name: "参考库管理" }).count();
  results.entrySwitch = {
    dashboardMetricLeakOnResources: dashboardMetricLeakOnResources,
    resourcesLeakOnDashboard: resourcesLeakOnDashboard,
  };
  await context.close();
}

// ─────────────────────────────────────────────────────────────────────────────
// G. 桌面 + 390 宽：搜索 / 分页 / CSV / 统计窗口 / dailyLimitFen=null
// ─────────────────────────────────────────────────────────────────────────────
async function orgPlansChecks(page, tag, width) {
  await page.goto(`${BASE_URL}/admin/organization-plans`, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.getByText("共 28 条记录").waitFor({ timeout: 60000 });
  const windowText = await page.locator('section[aria-label="统计口径"]').innerText();
  const hasNullDailyLimit = await page.getByText("未设日上限").count();
  const hasMoneyCell = await page.getByText("¥50.00").count(); // org-002: 5000 fen → 50.00 元（整数分换算）
  const notice = await page.getByText("日额度（元）为 null 表示该组织未设日额度上限").count();
  // 搜索 org-001（null 日上限）。
  const search = page.locator('input[aria-label="搜索当前列表"]');
  await search.fill("Acme");
  await page.getByRole("button", { name: "查询" }).click();
  // 等待「共 1 条记录」确认搜索已生效（而非未过滤前本就在第 1 页的 Acme）。
  await page.getByText("共 1 条记录").waitFor({ timeout: 30000 });
  const searchTotal = await page.getByText("共 1 条记录").count();
  await page.getByRole("button", { name: "清除" }).click();
  await page.getByText("共 28 条记录").waitFor({ timeout: 30000 });
  // 分页：28 条 > 25 → 下一页可用，翻到第 2 页。
  const next = page.getByRole("button", { name: "下一页" });
  const nextEnabled = await next.isEnabled();
  await next.click();
  await page.getByText(/26–28 \/ 28/).waitFor({ timeout: 30000 });
  const page2Range = await page.getByText(/26–28 \/ 28/).count();
  await page.getByRole("button", { name: "上一页" }).click();
  await page.getByText(/1–25 \/ 28/).waitFor({ timeout: 30000 });
  return { tag, width, windowText, hasNullDailyLimit, hasMoneyCell, notice, searchTotal, nextEnabled, page2Range };
}
{
  const { context, page } = await authedPage({ width: 1440, height: 900 });
  attachProbes(page, "G-desktop");
  const r = await orgPlansChecks(page, "G-desktop", 1440);
  // CSV 导出（下载并读取内容）。
  let csv = null;
  try {
    const dl = page.waitForEvent("download", { timeout: 15000 });
    await page.getByRole("button", { name: "导出本页" }).click();
    const download = await dl;
    const p = await download.path();
    csv = readFileSync(p, "utf8");
    csvDownloads.push({ name: download.suggestedFilename(), path: p });
  } catch { csv = ""; }
  const csvText = csv.replace(/^\uFEFF/, "");
  results.orgPlansDesktop = {
    ...r,
    csv: {
      captured: csv.length > 0,
      hasScope: csvText.includes("统计口径"),
      hasNullScopeLabel: csvText.includes("未设日额度上限"),
      moneyFenToYuan: /"50\.00"/.test(csvText),
      noSecretLeak: !/s3:\/\/|SECRET-|private:\/\/|\/mnt\/fsx/.test(csvText),
    },
  };
  await shot(page, "G-org-plans-desktop.png");
  await context.close();
}
{
  const { context, page } = await authedPage({ width: 390, height: 844 });
  attachProbes(page, "G-mobile390");
  const r = await orgPlansChecks(page, "G-mobile390", 390);
  results.orgPlansMobile390 = {
    ...r,
    innerWidth: await page.evaluate(() => window.innerWidth),
    noPageOverflow: await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
  };
  await shot(page, "G-org-plans-390.png");
  await context.close();
}

// 详情响应体敏感字段检查（合并所有 C-detail 抓到的响应）。
{
  const raw = detailResponses.map((d) => d.body).join("\n");
  const markers = [fixture.sensitiveMarkers.sourceUri, fixture.sensitiveMarkers.ownerProjectId, fixture.sensitiveMarkers.ownerId, fixture.sensitiveMarkers.licenseTerms, "hostDirectory", "/mnt/fsx"];
  results.detailResponseSensitiveLeak = markers.filter((m) => raw.includes(m));
  const okBody = detailResponses.find((d) => d.status === 200);
  results.detailResponseShape = okBody ? Object.keys(JSON.parse(okBody.body)).sort() : [];
}

const summary = {
  seed,
  fixture: { resourceId: fixture.resourceId, version: fixture.version, manifestSha256: fixture.manifestSha256, registryRoot: fixture.registryRoot },
  results,
  screenshots,
  consoleLines,
  networkLines,
  detailResponses: detailResponses.map((d) => ({ tag: d.tag, status: d.status })),
  csvDownloads,
};
writeFileSync(join(outDir, "browser-evidence-summary.json"), JSON.stringify(summary, null, 2), "utf8");
process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
await browser.close();
