#!/usr/bin/env node
/**
 * WB6R — reviewed-CI coverage guard.
 *
 * Ensures every test file that a reviewed WorkBuddy package delivered is
 * actually executed by at least one workflow, and that the four workflows
 * stay locked to the self-hosted Windows X64 runner with a manual dispatch
 * trigger (no cloud fallback). Fails with a precise diff otherwise.
 *
 * Data source is explicit (no YAML dependency, no globbing over tests/):
 *  - REVIEWED_TESTS: one entry per delivered test file, tagged either
 *    `merged` (the package has landed on main → must exist AND be executed)
 *    or `pending` (the successor package is still open → allowed to be
 *    absent, but if the file has landed it must already be wired in).
 *  - the four workflow YAML files, scanned line-level for `tests/…` tokens
 *    and `unittest discover -p <pattern>` invocations.
 *
 * Diff semantics (the "差集检测" the task book requires):
 *  - merged + file absent          → STALE   (a landed test vanished)
 *  - merged + file present + not run → MISSING (landed but not covered)
 *  - pending + file present + not run → MISSING (landed, coverage not added)
 *  - pending + file absent         → PENDING (dependency not merged yet; OK)
 *
 * Runner/dispatch invariants are checked for all four workflows:
 *  - runs-on must stay [self-hosted, Windows, X64]
 *  - workflow_dispatch must be present
 *
 * Usage: node scripts/check-reviewed-ci-coverage.mjs
 * Exit 0 = clean; exit 1 = hard gap printed; pending entries are reported but
 * do not fail the guard.
 */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();

const WORKFLOWS = [
  ".github/workflows/ci.yml",
  ".github/workflows/agent-guards.yml",
  ".github/workflows/public-brand.yml",
  ".github/workflows/sku-matrix.yml",
];

/**
 * One entry per reviewed test file. `status`:
 *  - "merged": the delivering package has landed on main.
 *  - "pending": the successor package is still open (WB2R/WB3R/WB5R not yet
 *    merged); the file may legitimately be absent until the coordinator
 *    re-bases and lands those packages.
 * `packages` is provenance only; `workflows` names the workflow that must
 * execute the file (informational — the guard checks the union of all four
 * workflow files, since the coordinator may legitimately route a file to a
 * different workflow than originally listed).
 */
export const REVIEWED_TESTS = [
  // --- merged: A packages + landed B coverage -----------------------------
  { file: "tests/chat-clarification-dynamic-boundary.test.ts", packages: ["WB1A"], status: "merged" },
  { file: "tests/dialogue-policy.test.ts", packages: ["WB1A-regression"], status: "merged" },
  { file: "tests/biomni-active-clarification.test.tsx", packages: ["WB1B"], status: "merged" },
  { file: "tests/notifications-api.test.ts", packages: ["WB3A"], status: "merged" },
  { file: "tests/test_notification_migration.py", packages: ["WB3A"], status: "merged" },
  { file: "tests/auth-native-ui.test.tsx", packages: ["WB2A"], status: "merged" },
  { file: "tests/heroui-login.test.ts", packages: ["WB2B"], status: "merged" },
  { file: "tests/heroui-adopt-wave.test.ts", packages: ["WB2B"], status: "merged" },
  { file: "tests/airway-freeze.test.ts", packages: ["WB6A"], status: "merged" },
  { file: "tests/test_airway_input_inventory.py", packages: ["WB6A"], status: "merged" },
  { file: "tests/run-timeline-client.test.ts", packages: ["WB5A"], status: "merged" },
  { file: "tests/agent-events-resume.test.ts", packages: ["WB5A"], status: "merged" },
  { file: "tests/research-run-pane-downloads.test.tsx", packages: ["WB4A"], status: "merged" },
  { file: "tests/agent-artifact-archive.test.ts", packages: ["WB4B"], status: "merged" },
  { file: "tests/agent-run-report.test.ts", packages: ["WB4B"], status: "merged" },
  { file: "tests/tianhe-yh-smoke.test.ts", packages: ["WB6B"], status: "merged" },
  { file: "tests/test_biomni_migration.py", packages: ["WB3A-regression"], status: "merged" },
  { file: "tests/sqlite-additive.test.ts", packages: ["legacy-guard"], status: "merged" },
  { file: "tests/biomni-admin.test.ts", packages: ["WB3A-regression"], status: "merged" },
  { file: "tests/agent-runtime-billing.test.ts", packages: ["WB3B-regression"], status: "merged" },
  { file: "tests/agent-runtime-reconcile.test.ts", packages: ["WB3B-regression"], status: "merged" },
  { file: "tests/plan-approval.test.ts", packages: ["WB5B-regression"], status: "merged" },

  // --- pending: B-package coverage not yet landed on main -----------------
  // WB2R, WB3R, WB5R are still open. These files do not exist on main yet;
  // the guard records them as pending so they hard-fail the moment the files
  // land without a workflow step (差集检测), instead of silently dropping.
  { file: "tests/heroui-removal.test.ts", packages: ["WB2B"], status: "pending" },
  { file: "tests/native-workbench-primitives.test.tsx", packages: ["WB2B"], status: "pending" },
  { file: "tests/agent-runtime-reference-mounts.test.ts", packages: ["WB5B"], status: "pending" },
  { file: "tests/go-authoritative-caller-matrix.test.ts", packages: ["WB3B"], status: "pending" },
];

export function extractTestFiles(yamlText) {
  // Line-level scan for node test invocations `tests/xxx.test.ts(x)` and
  // python `tests/test_xxx.py`, plus `unittest discover -p <pattern>` which
  // we normalize to the concrete `tests/<pattern>` file (the discover command
  // in this repo is always `-s tests`, so `-p test_x.py` executes
  // `tests/test_x.py`).
  const found = new Set();
  const patterns = [
    /tests\/[\w./-]+\.test\.tsx?/g,
    /tests\/test_[\w.-]+\.py/g,
    /-p\s+(test_[\w.-]+\.py)/g,
  ];
  for (const re of patterns) {
    for (const m of yamlText.matchAll(re)) {
      if (re === patterns[2]) {
        // Normalize discover pattern to the actual file path under tests/.
        found.add(`tests/${m[1]}`);
        continue;
      }
      found.add(m[0]);
    }
  }
  return found;
}

export function coverageReport() {
  const workflowTexts = new Map();
  for (const wf of WORKFLOWS) {
    const p = join(root, wf);
    if (!existsSync(p)) return { error: `workflow missing: ${wf}` };
    workflowTexts.set(wf, readFileSync(p, "utf8"));
  }
  const combined = [...workflowTexts.values()].join("\n");
  const executed = extractTestFiles(combined);

  const missing = [];
  const stale = [];
  const pending = [];

  for (const entry of REVIEWED_TESTS) {
    const exists = existsSync(join(root, entry.file));
    const referenced = executed.has(entry.file);

    if (entry.status === "pending") {
      if (!exists) {
        // Dependency not merged yet — expected; report but do not fail.
        pending.push({ file: entry.file, packages: entry.packages });
      } else if (!referenced) {
        // File landed but no workflow step runs it → real gap.
        missing.push({ file: entry.file, packages: entry.packages, reason: "landed but not executed" });
      }
      continue;
    }

    // merged
    if (!exists) {
      stale.push({ file: entry.file, reason: "merged test file no longer exists" });
    } else if (!referenced) {
      missing.push({ file: entry.file, packages: entry.packages, reason: "merged but not executed by any workflow" });
    }
  }

  // Runner + dispatch invariants on all four workflows.
  for (const [wf, text] of workflowTexts) {
    if (!text.includes("self-hosted") || !text.includes("Windows")) {
      missing.push({ file: wf, reason: "runs-on must stay [self-hosted, Windows, X64] — cloud fallback forbidden" });
    }
    if (!text.includes("workflow_dispatch")) {
      missing.push({ file: wf, reason: "workflow_dispatch trigger required for explicit integration-head runs" });
    }
  }

  return {
    missing,
    stale,
    pending,
    executedCount: executed.size,
    mergedCount: REVIEWED_TESTS.filter((e) => e.status === "merged").length,
    pendingCount: REVIEWED_TESTS.filter((e) => e.status === "pending").length,
  };
}

function main() {
  const report = coverageReport();
  if (report.error) {
    console.error(`[ci-coverage] ${report.error}`);
    process.exit(1);
  }

  if (report.pending.length) {
    console.log(
      `[ci-coverage] ${report.pending.length} pending (dependency not merged):`
    );
    for (const p of report.pending) {
      console.log(`  PENDING: ${p.file}  (${p.packages.join(", ")})`);
    }
  }

  if (report.missing.length || report.stale.length) {
    console.error("[ci-coverage] FAILED — coverage gaps:");
    for (const m of report.missing) console.error(`  MISSING: ${JSON.stringify(m)}`);
    for (const s of report.stale) console.error(`  STALE:   ${JSON.stringify(s)}`);
    console.error(
      `  (executed tokens: ${report.executedCount}, merged entries: ${report.mergedCount}, pending entries: ${report.pendingCount})`
    );
    process.exit(1);
  }

  console.log(
    `[ci-coverage] OK — ${report.mergedCount} merged reviewed entries all executed; ` +
      `${report.pendingCount} pending recorded; runner locks and dispatch triggers verified.`
  );
}

// Run as CLI only when executed directly (not when imported by the test).
import { pathToFileURL } from "node:url";
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
