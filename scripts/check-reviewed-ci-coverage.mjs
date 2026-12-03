#!/usr/bin/env node
/**
 * Reviewed-CI coverage guard. Parses workflow structure (including comments and
 * disabled steps correctly) and counts tests only from executable job steps.
 * Pending entries are visible in report mode; --strict additionally requires
 * all pending dependencies to be present and wired before G0 can pass.
 */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const yaml = require("js-yaml");
const root = process.cwd();

// Only the workflows whose trigger set and runner labels are decidable contracts
// are parsed here: ci.yml and biomni-adjacent PR gates plus the nightly guards.
// Deliberately absent, and why — a green --strict does NOT mean "every test runs
// somewhere in the reviewed pipeline":
// - ci-linux.yml: not covered. Its runner labels and event set are not declared
//   as a contract, so parsing it here would produce a confident but false answer.
//   tests/test_biomni_offline_backfill.py is therefore guaranteed only by
//   biomni-integration.yml (PR + push), not by this gate.
// - ci-gcp.yml / deploy-gcp-app.yml / parity-ledger-regen.yml / a1-inspect.yml:
//   deploy or ops workflows, not test gates.
// Adding a workflow here means also pinning what it must trigger on and which
// self-hosted labels it must use; do that as its own reviewed change.
export const WORKFLOWS = [
  ".github/workflows/ci.yml",
  ".github/workflows/agent-guards.yml",
  ".github/workflows/public-brand.yml",
  ".github/workflows/sku-matrix.yml",
];

export const REVIEWED_TESTS = [
  // 20261128 上游 #383 回填：多动作块必须判 conflict —— 不执行、也不算答案。
  { file: "tests/a1-protocol-conflict.test.ts", packages: ["upstream-backports-20261128"], status: "merged" },
  { file: "tests/artifact-name.test.ts", packages: ["a1-artifact-name"], status: "merged" },
  // 20261128 连接器 OAuth：授权码 + PKCE + 动态注册（loopback 假 AS）。
  { file: "tests/connector-oauth.test.ts", packages: ["connector-oauth"], status: "merged" },
  // 20261128 连接器 agent 侧消费：工具发现/调用/凭据边界。
  { file: "tests/connector-agent-tools.test.ts", packages: ["connector-agent"], status: "merged" },
  { file: "tests/a1-registration-receipt-prisma-races.test.ts", packages: ["batch2-receipt"], status: "merged" },
  { file: "tests/a1-registration-receipt-store.test.ts", packages: ["batch2-receipt"], status: "merged" },
  { file: "tests/nextflow-approval-integration.test.ts", packages: ["batch2-nextflow"], status: "merged" },
  { file: "tests/nextflow-freeze-runtime-integration.test.ts", packages: ["batch2-nextflow"], status: "merged" },
  { file: "tests/organization-rbac-quota-races.test.ts", packages: ["batch2-authorization"], status: "merged" },
  { file: "tests/admin-entry-reality-20261030.test.ts", packages: ["batch2-administration"], status: "merged" },
  { file: "tests/official-source-reuse.test.ts", packages: ["controller-source-reuse"], status: "merged" },
  { file: "tests/test_official_source_projection.py", packages: ["controller-source-reuse"], status: "merged" },
  { file: "tests/approved-a1-proposal-flow.test.ts", packages: ["controller-A1-routing"], status: "merged" },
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
  { file: "tests/biomni-admin.test.ts", packages: ["WB3A-regression"], status: "merged" },
  { file: "tests/agent-runtime-billing.test.ts", packages: ["WB3B-regression"], status: "merged" },
  { file: "tests/agent-runtime-reconcile.test.ts", packages: ["WB3B-regression"], status: "merged" },
  { file: "tests/browser/fresh-database-fixture.test.mjs", packages:["controller-fixture-safety"], status:"merged" },
  { file: "tests/agent-reference-approval-worker.test.ts", packages:["controller-reference-chain"], status:"merged" },
  { file: "tests/reviewed-ci-coverage.test.ts", packages: ["WB6R"], status: "merged" },
  { file: "tests/heroui-removal.test.ts", packages: ["WB2B"], status: "pending" },
  { file: "tests/agent-runtime-reference-mounts.test.ts", packages: ["WB5B"], status: "pending" },
  { file: "tests/go-authoritative-caller-matrix.test.ts", packages: ["WB3B"], status: "pending" },
  { file: "tests/swarm-plan.test.ts", packages: ["S0-swarm"], status: "merged" },
  { file: "tests/swarm-schedule.test.ts", packages: ["S0-swarm"], status: "merged" },
  { file: "tests/swarm-schema.test.ts", packages: ["S1-swarm"], status: "merged" },
  { file: "tests/swarm-run.test.ts", packages: ["S1b-swarm"], status: "merged" },
  { file: "tests/swarm-pump.test.ts", packages: ["S2-swarm"], status: "merged" },
  { file: "tests/swarm-select.test.ts", packages: ["S3-swarm"], status: "merged" },
  { file: "tests/swarm-tournament.test.ts", packages: ["S5-swarm"], status: "merged" },
  { file: "tests/swarm-report.test.ts", packages: ["S4-swarm"], status: "merged" },
  { file: "tests/swarm-ui-contract.test.ts", packages: ["S6-swarm"], status: "merged" },
  { file: "tests/swarm-decompose.test.ts", packages: ["S8-swarm"], status: "merged" },
  { file: "tests/swarm-lead-decompose.test.ts", packages: ["S8-swarm"], status: "merged" },
  { file: "tests/swarm-s7-closeout.test.ts", packages: ["S7-swarm"], status: "merged" },
  { file: "tests/chem-sdf.test.ts", packages: ["chem"], status: "pending" },
  { file: "tests/organization-policy-response.test.ts", packages: ["organizations"], status: "merged" },
  { file: "tests/swarm-member-billing.test.ts", packages: ["S9-swarm"], status: "merged" },
  { file: "tests/api-v1-task-lifecycle.test.ts", packages: ["api-v1-acceptance"], status: "merged" },
  { file: "tests/api-v1-task-execution.test.ts", packages: ["api-v1-acceptance"], status: "merged" },
  { file: "tests/safe-storage.test.ts", packages: ["storage-safety"], status: "merged" },
  { file: "tests/collab-file-share.test.ts", packages: ["api-v1-acceptance"], status: "merged" },
  { file: "tests/collab-handoff.test.ts", packages: ["collab-handoff"], status: "merged" },
  // 20261128 交接读权：历史 AgentRun 的读跟随交接，写仍归执行人。
  { file: "tests/agentrun-handoff-read.test.ts", packages: ["agentrun-handoff-read"], status: "merged" },
  { file: "tests/collab-result-copy.test.ts", packages: ["collab-result-copy"], status: "merged" },
  { file: "tests/item9-skills.test.ts", packages: ["item9-verification"], status: "merged" },
  { file: "tests/item9-pricing.test.ts", packages: ["item9-verification"], status: "merged" },
  { file: "tests/item9-connectors.test.ts", packages: ["item9-verification"], status: "merged" },
  // 20261128 连接器凭据校验：connected 由服务端握手证明。
  { file: "tests/connector-verify.test.ts", packages: ["connector-verify"], status: "merged" },
  { file: "tests/item9-privacy.test.ts", packages: ["item9-verification"], status: "merged" },
  { file: "tests/item9-resume.test.ts", packages: ["item9-verification"], status: "merged" },
  { file: "tests/fallback-disabled-tools.test.ts", packages: ["fallback-disabled-tools"], status: "merged" },
  { file: "tests/atlas-snapshot-backfill.test.ts", packages: ["atlas-backfill"], status: "merged" },
  { file: "tests/chem-rdkit-render.test.ts", packages: ["chem"], status: "pending" },
  // 20261127 验收：11-26 对齐报告声称「已完成」但从未留下记录的三条路径。
  // 必须真跑（RDKit WASM / 真实上传路由 / 真实 /api/chat），所以登记为 PR 级门禁。
  { file: "tests/acceptance-molecule-roundtrip.test.ts", packages: ["acceptance-20261127"], status: "merged" },
  { file: "tests/acceptance-directory-upload-stats.test.ts", packages: ["acceptance-20261127"], status: "merged" },
  { file: "tests/acceptance-project-scope.test.ts", packages: ["acceptance-20261127"], status: "merged" },
  // 20261128 连接器：凭据密封与 MCP 客户端是三条连接器线共用的底座。
  { file: "tests/connector-foundation.test.ts", packages: ["connector-foundation"], status: "merged" },
  // 20261128 plan_mode：草案由模型撰写，降级必须带 provenance 标注。
  { file: "tests/api-v1-plan-draft-model.test.ts", packages: ["plan-draft-model"], status: "merged" },
  // 20261201 A07 MCP 双向协议
  { file: "tests/mcp/mcp-client-endpoints.test.ts", packages: ["A07-mcp"], status: "merged" },
  { file: "tests/mcp/mcp-client-state.test.ts", packages: ["A07-mcp"], status: "merged" },
  { file: "tests/mcp/mcp-contract.test.ts", packages: ["A07-mcp"], status: "merged" },
  { file: "tests/mcp/mcp-oauth-cookie.test.ts", packages: ["A07-mcp"], status: "merged" },
  { file: "tests/mcp/mcp-server-oauth.test.ts", packages: ["A07-mcp"], status: "merged" },
  { file: "tests/mcp/mcp-server-tools.test.ts", packages: ["A07-mcp"], status: "merged" },
  // 20261201 A10 HPC/GPU 调度与目录
  { file: "tests/hpc/hpc-tool-catalog.test.ts", packages: ["A10-hpc"], status: "merged" },
  { file: "tests/hpc/hpc-quota.test.ts", packages: ["A10-hpc"], status: "merged" },
  { file: "tests/hpc/hpc-status.test.ts", packages: ["A10-hpc"], status: "merged" },
  { file: "tests/hpc/hpc-results-path.test.ts", packages: ["A10-hpc"], status: "merged" },
  { file: "tests/hpc/hpc-jobs-api.test.ts", packages: ["A10-hpc"], status: "merged" },
  { file: "tests/hpc/hpc-pipelines-api.test.ts", packages: ["A10-hpc"], status: "merged" },
  { file: "tests/hpc/hpc-queue-cancel.test.ts", packages: ["A10-hpc"], status: "merged" },
  { file: "tests/hpc/hpc-route-surface.test.ts", packages: ["A10-hpc"], status: "merged" },
  { file: "tests/hpc/hpc-capabilities.test.ts", packages: ["A10-hpc"], status: "merged" },
  { file: "tests/hpc/hpc-pipeline-catalog.test.ts", packages: ["A10-hpc"], status: "merged" },
  { file: "tests/hpc/hpc-scheduler.test.ts", packages: ["A10-hpc"], status: "merged" },
  { file: "tests/hpc/hpc-prisma-mapping.test.ts", packages: ["A10-hpc"], status: "merged" },
  // 20261201 A12 计费额度、项目会话与品牌卫生
  { file: "tests/billing-projects/quota.test.ts", packages: ["A12-billing-projects"], status: "merged" },
  { file: "tests/billing-projects/price.test.ts", packages: ["A12-billing-projects"], status: "merged" },
  { file: "tests/billing-projects/endpoints.test.ts", packages: ["A12-billing-projects"], status: "merged" },
  { file: "tests/billing-projects/nps.test.ts", packages: ["A12-billing-projects"], status: "merged" },
  { file: "tests/billing-projects/brand.test.ts", packages: ["A12-billing-projects"], status: "merged" },
  { file: "tests/billing-projects/upgrade.test.ts", packages: ["A12-billing-projects"], status: "merged" },
];

function isDisabled(condition) {
  return condition === false || (typeof condition === "string" && /^(?:false|\$\{\{\s*false\s*\}\})$/i.test(condition.trim()));
}

function commandText(run) {
  if (typeof run === "string") return run;
  if (Array.isArray(run)) return run.join("\n");
  return "";
}

export function extractTestFiles(command) {
  const found = new Set();
  const patterns = [/tests\/[\w./-]+\.test\.(?:tsx?|mjs)/g, /tests\/test_[\w.-]+\.py/g, /-p\s+(test_[\w.-]+\.py)/g];
  for (const rawLine of command.split(/\r?\n/)) {
    const line = rawLine.trim().replace(/\s+#.*$/, "");
    if (line.startsWith("#")) continue;
    const nodeTest = /^(?:node|npx\s+tsx)\s/.test(line) && /(?:^|\s)--test(?:\s|$)/.test(line);
    const pythonTest = /^(?:python(?:3)?|py)\s/.test(line);
    if (!nodeTest && !pythonTest) continue;
    for (const [i, re] of patterns.entries()) {
      for (const match of line.matchAll(re)) found.add(i === 2 ? `tests/${match[1]}` : match[0]);
    }
  }
  return found;
}

export function parseWorkflow(text, options = {}) {
  const doc = yaml.load(text);
  if (!doc || typeof doc !== "object") throw new Error("workflow YAML must be a mapping");
  const events = doc.on ?? doc[true]; // js-yaml YAML 1.1 may parse the key `on` as boolean true.
  const jobs = doc.jobs;
  if (!events || !jobs || typeof jobs !== "object") throw new Error("workflow must define events and jobs");
  const executed = new Set();
  const jobErrors = [];
  for (const [jobName, job] of Object.entries(jobs)) {
    if (!job || isDisabled(job.if)) continue;
    const labels = Array.isArray(job["runs-on"]) ? job["runs-on"] : [job["runs-on"]];
    // The reviewed gate must stay on a self-hosted, 64-bit runner. Windows was
    // the only option while the Windows runners were online; the GCP build host
    // (self-hosted, Linux, X64, gcp-build) is the fallback now. Any other OS or
    // a GitHub-hosted label still fails this contract.
    const selfHostedOs = ["Windows", "Linux"];
    if (!labels.includes("self-hosted") || !labels.includes("X64") || !labels.some((label) => selfHostedOs.includes(label))) {
      jobErrors.push(`job ${jobName}: runs-on must include self-hosted, X64 and Windows or Linux`);
    }
    for (const step of job.steps ?? []) {
      if (!step || isDisabled(step.if) || typeof step.run === "undefined") continue;
      for (const file of extractTestFiles(commandText(step.run))) executed.add(file);
    }
  }
  const eventNames = events && typeof events === "object" ? Object.keys(events) : [String(events)];
  if (!eventNames.includes("workflow_dispatch")) jobErrors.push("workflow_dispatch trigger required");
  // agent-guards is nightly + manual. It must not also queue on pull_request
  // or push: biomni-a1 runs one job at a time. Every other reviewed workflow
  // still has to run on pull_request and push.
  if (options.cadence === "nightly") {
    if (!eventNames.includes("schedule")) jobErrors.push("schedule trigger required for the nightly workflow");
    if (eventNames.includes("pull_request") || eventNames.includes("push")) {
      jobErrors.push("nightly workflow must not run on pull_request or push");
    }
  } else if (!eventNames.includes("pull_request") || !eventNames.includes("push")) {
    jobErrors.push("pull_request and push triggers required");
  }
  return { executed, errors: jobErrors };
}

export function coverageReport({ cwd = root, workflows = WORKFLOWS, reviewedTests = REVIEWED_TESTS, strict = false } = {}) {
  const missing = [];
  const stale = [];
  const pending = [];
  const executedOnPr = new Set();
  const executedNightlyOnly = new Set();
  for (const wf of workflows) {
    const p = join(cwd, wf);
    if (!existsSync(p)) return { error: `workflow missing: ${wf}` };
    const cadence = wf.endsWith("agent-guards.yml") ? "nightly" : "pr";
    try {
      const parsed = parseWorkflow(readFileSync(p, "utf8"), { cadence });
      // A step parsed out of a nightly workflow is still "covered" (it will run
      // eventually), but it is NOT evidence for the pull request under review.
      // Keep the two sets apart so the report cannot imply PR-level proof.
      for (const f of parsed.executed) {
        (cadence === "pr" ? executedOnPr : executedNightlyOnly).add(f);
      }
      for (const error of parsed.errors) missing.push({ file: wf, reason: error });
    } catch (error) {
      missing.push({ file: wf, reason: `invalid workflow structure: ${error.message}` });
    }
  }
  const nightlyOnlyTests = reviewedTests
    .filter((entry) => !executedOnPr.has(entry.file) && executedNightlyOnly.has(entry.file))
    .map((entry) => entry.file);
  let prVerifiedCount = 0;

  for (const entry of reviewedTests) {
    const present = existsSync(join(cwd, entry.file));
    const referenced = executedOnPr.has(entry.file) || executedNightlyOnly.has(entry.file);
    if (entry.status === "pending" && !present) {
      pending.push({ file: entry.file, packages: entry.packages });
    } else if (!present) {
      stale.push({ file: entry.file, reason: `${entry.status} reviewed test file is missing` });
    } else if (!referenced) {
      missing.push({ file: entry.file, packages: entry.packages, reason: "present but not executed by an enabled workflow step" });
    } else if (executedOnPr.has(entry.file)) {
      prVerifiedCount += 1;
    }
  }
  if (strict && pending.length) missing.push({ file: "reviewed-test-ledger", reason: `strict G0 requires zero pending tests (${pending.length} remain)` });
  return {
    missing, stale, pending,
    executedOnPr: [...executedOnPr],
    executedNightlyOnly: [...executedNightlyOnly].filter((file) => !executedOnPr.has(file)),
    nightlyOnlyTests,
    prVerifiedCount,
    executedCount: new Set([...executedOnPr, ...executedNightlyOnly]).size,
    mergedCount: reviewedTests.filter((e) => e.status === "merged").length,
    pendingCount: reviewedTests.filter((e) => e.status === "pending").length,
    g0: pending.length === 0 && missing.length === 0 && stale.length === 0,
  };
}

function main() {
  const strict = process.argv.includes("--strict");
  const report = coverageReport({ strict });
  if (report.error) { console.error(`[ci-coverage] ${report.error}`); process.exit(1); }
  for (const p of report.pending) console.log(`  PENDING: ${p.file} (${p.packages.join(", ")})`);
  if (report.nightlyOnlyTests.length) {
    console.log(
      `  NIGHTLY-ONLY: ${report.nightlyOnlyTests.join(", ")} — 在解析的这 4 条 workflow 内仅 nightly 执行（其他 workflow 不在本检查范围）；不构成 PR 级执行证据，首次真实执行需 workflow_dispatch 或等 nightly`,
    );
  }
  if (report.missing.length || report.stale.length) {
    console.error("[ci-coverage] FAILED — coverage gaps:");
    for (const m of report.missing) console.error(`  MISSING: ${JSON.stringify(m)}`);
    for (const s of report.stale) console.error(`  STALE: ${JSON.stringify(s)}`);
    console.error(`  (executable test paths: ${report.executedCount}, pending: ${report.pending.length})`);
    process.exit(1);
  }
  const total = report.mergedCount + report.pendingCount;
  if (report.g0) console.log(`[ci-coverage] STRUCTURE PASS — ${total} reviewed tests covered (pr-verified: ${report.prVerifiedCount}, nightly-only: ${report.nightlyOnlyTests.length}), pending=0. Actual integrated-head run evidence is still required for G0.`);
  else console.log(`[ci-coverage] COVERAGE OK, G0 NOT CLEARED — ${total} reviewed tests covered (pr-verified: ${report.prVerifiedCount}, nightly-only: ${report.nightlyOnlyTests.length}); pending=${report.pending.length}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
