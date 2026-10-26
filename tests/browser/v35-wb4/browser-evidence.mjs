/**
 * WB4B — real-browser download & authorization acceptance (system Chrome via
 * playwright-core; acceptDownloads). Every success path is a REAL HTTP round
 * trip against the local dev server + the REAL storage path seeded by seed.mjs
 * (no route mocks): the ZIP is actually downloaded, unzipped in-process and
 * every entry compared byte-for-byte and by SHA-256 against BOTH the archive's
 * own manifest.json and the seeded originals. Negatives: corrupted bytes (409),
 * missing blob (404), over-budget ids (400), and cross-tenant probes from a
 * second account (single artifact / HTML report / ZIP — all 404, no leak).
 *
 *   node tests/browser/v35-wb4/browser-evidence.mjs
 * (seed.mjs + dev server on BIOGENIUS_BASE_URL must be up; see receipt.)
 */
import { readFileSync, writeFileSync, mkdirSync, chmodSync, rmSync, existsSync, lstatSync, realpathSync, mkdtempSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, resolve, relative, isAbsolute, sep } from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";

const here = dirname(fileURLToPath(import.meta.url));
const NAVIGATION_TIMEOUT_MS = 120_000; // Local Next cold compilation may exceed 30s.
const repoRoot = resolve(here, "..", "..", "..");
function freshDirectory(envPath, label) {
  const path = envPath
    ? (() => {
        if (!isAbsolute(envPath)) throw new Error(`${label} must be an absolute path`);
        const target = resolve(envPath);
        mkdirSync(target, { recursive: false, mode: 0o700 });
        return target;
      })()
    : mkdtempSync(join(tmpdir(), `biogenius-${label}-`));
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.isSymbolicLink() || realpathSync(path) !== path) {
    throw new Error(`${label} must be a new real directory without symlink parents`);
  }
  return path;
}
const evidenceDir = freshDirectory(process.env.BIOGENIUS_EVIDENCE_DIR, "wb4b-evidence");
const shots = join(evidenceDir, "screenshots");
const downloads = join(evidenceDir, "downloads");
mkdirSync(shots, { recursive: true });
mkdirSync(downloads, { recursive: true });

const requireRepo = createRequire(join(repoRoot, "package.json"));
const playwrightDir = process.env.BIOGENIUS_PLAYWRIGHT_DIR;
let requireTools = requireRepo;
if (playwrightDir) {
  if (!isAbsolute(playwrightDir)) throw new Error("BIOGENIUS_PLAYWRIGHT_DIR must be absolute");
  requireTools = createRequire(join(resolve(playwrightDir), "package.json"));
}
const { chromium } = requireTools("playwright-core");
const JSZip = requireRepo("jszip");

const CHROME = process.env.BIOGENIUS_CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const BASE_URL = process.env.BIOGENIUS_BASE_URL || "http://127.0.0.1:4391";
const base = new URL(BASE_URL);
if (!(["127.0.0.1", "localhost", "[::1]"].includes(base.hostname)) ||
    !["http:", "https:"].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
  throw new Error("BIOGENIUS_BASE_URL must be a credential-free HTTP(S) loopback URL");
}
const HEAD = execSync("git rev-parse HEAD", { cwd: repoRoot, encoding: "utf8" }).trim();
const seedPath = process.env.BIOGENIUS_WB4B_SEED_OUTPUT;
if (!seedPath || !isAbsolute(seedPath)) throw new Error("set BIOGENIUS_WB4B_SEED_OUTPUT to the fresh seed output path");
const seedPathStat = lstatSync(seedPath);
if (!seedPathStat.isFile() || seedPathStat.isSymbolicLink()) throw new Error("seed output must be a regular file");
const seed = JSON.parse(readFileSync(seedPath, "utf8"));
const fixtureRoot = resolve(seed.fixtureRoot);
const artifactRoot = resolve(seed.artifactRoot);
const seedCanonical = realpathSync(seedPath);
const inside = (root, candidate) => {
  const rel = relative(root, candidate);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};
function assertBlobPath(path) {
  const blob = resolve(path);
  if (!inside(artifactRoot, blob)) throw new Error("seed blob path escapes the artifact root");
  const stat = lstatSync(blob);
  if (!stat.isFile() || stat.isSymbolicLink() || realpathSync(blob) !== blob) {
    throw new Error("seed blob must be a regular file inside the canonical artifact root");
  }
  return blob;
}
if (realpathSync(fixtureRoot) !== fixtureRoot || lstatSync(fixtureRoot).isSymbolicLink() ||
    realpathSync(artifactRoot) !== artifactRoot || lstatSync(artifactRoot).isSymbolicLink() ||
    !inside(fixtureRoot, artifactRoot) || !inside(fixtureRoot, seedCanonical) ||
    resolve(seed.seedOutputPath) !== resolve(seedPath)) {
  throw new Error("seed output, fixture root, or artifact root failed canonical boundary validation");
}
const proofPath = join(fixtureRoot, "seed-proof.json");
const proofStat = lstatSync(proofPath);
if (!proofStat.isFile() || proofStat.isSymbolicLink() || realpathSync(proofPath) !== proofPath) {
  throw new Error("seed run proof must be a regular file in the fixture root");
}
const proof = JSON.parse(readFileSync(proofPath, "utf8"));
if (!seed.proof || proof.proof !== seed.proof || proof.fixtureRoot !== fixtureRoot || proof.artifactRoot !== artifactRoot) {
  throw new Error("seed output does not match this fixture root's run proof");
}
for (const artifact of seed.artifacts) {
  assertBlobPath(artifact.blobPath);
}
const escapeHtmlNeedle = (value) => value.replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);
const artifactLeakNeedles = seed.artifacts.flatMap((artifact) => [
  artifact.artifactId,
  artifact.name,
  escapeHtmlNeedle(artifact.name),
  artifact.sha256,
  artifact.bytesB64,
  Buffer.from(artifact.bytesB64, "base64").toString("utf8"),
]);
const foreignLeakNeedles = [
  seed.foreignRunId,
  seed.foreignArtifactId,
  seed.foreignArtifactName,
  escapeHtmlNeedle(seed.foreignArtifactName),
  seed.foreignArtifactSha256,
  seed.foreignArtifactBytesB64,
  Buffer.from(seed.foreignArtifactBytesB64, "base64").toString("utf8"),
];
const sensitiveLeakNeedles = [
  seed.runId,
  seed.owner.phone,
  seed.owner.password,
  seed.other.phone,
  seed.other.password,
  ...artifactLeakNeedles,
  ...foreignLeakNeedles,
].filter(Boolean);

const evidence = { head: HEAD, baseUrl: BASE_URL, chrome: "system", steps: [], negatives: {}, network: [], consoleErrors: [] };
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
function assertStatus(name, actual, expected) {
  if (actual !== expected) throw new Error(`${name}: expected HTTP ${expected}, received ${actual}`);
}

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const contexts = [];
function trackNetwork(page) {
  page.on("response", (response) => {
    try {
      const request = response.request();
      const url = new URL(request.url());
      if (url.origin === base.origin) evidence.network.push({ method: request.method(), path: url.pathname, status: response.status() });
    } catch { /* Ignore malformed or browser-internal URLs; never record headers or bodies. */ }
  });
}
try {

async function login(page, phone, password) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle", timeout: NAVIGATION_TIMEOUT_MS });
  // The WB2A native (Biomni) login panel — merged into this stack — renders
  // real label/id-backed fields.
  await page.fill("#login-phone", phone);
  await page.fill("#login-password", password);
  await page.click('button[type="submit"]');
  await page.waitForURL(/workbench/, { timeout: NAVIGATION_TIMEOUT_MS });
}

async function ownerContext() {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
  contexts.push(context);
  context.on("page", trackNetwork);
  const page = await context.newPage();
  page.on("console", (m) => { if (m.type() === "error") evidence.consoleErrors.push(`[owner] ${m.text()}`); });
  await login(page, seed.owner.phone, seed.owner.password);
  return { context, page };
}

// ---------- 1) owner: research page, single artifact, ZIP, report ----------
const { context: ownerCtx, page } = await ownerContext();
await page.goto(`${BASE_URL}/workbench/research`, { waitUntil: "networkidle", timeout: NAVIGATION_TIMEOUT_MS });
await page.waitForSelector("text=运行记录");
await page.click(`text=${seed.runId.slice(-12)}`);
await page.waitForSelector("text=成果清单");
await page.waitForSelector('section[aria-label="运行事件时间线"]', { timeout: 10_000 });
await page.screenshot({ path: join(shots, "01-research-desktop.png"), fullPage: true });
evidence.steps.push("01 research desktop (timeline + artifacts)");

// Single artifact: real download → bytes equal the seeded original.
const countsArtifact = seed.artifacts.find((a) => a.key === "counts");
const [singleDownload] = await Promise.all([
  page.waitForEvent("download", { timeout: NAVIGATION_TIMEOUT_MS }),
  page.locator("li", { hasText: countsArtifact.name }).locator("text=下载成果").click(),
]);
const singlePath = await singleDownload.path();
const singleBytes = readFileSync(singlePath);
const singleOk = sha256(singleBytes) === countsArtifact.sha256;
evidence.singleArtifact = { name: countsArtifact.name, bytes: singleBytes.byteLength, sha256Match: singleOk };
if (!singleOk) throw new Error("single artifact bytes do not match the seeded sha256");

// ZIP: select ALL THREE artifacts (incl. CJK/HTML-metachar name + empty file).
for (const artifact of seed.artifacts) {
  await page.click(`[aria-label="选择 ${artifact.name}"]`);
}
const [zipDownload] = await Promise.all([
  page.waitForEvent("download", { timeout: 60_000 }),
  page.click("text=打包下载所选"),
]);
const zipPath = join(downloads, "wb4b-archive.zip");
await zipDownload.saveAs(zipPath);
const zipBytes = readFileSync(zipPath);
const zip = await JSZip.loadAsync(zipBytes);
const manifestRaw = await zip.file("manifest.json").async("string");
const manifest = JSON.parse(manifestRaw);
const entryResults = [];
for (const entry of manifest.entries) {
  const content = Buffer.from(await zip.file(entry.entry).async("uint8array"));
  const seeded = seed.artifacts.find((a) => a.artifactId === entry.artifactId);
  entryResults.push({
    entry: entry.entry,
    manifestSha: entry.sha256,
    actualSha: sha256(content),
    bytesMatch: content.byteLength === entry.bytes,
    matchesManifest: sha256(content) === entry.sha256,
    matchesSeeded: seeded ? sha256(content) === seeded.sha256 : null,
  });
}
const archiveOk =
  manifest.schema === "biogenius-artifact-archive-v1" &&
  manifest.runId === seed.runId &&
  manifest.artifactCount === seed.artifacts.length &&
  entryResults.every((r) => r.matchesManifest && r.bytesMatch && r.matchesSeeded);
evidence.zip = {
  savedAs: "downloads/wb4b-archive.zip",
  zipSha256: sha256(zipBytes),
  zipBytes: zipBytes.byteLength,
  manifestSchema: manifest.schema,
  entries: entryResults,
  allEntriesVerified: archiveOk,
};
if (!archiveOk) throw new Error("ZIP verification failed: " + JSON.stringify(entryResults));
evidence.steps.push("02 ZIP downloaded + per-entry bytes/SHA256 vs manifest AND seeded originals");

// Report: opens in a popup from the HTML API; the tricky artifact name must be
// HTML-escaped in the source (no live <b> injection element).
const [popup] = await Promise.all([ownerCtx.waitForEvent("page", { timeout: NAVIGATION_TIMEOUT_MS }), page.click("text=查看报告")]);
await popup.waitForURL(/^blob:/, { timeout: NAVIGATION_TIMEOUT_MS });
await popup.waitForLoadState("domcontentloaded", { timeout: NAVIGATION_TIMEOUT_MS });
await popup.waitForLoadState("domcontentloaded");
const reportHtml = await popup.content();
const escapedOk = reportHtml.includes("&lt;b&gt;注入") && !reportHtml.includes("<b>注入");
evidence.reportHtml = {
  escapedTrickyArtifactName: escapedOk,
  hasManifestTable: reportHtml.includes("sha256") || reportHtml.includes("SHA"),
};
await popup.screenshot({ path: join(shots, "03-report-popup.png") });
if (!escapedOk) throw new Error("report HTML did not escape the crafted artifact name");
await popup.close();
evidence.steps.push("03 report HTML popup with escaped crafted name");

// 390 width.
await page.setViewportSize({ width: 390, height: 844 });
await page.screenshot({ path: join(shots, "04-research-390.png"), fullPage: true });
await page.setViewportSize({ width: 1280, height: 800 });
evidence.steps.push("04 research page at 390px");

// ---------- negatives (owner session) ----------
// a) corrupted blob → 409 integrity visible in the UI.
const tricky = seed.artifacts.find((a) => a.key === "tricky");
const originalBytes = Buffer.from(tricky.bytesB64, "base64");
assertBlobPath(tricky.blobPath);
chmodSync(tricky.blobPath, 0o600);
const fd = await (await import("node:fs/promises")).open(tricky.blobPath, "r+");
await fd.write(Buffer.from("tampered"), 0);
await fd.close();
for (const artifact of seed.artifacts) {
  await page.click(`[aria-label="选择 ${artifact.name}"]`, { force: true }).catch(() => undefined);
}
await page.click('[aria-label="选择 ' + tricky.name + '"]');
await page.click("text=打包下载所选");
await page.waitForSelector("text=完整性校验失败", { timeout: NAVIGATION_TIMEOUT_MS });
evidence.negatives.corruptedBlob = { expected: "409 integrity copy visible", seen: true };
await page.screenshot({ path: join(shots, "05-corrupted-409.png"), fullPage: true });
// restore the original bytes for the remaining checks
assertBlobPath(tricky.blobPath);
const restore = await (await import("node:fs/promises")).open(tricky.blobPath, "r+");
await restore.write(originalBytes, 0);
await restore.close();
assertBlobPath(tricky.blobPath);
chmodSync(tricky.blobPath, 0o400);

// b) missing blob → 404 visible.
const emptyArtifact = seed.artifacts.find((a) => a.key === "empty");
assertBlobPath(emptyArtifact.blobPath);
chmodSync(emptyArtifact.blobPath, 0o600);
assertBlobPath(emptyArtifact.blobPath);
rmSync(emptyArtifact.blobPath);
await page.click('[aria-label="选择 ' + emptyArtifact.name + '"]');
await page.click("text=打包下载所选");
await page.waitForSelector("text=产物不存在或无权访问", { timeout: NAVIGATION_TIMEOUT_MS });
evidence.negatives.missingBlob = { expected: "404 not-found copy visible", seen: true };
await page.screenshot({ path: join(shots, "06-missing-404.png"), fullPage: true });

// c) over-budget ids (21) via REAL fetch from the owner session.
const tooMany = Array.from({ length: 21 }, (_, i) => `artfake${i}`).join(",");
const overBudgetReal = await page.evaluate(
  (payload) => fetch(`/api/agent-runs/${payload.runId}/artifacts/archive?ids=${encodeURIComponent(payload.ids)}`)
    .then(async (r) => {
      const body = await r.text();
      let error;
      try { error = JSON.parse(body).error; } catch { /* no JSON response */ }
      return { status: r.status, error, leak: payload.needles.some((needle) => needle && body.includes(needle)) };
    }),
  {
    runId: seed.runId,
    ids: tooMany,
    needles: sensitiveLeakNeedles,
  },
);
evidence.negatives.overBudget = { status: overBudgetReal.status, error: overBudgetReal.error, leaked: overBudgetReal.leak, is400TooMany: overBudgetReal.status === 400 && overBudgetReal.error === "archive_too_many_items" && !overBudgetReal.leak };
if (!evidence.negatives.overBudget.is400TooMany) throw new Error(`over-budget archive expected 400 archive_too_many_items without leakage; received ${overBudgetReal.status} ${overBudgetReal.error ?? ""}${overBudgetReal.leak ? " with leaked seeded data" : ""}`);

// d) cross-run probe: the foreign artifact id against the owner's run URL.
const crossRun = await page.evaluate(
  async (payload) => {
    const response = await fetch(`/api/agent-runs/${payload.runId}/artifacts/${payload.artifactId}`);
    const body = await response.text();
    return { status: response.status, leak: payload.needles.some((needle) => needle && body.includes(needle)) };
  },
  { runId: seed.runId, artifactId: seed.foreignArtifactId, needles: sensitiveLeakNeedles },
);
evidence.negatives.crossRunArtifact = { status: crossRun.status, leak: crossRun.leak, is404: crossRun.status === 404 && !crossRun.leak };
assertStatus("cross-run artifact probe", crossRun.status, 404);
if (crossRun.leak) throw new Error("cross-run artifact response leaked seeded artifact information");

await ownerCtx.close();

// ---------- second account: cross-tenant probes (all 404, no leak) ----------
const otherCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
contexts.push(otherCtx);
otherCtx.on("page", trackNetwork);
const otherPage = await otherCtx.newPage();
otherPage.on("console", (m) => { if (m.type() === "error") evidence.consoleErrors.push(`[other] ${m.text()}`); });
await login(otherPage, seed.other.phone, seed.other.password);
const countsId = countsArtifact.artifactId;
const idsParam = seed.artifacts.map((a) => a.artifactId).join(",");
const probes = await otherPage.evaluate(
  async (payload) => Promise.all([
    `/api/agent-runs/${payload.runId}`,
    `/api/agent-runs/${payload.runId}/report`,
    `/api/agent-runs/${payload.runId}/artifacts/${payload.artifactId}`,
    `/api/agent-runs/${payload.runId}/artifacts/archive?ids=${encodeURIComponent(payload.ids)}`,
  ].map(async (path) => {
    const response = await fetch(path);
    const body = await response.text();
    return {
      status: response.status,
      leak: payload.needles.some((needle) => needle && body.includes(needle)),
    };
  })),
  {
    runId: seed.runId,
    artifactId: countsId,
    ids: idsParam,
    needles: sensitiveLeakNeedles,
  },
);
evidence.negatives.crossTenant = {
  statuses: { runDetail: probes[0].status, report: probes[1].status, singleArtifact: probes[2].status, archive: probes[3].status },
  leaked: probes.some((probe) => probe.leak),
  all404: probes.every((probe) => probe.status === 404 && !probe.leak),
};
for (const [name, probe] of [["run detail", probes[0]], ["report", probes[1]], ["single artifact", probes[2]], ["archive", probes[3]]]) {
  assertStatus(`cross-tenant ${name}`, probe.status, 404);
  if (probe.leak) throw new Error(`cross-tenant ${name} response leaked seeded data`);
}
await otherPage.goto(`${BASE_URL}/workbench/research`, { waitUntil: "networkidle", timeout: NAVIGATION_TIMEOUT_MS });
await otherPage.screenshot({ path: join(shots, "07-other-account-empty.png"), fullPage: true });
await otherCtx.close();

writeFileSync(join(evidenceDir, "browser-evidence.json"), JSON.stringify(evidence, null, 2));
console.log(JSON.stringify({
  head: HEAD,
  allEntriesVerified: evidence.zip.allEntriesVerified,
  reportEscaped: evidence.reportHtml.escapedTrickyArtifactName,
  negatives: {
    corrupted409: evidence.negatives.corruptedBlob.seen,
    missing404: evidence.negatives.missingBlob.seen,
    overBudget400: evidence.negatives.overBudget.is400TooMany,
    crossTenantAll404: evidence.negatives.crossTenant.all404,
  },
  evidenceDir,
}, null, 2));
} finally {
  for (const context of contexts) {
    try { await context.close(); } catch { /* preserve the original assertion failure */ }
  }
  try { await browser.close(); } catch { /* preserve the original assertion failure */ }
}
