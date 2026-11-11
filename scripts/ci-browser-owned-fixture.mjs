#!/usr/bin/env node
/**
 * ci-browser-owned-fixture.mjs — self-hosted CI browser-evidence suitability
 * fixture (WB6S, WorkBuddy-6).
 *
 * This is NOT a scientific or product acceptance step. It proves that the
 * self-hosted runner has a working browser toolchain for the *real* browser
 * evidence steps (which run in the WB1S/WB2S packages): it launches the system
 * Chrome via playwright-core, loads a throwaway local page, and records a real
 * screenshot + console/network evidence into an owned output directory. A
 * green run here means the browser step is genuinely executable — not that
 * workflow YAML merely greps for a test file name.
 *
 * Environment (all optional, with safe defaults):
 *   BIOGENIUS_PLAYWRIGHT_DIR  directory containing a package.json that can
 *                             resolve playwright-core (default: repository)
 *   BIOGENIUS_CHROME          path to Chrome/Edge (default: Playwright Chromium)
 *   BIOGENIUS_CHROME_LIBRARY_DIR  job-local Linux libraries for Chromium
 *   PLAYWRIGHT_BROWSERS_PATH  path to the Playwright Chromium installation
 *   BIOGENIUS_EVIDENCE_OUT    output directory (default: <worktree>/.../WB6S)
 *
 * Exit code 0 only when the browser actually launched and produced evidence.
 */

import { readFileSync, mkdirSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..");

function resolvePlaywright() {
  const candidates = [
    process.env.BIOGENIUS_PLAYWRIGHT_DIR,
    ROOT,
  ].filter(Boolean);
  for (const dir of candidates) {
    try {
      const pkg = join(dir, "package.json");
      if (!existsSync(pkg)) continue;
      const requireFrom = createRequire(pkg);
      const pw = requireFrom("playwright-core");
      return { chromium: pw.chromium, dir };
    } catch {
      // try next candidate
    }
  }
  return null;
}

const CHROME = process.env.BIOGENIUS_CHROME || undefined;
const outDir = process.env.BIOGENIUS_EVIDENCE_OUT || join(ROOT, "docs/biomni-rebuild/evidence/v38-20261024/WB6S/browser-fixture");

const pw = resolvePlaywright();
if (!pw) {
  console.error("[ci-browser-fixture] playwright-core not resolvable; set BIOGENIUS_PLAYWRIGHT_DIR");
  process.exit(1);
}
if (CHROME && !existsSync(CHROME)) {
  console.error(`[ci-browser-fixture] chrome not found at ${CHROME}; set BIOGENIUS_CHROME`);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });

const consoleLines = [];
const networkLines = [];
const libraryDir = process.env.BIOGENIUS_CHROME_LIBRARY_DIR;
const browserEnv = libraryDir && process.platform === "linux"
  ? {
      ...process.env,
      LD_LIBRARY_PATH: [libraryDir, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":"),
    }
  : undefined;
const browser = await pw.chromium.launch({
  executablePath: CHROME,
  headless: true,
  chromiumSandbox: true,
  ...(browserEnv ? { env: browserEnv } : {}),
});
try {
  const page = await browser.newPage({ offline: true, serviceWorkers: "block" });
  page.on("console", (m) => consoleLines.push(`${m.type()}: ${m.text()}`));
  page.on("request", (r) => networkLines.push(`${r.method()} ${r.url()}`));

  // Throwaway local page: proves a real render + JS execution, not an empty
  // `about:blank` (which would still "launch" but proves nothing).
  const html = `<!doctype html><html><head><title>ci-browser-fixture</title></head>
  <body><h1 id="h">loading</h1><script>
  document.getElementById('h').textContent = 'ok';
  </script></body></html>`;
  await page.setContent(html, { waitUntil: "load" });
  await page.waitForFunction(() => document.getElementById("h")?.textContent === "ok", { timeout: 5000 });

  const screenshot = join(outDir, "ci-browser-fixture.png");
  await page.screenshot({ path: screenshot, fullPage: true });
  const title = await page.title();
  const h1 = await page.locator("#h").textContent();

  const result = {
    ok: true,
    title,
    h1,
    screenshot,
    console: consoleLines,
    network: networkLines,
    chrome: CHROME ?? "playwright-managed chromium headless shell",
    browserVersion: browser.version(),
    playwrightDir: pw.dir,
    timestamp: new Date().toISOString(),
  };

  writeFileSync(join(outDir, "ci-browser-fixture.json"), JSON.stringify(result, null, 2));
  console.log(`[ci-browser-fixture] ok — browser launched, screenshot + console/network evidence written to ${outDir}`);
  console.log(`[ci-browser-fixture] title=${title} h1=${h1} console=${consoleLines.length} network=${networkLines.length}`);
} finally {
  await browser.close();
}
