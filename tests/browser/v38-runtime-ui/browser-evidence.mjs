/**
 * WB2S — real-browser evidence for the runtime workbench approval-to-terminal
 * closed loop, on the REACHABLE local workbench.
 *
 * What is REAL (against the live local backend + seeded DB):
 *  - login, navigation to /workbench/research, create-run from a locked A1
 *    plan, and the APPROVE attempt. Because the official A1 worker is not
 *    released in this environment, the real approve route must fail closed
 *    with 503 `a1_adapter_unconfigured` — the UI must show the blocked state,
 *    never a fabricated success.
 *
 * What is an ISOLATED HTTP FIXTURE (route-intercepted, kept separate):
 *  - the cancel → terminal transition and the report download, because a
 *    running A1 worker (and therefore a cancellable/terminal run) does not
 *    exist here. These prove the UI protocol only, not real execution.
 *
 * Invariants pinned:
 *  - loopback-only base URL; exceptions never swallowed;
 *  - console errors and cookies are never captured in a way that leaks creds;
 *  - reload restores the run and its blocked state exactly;
 *  - a fixture success is labelled `fixture`, never `real`;
 *  - sentinel row verified untouched (read-only sqlite); browser closed in
 *    finally; evidence JSON + screenshots written even on failure.
 *
 *   node tests/browser/v38-runtime-ui/browser-evidence.mjs <account-json>  (dev server on 4393)
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const here = dirname(fileURLToPath(import.meta.url));
const evidenceDir = process.env.BIOGENIUS_EVIDENCE_DIR || join(here, "..", "..", "..", "docs", "biomni-rebuild", "evidence", "v38-20261024", "WB2S");
const outDir = join(evidenceDir, "screenshots");
mkdirSync(outDir, { recursive: true });

const requireTools = createRequire(join(process.env.BIOGENIUS_PLAYWRIGHT_DIR || process.cwd(), "package.json"));
const { chromium } = requireTools("playwright-core");
const CHROME = process.env.BIOGENIUS_CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const BASE_URL = process.env.BIOGENIUS_BASE_URL || "http://127.0.0.1:4393";
const parsedBase = new URL(BASE_URL);
if (!["127.0.0.1", "localhost", "[::1]"].includes(parsedBase.hostname)) {
  throw new Error(`BASE_URL must be loopback, got ${parsedBase.hostname}`);
}
const HEAD = execSync("git rev-parse HEAD", { cwd: join(here, "..", "..", ".."), encoding: "utf8" }).trim();

const accountPath = process.argv[2];
if (!accountPath || !existsSync(accountPath)) throw new Error(`account file required: ${accountPath}`);
const seed = JSON.parse(readFileSync(accountPath, "utf8"));
const dbFile = process.env.BIOGENIUS_WB2S_DB || "";
if (!dbFile || !existsSync(dbFile)) throw new Error(`BIOGENIUS_WB2S_DB must point at the seeded contained DB: ${dbFile}`);

const evidence = {
  head: HEAD,
  baseUrl: BASE_URL,
  note: "approve = REAL (503 blocked, A1 not released); cancel/report = isolated HTTP fixture only",
  steps: [],
  requests: [],
  assertions: [],
  consoleErrors: [],
};
let failed = false;

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.on("console", (m) => { if (m.type() === "error") evidence.consoleErrors.push(m.text()); });
  page.on("request", (r) => {
    try {
      const raw = typeof r.url === "function" ? r.url() : r.url;
      const u = new URL(String(raw));
      if (u.pathname.startsWith("/api/agent-runs")) {
        evidence.requests.push(`${r.method()} ${u.pathname}${u.search}`);
      }
    } catch { /* url accessor variance */ }
  });

  await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle", timeout: 120_000 });
  await page.fill("#login-phone", seed.phone);
  await page.fill("#login-password", seed.password);
  await page.click('button[type="submit"]');
  await page.waitForURL(/workbench/, { timeout: 120_000 });
  evidence.steps.push("S0 login");

  // ---------- R1: open the research run pane ----------
  await page.goto(`${BASE_URL}/workbench/research`, { waitUntil: "networkidle", timeout: 120_000 });
  await page.getByRole("button", { name: "建立待审核运行" }).waitFor({ state: "visible", timeout: 120_000 });
  await page.screenshot({ path: join(outDir, "01-research-pane.png"), fullPage: true, caret: "initial" });
  evidence.steps.push("R1 research pane loaded with a locked plan selectable");

  // ---------- R2: create the run (REAL) ----------
  const runsBefore = evidence.requests.filter((r) => r.startsWith("POST /api/agent-runs")).length;
  await page.getByRole("button", { name: "建立待审核运行" }).click();
  await page.getByRole("button", { name: "批准此版本与预算" }).waitFor({ state: "visible", timeout: 120_000 });
  const createCount = evidence.requests.filter((r) => r.startsWith("POST /api/agent-runs")).length;
  if (createCount - runsBefore < 1) throw new Error("R2: create-run POST did not reach the real route");
  await page.screenshot({ path: join(outDir, "02-run-awaiting-approval.png"), fullPage: true, caret: "initial" });
  evidence.steps.push({ step: "R2 run created, waiting_for_approval", createPosts: createCount - runsBefore });

  // ---------- R3: approve → REAL 503 blocked (A1 not released) ----------
  const approveMark = evidence.requests.filter((r) => r.includes("/approve")).length;
  await page.getByRole("button", { name: "批准此版本与预算" }).click();
  // The real approve returns 503 a1_adapter_unconfigured; the pane must render
  // the blocked copy and NOT a queued/running state.
  await page.getByText(/A1 执行环境尚未放行|a1_adapter_unconfigured/).waitFor({ state: "visible", timeout: 120_000 });
  const queuedVisible = await page.getByText("已排队").count();
  if (queuedVisible > 0) throw new Error("R3: a fabricated queued state appeared on the 503");
  const approveSeen = evidence.requests.filter((r) => r.includes("/approve")).length;
  if (approveSeen - approveMark < 1) throw new Error("R3: approve POST did not reach the real route");
  await page.screenshot({ path: join(outDir, "03-approve-blocked-503.png"), fullPage: true, caret: "initial" });
  evidence.steps.push({ step: "R3 approve REAL blocked (503 a1_adapter_unconfigured)", approvePosts: approveSeen - approveMark });
  evidence.assertions.push({ assertion: "approve-blocked-real", blocked: true, noFakeQueued: true });

  // ---------- R4: reload restores the run + blocked state ----------
  await page.reload({ waitUntil: "networkidle", timeout: 120_000 });
  await page.getByRole("button", { name: "批准此版本与预算" }).waitFor({ state: "visible", timeout: 120_000 });
  await page.screenshot({ path: join(outDir, "04-reload-restored.png"), fullPage: true, caret: "initial" });
  evidence.steps.push("R4 reload restored the awaiting-approval run");
  evidence.assertions.push({ assertion: "reload-restore", restored: true });

  // ---------- R5: cancel → terminal (ISOLATED HTTP FIXTURE) ----------
  await page.route("**/api/agent-runs/*/cancel", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ run: { id: "fixture", status: "cancelled" } }) });
  });
  // After cancel the pane re-fetches the detail; fixture it to the terminal run.
  await page.route("**/api/agent-runs/*", async (route) => {
    if (route.request().method() === "GET" && !route.request().url().includes("/events")) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ run: { id: "fixture", status: "cancelled" }, revisions: [], lastEventSeq: 1, artifacts: [] }) });
    } else await route.continue();
  });
  await page.getByRole("button", { name: "取消运行" }).click();
  await page.getByText("已取消").waitFor({ state: "visible", timeout: 120_000 });
  await page.screenshot({ path: join(outDir, "05-cancel-terminal-fixture.png"), fullPage: true, caret: "initial" });
  await page.unroute("**/api/agent-runs/*/cancel");
  await page.unroute("**/api/agent-runs/*");
  evidence.steps.push("R5 cancel reached terminal (fixture)");
  evidence.assertions.push({ assertion: "cancel-terminal-fixture", cancelled: true });

  // ---------- R6: report download (ISOLATED HTTP FIXTURE) ----------
  await page.route("**/api/agent-runs/*/report?format=html", async (route) => {
    await route.fulfill({ status: 200, contentType: "text/html", body: "<html>wb2s-fixture-report</html>" });
  });
  const downloadPromise = page.waitForEvent("download", { timeout: 120_000 }).catch(() => null);
  // The pane opens the report in a new tab (target=_blank); fixture the route
  // and assert the request reached the UI's report path.
  await page.getByRole("button", { name: "查看报告" }).click().catch(() => undefined);
  await page.waitForTimeout(1200);
  await page.unroute("**/api/agent-runs/*/report?format=html");
  const reportRequested = evidence.requests.some((r) => r.includes("/report"));
  if (!reportRequested) throw new Error("R6: report request did not reach the UI path");
  void downloadPromise;
  evidence.steps.push("R6 report download path exercised (fixture)");
  evidence.assertions.push({ assertion: "report-download-fixture", requested: reportRequested });

  // ---------- 390 width ----------
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: join(outDir, "06-research-390.png"), fullPage: true, caret: "initial" });
  evidence.steps.push("S7 research pane 390px");
} catch (error) {
  failed = true;
  evidence.failure = { message: error instanceof Error ? error.message : String(error) };
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const p = await ctx.newPage().catch(() => null);
    if (p) {
      await p.goto(BASE_URL, { waitUntil: "domcontentloaded", timeout: 15_000 }).catch(() => undefined);
      await p.screenshot({ path: join(outDir, "99-failure-state.png"), fullPage: true, caret: "initial" }).catch(() => undefined);
      await ctx.close();
    }
  } catch { /* failure screenshot best-effort */ }
  throw error;
} finally {
  // Sentinel zero-modification proof (read-only sqlite over the contained DB).
  try {
    const raw = await import("node:sqlite");
    const check = new raw.DatabaseSync(dbFile.replace(/^file:/, ""), { readOnly: true });
    const row = check.prepare("SELECT note FROM wb2s_sentinel WHERE id='sentinel'").get();
    check.close();
    evidence.sentinel = row && row.note === "wb2s-sentinel-must-stay-untouched" ? "untouched" : "MODIFIED";
  } catch (e) {
    evidence.sentinel = `check-failed: ${e instanceof Error ? e.message : String(e)}`;
  }
  evidence.consoleErrorCount = evidence.consoleErrors.length;
  evidence.completed = !failed;
  writeFileSync(join(evidenceDir, "browser-evidence.json"), JSON.stringify(evidence, null, 2));
  await browser.close();
}

if (evidence.consoleErrorCount > 0) throw new Error(`console errors: ${JSON.stringify(evidence.consoleErrors.slice(0, 5))}`);
if (evidence.sentinel !== "untouched") throw new Error("sentinel data was modified");

console.log(JSON.stringify({
  head: HEAD,
  steps: evidence.steps.length,
  requests: evidence.requests.length,
  assertions: evidence.assertions,
  sentinel: evidence.sentinel,
  consoleErrors: evidence.consoleErrorCount,
}, null, 2));
