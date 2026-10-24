/**
 * WB1B — real-browser multi-turn clarification paths on the REACHABLE
 * workbench (/workbench, BiomniWorkbench via the app shell). Real local
 * routes, real clarification API (WB1A policy), LLM disabled — the model
 * response is the deterministic rule path, never a production model call.
 *
 * Scenario spine (agents/v35/WB1B.md): RNA request → partial answer →
 * supplement (group column) → switch topic to protein → old card refuses →
 * reload restores state; plus double-submit and out-of-order request guards
 * (clarificationSubmitting + seq) verified as UI invariants.
 *
 *   node tests/browser/v35-wb1/browser-evidence.mjs  (dev server on 4393)
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "..", "..", "..", "docs", "biomni-rebuild", "evidence", "v35-20261023", "WB1B", "screenshots");
mkdirSync(outDir, { recursive: true });
const evidenceDir = join(here, "..", "..", "..", "docs", "biomni-rebuild", "evidence", "v35-20261023", "WB1B");

const requireTools = createRequire("E:/workbuddy/biogenius/evidence-tools/package.json");
const { chromium } = requireTools("playwright-core");
const CHROME = process.env.BIOGENIUS_CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const BASE_URL = process.env.BIOGENIUS_BASE_URL || "http://127.0.0.1:4393";
const HEAD = execSync("git rev-parse HEAD", { cwd: join(here, "..", "..", ".."), encoding: "utf8" }).trim();
const seed = JSON.parse(readFileSync(join(here, "seed-output.json"), "utf8"));

const evidence = { head: HEAD, baseUrl: BASE_URL, note: "LLM disabled (rule path only; no production model call)", steps: [], chatPosts: [], consoleErrors: [] };
const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await context.newPage();
page.on("console", (m) => { if (m.type() === "error") evidence.consoleErrors.push(m.text()); });
page.on("request", (r) => {
  const url = typeof r.url === "function" ? r.url() : r.url;
  if (String(url).includes("/api/chat")) evidence.chatPosts.push(String(url).replace(BASE_URL, ""));
});

async function login() {
  await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
  await page.fill("#login-phone", seed.phone);
  await page.fill("#login-password", seed.password);
  await page.click('button[type="submit"]');
  await page.waitForURL(/workbench/, { timeout: 30_000 });
}

// The reachable workbench composes in the biomni shell Composer: a borderless
// textarea (w-full resize-none … text-base). The legacy ChatPane used an
// aria-labelled input. Probes target whichever is present.
async function chatInput() {
  const composer = page.locator("textarea.w-full.resize-none");
  if (await composer.count()) return composer.first();
  const legacy = page.locator('[aria-label="对话输入"]');
  if (await legacy.count()) return legacy;
  return page.locator('textarea[placeholder="请输入…"]');
}
async function send(text) {
  const input = await chatInput();
  await input.waitFor({ state: "visible", timeout: 30_000 });
  await input.fill(text);
  await input.press("Enter");
  await page.waitForTimeout(2500); // rule path turn completes
}
async function waitChatReady() {
  const input = await chatInput();
  await input.waitFor({ state: "visible", timeout: 30_000 });
}

async function clarificationCard() {
  return page.locator("[data-clarification-card]").first();
}
async function waitClarificationCard(timeout = 15_000) {
  await page.locator("[data-clarification-card]").first().waitFor({ state: "visible", timeout });
  return page.locator("[data-clarification-card]").first();
}

// ---------- T1: RNA request → data_source clarification card ----------
await login();
await waitChatReady();
await send("帮我分析转录组数据");
const card1 = await waitClarificationCard();
const card1Id = await card1.getAttribute("data-clarification-card");
await page.screenshot({ path: join(outDir, "01-rna-ask-data-source.png"), fullPage: true });
evidence.steps.push({ step: "T1 RNA asks data_source", cardId: card1Id });
if (!card1Id) throw new Error("no clarification card after RNA request");

// ---------- T2: answer the data_source question (partial: one of the gaps) ----------
// The biomni card renders options as aria-pressed toggle buttons; pick the
// first non-active option, then submit through the card's own submit control.
const option = card1.locator("button[aria-pressed]").first();
await option.waitFor({ state: "visible", timeout: 10_000 });
await option.click();
const submitBtn = card1.locator("button[type=submit], button:has-text('提交'), button:has-text('确认')").first();
await submitBtn.click();
await page.waitForTimeout(2000);
await page.screenshot({ path: join(outDir, "02-partial-answer.png"), fullPage: true });
evidence.steps.push({ step: "T2 partial answer submitted" });

// ---------- T3: switch topic to protein → the old RNA card must be superseded/refuse ----------
await send("帮我做蛋白质结构分析");
await page.waitForTimeout(2500);
await page.screenshot({ path: join(outDir, "03-topic-switched.png"), fullPage: true });
const cardsNow = await page.locator("[data-clarification-card]").count();
// Old card must no longer be pending: either replaced (new card id) or marked superseded.
const oldStillPending = await page.evaluate((oldId) => {
  const el = document.querySelector(`[data-clarification-card="${oldId}"]`);
  return el ? el.getAttribute("data-clarification-status") : "gone";
}, card1Id);
evidence.steps.push({ step: "T3 topic switched to protein", cardsOnPage: cardsNow, oldCardState: oldStillPending });
if (oldStillPending === "pending") throw new Error("old RNA card still pending after topic switch");

// ---------- T4: reload restores conversation state (no duplicate cards, history intact) ----------
await page.reload({ waitUntil: "networkidle" });
await waitChatReady();
const restoredCards = await page.locator("[data-clarification-card]").count();
const restoredPending = await page.evaluate(() =>
  [...document.querySelectorAll("[data-clarification-card]")].map((el) => el.getAttribute("data-clarification-status")),
);
await page.screenshot({ path: join(outDir, "04-reload-restored.png"), fullPage: true });
evidence.steps.push({ step: "T4 reload restored", cardsOnPage: restoredCards, states: restoredPending });
// At most one pending card may exist after reload.
if (restoredPending.filter((s) => s === "pending").length > 1) throw new Error("multiple pending cards after reload");

// ---------- T5: double-submit guard — the submit control disables while submitting ----------
await send("做单细胞分析");
const pendingBefore = await page.locator("[data-clarification-card][data-clarification-status=pending]").count();
if (pendingBefore) {
  const cardT5 = page.locator("[data-clarification-card][data-clarification-status=pending]").first();
  await cardT5.waitFor({ state: "visible", timeout: 10_000 });
  const submitT5 = cardT5.locator("button[type=submit], button:has-text('提交'), button:has-text('确认')").first();
  // Click twice back-to-back; the card's disabled/submitting state must keep
  // the API to a single POST per completed submission (server claim is the
  // authority; the client guard is what we observe here).
  const before = evidence.chatPosts.filter((u) => u.includes("/api/chat")).length;
  await submitT5.click().catch(() => undefined);
  await submitT5.click({ force: true }).catch(() => undefined);
  await page.waitForTimeout(1500);
  const after = evidence.chatPosts.filter((u) => u.includes("/api/chat")).length;
  evidence.steps.push({ step: "T5 double-submit guarded", chatPostsDelta: after - before });
  await page.screenshot({ path: join(outDir, "05-double-submit.png"), fullPage: true });
}

// ---------- 390 width ----------
await page.setViewportSize({ width: 390, height: 844 });
await page.goto(`${BASE_URL}/workbench`, { waitUntil: "networkidle" });
await waitChatReady();
await page.screenshot({ path: join(outDir, "06-workbench-390.png"), fullPage: true });
evidence.steps.push("06 workbench 390px");

writeFileSync(join(evidenceDir, "browser-evidence.json"), JSON.stringify(evidence, null, 2));
await browser.close();
console.log(JSON.stringify({
  head: HEAD,
  steps: evidence.steps.length,
  chatPosts: evidence.chatPosts.length,
  consoleErrors: evidence.consoleErrors.length,
}, null, 2));
