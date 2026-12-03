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
import { seedDatabase } from "../clarification-approval-negative-20261028/seed.mjs";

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
  : mkdtempSync(join(tempParent, "biomni-completion-evidence-"));
mkdirSync(outputDir, { recursive: true });
assert.equal(readdirSync(outputDir).length, 0, "evidence directory must be empty");
const fixtureDir = mkdtempSync(join(tempParent, "biomni-completion-fault-"));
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
    engine: digest(join(root, "src/lib/agent/engine.ts")),
    clarificationState: digest(join(root, "src/lib/agent/clarification-state.ts")),
    clarificationRecovery: digest(join(root, "src/lib/agent/clarification-recovery.ts")),
    clarificationContract: digest(join(root, "src/lib/agent/clarification-contract.ts")),
    clarificationEvidence: digest(join(root, "src/lib/agent/clarification-evidence.ts")),
    clarificationEvidenceRoute: digest(join(root, "src/app/api/chat/clarification-evidence/route.ts")),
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
  assert.match(basename(fixtureDir), /^biomni-completion-fault-/);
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
  // The mute preference is an external store; exercise hydration and persistence
  // instead of assuming a synchronous render-time localStorage read.
  const openCompute = async () => {
    await page.getByRole("button", { name: "布局", exact: true }).click();
    await page.getByRole("menuitemcheckbox", { name: "计算", exact: true }).click();
    await page.mouse.click(2, 2); // dismiss the layout overlay
  };
  await openCompute();
  const mutedButton = page.locator('button[data-state="muted"]');
  await mutedButton.first().click();
  await page.locator('button[data-state="on"]').first().waitFor();
  await Promise.all([historyResponse(fixture.ids.conversationA), page.reload({ waitUntil: "domcontentloaded" })]);
  await openCompute();
  await page.locator('button[data-state="on"]').first().waitFor();
  await page.locator('button[data-state="on"]').first().click();
  await page.locator('button[data-state="muted"]').first().waitFor();
  mark("notification preference survives browser reload");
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
  const uiFailures = [];
  const snapshot = async () => {
    const tables = await prisma.$queryRawUnsafe("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
    const result = {};
    for (const { name } of tables) {
      assert.match(name, /^[A-Za-z_][A-Za-z0-9_]*$/);
      const rows = await prisma.$queryRawUnsafe(`SELECT * FROM "${name}"`);
      result[name] = rows.map(row => JSON.stringify(row, (_k, value) => typeof value === "bigint" ? value.toString() : value)).sort();
    }
    return result;
  };
  const post = body => context.request.post(`${base}/api/chat`, { data: body, timeout: 180000 });
  const submissionResponse = () => page.waitForResponse(res => {
    if (new URL(res.url()).pathname !== "/api/chat" || res.request().method() !== "POST") return false;
    try { return Boolean(res.request().postDataJSON().clarification); } catch { return false; }
  }, { timeout: 180000 });
  const baseline = await snapshot();
  const effectTables = ["AnalysisPlan", "AgentRun", "AgentRunEvent", "AgentPlanRevision", "AgentToolInvocation", "Job", "TaskBill", "WalletLedger", "UserWallet", "ExecutionLedger", "OrganizationUsageReservation"];
  for (const [fault, conversationId] of [["IGNORE", fixture.ids.conversationA], ["ABORT", fixture.ids.conversationB]]) {
    if (conversationId !== fixture.ids.conversationA) {
      await Promise.all([historyResponse(conversationId), page.goto(`${base}/workbench/t/${conversationId}`, { waitUntil: "domcontentloaded", timeout: 300000 })]);
    }
    const { card, locator } = await sendQuestion(conversationId);
    const originals = (await prisma.message.findMany({ where: { conversationId } })).filter(m => JSON.parse(m.payload || "{}").clarification?.cardId === card.id);
    assert.equal(originals.length, 1);
    const row = originals[0];
    const quotedId = row.id.replaceAll("'", "''");
    const action = fault === "IGNORE" ? "RAISE(IGNORE)" : "RAISE(ABORT, 'fixture completion failure')";
    await prisma.$executeRawUnsafe(`CREATE TRIGGER completion_fault BEFORE UPDATE OF payload ON "Message" WHEN OLD.id = '${quotedId}' AND json_extract(OLD.payload, '$.clarification.status') = 'processing' AND json_extract(NEW.payload, '$.clarification.status') = 'submitted' BEGIN SELECT ${action}; END`);
    for (const question of card.questions.filter(q => q.required)) {
      const control = locator.locator("p").filter({ hasText: question.title }).first().locator("..");
      if (question.type === "text") await control.locator("textarea").fill("治疗组和对照组");
      else if (question.options?.length) await control.getByRole("button", { name: question.options[0].label, exact: true }).click();
      else await control.locator("input").fill("测试回答");
    }
    const [first] = await Promise.all([submissionResponse(), locator.getByRole("button", { name: "提交", exact: true }).click()]);
    const request = first.request().postDataJSON();
    assert.equal(first.status(), 409, `${fault}: initial completion must fail`);
    const error = await first.json();
    assert.equal(error.code, "clarification_processing");
    assert.equal(error.retryable, true);
    await page.waitForFunction(id => document.querySelector(`[data-clarification-card="${id}"]`)?.getAttribute("data-clarification-status") === "processing", card.id, { timeout: 30000 });
    assert.equal(await locator.getByText("已提交", { exact: true }).count(), 0);
    await page.getByText("该澄清回答正在处理中，请稍后重试。", { exact: true }).waitFor({ timeout: 30000 });
    if (fault === "IGNORE") await prisma.message.update({ where: { id: row.id }, data: { createdAt: new Date(Date.now() - 48 * 60 * 60 * 1000) } });
    let stored = await prisma.message.findMany({ where: { conversationId }, orderBy: { createdAt: "asc" } });
    const processing = JSON.parse(stored.find(m => m.id === row.id).payload).clarification;
    assert.equal(processing.status, "processing");
    assert.equal(processing.submissionId, request.clarification.submissionId);
    assert.match(processing.canonicalHash, /^[a-f0-9]{64}$/);
    const evidenceQuery = new URLSearchParams({ conversationId, cardId: card.id, submissionId: processing.submissionId, canonicalHash: processing.canonicalHash });
    const readEvidence = async (ctx, query, status) => {
      const beforeRead = await snapshot();
      const response = await ctx.request.get(`${base}/api/chat/clarification-evidence?${query}`, { timeout: 180000 });
      assert.equal(response.status(), status);
      assert.match(response.headers()["cache-control"], /no-store/);
      const body = await response.json();
      assert.deepEqual(await snapshot(), beforeRead, `${fault}: evidence GET must not write`);
      return body;
    };
    assert.equal((await readEvidence(context, evidenceQuery, 404)).error, "clarification_evidence_not_found");
    assert.equal((await readEvidence(otherContext, evidenceQuery, 404)).error, "clarification_evidence_not_found");
    const markers = stored.filter(m => {
      const p = JSON.parse(m.payload || "{}");
      return p.clarificationResult?.cardId === card.id && p.clarificationResult?.submissionId === processing.submissionId && p.clarificationResult?.canonicalHash === processing.canonicalHash && Array.isArray(p.cards);
    });
    assert.equal(markers.length, 1, `${fault}: result marker must persist`);
    const marker = markers[0];
    let successor;
    if (fault === "IGNORE") {
      // Prefer a real successor written by this turn. The deterministic chat
      // may instead return only a plan, in which case insert one explicit
      // fixture assistant message cloned from the original server-authored card.
      successor = stored.map(m => ({ message: m, payload: JSON.parse(m.payload || "{}") })).find(({ message, payload }) =>
        message.createdAt > row.createdAt && payload.clarification?.cardId && payload.clarification.cardId !== card.id && payload.clarification.status === "pending" && payload.cards?.some(c => c.kind === "clarification" && c.id === payload.clarification.cardId));
      if (!successor) {
        const successorCard = structuredClone(card);
        successorCard.id = `${card.id}-fixture-successor`;
        const payload = { cards: [successorCard], clarification: { cardId: successorCard.id, status: "pending", topic: processing.topic } };
        const createdAt = new Date(Math.max(Date.now(), ...stored.map(m => m.createdAt.getTime())) + 1000);
        const message = await prisma.message.create({ data: { conversationId, role: "assistant", content: "Fixture successor clarification", payload: JSON.stringify(payload), createdAt } });
        successor = { message, payload };
        evidence.successorSource = "fixture-injected assistant message, cloned from the real card";
        stored = await prisma.message.findMany({ where: { conversationId }, orderBy: { createdAt: "asc" } });
      } else evidence.successorSource = "real turn result";
      const history = await (await context.request.get(`${base}/api/chat?conversationId=${conversationId}`)).json();
      const oldState = history.messages.find(m => m.id === row.id)?.clarificationState;
      const nextState = history.messages.find(m => m.id === successor.message.id)?.clarificationState;
      assert.equal(oldState?.status, "processing", "a successor must not hide recoverable processing");
      assert.equal(oldState?.submissionId, request.clarification.submissionId);
      assert.deepEqual(oldState?.retrySubmission, request.clarification);
      assert.equal(nextState?.status, "pending");
      assert.equal(nextState?.cardId, successor.payload.clarification.cardId);
    }
    const beforeReplay = await snapshot();
    const differentId = structuredClone(request);
    differentId.clarification.submissionId += "-competitor";
    const conflictId = await post(differentId);
    assert.equal(conflictId.status(), 409);
    assert.equal((await conflictId.json()).code, "clarification_conflict");
    const differentContent = structuredClone(request);
    const textAnswer = differentContent.clarification.answers.find(a => a.text);
    if (textAnswer) textAnswer.text += " 不同";
    else {
      const answer = differentContent.clarification.answers.find(a => card.questions.find(q => q.id === a.questionId)?.options?.length > 1);
      assert.ok(answer, "fixture needs a valid alternative answer to test content conflict");
      const question = card.questions.find(q => q.id === answer.questionId);
      answer.optionIds = [question.options.find(o => !answer.optionIds.includes(o.id)).id];
    }
    const conflictContent = await post(differentContent);
    assert.equal(conflictContent.status(), 409);
    assert.equal((await conflictContent.json()).code, "clarification_conflict");
    const foreign = await otherContext.request.post(`${base}/api/chat`, { data: request, timeout: 180000 });
    assert.equal(foreign.status(), 404);
    assert.deepEqual(await snapshot(), beforeReplay, "competing and foreign requests must not write");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.locator(`[data-clarification-card="${card.id}"][data-clarification-status="processing"]`).waitFor({ timeout: 30000 });
    for (const question of card.questions) {
      const control = locator.locator("p").filter({ hasText: question.title }).first().locator("..");
      const answer = request.clarification.answers.find(item => item.questionId === question.id);
      for (const option of question.options) {
        const button = control.getByRole("button", { name: option.label, exact: true });
        assert.equal(await button.getAttribute("aria-pressed"), String(answer?.optionIds.includes(option.id) ?? false), `${fault}: saved selection for ${question.id}/${option.id}`);
        assert.equal(await button.isDisabled(), true, `${fault}: option must be read-only`);
      }
      if (question.type === "text" || question.allowCustomAnswer) {
        const input = control.locator(question.type === "text" ? "textarea" : "input");
        assert.equal(await input.inputValue(), answer?.text ?? "", `${fault}: saved text for ${question.id}`);
        assert.equal(await input.isDisabled(), true, `${fault}: text must be read-only`);
      }
    }
    mark(`${fault} reloaded processing card displays saved answers read-only`);
    await prisma.$executeRawUnsafe("DROP TRIGGER completion_fault");
    let replay;
    let uiRetried = false;
    const retry = locator.getByRole("button", { name: "重试处理", exact: true });
    if (await retry.count() && await retry.isEnabled()) {
      [replay] = await Promise.all([submissionResponse(), retry.click()]);
      assert.deepEqual(replay.request().postDataJSON(), request, "UI retry must preserve submission identity and answers");
      uiRetried = true;
    } else {
      uiFailures.push(`${fault}: processing UI has no enabled retry button`);
      // Diagnostic fallback only: real HTTP recovery is not a successful UI retry.
      replay = await post(request);
    }
    assert.equal(replay.status(), 200);
    const result = await replay.json();
    assert.equal(result.replayed, true);
    assert.equal(result.reply, marker.content);
    assert.deepEqual(result.cards, JSON.parse(marker.payload).cards);
    const afterReplay = await snapshot();
    for (const key of Object.keys(beforeReplay)) if (key !== "Message") assert.deepEqual(afterReplay[key], beforeReplay[key], `${fault}: recovery changed ${key}`);
    const recoveredMessages = await prisma.message.findMany({ where: { conversationId } });
    assert.equal(recoveredMessages.length, stored.length);
    for (const old of stored) {
      const now = recoveredMessages.find(m => m.id === old.id);
      if (old.id !== row.id) assert.deepEqual(now, old);
      else {
        const state = JSON.parse(now.payload).clarification;
        assert.equal(state.status, "submitted");
        assert.equal(state.submissionId, processing.submissionId);
        assert.equal(state.canonicalHash, processing.canonicalHash);
        assert.deepEqual(state.outcome, { reply: marker.content, cards: JSON.parse(marker.payload).cards });
      }
    }
    const recoveredState = JSON.parse(recoveredMessages.find(m => m.id === row.id).payload).clarification;
    const canonicalAnswers = card.questions.flatMap(question => {
      const answer = request.clarification.answers.find(item => item.questionId === question.id);
      if (!answer) return [];
      const text = answer.text?.trim();
      return [{ questionId: question.id, optionIds: question.options.filter(option => answer.optionIds.includes(option.id)).map(option => option.id), ...(text ? { text } : {}) }];
    });
    assert.deepEqual(processing.answers, canonicalAnswers);
    assert.deepEqual(recoveredState.answers, canonicalAnswers);
    assert.equal(processing.canonicalHash, createHash("sha256").update(JSON.stringify(canonicalAnswers)).digest("hex"));
    const historicalEvidence = await readEvidence(context, evidenceQuery, 200);
    assert.deepEqual(historicalEvidence, { schema: 1, conversationId, cardId: card.id, submissionId: processing.submissionId, canonicalHash: processing.canonicalHash, hashAlgorithm: "sha256-canonical-answers-v1", answers: canonicalAnswers });
    assert.equal((await readEvidence(otherContext, evidenceQuery, 404)).error, "clarification_evidence_not_found");
    const otherConversation = new URLSearchParams(evidenceQuery);
    otherConversation.set("conversationId", conversationId === fixture.ids.conversationA ? fixture.ids.conversationB : fixture.ids.conversationA);
    assert.equal((await readEvidence(context, otherConversation, 404)).error, "clarification_evidence_not_found");
    if (uiRetried) mark(`${fault} historical evidence follows real failure and UI recovery`, { processingOwnerStatus: 404, processingForeignStatus: 404, recoveredOwnerStatus: 200, recoveredForeignStatus: 404, otherConversationStatus: 404, canonicalHash: processing.canonicalHash });
    // Race real HTTP retries and a competing answer after completion. The
    // pre-completion conflict checks above are deliberately sequential.
    const stable = await snapshot();
    const [sameA, sameB, competing] = await Promise.all([post(request), post(request), post(differentContent)]);
    assert.equal(sameA.status(), 200);
    assert.equal(sameB.status(), 200);
    assert.equal((await sameA.json()).replayed, true);
    assert.equal((await sameB.json()).replayed, true);
    assert.equal(competing.status(), 409);
    assert.equal((await competing.json()).code, "clarification_conflict");
    assert.deepEqual(await snapshot(), stable, "concurrent replay and conflict must not write");
    if (successor) {
      const history = await (await context.request.get(`${base}/api/chat?conversationId=${conversationId}`)).json();
      assert.equal(history.messages.find(m => m.id === row.id)?.clarificationState?.status, "submitted");
      assert.equal(history.messages.find(m => m.id === successor.message.id)?.clarificationState?.status, "pending");
      assert.equal(history.messages.filter(m => m.clarificationState?.cardId === successor.payload.clarification.cardId).length, 1);
      const successorRow = recoveredMessages.find(m => m.id === successor.message.id);
      assert.deepEqual(successorRow, successor.message, "recovery must not modify the successor");
      const successorUi = page.locator(`[data-clarification-card="${successor.payload.clarification.cardId}"][data-clarification-status="pending"]`);
      await successorUi.waitFor({ timeout: 30000 });
      assert.equal(await successorUi.getByRole("button", { name: "提交", exact: true }).count(), 1);
      mark("expired processing card with later clarification recovers without superseding or duplicating successor", { successorSource: evidence.successorSource });
    }
    if (!uiRetried) await page.reload({ waitUntil: "domcontentloaded" });
    await page.locator(`[data-clarification-card="${card.id}"][data-clarification-status="submitted"]`).waitFor({ timeout: 30000 });
    await page.screenshot({ path: join(outputDir, `${fault.toLowerCase()}-submitted.png`), fullPage: true });
    mark(`${fault} fault: durable processing, conflicts, owner isolation and real HTTP replay`, { uiRetry: uiRetried });
  }
  const afterFaults = await snapshot();
  for (const table of effectTables) {
    assert.ok(baseline[table] && afterFaults[table], `missing effect table ${table}`);
    assert.deepEqual(afterFaults[table], baseline[table], `fault scenarios changed ${table}`);
  }
  mark("fault scenarios leave execution and billing state unchanged");
  for (const scenario of ["same", "competing"]) {
    const conversationId = `fixture-race-${scenario}-20261028`;
    await prisma.conversation.create({ data: { id: conversationId, userId: fixture.ids.owner, projectId: fixture.ids.project, title: `Race ${scenario}` } });
    await Promise.all([historyResponse(conversationId), page.goto(`${base}/workbench/t/${conversationId}`, { waitUntil: "domcontentloaded", timeout: 300000 })]);
    const { card, locator } = await sendQuestion(conversationId);
    for (const question of card.questions.filter(q => q.required)) {
      const control = locator.locator("p").filter({ hasText: question.title }).first().locator("..");
      if (question.type === "text") await control.locator("textarea").fill("治疗组和对照组");
      else if (question.options?.length) await control.getByRole("button", { name: question.options[0].label, exact: true }).click();
      else await control.locator("input").fill("测试回答");
    }
    const beforeRace = await snapshot();
    let original, rivalPromise;
    const raceHandler = async route => {
      const req = route.request();
      if (req.method() !== "POST" || !req.postDataJSON()?.clarification) return route.continue();
      original = req.postDataJSON();
      const rival = structuredClone(original);
      if (scenario === "competing") {
        rival.clarification.submissionId += "-race";
        const textAnswer = rival.clarification.answers.find(a => a.text);
        if (textAnswer) textAnswer.text += " 不同";
        else {
          const answer = rival.clarification.answers.find(a => card.questions.find(q => q.id === a.questionId)?.options?.length > 1);
          assert.ok(answer, "race requires a valid alternative answer");
          const question = card.questions.find(q => q.id === answer.questionId);
          answer.optionIds = [question.options.find(o => !answer.optionIds.includes(o.id)).id];
        }
      }
      // Both requests go to the actual server; the route only observes and
      // releases the original request, it does not fabricate a response.
      rivalPromise = post(rival);
      await route.continue();
    };
    await context.route(`${base}/api/chat`, raceHandler);
    const [uiResponse] = await Promise.all([submissionResponse(), locator.getByRole("button", { name: "提交", exact: true }).click()]);
    const rivalResponse = await rivalPromise;
    await context.unroute(`${base}/api/chat`, raceHandler);
    const outcomes = [];
    for (const response of [uiResponse, rivalResponse]) {
      const body = await response.json();
      assert.ok(response.status() === 200 || response.status() === 409, `${scenario}: unexpected HTTP ${response.status()}`);
      if (response.status() === 409) assert.ok(["clarification_processing", "clarification_conflict"].includes(body.code));
      outcomes.push({ status: response.status(), code: body.code, replayed: body.replayed });
    }
    const rows = await prisma.message.findMany({ where: { conversationId } });
    const cardRow = rows.find(m => JSON.parse(m.payload || "{}").clarification?.cardId === card.id);
    const state = JSON.parse(cardRow.payload).clarification;
    assert.ok(["processing", "submitted"].includes(state.status));
    const results = rows.filter(m => JSON.parse(m.payload || "{}").clarificationResult?.cardId === card.id);
    assert.equal(results.length, 1, `${scenario}: exactly one durable result marker`);
    assert.equal(JSON.parse(results[0].payload).clarificationResult.submissionId, state.submissionId);
    // Race winner can be the competitor. Recovery must use the winning body.
    let winning = original;
    if (scenario === "competing" && state.submissionId !== original.clarification.submissionId) {
      // Read only the server-authoritative saved answers, never invent an ID.
      winning = { conversationId, clarification: { cardId: card.id, submissionId: state.submissionId, answers: state.answers } };
    }
    const beforeRecovery = await snapshot();
    assert.ok(beforeRecovery.Message.length - beforeRace.Message.length <= 2, `${scenario}: duplicate turn messages`);
    for (const table of ["AnalysisPlan", "AgentRun", "AgentPlanRevision", "Job", "TaskBill", "WalletLedger", "ExecutionLedger", "OrganizationUsageReservation"]) {
      if (beforeRace[table] && beforeRecovery[table]) assert.ok(beforeRecovery[table].length - beforeRace[table].length <= 1, `${scenario}: duplicate ${table} side effects`);
    }
    const recovered = await post(winning);
    assert.equal(recovered.status(), 200, `${scenario}: winner must recover or replay`);
    assert.equal((await recovered.json()).replayed, true);
    const afterRecovery = await snapshot();
    for (const key of Object.keys(beforeRecovery)) if (key !== "Message") assert.deepEqual(afterRecovery[key], beforeRecovery[key], `${scenario}: replay changed ${key}`);
    const finalRows = await prisma.message.findMany({ where: { conversationId } });
    assert.equal(finalRows.length, rows.length);
    assert.equal(finalRows.filter(m => JSON.parse(m.payload || "{}").clarificationResult?.cardId === card.id).length, 1);
    assert.equal(JSON.parse(finalRows.find(m => m.id === cardRow.id).payload).clarification.status, "submitted");
    mark(`concurrent ${scenario} real HTTP requests`, { outcomes, winningSubmissionId: state.submissionId });
  }
  assert.deepEqual(evidence.pageErrors, []);
  assert.deepEqual(evidence.blockedExternalOrigins, []);
  assert.deepEqual(uiFailures, [], `UI retry unavailable: ${uiFailures.join("; ")}`);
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
    if (dirname(realpathSync(fixtureDir)) !== tempParent || !/^biomni-completion-fault-/.test(basename(fixtureDir))) throw new Error("fixture path verification failed");
    rmSync(fixtureDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  } catch (error) { evidence.completed = false; evidence.cleanupError = String(error); process.exitCode = 1; }
  evidence.fixtureRemoved = !existsSync(fixtureDir);
  writeFileSync(join(outputDir, "browser-evidence.json"), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify({ outputDir, completed: evidence.completed, assertions: evidence.assertions, failure: evidence.failure, cleanupError: evidence.cleanupError }, null, 2));
}
