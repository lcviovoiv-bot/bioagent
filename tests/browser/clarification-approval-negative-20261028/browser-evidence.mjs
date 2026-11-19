/**
 * Real Next routes, browser session and a disposable SQLite database.
 * A deterministic chat path and seeded events are used; no real model/worker runs.
 * This script never loads an existing .env or uses a supplied DATABASE_URL.
 */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { spawn, spawnSync } from "node:child_process";
import { createConnection, createServer } from "node:net";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, readdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { seedDatabase } from "./seed.mjs";

// 这两个路径过去各写死过一台机器的绝对路径；缺变量当场报错，比静默写到死路径好。
function requiredEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

const root = process.cwd();
const require = createRequire(join(root, "package.json"));
const toolDir = requiredEnv("BIOMNI_PLAYWRIGHT_DIR");
const { chromium } = createRequire(join(toolDir, "package.json"))("playwright-core");
const chrome = process.env.BIOMNI_CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const tempParent = realpathSync(tmpdir());
const outputDir = process.env.BIOMNI_EVIDENCE_DIR
  ? resolve(process.env.BIOMNI_EVIDENCE_DIR)
  : mkdtempSync(join(tempParent, "biomni-browser-evidence-"));
mkdirSync(outputDir, { recursive: true });
assert.equal(readdirSync(outputDir).length, 0, "evidence directory must be empty");
const fixtureDir = mkdtempSync(join(tempParent, "biomni-real-clarification-"));
const dbPath = join(fixtureDir, "fixture.db");
const dbUrl = `file:${dbPath.replaceAll("\\", "/")}`;
const git = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" });
assert.equal(git.status, 0, "git revision is required for traceable evidence");
const digest = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const stableJson = (value) => Array.isArray(value) ? `[${value.map(stableJson).join(",")}]` : value && typeof value === "object" ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}` : JSON.stringify(value) ?? "null";
const evidence = {
  revision: git.stdout.trim(),
  nodeVersion: process.version,
  scope: "Real Chrome + Next routes + isolated SQLite and session cookie; seeded durable run, deterministic chat, no real worker or model.",
  files: {
    browser: digest(fileURLToPath(import.meta.url)),
    seed: digest(join(root, "tests/browser/clarification-approval-negative-20261028/seed.mjs")),
    lockfile: digest(join(root, "package-lock.json")),
    workbench: digest(join(root, "src/components/workbench/biomni/BiomniWorkbench.tsx")),
    chatRoute: digest(join(root, "src/app/api/chat/route.ts")),
    eventsRoute: digest(join(root, "src/app/api/agent-runs/[id]/events/route.ts")),
  },
  assertions: [], blockedExternalOrigins: [], pageErrors: [],
};
const mark = (name, detail = {}) => evidence.assertions.push({ name, passed: true, ...detail });
let prisma, next, browser, context, otherContext, page, port, serverLog = "";

function runPrisma(args, env) {
  const result = spawnSync(process.execPath, [join(root, "node_modules/prisma/build/index.js"), ...args], {
    cwd: root, env, encoding: "utf8", timeout: 180000, windowsHide: true,
  });
  if (result.error || result.status !== 0) throw new Error(`prisma ${args[0]} failed: ${(result.stderr || result.stdout || String(result.error)).slice(-3000)}`);
}

async function freePort() {
  const listener = createServer();
  await new Promise((resolveListen, reject) => listener.once("error", reject).listen(0, "127.0.0.1", resolveListen));
  const port = listener.address().port;
  await new Promise((resolveClose, reject) => listener.close((error) => error ? reject(error) : resolveClose()));
  return port;
}

async function waitForServer(url, startOffset = 0) {
  const deadline = Date.now() + Number(process.env.BIOMNI_BROWSER_NAV_TIMEOUT || 300000);
  while (Date.now() < deadline) {
    if (next.exitCode !== null) throw new Error(`Next exited ${next.exitCode}: ${serverLog.slice(-3000)}`);
    if (/Ready in/i.test(serverLog.slice(startOffset)) && await portIsListening(Number(new URL(url).port))) return;
    await delay(1000);
  }
  throw new Error(`Next readiness timed out: ${serverLog.slice(-3000)}`);
}

async function stopServer() {
  if (!next || next.exitCode !== null) return;
  if (process.platform === "win32") {
    const result = spawnSync("taskkill.exe", ["/PID", String(next.pid), "/T", "/F"], { windowsHide: true, encoding: "utf8", timeout: 15000 });
    if (result.status !== 0 && next.exitCode === null) throw new Error("could not stop the owned Next process tree");
  } else {
    next.kill("SIGTERM");
  }
  await Promise.race([new Promise((done) => next.once("exit", done)), delay(10000)]);
  if (next.exitCode === null && next.signalCode === null) throw new Error("owned Next process did not exit");
}

async function portIsListening(portNumber) {
  return new Promise((done) => {
    const socket = createConnection({ host: "127.0.0.1", port: portNumber });
    socket.setTimeout(1000);
    socket.once("connect", () => { socket.destroy(); done(true); });
    socket.once("error", () => done(false));
    socket.once("timeout", () => { socket.destroy(); done(false); });
  });
}

try {
  assert.equal(dirname(realpathSync(fixtureDir)), tempParent);
  assert.match(basename(fixtureDir), /^biomni-real-clarification-/);
  for (const name of [".env", ".env.local", ".env.development", ".env.development.local", "prisma/.env"]) {
    assert.equal(existsSync(join(root, name)), false, `refusing to load ${name}`);
  }
  const cleanEnv = Object.fromEntries(["PATH", "SystemRoot", "WINDIR", "TEMP", "TMP", "USERPROFILE", "LOCALAPPDATA"].filter((key) => process.env[key]).map((key) => [key, process.env[key]]));
  Object.assign(cleanEnv, {
    DATABASE_URL: dbUrl, SESSION_SECRET: randomBytes(32).toString("hex"),
    BIOMNI_TEST_MODE: "1", BIOMNI_GATEWAY_TEST_MODE: "0", BIOMNI_CONTROL_PROXY: "0",
    BIOMNI_CHAT_LLM: "0", BIOMNI_AGENT_PIPELINES: "", BIOMNI_HPC_POLLER: "0",
    BIOMNI_NOTIFY_ALLOW_IN_TESTS: "0", HPC_ADAPTER: "mock", NEXT_TELEMETRY_DISABLED: "1",
    NODE_ENV: "development", NO_PROXY: "localhost,127.0.0.1,::1",
  });
  writeFileSync(dbPath, "", { flag: "wx" });
  runPrisma(["generate", "--schema", "prisma/schema.prisma"], cleanEnv);
  runPrisma(["db", "push", "--schema", "prisma/schema.prisma", "--skip-generate"], cleanEnv);
  const { PrismaClient } = require("@prisma/client");
  prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
  const fixture = await seedDatabase(prisma);
  const before = {
    plans: await prisma.analysisPlan.count(), jobs: await prisma.job.count(),
    bills: await prisma.taskBill.count(), runs: await prisma.agentRun.count(),
    revisions: await prisma.agentPlanRevision.count(), approved: await prisma.agentPlanRevision.count({ where: { status: "approved" } }),
    ledger: await prisma.walletLedger.count(), events: await prisma.agentRunEvent.count(), invocations: await prisma.agentToolInvocation.count(),
    executionLedger: await prisma.executionLedger.count(), reservations: await prisma.organizationUsageReservation.count(),
    runRecords: await prisma.agentRun.findMany({ orderBy: { id: "asc" } }),
    wallet: await prisma.userWallet.findUniqueOrThrow({ where: { userId: fixture.ids.owner }, select: { availableFen: true, frozenFen: true } }),
  };
  port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const startServer = async () => {
    serverLog += "\n--- server start ---\n";
    const startOffset = serverLog.length;
    next = spawn(process.execPath, [join(root, "node_modules/next/dist/bin/next"), "dev", "--webpack", "--hostname", "127.0.0.1", "--port", String(port)], {
      cwd: root, env: cleanEnv, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
    });
    next.stdout.on("data", (chunk) => { serverLog += chunk.toString(); });
    next.stderr.on("data", (chunk) => { serverLog += chunk.toString(); });
    await waitForServer(base, startOffset);
  };
  await startServer();
  const unauth = await fetch(`${base}/api/chat?conversationId=${fixture.ids.conversationA}`, { signal: AbortSignal.timeout(240000) });
  assert.equal(unauth.status, 401);

  browser = await chromium.launch({ executablePath: chrome, headless: true, args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1"] });
  context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  otherContext = await browser.newContext();
  // Forward HMR during initial development compilation. After setup, suppress
  // only server-to-browser HMR messages so a restart does not reload the page.
  let devHotReloadConnections = 0;
  let suppressHotReload = false;
  await context.routeWebSocket((url) => url.host === new URL(base).host && url.pathname === "/_next/hmr", (socket) => {
    devHotReloadConnections += 1;
    const server = socket.connectToServer();
    server.onMessage((message) => { if (!suppressHotReload) socket.send(message); });
  });
  context.setDefaultTimeout(180000);
  otherContext.setDefaultTimeout(180000);
  for (const ctx of [context, otherContext]) {
    await ctx.route((url) => url.origin !== base, async (route) => {
      evidence.blockedExternalOrigins.push(new URL(route.request().url()).origin);
      await route.abort();
    });
  }
  for (const [ctx, phone] of [[context, fixture.phones.owner], [otherContext, fixture.phones.other]]) {
    const login = await ctx.request.post(`${base}/api/auth/login`, { data: { phone, password: fixture.password }, timeout: 180000 });
    assert.equal(login.status(), 200, "actual session login must succeed");
    assert.ok((await ctx.cookies()).some((cookie) => cookie.name === "zs_session"));
  }
  mark("real session login and unauthenticated rejection", { unauthenticatedStatus: 401 });

  page = await context.newPage();
  page.on("pageerror", (error) => evidence.pageErrors.push(error.message));
  const historyResponse = (conversationId) => page.waitForResponse((res) => {
    const url = new URL(res.url());
    return url.pathname === "/api/chat" && url.searchParams.get("conversationId") === conversationId && res.request().method() === "GET" && res.ok();
  }, { timeout: 180000 });
  await Promise.all([
    historyResponse(fixture.ids.conversationA),
    page.goto(`${base}/workbench/t/${fixture.ids.conversationA}`, { waitUntil: "domcontentloaded", timeout: 300000 }),
  ]);
  const sendQuestion = async (conversationId) => {
    const composer = page.locator("textarea").first();
    await composer.fill("帮我做个 RNA-seq 差异分析");
    // The server-rendered textarea exists before hydration. Wait for React's
    // state-driven button to enable before sending, so the input is not lost.
    await page.waitForFunction(() => [...document.querySelectorAll("button")].some((button) => ["发送", "Send"].includes(button.getAttribute("aria-label")) && !button.disabled));
    const [response] = await Promise.all([
      page.waitForResponse((res) => new URL(res.url()).pathname === "/api/chat" && res.request().method() === "POST", { timeout: 90000 }),
      composer.press("Enter"),
    ]);
    assert.equal(response.status(), 200);
    assert.equal(response.request().postDataJSON().conversationId, conversationId);
    const body = await response.json();
    const card = body.cards?.find((value) => value.kind === "clarification");
    assert.ok(card?.id && card.questions?.length, "server must return a real clarification card");
    const locator = page.locator(`[data-clarification-card="${card.id}"]`);
    await locator.waitFor({ timeout: 30000 });
    assert.equal(await locator.getAttribute("data-clarification-status"), "pending");
    return { card, locator };
  };
  const first = await sendQuestion(fixture.ids.conversationA);
  const persisted = await context.request.get(`${base}/api/chat?conversationId=${fixture.ids.conversationA}`);
  const history = await persisted.json();
  assert.ok(history.messages.some((m) => m.clarificationState?.cardId === first.card.id && m.clarificationState.status === "pending"));
  assert.ok(await prisma.message.count({ where: { conversationId: fixture.ids.conversationA } }) >= 2);
  mark("real query persists a pending clarification card");

  for (const question of first.card.questions.filter((q) => q.required)) {
    const control = first.locator.locator("p").filter({ hasText: question.title }).first().locator("..");
    if (question.type === "text") await control.locator("textarea").fill("治疗组和对照组");
    else if (question.options?.length) await control.getByRole("button", { name: question.options[0].label, exact: true }).click();
    else await control.locator("input").fill("测试回答");
  }
  const [submit] = await Promise.all([
    page.waitForResponse((res) => {
      if (new URL(res.url()).pathname !== "/api/chat" || res.request().method() !== "POST") return false;
      try { return Boolean(res.request().postDataJSON().clarification); } catch { return false; }
    }, { timeout: 90000 }),
    first.locator.getByRole("button", { name: "提交", exact: true }).click(),
  ]);
  assert.equal(submit.status(), 200);
  await page.locator(`[data-clarification-card="${first.card.id}"][data-clarification-status="submitted"]`).waitFor({ timeout: 30000 });
  const authoritative = await (await context.request.get(`${base}/api/chat?conversationId=${fixture.ids.conversationA}`)).json();
  assert.ok(authoritative.messages.some((m) => m.clarificationState?.cardId === first.card.id && m.clarificationState.status === "submitted"));
  await page.reload({ waitUntil: "domcontentloaded" });
  const restored = page.locator(`[data-clarification-card="${first.card.id}"][data-clarification-status="submitted"]`);
  await restored.waitFor({ timeout: 30000 });
  assert.equal(await restored.getByRole("button", { name: "提交", exact: true }).count(), 0);
  await page.screenshot({ path: join(outputDir, "submitted-after-reload.png"), fullPage: true });
  mark("real submission survives reload in persisted server state");

  const afterClarification = {
    plans: await prisma.analysisPlan.count(), jobs: await prisma.job.count(),
    bills: await prisma.taskBill.count(), runs: await prisma.agentRun.count(),
    revisions: await prisma.agentPlanRevision.count(), approved: await prisma.agentPlanRevision.count({ where: { status: "approved" } }),
    ledger: await prisma.walletLedger.count(), events: await prisma.agentRunEvent.count(), invocations: await prisma.agentToolInvocation.count(),
    executionLedger: await prisma.executionLedger.count(), reservations: await prisma.organizationUsageReservation.count(),
    runRecords: await prisma.agentRun.findMany({ orderBy: { id: "asc" } }),
    wallet: await prisma.userWallet.findUniqueOrThrow({ where: { userId: fixture.ids.owner }, select: { availableFen: true, frozenFen: true } }),
  };
  assert.deepEqual(afterClarification, before, "UI clarification must not create plans, runs, approvals or execution/billing effects");
  mark("UI clarification has no plan, approval, run, wallet or execution side effects");

  // Independent fixture: submit a stale hash to an existing pending revision.
  // The clarification above does not mutate or invalidate this revision.
  const plan = await prisma.analysisPlan.create({ data: {
    userId: fixture.ids.owner, projectId: fixture.ids.project, pipelineId: "biomni-v1", status: "locked",
    paramsJson: "{}", cpus: 1, memMb: 512, timeSec: 30, sampleCount: 1, estimateFen: 0,
  } });
  const budget = { cpuSeconds: 30, memoryMb: 512, maxToolCalls: 1, maxCostFen: 100 };
  const inputHash = createHash("sha256").update(stableJson({ planId: plan.id, projectId: plan.projectId, pipelineId: plan.pipelineId, params: {}, cpus: plan.cpus, memMb: plan.memMb, timeSec: plan.timeSec, sampleCount: plan.sampleCount, files: [] })).digest("hex");
  const run = await prisma.agentRun.create({ data: {
    userId: fixture.ids.owner, projectId: fixture.ids.project, planId: plan.id, status: "waiting_for_approval",
    engineVersion: "fixture", idempotencyKey: "negative-approval-fixture", inputHash, budgetJson: JSON.stringify(budget),
  } });
  const warning = "独立测试警告：样本数量较少";
  const scientificReview = { checks: [{ name: "样本数量", status: "warn", detail: warning }], warnings: [warning], acknowledgedWarnings: [], submittable: false };
  const revision = await prisma.agentPlanRevision.create({ data: {
    runId: run.id, revision: 1, status: "awaiting_approval", inputHash,
    planJson: JSON.stringify({ planId: plan.id, pipelineId: plan.pipelineId, params: {}, cpus: 1, memMb: 512, timeSec: 30, scientificReview }),
    budgetJson: JSON.stringify(budget),
  } });
  const approvalState = async () => ({
    run: await prisma.agentRun.findUniqueOrThrow({ where: { id: run.id } }),
    revision: await prisma.agentPlanRevision.findUniqueOrThrow({ where: { id: revision.id } }),
    wallet: await prisma.userWallet.findUniqueOrThrow({ where: { userId: fixture.ids.owner } }),
    jobs: await prisma.job.count(), bills: await prisma.taskBill.count(), ledger: await prisma.walletLedger.count(),
    events: await prisma.agentRunEvent.count(), invocations: await prisma.agentToolInvocation.count(),
    executionLedger: await prisma.executionLedger.count(), reservations: await prisma.organizationUsageReservation.count(),
  });
  const approvalBefore = await approvalState();
  const rejection = await context.request.post(`${base}/api/agent-runs/${run.id}/plans/1/approve`, {
    data: { inputHash: "stale-fixture-input-hash", budget, acknowledgedWarnings: [] }, timeout: 180000,
  });
  assert.equal(rejection.status(), 409);
  assert.deepEqual(await rejection.json(), { error: "input_hash_mismatch" });
  assert.deepEqual(await approvalState(), approvalBefore, "rejected stale approval must not freeze funds or execute");
  mark("independent pending revision rejects a stale input hash without side effects", { status: 409, error: "input_hash_mismatch" });
  // Change the independently seeded plan, not the clarification. The old
  // matching run/revision hash must now fail the authoritative plan rehash.
  await prisma.analysisPlan.update({ where: { id: plan.id }, data: { paramsJson: JSON.stringify({ fixtureRevision: 2 }) } });
  const changedBefore = await approvalState();
  const changed = await context.request.post(`${base}/api/agent-runs/${run.id}/plans/1/approve`, {
    data: { inputHash, budget, acknowledgedWarnings: [] }, timeout: 180000,
  });
  assert.equal(changed.status(), 409);
  assert.deepEqual(await changed.json(), { error: "plan_inputs_changed" });
  assert.deepEqual(await approvalState(), changedBefore, "plan change must not approve, freeze funds or execute");
  mark("changed plan rejects the matching old revision hash without side effects", { status: 409, error: "plan_inputs_changed" });
  // Exercise the warning state in the actual research UI. These fixtures are
  // independent of clarification and never invoke the approval action.
  await page.goto(`${base}/workbench/research`, { waitUntil: "domcontentloaded", timeout: 300000 });
  const runButton = (id) => page.getByRole("button", { name: new RegExp(id.slice(-12)) }).first();
  const refreshRun = async (id) => {
    const [response] = await Promise.all([
      page.waitForResponse((res) => new URL(res.url()).pathname === `/api/agent-runs/${id}` && res.request().method() === "GET" && res.ok(), { timeout: 180000 }),
      runButton(id).click(),
    ]);
    const data = await response.json();
    const button = await runButton(id).elementHandle();
    await page.waitForFunction((element) => !element.disabled, button, { timeout: 30000 });
    return data;
  };
  const warningCheckbox = page.getByRole("checkbox", { name: `我已阅读并接受此警告：${warning}` });
  await refreshRun(run.id);
  await warningCheckbox.waitFor();
  assert.equal(await warningCheckbox.isChecked(), false);
  await warningCheckbox.check();
  assert.equal(await warningCheckbox.isChecked(), true);
  const sameRevision = await refreshRun(run.id);
  assert.equal(sameRevision.revisions.find((r) => r.status === "awaiting_approval").revision, 1);
  assert.equal(await warningCheckbox.isChecked(), true, "same run and revision refresh must retain acknowledgement");
  await refreshRun(fixture.ids.run);
  await page.getByText("方法与预算审核 · 版本 1").waitFor({ state: "hidden" });
  await refreshRun(run.id);
  await warningCheckbox.waitFor();
  assert.equal(await warningCheckbox.isChecked(), false, "switching away and back must clear acknowledgement");
  await warningCheckbox.check();
  await prisma.$transaction([
    prisma.agentPlanRevision.update({ where: { id: revision.id }, data: { status: "superseded" } }),
    prisma.agentPlanRevision.create({ data: { runId: run.id, revision: 2, status: "awaiting_approval", inputHash,
      planJson: revision.planJson, budgetJson: revision.budgetJson } }),
  ]);
  const nextRevision = await refreshRun(run.id);
  assert.equal(nextRevision.revisions.find((r) => r.status === "awaiting_approval").revision, 2);
  await page.getByText("方法与预算审核 · 版本 2").waitFor();
  assert.equal(await warningCheckbox.isChecked(), false, "revision change must clear acknowledgement");
  await page.screenshot({ path: join(outputDir, "revision-warning-reset.png"), fullPage: true });
  mark("warning acknowledgement follows selected run and revision", { sameRevisionRetained: true, runSwitchCleared: true, revisionChangeCleared: true });
  assert.deepEqual(evidence.pageErrors, []);
  assert.deepEqual(evidence.blockedExternalOrigins, []);
  evidence.completed = true;
} catch (error) {
  evidence.completed = false;
  evidence.failure = String(error.stack || error);
  await page?.screenshot({ path: join(outputDir, "failure.png"), fullPage: true }).catch(() => {});
  process.exitCode = 1;
} finally {
  await otherContext?.close().catch(() => {});
  await context?.close().catch(() => {});
  await browser?.close().catch(() => {});
  try {
    await stopServer();
    if (next && port && await portIsListening(port)) throw new Error("test port remains occupied; fixture retained for inspection");
  } catch (error) { evidence.completed = false; evidence.cleanupError = String(error); process.exitCode = 1; }
  await prisma?.$disconnect().catch(() => {});
  writeFileSync(join(outputDir, "next-server.log"), serverLog);
  try {
    if (evidence.cleanupError) throw new Error("fixture retained because server cleanup was not confirmed");
    if (dirname(realpathSync(fixtureDir)) !== tempParent || !/^biomni-real-clarification-/.test(basename(fixtureDir))) throw new Error("fixture path verification failed");
    rmSync(fixtureDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  } catch (error) { evidence.completed = false; evidence.cleanupError = String(error); process.exitCode = 1; }
  evidence.fixtureRemoved = !existsSync(fixtureDir);
  writeFileSync(join(outputDir, "browser-evidence.json"), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify({ outputDir, completed: evidence.completed, assertions: evidence.assertions, failure: evidence.failure, cleanupError: evidence.cleanupError }, null, 2));
}
