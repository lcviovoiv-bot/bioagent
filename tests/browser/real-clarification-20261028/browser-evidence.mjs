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
const evidence = {
  revision: git.stdout.trim(),
  nodeVersion: process.version,
  scope: "Real Chrome + Next routes + isolated SQLite and session cookie; seeded durable run, deterministic chat, no real worker or model.",
  files: {
    browser: digest(fileURLToPath(import.meta.url)),
    seed: digest(join(root, "tests/browser/real-clarification-20261028/seed.mjs")),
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

  await Promise.all([
    historyResponse(fixture.ids.conversationB),
    page.getByText("Fixture conversation B", { exact: true }).first().click(),
  ]);
  await page.waitForURL(`**/workbench/t/${fixture.ids.conversationB}`);
  assert.equal(await page.locator(`[data-clarification-card="${first.card.id}"]`).count(), 0);
  const second = await sendQuestion(fixture.ids.conversationB);
  assert.notEqual(second.card.id, first.card.id);
  await page.getByText("Fixture conversation A", { exact: true }).first().click();
  await page.waitForURL(`**/workbench/t/${fixture.ids.conversationA}`);
  await page.locator(`[data-clarification-card="${first.card.id}"][data-clarification-status="submitted"]`).waitFor();
  assert.equal(await page.locator(`[data-clarification-card="${second.card.id}"]`).count(), 0);
  mark("switching real conversations preserves card ownership and state");

  const denied = await otherContext.request.get(`${base}/api/chat?conversationId=${fixture.ids.conversationA}`);
  assert.equal(denied.status(), 200);
  assert.deepEqual(await denied.json(), { conversationExists: false, messages: [] });
  assert.equal((await otherContext.request.get(`${base}/api/agent-runs/${fixture.ids.run}/events`)).status(), 404);
  const messageCount = await prisma.message.count({ where: { conversationId: fixture.ids.conversationB } });
  const answers = second.card.questions.filter((q) => q.required).map((q) => ({
    questionId: q.id,
    optionIds: q.type !== "text" && q.options?.length ? [q.options[0].id] : [],
    ...(q.type === "text" || !q.options?.length ? { text: "测试回答" } : {}),
  }));
  const clarification = { cardId: second.card.id, submissionId: "fixture-forbidden-submission", answers };
  const foreignPost = await otherContext.request.post(`${base}/api/chat`, { data: { conversationId: fixture.ids.conversationB, clarification } });
  assert.equal(foreignPost.status(), 404);
  const wrongConversation = await context.request.post(`${base}/api/chat`, { data: { conversationId: fixture.ids.conversationA, clarification } });
  assert.equal(wrongConversation.status(), 404);
  const secondHistory = await (await context.request.get(`${base}/api/chat?conversationId=${fixture.ids.conversationB}`)).json();
  assert.ok(secondHistory.messages.some((m) => m.clarificationState?.cardId === second.card.id && m.clarificationState.status === "pending"));
  assert.equal(await prisma.message.count({ where: { conversationId: fixture.ids.conversationB } }), messageCount);
  mark("other accounts and conversations cannot read or submit the owned card or event stream");

  const all = await context.request.get(`${base}/api/agent-runs/${fixture.ids.run}/events?after=0`);
  assert.equal(all.status(), 200);
  const allText = await all.text();
  assert.deepEqual([...allText.matchAll(/^id: (\d+)$/gm)].map((m) => Number(m[1])), [1, 2]);
  const resumed = await context.request.get(`${base}/api/agent-runs/${fixture.ids.run}/events?after=0`, { headers: { "Last-Event-ID": "1" } });
  assert.equal(resumed.status(), 200);
  assert.deepEqual([...(await resumed.text()).matchAll(/^id: (\d+)$/gm)].map((m) => Number(m[1])), [2]);
  const queryResume = await context.request.get(`${base}/api/agent-runs/${fixture.ids.run}/events?after=1`);
  assert.equal(queryResume.status(), 200);
  assert.deepEqual([...(await queryResume.text()).matchAll(/^id: (\d+)$/gm)].map((m) => Number(m[1])), [2]);
  await page.goto(`${base}/workbench/research`, { waitUntil: "domcontentloaded", timeout: 300000 });
  await page.getByRole("button", { name: new RegExp(fixture.ids.run.slice(-12)) }).first().click();
  const timeline = page.getByRole("region", { name: "运行事件时间线", exact: true });
  await timeline.locator('[data-seq="2"]').waitFor({ timeout: 120000 });
  assert.equal(await timeline.locator('[data-seq="1"]').count(), 1);
  assert.equal(await timeline.locator('[data-seq="2"]').count(), 1);
  await page.screenshot({ path: join(outputDir, "real-persisted-events.png"), fullPage: true });
  mark("real persistent SSE resumes after the acknowledged cursor and renders in the browser", { seededEvents: 2 });

  // Keep the same mounted client during offline transport and server restarts.
  const successfulStreams = [];
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (response.status() === 200 && url.pathname === `/api/agent-runs/${fixture.ids.reconnectRun}/events`) successfulStreams.push(url.searchParams.get("after"));
  });
  await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname === `/api/agent-runs/${fixture.ids.reconnectRun}/events` && response.status() === 200, { timeout: 120000 }),
    page.getByRole("button", { name: new RegExp(fixture.ids.reconnectRun.slice(-12)) }).first().click(),
  ]);
  await timeline.locator('[data-seq="1"]').getByText("Reconnect fixture started").waitFor({ timeout: 120000 });
  const documentToken = randomBytes(16).toString("hex");
  await page.evaluate((token) => { window.__fixtureDocumentToken = token; }, documentToken);
  suppressHotReload = true;
  assert.deepEqual(successfulStreams, [null]);
  await context.setOffline(true);
  // Offline emulation can leave an existing stream open: stop the owned
  // server to force the socket to close while the browser remains offline.
  await stopServer();
  assert.equal(await portIsListening(port), false);
  await timeline.getByRole("status").getByText("连接中断，正在从断点续传…").waitFor({ timeout: 30000 });
  await prisma.agentRunEvent.create({ data: { runId: fixture.ids.reconnectRun, seq: 2, type: "progress", payloadJson: JSON.stringify({ message: "Offline progress" }) } });
  await startServer();
  await context.setOffline(false);
  await timeline.locator('[data-seq="2"]').waitFor({ timeout: 120000 });
  assert.equal(await page.evaluate(() => window.__fixtureDocumentToken), documentToken, "browser document must survive the outage");
  assert.ok(successfulStreams.includes("1"), "successful stream must resume after acknowledged event 1");
  assert.ok(successfulStreams.slice(1).every((cursor) => cursor === "1"), "no fresh stream may replay the first event");
  assert.deepEqual(await timeline.locator("[data-seq]").evaluateAll((nodes) => nodes.map((n) => Number(n.getAttribute("data-seq")))), [1, 2]);
  mark("browser offline transport reconnects from cursor without duplicate events", { cursor: 1, events: [1, 2] });

  await stopServer();
  assert.equal(await portIsListening(port), false);
  await timeline.getByRole("status").getByText("连接中断，正在从断点续传…").waitFor({ timeout: 30000 });
  await prisma.$transaction([
    prisma.agentRunEvent.create({ data: { runId: fixture.ids.reconnectRun, seq: 3, type: "completed", payloadJson: JSON.stringify({ message: "Restart completed" }) } }),
    prisma.agentRun.update({ where: { id: fixture.ids.reconnectRun }, data: { status: "completed", endedAt: new Date() } }),
  ]);
  await startServer();
  await timeline.locator('[data-seq="3"]').waitFor({ timeout: 120000 });
  assert.equal(await page.evaluate(() => window.__fixtureDocumentToken), documentToken, "browser document must survive the restart");
  assert.ok(successfulStreams.includes("2"), "successful stream must resume after acknowledged event 2");
  assert.ok(successfulStreams.slice(1).every((cursor) => cursor === "1" || cursor === "2"), "no fresh stream may replay events");
  assert.ok(devHotReloadConnections > 0, "development hot reload must be isolated from the test");
  assert.deepEqual(await timeline.locator("[data-seq]").evaluateAll((nodes) => nodes.map((n) => Number(n.getAttribute("data-seq")))), [1, 2, 3]);
  await timeline.getByRole("status").getByText("已按终态结束").waitFor();
  const foreignAfterRestart = await otherContext.request.get(`${base}/api/agent-runs/${fixture.ids.reconnectRun}/events?after=2`);
  assert.equal(foreignAfterRestart.status(), 404);
  assert.ok(!(await foreignAfterRestart.text()).includes("Restart completed"));
  await page.screenshot({ path: join(outputDir, "recovered-after-restart.png"), fullPage: true });
  mark("server restart resumes persisted events once and preserves account isolation", { cursor: 2, events: [1, 2, 3], foreignStatus: 404, devHotReloadConnections });

  const after = {
    plans: await prisma.analysisPlan.count(), jobs: await prisma.job.count(),
    bills: await prisma.taskBill.count(), runs: await prisma.agentRun.count(),
    wallet: await prisma.userWallet.findUniqueOrThrow({ where: { userId: fixture.ids.owner }, select: { availableFen: true, frozenFen: true } }),
  };
  assert.deepEqual(after, before, "clarification must not create plans, jobs, bills, runs or freeze funds");
  assert.deepEqual(evidence.pageErrors, []);
  assert.deepEqual(evidence.blockedExternalOrigins, []);
  mark("clarification produces no execution or billing side effects");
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
