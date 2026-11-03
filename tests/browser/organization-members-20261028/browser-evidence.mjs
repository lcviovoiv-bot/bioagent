import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";

const base = process.env.BIOGENIUS_BASE_URL || "http://127.0.0.1:44031";
if (!['127.0.0.1', 'localhost'].includes(new URL(base).hostname)) throw new Error("loopback required");
const account = JSON.parse(readFileSync(process.argv[2], "utf8"));
const out = process.env.BIOGENIUS_EVIDENCE_DIR || "outputs/admin-atlas-wave-20261028/admin-rbac-ui";
mkdirSync(out, { recursive: true });
const runtime = createRequire(join(process.env.BIOGENIUS_PLAYWRIGHT_DIR, "package.json"));
const { chromium } = runtime("playwright-core");
const git = process.env.BIOGENIUS_GIT || "git";
const evidence = { testedSha: execFileSync(git, ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(), base, mode: "real local Next server + disposable SQLite; one labeled latency test delays an unchanged real response", passed: [], screenshots: [], diagnostics: [] };
const browser = await chromium.launch({ executablePath: process.env.BIOGENIUS_CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
let sharedContext, sharedPage, currentUser;
async function context(user) {
  currentUser = user ?? "anonymous";
  const ctx = sharedContext ??= await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await ctx.clearCookies();
  if (user) await ctx.addCookies([{ name: "zs_session", value: account.tokens[user], url: base, httpOnly: true, sameSite: "Lax" }]);
  if (!sharedPage) {
    sharedPage = await ctx.newPage();
    sharedPage.on("pageerror", (error) => evidence.diagnostics.push({ user: currentUser, event: "pageerror", message: error.message }));
    sharedPage.on("requestfailed", (request) => evidence.diagnostics.push({ user: currentUser, event: "requestfailed", path: new URL(request.url()).pathname, error: request.failure()?.errorText }));
    sharedPage.on("response", (response) => { if (new URL(response.url()).pathname.startsWith("/_next/static/")) evidence.diagnostics.push({ user: currentUser, event: "chunk", path: new URL(response.url()).pathname, status: response.status() }); });
    sharedPage.on("domcontentloaded", () => evidence.diagnostics.push({ user: currentUser, event: "domcontentloaded" }));
    sharedPage.on("framenavigated", (frame) => { if (frame === sharedPage.mainFrame()) evidence.diagnostics.push({ user: currentUser, event: "navigation", path: new URL(frame.url()).pathname }); });
  }
  const page = sharedPage;
  await page.goto(base + "/workbench/settings/team", { waitUntil: "domcontentloaded", timeout: 120000 });
  return { ctx, page };
}
async function call(page, path, method = "GET", body) {
  return page.evaluate(async ({ path, method, body }) => {
    const r = await fetch(path, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
    return { status: r.status, body: await r.json(), cache: r.headers.get("cache-control") };
  }, { path, method, body });
}
const change = (targetUserId) => ({ targetUserId, expectedRole: "member", expectedStatus: "active", role: "member", status: "revoked", reason: "Browser isolation permission verification" });
async function screenshot(page, name) { await page.screenshot({ path: join(out, name), fullPage: true }); evidence.screenshots.push(name); }
try {
  const anonymous = await context();
  await anonymous.page.waitForURL("**/login", { timeout: 60000 });
  assert.equal((await call(anonymous.page, "/api/organizations")).status, 401);
  assert.equal((await call(anonymous.page, "/api/organizations/org-a/members", "PATCH", change("member-a"))).status, 401);
  evidence.passed.push("anonymous discovery and mutation rejected; workbench redirects to login");
  const member = await context("member-a");
  await member.page.getByRole("status").filter({ hasText: "成员权限管理仅向组织管理员开放" }).waitFor({ timeout: 60000 });
  assert.equal(await member.page.getByRole("region", { name: "组织成员管理" }).count(), 0);
  assert.equal((await call(member.page, "/api/organizations/org-a/members")).status, 403);
  assert.equal((await call(member.page, "/api/organizations/org-a/members", "PATCH", change("admin-a"))).status, 403);
  await screenshot(member.page, "member-denied.png");
  evidence.passed.push("member page shows read-only role; direct list and mutation both denied by server");
  const owner = await context("admin-a");
  await owner.page.getByRole("region", { name: "组织成员管理" }).waitFor({ timeout: 60000 });
  const row = owner.page.getByRole("listitem").filter({ hasText: "member-a" });
  await row.getByRole("button", { name: "修改权限" }).waitFor({ timeout: 60000 });
  assert.equal(await owner.page.getByRole("option", { name: /Browser Org B/ }).count(), 0);
  assert.equal((await call(owner.page, "/api/organizations/org-b/members")).status, 403);
  assert.equal((await call(owner.page, "/api/organizations/org-b/members", "PATCH", change("primary-b"))).status, 403);
  await screenshot(owner.page, "owner-mounted.png");
  evidence.passed.push("owner sees mounted manager only for own organization; foreign ID read and write rejected");
  await owner.page.getByRole("combobox", { name: "当前组织" }).selectOption("org-c");
  await owner.page.getByRole("listitem").filter({ hasText: "member-c" }).waitFor();
  let release, reached;
  const delayed = new Promise((resolve) => { release = resolve; });
  const fetched = new Promise((resolve) => { reached = resolve; });
  const pattern = "**/api/organizations/org-a/members?*";
  await owner.page.route(pattern, async (route) => {
    const real = await route.fetch(); reached(); await delayed;
    await route.fulfill({ response: real }).catch(() => undefined); // selection may abort the old request
  });
  await owner.page.getByRole("combobox", { name: "当前组织" }).selectOption("org-a");
  await fetched;
  await owner.page.getByRole("combobox", { name: "当前组织" }).selectOption("org-c");
  await owner.page.getByRole("listitem").filter({ hasText: "member-c" }).waitFor();
  release(); await owner.page.unrouteAll({ behavior: "wait" });
  await owner.page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await owner.page.getByRole("listitem").filter({ hasText: "member-a" }).count(), 0);
  assert.equal(await owner.page.getByRole("combobox", { name: "当前组织" }).inputValue(), "org-c");
  evidence.passed.push("controlled latency: delayed unchanged real org-a response cannot overwrite selected org-c members");
  await owner.page.getByRole("combobox", { name: "当前组织" }).selectOption("org-a");
  await row.getByRole("button", { name: "修改权限" }).waitFor();
  await row.getByRole("button", { name: "修改权限" }).click();
  await owner.page.getByRole("combobox", { name: /^状态/ }).selectOption("revoked");
  await owner.page.getByRole("textbox", { name: /变更原因/ }).fill("Browser isolation permission verification");
  const changed = owner.page.waitForResponse((r) => r.url().endsWith("/api/organizations/org-a/members") && r.request().method() === "PATCH");
  await owner.page.getByRole("button", { name: "保存变更" }).click();
  assert.equal((await changed).status(), 200);
  const revokedMember = await context("member-a");
  const revoked = await call(revokedMember.page, "/api/organizations");
  assert.equal(revoked.status, 200); assert.deepEqual(revoked.body.organizations, []);
  assert.equal((await call(revokedMember.page, "/api/organizations/org-a/members")).status, 403);
  assert.equal((await call(revokedMember.page, "/api/organizations/org-a/members", "PATCH", change("admin-a"))).status, 403);
  await revokedMember.page.getByText("当前没有可访问的组织。", { exact: true }).waitFor();
  await screenshot(revokedMember.page, "revoked-membership.png");
  evidence.passed.push("owner UI commits revocation; same member cookie loses discovery/list/write access on next request");
  const primary = await context("primary-a");
  await primary.page.getByRole("region", { name: "组织成员管理" }).waitFor({ timeout: 60000 });
  const revokeOwner = await call(primary.page, "/api/organizations/org-a/members", "PATCH", { ...change("admin-a"), expectedRole: "owner", role: "owner" });
  assert.equal(revokeOwner.status, 200);
  const revokedOwner = await context("admin-a");
  assert.equal((await call(revokedOwner.page, "/api/organizations/org-a/members", "PATCH", change("member-a"))).status, 403);
  await revokedOwner.page.getByRole("combobox", { name: "当前组织" }).waitFor();
  assert.equal(await revokedOwner.page.getByRole("option", { name: /Browser Org A/ }).count(), 0);
  evidence.passed.push("revoked org-admin cannot mutate org-a and organization refresh only retains still-authorized org-c");
  evidence.ok = true;
} catch (error) {
  evidence.ok = false; evidence.error = String(error);
  const last = browser.contexts().at(-1)?.pages().at(-1);
  if (last) {
    evidence.failureUrl = last.url();
    evidence.failureDocument = await last.evaluate(() => ({ readyState: document.readyState, scriptCount: document.scripts.length, resources: performance.getEntriesByType("resource").filter((r) => r.name.includes("/_next/")).map((r) => ({ path: new URL(r.name).pathname, duration: r.duration })) })).catch(() => null);
    await screenshot(last, `failure-${Date.now()}.png`).catch(() => undefined);
  }
  throw error;
}
finally { writeFileSync(join(out, "browser-results.json"), JSON.stringify(evidence, null, 2)); await browser.close(); }
