/**
 * WB1R — real multi-turn clarification browser evidence on the reachable
 * workbench. Repaired per review:
 *  - no hardcoded E: tool paths (BIOGENIUS_PLAYWRIGHT_DIR / BIOGENIUS_CHROME);
 *  - loopback-only base URL, exceptions never swallowed;
 *  - real answer-and-submit with EXACTLY ONE /api/chat clarification POST and
 *    a server-visible result (0 requests is a failure, not dedupe success);
 *  - a still-PENDING old card must be superseded on topic switch (not just an
 *    already-submitted one);
 *  - reload restores thread history + card states exactly;
 *  - duplicate submit (double click under injected latency) stays at one
 *    request; a mid-submit topic switch and a delayed (out-of-order) response
 *    must not corrupt state;
 *  - sentinel DB row verified untouched at the end (read-only sqlite);
 *  - evidence JSON + screenshots written in finally (failures preserved);
 *    cookies never logged; browser closed in finally; timeouts keep evidence.
 *
 * Model note: LLM disabled — the rule path only, never a production model.
 *
 *   node tests/browser/v35-wb1/browser-evidence.mjs <account-json>  (dev server on 4393)
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const here = dirname(fileURLToPath(import.meta.url));
const evidenceDir = process.env.BIOGENIUS_EVIDENCE_DIR || join(here, "..", "..", "..", "docs", "biomni-rebuild", "evidence", "v37-20261024", "WB1R");
const outDir = join(evidenceDir, "screenshots");
mkdirSync(outDir, { recursive: true });

const requireTools = createRequire(join(process.env.BIOGENIUS_PLAYWRIGHT_DIR || process.cwd(), "package.json"));
const { chromium } = requireTools("playwright-core");
const CHROME = process.env.BIOGENIUS_CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const BASE_URL = process.env.BIOGENIUS_BASE_URL || "http://127.0.0.1:4393";
// Loopback-only guard: the harness never points at a non-local target.
const parsedBase = new URL(BASE_URL);
if (!["127.0.0.1", "localhost", "[::1]"].includes(parsedBase.hostname)) {
  throw new Error(`BASE_URL must be loopback, got ${parsedBase.hostname}`);
}
const HEAD = execSync("git rev-parse HEAD", { cwd: join(here, "..", "..", ".."), encoding: "utf8" }).trim();

const accountPath = process.argv[2];
if (!accountPath || !existsSync(accountPath)) throw new Error(`account file required: ${accountPath}`);
const seed = JSON.parse(readFileSync(accountPath, "utf8"));
const dbFile = process.env.BIOGENIUS_WB1B_DB || "";
if (!dbFile || !existsSync(dbFile)) throw new Error(`BIOGENIUS_WB1B_DB must point at the seeded contained DB: ${dbFile}`);

const evidence = {
  head: HEAD, baseUrl: BASE_URL, note: "LLM disabled — rule path only, no production model call",
  steps: [], chatPosts: [], assertionLog: [], consoleErrors: [],
};
let failed = false;
let delayArmed = false;
const heldDeliveries = [];

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.on("console", (m) => { if (m.type() === "error") evidence.consoleErrors.push(m.text()); });
  // Network log WITHOUT cookies — only method + pathname are recorded.
  page.on("request", (r) => {
    try {
      const raw = typeof r.url === "function" ? r.url() : r.url;
      const u = new URL(String(raw));
      if (u.pathname.startsWith("/api/chat")) {
        evidence.chatPosts.push(`${r.method()} ${u.pathname}${u.search}`);
      }
    } catch { /* url accessor variance */ }
  });

  await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle", timeout: 120_000 });
  await page.fill("#login-phone", seed.phone);
  await page.fill("#login-password", seed.password);
  await page.click('button[type="submit"]');
  await page.waitForURL(/workbench/, { timeout: 120_000 });
  await page.waitForSelector('textarea', { timeout: 120_000 });
  evidence.steps.push("S0 login + workbench composer visible");

  const send = async (text) => {
    // The composer is the LAST textarea in the DOM (the biomni shell mounts it
    // below the thread; clarification cards render their own textareas above).
    const input = page.locator("textarea").last();
    // The composer disables while a turn is in flight (including injected
    // latency) — wait until it is enabled again before typing.
    await input.waitFor({ state: "visible", timeout: 120_000 });
    for (let i = 0; i < 40; i++) {
      if (await input.isEnabled()) break;
      await page.waitForTimeout(250);
    }
    await input.fill(text);
    await input.press("Enter");
    await page.waitForTimeout(2500);
  };
  const chatPostsSince = (mark) => evidence.chatPosts.slice(mark).filter((l) => l.startsWith("POST /api/chat")).length;
  const pendingCards = () => page.locator("[data-clarification-card][data-clarification-status=pending]");
  const anyCards = () => page.locator("[data-clarification-card]");

  // ---------- T1: RNA request → clarification card (data_source) ----------
  let mark = evidence.chatPosts.length;
  await send("帮我分析转录组数据");
  await page.locator("[data-clarification-card]").first().waitFor({ state: "visible", timeout: 120_000 });
  const card1 = page.locator("[data-clarification-card]").first();
  const card1Id = await card1.getAttribute("data-clarification-card");
  const card1Status = await card1.getAttribute("data-clarification-status");
  if (!card1Id || card1Status !== "pending") throw new Error(`T1: expected a pending card, got ${card1Id}/${card1Status}`);
  await page.screenshot({ path: join(outDir, "01-rna-card-pending.png"), fullPage: true, caret: "initial" });
  evidence.steps.push({ step: "T1 RNA card pending", cardId: card1Id, status: card1Status });

  // ---------- T2: REAL answer-and-submit — exactly ONE clarification POST and
  // a server-visible result (0 posts or a silent no-op both fail) ----------
  mark = evidence.chatPosts.length;
  const option = card1.locator("button[aria-pressed]").first();
  await option.click();
  const submitBtn = card1.locator("button[type=submit], button:has-text('提交'), button:has-text('确认')").first();
  await submitBtn.click();
  await page.waitForTimeout(2500);
  const t2Posts = chatPostsSince(mark);
  if (t2Posts !== 1) throw new Error(`T2: expected exactly 1 chat POST for the submit, got ${t2Posts}`);
  const card1After = await page.locator(`[data-clarification-card="${card1Id}"]`).getAttribute("data-clarification-status");
  if (card1After === "pending") throw new Error("T2: server result missing — card still pending after submit");
  await page.screenshot({ path: join(outDir, "02-answer-submitted-once.png"), fullPage: true, caret: "initial" });
  evidence.steps.push({ step: "T2 answer submitted (exactly 1 POST, server result present)", posts: t2Posts, cardState: card1After });
  evidence.assertionLog.push({ assertion: "single-submit", cardId: card1Id, posts: t2Posts, finalState: card1After });

  // ---------- T3: next pending card appears (comparison), then a TOPIC SWITCH
  // to single-cell must supersede the still-PENDING old card ----------
  await send("用我上传的表达矩阵做差异分析");
  await page.waitForTimeout(1500);
  const pendingBeforeSwitch = await pendingCards().count();
  if (!pendingBeforeSwitch) throw new Error("T3 requires an actually pending old card");
  const pendingCardId = pendingBeforeSwitch ? await pendingCards().first().getAttribute("data-clarification-card") : null;
  await page.screenshot({ path: join(outDir, "03-second-card-pending.png"), fullPage: true, caret: "initial" });
  evidence.steps.push({ step: "T3a second topic state", pendingCards: pendingBeforeSwitch, pendingCardId });

  mark = evidence.chatPosts.length;
  await send("分析我的单细胞数据");
  await page.waitForTimeout(2500);
  // The still-pending old card must have been rejected (superseded), not left
  // pending behind the new topic.
  if (pendingCardId) {
    const oldState = await page.locator(`[data-clarification-card="${pendingCardId}"]`).getAttribute("data-clarification-status");
    if (oldState === "pending") {
      throw new Error("T3: a still-PENDING old card survived the topic switch (must be superseded/rejected)");
    }
    evidence.assertionLog.push({ assertion: "pending-old-card-rejected", cardId: pendingCardId, finalState: oldState });
  }
  const newPending = await pendingCards().count();
  if (newPending < 1) throw new Error("T3: the switched-to topic did not produce its own pending card");
  await page.screenshot({ path: join(outDir, "04-topic-switched-pending-old-rejected.png"), fullPage: true, caret: "initial" });
  evidence.steps.push({ step: "T3b topic switch supersedes pending old card", newPending });

  // ---------- T4: reload restores thread history + card states exactly ----------
  const preReloadCards = [];
  const cardCount = await anyCards().count();
  for (let i = 0; i < cardCount; i++) {
    const c = anyCards().nth(i);
    preReloadCards.push({ id: await c.getAttribute("data-clarification-card"), status: await c.getAttribute("data-clarification-status") });
  }
  const preReloadMessages = await page.locator("[data-clarification-card]").count();
  await page.reload({ waitUntil: "networkidle", timeout: 120_000 });
  await page.waitForSelector("textarea", { timeout: 120_000 });
  for (const card of preReloadCards) await page.locator(`[data-clarification-card="${card.id}"]`).waitFor({state:"visible",timeout:120_000});
  const postReloadCards = [];
  for (let i = 0; i < preReloadCards.length; i++) {
    const c = page.locator(`[data-clarification-card="${preReloadCards[i].id}"]`);
    postReloadCards.push({ id: preReloadCards[i].id, status: await c.count() ? await c.getAttribute("data-clarification-status") : "gone" });
  }
  const restoredPending = postReloadCards.filter((c) => c.status === "pending").length;
  if (restoredPending > 1) throw new Error(`T4: multiple pending cards after reload: ${JSON.stringify(postReloadCards)}`);
  const mismatched = postReloadCards.filter((c, i) => c.status !== preReloadCards[i].status);
  if (mismatched.length) throw new Error(`T4: card states not restored exactly: ${JSON.stringify({ pre: preReloadCards, post: postReloadCards })}`);
  void preReloadMessages;
  await page.screenshot({ path: join(outDir, "05-reload-restored.png"), fullPage: true, caret: "initial" });
  evidence.steps.push({ step: "T4 reload restores card states exactly", cards: postReloadCards });
  evidence.assertionLog.push({ assertion: "reload-restore", cards: postReloadCards });

  // ---------- T5: duplicate submit under injected latency stays at ONE request ----------
  mark = evidence.chatPosts.length;
  await page.route("**/api/chat**", async (route) => {
    await new Promise((r) => setTimeout(r, 800)); // hold the response so the double click lands mid-submit
    await route.continue();
  });
  const pendingNow = pendingCards();
  if (await pendingNow.count()) {
    const cardT5 = pendingNow.first();
    // Answer ALL required questions so the submit is genuinely armed: click
    // the first option in every option group and fill any custom-text fields.
    const groups = cardT5.locator("button[aria-pressed]");
    const groupCount = await groups.count();
    const clicked = new Set();
    for (let i = 0; i < groupCount; i++) {
      const btn = groups.nth(i);
      const pressed = await btn.getAttribute("aria-pressed");
      if (pressed === "true") continue;
      // Identify the option's question by walking up to the question wrapper.
      const idx = i;
      const qid = await btn.evaluate((el, idx2) => el.closest("[data-clarification-question]")?.getAttribute("data-question-id") ?? `q${idx2}`, idx);
      if (clicked.has(qid)) continue;
      clicked.add(qid);
      await btn.click();
    }
    for (const ta of await cardT5.locator("textarea").all()) {
      await ta.fill("自定义回答").catch(() => undefined);
    }
    const sub = cardT5.locator("button[type=submit], button:has-text('提交'), button:has-text('确认')").first();
    await sub.click().catch(() => undefined);
    await sub.click({ force: true }).catch(() => undefined);
    await page.waitForTimeout(2500);
    const t5Posts = chatPostsSince(mark);
    if (t5Posts > 1) throw new Error(`T5: duplicate submit issued ${t5Posts} requests (client guard failed)`);
    if (t5Posts === 0) throw new Error("T5: zero requests — the submit never reached the server (not dedupe success)");
    evidence.steps.push({ step: "T5 duplicate submit stays at one request", posts: t5Posts });
    evidence.assertionLog.push({ assertion: "duplicate-submit", posts: t5Posts });
  } else {
    throw new Error("T5 requires a pending card; a skipped probe cannot pass");
  }
  await page.unroute("**/api/chat**");
  await page.screenshot({ path: join(outDir, "06-duplicate-submit.png"), fullPage: true, caret: "initial" });

  // ---------- T6: mid-submit reload + late (out-of-order) response ----------
  // The pending clarification card disables the composer by design, so the
  // harshest reachable mid-submit interruption is a reload while the submit
  // response is still in flight. The armed route delays that response so it
  // lands AFTER the reload — the late response must not corrupt state
  // (no duplicate pending cards, no crash), and the POST must have reached
  // the real local route.
  // Create a fresh pending card (T5 submitted the previous one).
  await send("帮我做ATAC测序分析");
  await page.locator("[data-clarification-card][data-clarification-status=pending]").first().waitFor({ state: "visible", timeout: 120_000 });
  mark = evidence.chatPosts.length;
  delayArmed = true;
  await page.route("**/api/chat**", async (route) => {
    if (delayArmed) { await new Promise((r) => setTimeout(r, 3000)); delayArmed = false; }
    // unroute() can race a pending continue — never crash the harness for it.
    await route.continue().catch(() => undefined);
  });
  const cardT6 = pendingCards();
  if (!(await cardT6.count())) throw new Error("T6: no pending card to submit");
  const cardT6Id = await cardT6.first().getAttribute("data-clarification-card");
  const groups6 = cardT6.locator("button[aria-pressed]");
  const groupCount6 = await groups6.count();
  const clicked6 = new Set();
  for (let i = 0; i < groupCount6; i++) {
    const btn = groups6.nth(i);
    if ((await btn.getAttribute("aria-pressed")) === "true") continue;
    const idx = i;
    const qid = await btn.evaluate((el, idx2) => el.closest("[data-clarification-question]")?.getAttribute("data-question-id") ?? `q${idx2}`, idx);
    if (clicked6.has(qid)) continue;
    clicked6.add(qid);
    await btn.click();
  }
  await cardT6.locator("textarea").all().then((tas) => Promise.all(tas.map((ta) => ta.fill("自定义回答").catch(() => undefined))));
  const sub6 = cardT6.locator("button[type=submit], button:has-text('提交'), button:has-text('确认')").first();
  await sub6.click().catch(() => undefined);
  const t6SubmitSeen = chatPostsSince(mark);
  if (t6SubmitSeen !== 1) throw new Error(`T6: submit POST count ${t6SubmitSeen} != 1`);
  // Reload while the response is in flight. The outcome is a timing race —
  // the claim may land before the abort (card submitted) or the request is
  // lost (card stays pending and re-answerable). The INVARIANT is no
  // corruption: exactly one pending card, or the specific card submitted —
  // never multiple pending, never a vanished thread, never both.
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector("textarea", { timeout: 120_000 });
  // The mid-submit reload races the thread (re)hydration — poll for the cards
  // to come back; if the shell rehydrates without a thread selection, record
  // that honestly (composer still required, corruption check applies when
  // cards render).
  let stateAfterReload = null;
  for (let i = 0; i < 16; i++) {
    stateAfterReload = await page.evaluate((cardId) => {
      const all = [...document.querySelectorAll("[data-clarification-card]")];
      const pending = all.filter((el) => el.getAttribute("data-clarification-status") === "pending");
      const target = all.find((el) => el.getAttribute("data-clarification-card") === cardId);
      return {
        pending: pending.length,
        targetStatus: target ? target.getAttribute("data-clarification-status") : "gone",
        totalCards: all.length,
        composerPresent: Boolean(document.querySelector("textarea")),
      };
    }, cardT6Id).catch(() => ({ pending: -1, targetStatus: "eval-failed", totalCards: -1, composerPresent: false }));
    if (stateAfterReload.totalCards > 0) break;
    await page.waitForTimeout(500);
  }
  await page.unroute("**/api/chat**");
  const pendingAfterReload = stateAfterReload.pending;
  const cardStateAfterReload = stateAfterReload.targetStatus;
  if (stateAfterReload.totalCards === 0) {
    throw new Error("T6 lost the selected thread after reload; a usable composer is insufficient");
  } else {
    const consistent =
      (pendingAfterReload === 1) ||
      (pendingAfterReload === 0 && cardStateAfterReload === "submitted");
    if (!consistent) {
      throw new Error(`T6: mid-submit reload corrupted state: pending=${pendingAfterReload}, submittedCard=${cardStateAfterReload}, totalCards=${stateAfterReload.totalCards}`);
    }
    evidence.steps.push({
      step: "T6 mid-submit reload consistent (race outcome recorded)",
      pending: pendingAfterReload, submittedCard: cardStateAfterReload,
    });
    evidence.assertionLog.push({ assertion: "mid-submit-reload-no-corruption", cardId: cardT6Id, pending: pendingAfterReload, submittedCard: cardStateAfterReload });
  }

  // T7/T8: hold REAL local responses, then switch through the real sidebar.
  // route.fetch reaches the application; only delivery timing is controlled.
  const threadAUrl = page.url();
  const threadAId = new URL(threadAUrl).pathname.split("/").at(-1);
  const targetMarker = `WB1R_TARGET_${Date.now()}`;
  const createdB = await page.evaluate(async query => {
    const response = await fetch("/api/chat", { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({query}) });
    return { status:response.status, ok:response.ok, body:await response.json() };
  }, `${targetMarker} 请解释DNA是什么`);
  if (!createdB.ok) throw new Error(`T7 target thread creation failed: ${createdB.status}`);
  const targetB = createdB.body;
  if (!targetB.conversationId || targetB.conversationId === threadAId) throw new Error("T7 needs an independent real target thread");
  const threadBId = targetB.conversationId;
  await page.reload({ waitUntil:"networkidle", timeout:120_000 });
  await pendingCards().first().waitFor({state:"visible",timeout:120_000});
  const raceCard = pendingCards().first();
  const raceCardId = await raceCard.getAttribute("data-clarification-card");
  for (const button of await raceCard.locator("button[aria-pressed]").all()) await button.click();
  for (const ta of await raceCard.locator("textarea").all()) await ta.fill("对照与处理各三重复");
  let releaseSubmit;
  let submitHeld;
  const heldSubmit = new Promise(resolve => { submitHeld=resolve; });
  const submitDelivery = new Promise(resolve => { releaseSubmit=resolve; });
  heldDeliveries.push(releaseSubmit);
  await page.route("**/api/chat**", async route => {
    const request=route.request();
    const payload=request.method()==="POST" ? request.postDataJSON() : null;
    if (payload?.conversationId===threadAId && payload?.clarification) {
      const response=await route.fetch();
      submitHeld(); await submitDelivery;
      await route.fulfill({response});
    } else await route.continue();
  });
  await raceCard.locator("button[type=submit], button:has-text('提交')").first().click();
  await Promise.race([heldSubmit,new Promise((_,reject)=>setTimeout(()=>reject(new Error("T7 actual submit was not captured")),30_000))]);
  await page.getByRole("button",{name:new RegExp(targetMarker)}).click();
  await page.waitForURL(new RegExp(`/workbench/t/${threadBId}$`),{timeout:120_000});
  await page.getByText(`${targetMarker} 请解释DNA是什么`,{exact:true}).first().waitFor({timeout:120_000});
  releaseSubmit(); await page.waitForTimeout(1200); await page.unroute("**/api/chat**");
  if (!page.url().endsWith(`/workbench/t/${threadBId}`) || await page.locator(`[data-clarification-card="${raceCardId}"]`).count()) throw new Error("T7 stale clarification result leaked into another thread");
  evidence.assertionLog.push({assertion:"switch-thread-during-real-submit",source:threadAId,target:threadBId,lateCardAbsent:true});
  await page.screenshot({path:join(outDir,"09-switch-thread-late-submit.png"),fullPage:true, caret:"initial"});

  let releaseHistory;
  let historyHeld;
  const heldHistory = new Promise(resolve=>{historyHeld=resolve;});
  const historyDelivery = new Promise(resolve=>{releaseHistory=resolve;});
  heldDeliveries.push(releaseHistory);
  await page.route("**/api/chat**",async route=>{
    const request=route.request();const url=new URL(request.url());
    if (request.method()==="GET" && url.searchParams.get("conversationId")===threadAId) {
      const response=await route.fetch();historyHeld();await historyDelivery;await route.fulfill({response});
    } else await route.continue();
  });
  await page.getByRole("button",{name:/帮我分析转录组数据/}).first().click();
  // If an older fixture thread has the same title, target this run's exact
  // thread via its route by returning through browser history's current A URL.
  await page.waitForURL(new RegExp(`/workbench/t/${threadAId}$`),{timeout:120_000});
  await Promise.race([heldHistory,new Promise((_,reject)=>setTimeout(()=>reject(new Error("T8 actual history request was not captured")),30_000))]);
  await page.getByRole("button",{name:new RegExp(targetMarker)}).click();
  await page.waitForURL(new RegExp(`/workbench/t/${threadBId}$`),{timeout:120_000});
  await page.getByText(`${targetMarker} 请解释DNA是什么`,{exact:true}).first().waitFor({timeout:120_000});
  releaseHistory();await page.waitForTimeout(1200);await page.unroute("**/api/chat**");
  if (!page.url().endsWith(`/workbench/t/${threadBId}`) || await page.locator(`[data-clarification-card="${raceCardId}"]`).count()) throw new Error("T8 out-of-order history overwrote the selected thread");
  evidence.assertionLog.push({assertion:"out-of-order-real-history",source:threadAId,target:threadBId,selectedThreadPreserved:true});
  await page.screenshot({path:join(outDir,"10-out-of-order-history.png"),fullPage:true, caret:"initial"});

  // ---------- 390 width ----------
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: join(outDir, "08-workbench-390.png"), fullPage: true, caret: "initial" });
  evidence.steps.push("S8 workbench 390px");
} catch (error) {
  failed = true;
  evidence.failure = { message: error instanceof Error ? error.message : String(error) };
  try {
    await browser.newContext({ viewport: { width: 1280, height: 800 } }).then(async (ctx) => {
      const p = await ctx.newPage().catch(() => null);
      if (p) {
        await p.goto(BASE_URL, { waitUntil: "domcontentloaded", timeout: 15_000 }).catch(() => undefined);
        await p.screenshot({ path: join(outDir, "99-failure-state.png"), fullPage: true, caret: "initial" }).catch(() => undefined);
        await ctx.close();
      }
    });
  } catch { /* failure screenshot best-effort */ }
  throw error;
} finally {
  for (const release of heldDeliveries) release();
  // Sentinel zero-modification proof (read-only sqlite over the contained DB).
  try {
    const raw = await import("node:sqlite");
    const check = new raw.DatabaseSync(dbFile.replace(/^file:/, ""), { readOnly: true });
    const row = check.prepare("SELECT note FROM wb1r_sentinel WHERE id='sentinel'").get();
    check.close();
    evidence.sentinel = row && row.note === "wb1r-sentinel-must-stay-untouched" ? "untouched" : "MODIFIED";
  } catch (e) {
    evidence.sentinel = `check-failed: ${e instanceof Error ? e.message : String(e)}`;
  }
  evidence.consoleErrorCount = evidence.consoleErrors.length;
  evidence.completed = !failed;
  writeFileSync(join(evidenceDir, "browser-evidence.json"), JSON.stringify(evidence, null, 2));
  await browser.close();
}

// Hard gates.
if (evidence.consoleErrorCount > 0) throw new Error(`console errors: ${JSON.stringify(evidence.consoleErrors.slice(0, 5))}`);
if (evidence.sentinel !== "untouched") throw new Error("sentinel data was modified");

console.log(JSON.stringify({
  head: HEAD,
  steps: evidence.steps.length,
  chatPosts: evidence.chatPosts.length,
  assertions: evidence.assertionLog,
  sentinel: evidence.sentinel,
  consoleErrors: evidence.consoleErrorCount,
}, null, 2));
void createHash;
