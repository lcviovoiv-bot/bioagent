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
import { seedDatabase, decision } from "./seed.mjs";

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
const fixtureDir = mkdtempSync(join(tempParent, "biomni-resource-decision-"));
const dbPath = join(fixtureDir, "fixture.db");
const dbUrl = `file:${dbPath.replaceAll("\\", "/")}`;
const git = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" });
assert.equal(git.status, 0, "git revision is required for traceable evidence");
const digest = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const evidence = {
  revision: git.stdout.trim(),
  nodeVersion: process.version,
  scope: "Real Chrome + Next HTTP SSE + isolated SQLite and session cookie; fixture-inserted events, no real worker or A1.",
  files: {
    browser: digest(fileURLToPath(import.meta.url)),
    seed: digest(join(root, "tests/browser/resource-decision-20261028/seed.mjs")),
    lockfile: digest(join(root, "package-lock.json")),
    timeline: digest(join(root, "src/components/workbench/RunTimeline.tsx")),
    researchPane: digest(join(root, "src/components/workbench/ResearchRunPane.tsx")),
    client: digest(join(root, "src/lib/agent/use-run-events.ts")),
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
  assert.match(basename(fixtureDir), /^biomni-resource-decision-/);
  for (const name of [".env", ".env.local", ".env.development", ".env.development.local", "prisma/.env"]) {
    assert.equal(existsSync(join(root, name)), false, `refusing to load ${name}`);
  }
  const cleanEnv = Object.fromEntries(["PATH", "SystemRoot", "WINDIR", "TEMP", "TMP", "USERPROFILE", "LOCALAPPDATA"].filter((key) => process.env[key]).map((key) => [key, process.env[key]]));
  Object.assign(cleanEnv, {
    DATABASE_URL: dbUrl, SESSION_SECRET: randomBytes(32).toString("hex"),
    BIOMNI_TEST_MODE: "1", BIOMNI_GATEWAY_TEST_MODE: "0", BIOMNI_CONTROL_PROXY: "0",
    BIOMNI_CHAT_LLM: "0", BIOMNI_AGENT_PIPELINES: "", BIOMNI_HPC_POLLER: "0",
    BIOMNI_NOTIFY_ALLOW_IN_TESTS: "0", HPC_ADAPTER: "mock", NEXT_TELEMETRY_DISABLED: "1",
    BIOMNI_EVENT_PAGE_SIZE: "2", BIOMNI_EVENT_POLL_MS: "100", NODE_ENV: "development", NO_PROXY: "localhost,127.0.0.1,::1",
  });
  writeFileSync(dbPath, "", { flag: "wx" });
  runPrisma(["generate", "--schema", "prisma/schema.prisma"], cleanEnv);
  runPrisma(["db", "push", "--schema", "prisma/schema.prisma", "--skip-generate"], cleanEnv);
  const { PrismaClient } = require("@prisma/client");
  prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
  const fixture = await seedDatabase(prisma);
  port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const startServer = async () => {
    serverLog += "\n--- server start ---\n"; const offset = serverLog.length;
    next = spawn(process.execPath, [join(root, "node_modules/next/dist/bin/next"), "dev", "--webpack", "--hostname", "127.0.0.1", "--port", String(port)], { cwd: root, env: cleanEnv, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    next.stdout.on("data", chunk => { serverLog += chunk.toString(); }); next.stderr.on("data", chunk => { serverLog += chunk.toString(); });
    await waitForServer(base, offset);
  };
  await startServer();
  browser = await chromium.launch({ executablePath: chrome, headless: true, args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1"] });
  context = await browser.newContext({ viewport: { width: 1400, height: 1000 } }); otherContext = await browser.newContext();
  let hotConnections = 0, suppressHotReload = false;
  await context.routeWebSocket(url => url.host === new URL(base).host && url.pathname === "/_next/hmr", socket => { hotConnections++; const server = socket.connectToServer(); server.onMessage(message => { if (!suppressHotReload) socket.send(message); }); });
  for (const ctx of [context, otherContext]) {
    ctx.setDefaultTimeout(120000);
    await ctx.route(url => url.origin !== base, async route => { evidence.blockedExternalOrigins.push(new URL(route.request().url()).origin); await route.abort(); });
  }
  for (const [ctx, phone] of [[context, fixture.phones.owner], [otherContext, fixture.phones.other]]) {
    const res = await ctx.request.post(`${base}/api/auth/login`, { data: { phone, password: fixture.password }, timeout: 180000 });
    assert.equal(res.status(), 200); assert.ok((await ctx.cookies()).some(cookie => cookie.name === "zs_session"));
  }
  const streamPath = `/api/agent-runs/${fixture.ids.run}/events`;
  const read = async (path, options = {}) => { const res = await context.request.get(`${base}${path}`, options); assert.equal(res.status(), 200); return [...(await res.text()).matchAll(/^id: (\d+)$/gm)].map(m => Number(m[1])); };
  assert.deepEqual(await read(`${streamPath}?after=0`), [1, 2, 3]);
  assert.deepEqual(await read(`${streamPath}?after=1`), [2, 3]);
  assert.deepEqual(await read(`${streamPath}?after=0`, { headers: { "Last-Event-ID": "2" } }), [3]);
  assert.equal((await otherContext.request.get(`${base}${streamPath}`)).status(), 404);
  await assert.rejects(prisma.agentRunEvent.create({ data: { runId: fixture.ids.run, seq: 1, type: "progress", payloadJson: "{}" } }));
  mark("real HTTP SSE drains pages in sequence and resumes with query/header cursor", { pageSize: 2, inserted: [3, 1, 2], streamed: [1, 2, 3], duplicateSeqRejected: true });
  page = await context.newPage(); page.on("pageerror", error => evidence.pageErrors.push(error.message));
  await page.goto(`${base}/workbench/research`, { waitUntil: "domcontentloaded", timeout: 300000 });
  const selectRun = id => page.getByRole("button", { name: new RegExp(id.slice(-12)) }).first().click();
  const timeline = page.getByRole("region", { name: "运行事件时间线", exact: true });
  await selectRun(fixture.ids.run); await timeline.locator('[data-seq="3"]').waitFor({ timeout: 120000 });
  for (const [seq, choice, resource] of [[1, "selected", "selected-resource"], [2, "rejected", "rejected-resource"]]) {
    const row = timeline.locator(`[data-seq="${seq}"]`);
    for (const value of ["resource_decision_v2", choice, "source: reference_registry", `resourceId: ${resource}`, "version: fixture-v1", `manifestSha256: ${"c".repeat(64)}`]) assert.ok((await row.innerText()).includes(value), `missing ${value}`);
  }
  assert.deepEqual(await timeline.locator("[data-seq]").evaluateAll(nodes => nodes.map(n => Number(n.getAttribute("data-seq")))), [1, 2, 3]);
  await page.screenshot({ path: join(outputDir, "decision-timeline.png"), fullPage: true });
  await selectRun(fixture.ids.otherRun); await timeline.getByText("resourceId: other-resource").waitFor(); assert.equal(await timeline.getByText("resourceId: selected-resource").count(), 0);
  // Delay the real response to the terminal auto-refresh until after the user
  // selects another run. This proxies the actual server response, not a fixture
  // response, and forces the stale-result race deterministically.
  let releaseOldRefresh, oldRefreshStarted;
  const holdOldRefresh = new Promise(resolve => { releaseOldRefresh = resolve; });
  const oldRefreshSeen = new Promise(resolve => { oldRefreshStarted = resolve; });
  let oldDetailRequests = 0;
  const detailPath = `/api/agent-runs/${fixture.ids.run}`;
  const isOldDetail = url => url.origin === base && url.pathname === detailPath;
  const delayOldDetail = async route => {
    oldDetailRequests++;
    if (oldDetailRequests !== 2) return route.continue();
    const response = await route.fetch();
    oldRefreshStarted();
    await holdOldRefresh;
    await route.fulfill({ response });
  };
  await page.route(isOldDetail, delayOldDetail);
  await selectRun(fixture.ids.run); await timeline.getByText("resourceId: selected-resource").waitFor(); assert.equal(await timeline.getByText("resourceId: other-resource").count(), 0);
  await Promise.race([oldRefreshSeen, delay(30000).then(() => { throw new Error("terminal refresh did not start"); })]);
  mark("real UI renders source version selected rejected and switching runs across conversations isolates events");
  const streams = [];
  page.on("response", response => { const url = new URL(response.url()); if (response.status() === 200 && url.pathname === `/api/agent-runs/${fixture.ids.reconnectRun}/events`) streams.push(url.searchParams.get("after")); });
  await selectRun(fixture.ids.reconnectRun); await timeline.getByText("resourceId: live-resource").waitFor();
  const delayedOldResponse = page.waitForResponse(response => new URL(response.url()).pathname === detailPath && response.status() === 200);
  releaseOldRefresh();
  await delayedOldResponse;
  await page.unroute(isOldDetail, delayOldDetail);
  await delay(500);
  await timeline.getByText("resourceId: live-resource").waitFor();
  assert.equal(await timeline.getByText("resourceId: selected-resource").count(), 0);
  mark("delayed real terminal refresh cannot replace the newly selected run");
  // Exercise the error branch: a failed selection must restore and revalidate
  // the previous run, without leaving its refresh guard pointed at the failure.
  const failedDetailPath = `/api/agent-runs/${fixture.ids.otherRun}`;
  const isFailedDetail = url => url.origin === base && url.pathname === failedDetailPath;
  const abortSelection = route => route.abort("failed");
  await page.route(isFailedDetail, abortSelection);
  const previousRevalidation = page.waitForResponse(response => new URL(response.url()).pathname === `/api/agent-runs/${fixture.ids.reconnectRun}` && response.status() === 200);
  await selectRun(fixture.ids.otherRun);
  await previousRevalidation;
  await page.unroute(isFailedDetail, abortSelection);
  await timeline.getByText("resourceId: live-resource").waitFor();
  mark("failed run selection restores and revalidates the previous run");
  assert.deepEqual(streams, [null]);
  const token = randomBytes(16).toString("hex"); await page.evaluate(value => { window.__fixtureDocumentToken = value; }, token); suppressHotReload = true;
  await stopServer(); assert.equal(await portIsListening(port), false);
  await timeline.getByRole("status").getByText("连接中断，正在从断点续传…").waitFor({ timeout: 30000 });
  await prisma.$transaction([
    prisma.agentRunEvent.create({ data: { runId: fixture.ids.reconnectRun, seq: 2, type: "resource_decision_v2", payloadJson: JSON.stringify(decision(fixture.ids.reconnectRun, "fixture-after-restart", "resumed-resource", "rejected")) } }),
    prisma.agentRunEvent.create({ data: { runId: fixture.ids.reconnectRun, seq: 3, type: "completed", payloadJson: JSON.stringify({ message: "fixture completed" }) } }),
    prisma.agentRun.update({ where: { id: fixture.ids.reconnectRun }, data: { status: "completed", endedAt: new Date() } }),
  ]);
  await startServer(); await timeline.getByText("resourceId: resumed-resource").waitFor({ timeout: 120000 });
  assert.equal(await page.evaluate(() => window.__fixtureDocumentToken), token); assert.ok(streams.includes("1"), `expected resume at 1: ${JSON.stringify(streams)}`);
  assert.ok(streams.slice(1).every(cursor => cursor === "1"), `unexpected replay stream: ${JSON.stringify(streams)}`);
  assert.deepEqual(await timeline.locator("[data-seq]").evaluateAll(nodes => nodes.map(n => Number(n.getAttribute("data-seq")))), [1, 2, 3]); assert.ok(hotConnections > 0);
  await page.screenshot({ path: join(outputDir, "decision-after-restart.png"), fullPage: true });
  mark("same mounted browser resumes after server restart without duplicate timeline rows", { streams, hotConnections });
  // Separately stress the browser's wire parser by replaying/reordering frames
  // from a real completed HTTP SSE response. This controlled proxy changes
  // delivery order; the normal transport assertions above never use it.
  let wireMode = "duplicate";
  const isPagedStream = url => url.origin === base && url.pathname === streamPath;
  const replayStream = async route => {
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    const raw = await response.text();
    const frames = raw.split("\n\n");
    const frame = seq => frames.find(value => new RegExp(`^id: ${seq}$`, "m").test(value));
    const one = frame(1), two = frame(2), three = frame(3);
    assert.ok(one && two && three, "real upstream must supply all three frames");
    const reordered = wireMode === "duplicate" ? [one, one, two, three] : [one, three, two];
    await route.fulfill({ response, body: `${reordered.join("\n\n")}\n\n` });
  };
  await page.route(isPagedStream, replayStream);
  await selectRun(fixture.ids.run);
  await timeline.getByText("resourceId: selected-resource").waitFor({ timeout: 120000 });
  await timeline.locator('[data-seq="3"]').waitFor({ timeout: 120000 });
  assert.equal(await timeline.getByText("resourceId: live-resource").count(), 0);
  assert.deepEqual(await timeline.locator("[data-seq]").evaluateAll(nodes => nodes.map(n => Number(n.getAttribute("data-seq")))), [1, 2, 3]);
  await selectRun(fixture.ids.otherRun);
  await timeline.getByText("resourceId: other-resource").waitFor();
  wireMode = "reordered";
  await selectRun(fixture.ids.run);
  await timeline.getByRole("status").getByText(/事件序号从 2 跳到 3/).waitFor({ timeout: 120000 });
  assert.deepEqual(await timeline.locator("[data-seq]").evaluateAll(nodes => nodes.map(n => Number(n.getAttribute("data-seq")))), [1]);
  await page.unroute(isPagedStream, replayStream);
  mark("browser drops replayed wire frames and stops on reordered sequence gaps", { upstream: "real HTTP SSE", delivery: "controlled proxy" });
  const ownerAgain = await browser.newContext();
  try {
    assert.equal((await ownerAgain.request.post(`${base}/api/auth/login`, { data: { phone: fixture.phones.owner, password: fixture.password } })).status(), 200);
    const res = await ownerAgain.request.get(`${base}${streamPath}?after=1`); assert.equal(res.status(), 200);
    assert.deepEqual([...(await res.text()).matchAll(/^id: (\d+)$/gm)].map(m => Number(m[1])), [2, 3]);
  } finally { await ownerAgain.close(); }
  assert.equal((await otherContext.request.get(`${base}/api/agent-runs/${fixture.ids.reconnectRun}/events?after=1`)).status(), 404);
  assert.deepEqual(evidence.pageErrors, []); assert.deepEqual(evidence.blockedExternalOrigins, []); mark("separate owner session resumes persisted events; foreign session denied"); evidence.completed = true;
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
    if (dirname(realpathSync(fixtureDir)) !== tempParent || !/^biomni-resource-decision-/.test(basename(fixtureDir))) throw new Error("fixture path verification failed");
    rmSync(fixtureDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  } catch (error) { evidence.completed = false; evidence.cleanupError = String(error); process.exitCode = 1; }
  evidence.fixtureRemoved = !existsSync(fixtureDir);
  writeFileSync(join(outputDir, "browser-evidence.json"), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify({ outputDir, completed: evidence.completed, assertions: evidence.assertions, failure: evidence.failure, cleanupError: evidence.cleanupError }, null, 2));
}
