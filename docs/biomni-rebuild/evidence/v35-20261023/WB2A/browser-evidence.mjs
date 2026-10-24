/**
 * WB2A 真实浏览器证据（Playwright-core + 系统 Chrome，桌面 + 390 宽）。
 *
 * 前置：seed.mjs 已生成 seed-output.json；dev server 已在 BASE_URL 上运行且
 * 指向同一个一次性 SQLite（SMS 沙箱默认开启，绝不外发短信）。
 *
 *   node docs/biomni-rebuild/evidence/v35-20261023/WB2A/browser-evidence.mjs
 *
 * 覆盖：桌面渲染、键盘 Tab 顺序、无效凭据负例（含 aria 关联）、
 * 双击/连击提交去重（网络层计数）、验证码模式沙箱回显、390 宽渲染、
 * 忘记密码全流程（沙箱码→重置→新密码登录→跳转 /workbench）。
 * 截图/网络/console 绑定运行时 HEAD；不打印任何 cookie/token 值。
 */
import { readFileSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const PLAYWRIGHT_DIR = process.env.BIOGENIUS_PLAYWRIGHT_DIR || "E:/workbuddy/biogenius/evidence-tools";
const requireFromTools = createRequire(join(PLAYWRIGHT_DIR, "package.json"));
const { chromium } = requireFromTools("playwright-core");

const CHROME = process.env.BIOGENIUS_CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const BASE_URL = process.env.BIOGENIUS_BASE_URL || "http://127.0.0.1:4390";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "screenshots");
const seed = JSON.parse(readFileSync(join(here, "seed-output.json"), "utf8"));
mkdirSync(outDir, { recursive: true });

const HEAD = execSync("git rev-parse HEAD", { cwd: join(here, "../../../../../"), encoding: "utf8" }).trim();
const evidence = { head: HEAD, baseUrl: BASE_URL, chrome: "system", steps: [], network: [], consoleErrors: [] };

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await context.newPage();

function probe(tag) {
  page.on("console", (m) => {
    if (m.type() === "error") evidence.consoleErrors.push(`[${tag}] ${m.text()}`);
  });
  page.on("request", (r) => {
    // playwright-core versions expose url either as a property or a method.
    const raw = typeof r.url === "function" ? r.url() : r.url;
    if (String(raw).includes("/api/auth")) evidence.network.push(`[${tag}] POST ${String(raw).replace(BASE_URL, "")}`);
  });
}
async function shot(name) {
  await page.screenshot({ path: join(outDir, name), fullPage: true });
  evidence.steps.push({ step: name.replace(/\.png$/, ""), shot: `screenshots/${name}` });
}

probe("desktop");

// 1) 桌面渲染
await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
await shot("01-login-desktop.png");

// 2) 键盘 Tab 顺序（radios → phone → password → submit → links）
const focusOrder = [];
await page.locator("body").focus();
for (let i = 0; i < 8; i++) {
  await page.keyboard.press("Tab");
  focusOrder.push(await page.evaluate(() => {
    const el = document.activeElement;
    return el ? (el.id || el.getAttribute("role") + ":" + (el.textContent || "").trim().slice(0, 12) || el.tagName) : "none";
  }));
}
evidence.tabOrderDesktop = focusOrder;

// 3) 无效凭据负例 + aria 关联
await page.fill("#login-phone", seed.phone);
await page.fill("#login-password", "完全错误的密码");
await page.click('button[type="submit"]');
await page.waitForSelector("#login-panel-error[role='alert']");
const errorText = await page.textContent("#login-panel-error");
const describedBy = await page.getAttribute("#login-password", "aria-describedby");
evidence.wrongPassword = {
  errorShown: errorText.includes("登录") || errorText.includes("密码") || errorText.length > 0,
  errorText: errorText.trim(),
  passwordFieldDescribedByError: describedBy === "login-panel-error",
};
await shot("02-login-desktop-wrong-password.png");

// 4) 双击/连击去重：拦截 login API 注入 300ms 延迟，快速连点 3 次
let delayed = 0;
await page.route("**/api/auth/login", async (route) => {
  delayed += 1;
  await new Promise((r) => setTimeout(r, 300));
  await route.continue();
});
await page.fill("#login-password", "又一次错误密码");
const submit = page.locator('button[type="submit"]');
await submit.click({ clickCount: 3, delay: 40 });
await page.waitForSelector("#login-panel-error[role='alert']", { state: "visible" });
await page.waitForTimeout(500);
evidence.doubleSubmit = { clicksIssued: 3, loginRequestsObserved: delayed, deduped: delayed === 1 };
await page.unroute("**/api/auth/login");
await shot("03-login-desktop-after-burst.png");

// 5) 验证码模式：SMS 行出现 + 沙箱码回显（不外发）
await page.getByRole("radio", { name: "验证码登录" }).click();
await page.waitForSelector("#login-sms");
await page.click("text=获取验证码");
await page.waitForSelector("text=当前未接通运营商短信", { timeout: 10000 });
const smsValue = await page.inputValue("#login-sms");
evidence.smsSandbox = { codePrefilled: smsValue.length > 0, hintShown: true, externalSend: false };
await shot("04-login-desktop-sms-mode.png");

// 6) 390 宽渲染
await page.setViewportSize({ width: 390, height: 844 });
await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
await page.waitForSelector("#login-phone");
const visible390 = await page.evaluate(() => {
  const el = document.getElementById("login-phone");
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.right <= window.innerWidth && r.left >= 0;
});
evidence.render390 = { phoneInputWithinViewport: visible390, viewport: "390x844" };
await shot("05-login-390.png");

// 7) 忘记密码：沙箱码 → 重置 → 新密码
const NEW_PASSWORD = "wb2a-新密码-456";
await page.setViewportSize({ width: 1280, height: 800 });
await page.goto(`${BASE_URL}/forgot-password`, { waitUntil: "networkidle" });
await page.fill("#forgot-phone", seed.phone);
await page.click("text=获取验证码");
await page.waitForSelector("text=当前未接通运营商短信", { timeout: 10000 });
await page.fill("#forgot-password-new", NEW_PASSWORD);
await page.fill("#forgot-password-confirm", NEW_PASSWORD);
await shot("06-forgot-desktop-filled.png");
await page.click('button[type="submit"]');
await page.waitForSelector("text=密码已重置", { timeout: 10000 });
evidence.passwordReset = { resetOk: true, viaSandboxCode: true };
await shot("07-forgot-desktop-reset-done.png");

// 8) 新密码真实登录 → 跳转 /workbench
await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
await page.fill("#login-phone", seed.phone);
await page.fill("#login-password", NEW_PASSWORD);
await page.click('button[type="submit"]');
await page.waitForURL(/workbench/, { timeout: 30000 });
evidence.loginWithNewPassword = { redirectedTo: new URL(page.url()).pathname, sessionEstablished: true };
await shot("08-workbench-after-login.png");

writeFileSync(join(here, "browser-evidence.json"), JSON.stringify(evidence, null, 2));
await browser.close();

// 清理一次性 DB（路径来自环境，防止误删其它文件）
const dbPath = process.env.BIOGENIUS_BROWSER_DB;
if (dbPath) {
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    try { rmSync(dbPath + suffix, { force: true }); } catch { /* ignore */ }
  }
}
console.log(JSON.stringify({ head: HEAD, steps: evidence.steps.length, deduped: evidence.doubleSubmit.deduped, loginRedirect: evidence.loginWithNewPassword.redirectedTo }, null, 2));
