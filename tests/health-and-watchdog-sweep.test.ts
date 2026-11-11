import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { frozenCreditAlert, frozenCreditAlertThresholdMs, logEvent } from "../src/lib/billing/watchdog-sweep";

test("GET /health is a liveness payload and job list no longer sweeps every running job", async () => {
  const { GET } = await import("../src/app/health/route");
  const res = await GET();
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: "ok" });
  assert.equal(res.headers.get("cache-control"), "no-store");

  const jobs = readFileSync("src/app/api/jobs/route.ts", "utf8");
  assert.doesNotMatch(jobs, /tickWatchdog/);
  const instrumentation = readFileSync("src/instrumentation.ts", "utf8");
  assert.match(instrumentation, /startWatchdogSweep/);
});

test("frozen credit alert fires only after the threshold", () => {
  const createdAt = new Date("2026-11-10T00:00:00.000Z");
  const now = createdAt.getTime() + 60 * 60 * 1000;
  const row = {
    billId: "bill-1",
    jobId: "job-1",
    jobStatus: "running",
    frozenFen: 20000,
    billingAuthority: "local",
    createdAt,
  };
  assert.equal(frozenCreditAlert(row, now, 6 * 60 * 60 * 1000), null);
  const alert = frozenCreditAlert(row, createdAt.getTime() + 7 * 60 * 60 * 1000, 6 * 60 * 60 * 1000);
  assert.equal(alert?.event, "frozen_credit_held");
  assert.equal(alert?.level, "warn");
  assert.equal(alert?.frozenFen, 20000);
  assert.equal(alert?.jobId, "job-1");
  assert.equal(frozenCreditAlert({ ...row, frozenFen: 0 }, now + 10 * 60 * 60 * 1000, 1000), null);
  assert.equal(frozenCreditAlertThresholdMs({ BIOGENIUS_FROZEN_CREDIT_ALERT_MS: "nope" } as NodeJS.ProcessEnv), 6 * 60 * 60 * 1000);
  assert.equal(frozenCreditAlertThresholdMs({ BIOGENIUS_FROZEN_CREDIT_ALERT_MS: "120000" } as NodeJS.ProcessEnv), 120000);
});

test("logEvent writes one JSON object", () => {
  const lines: string[] = [];
  const original = console.log;
  console.log = (line?: unknown) => {
    lines.push(String(line));
  };
  try {
    logEvent("watchdog_sweep", { jobs: 0 });
  } finally {
    console.log = original;
  }
  const parsed = JSON.parse(lines[0]) as { event: string; jobs: number; ts: string };
  assert.equal(parsed.event, "watchdog_sweep");
  assert.equal(parsed.jobs, 0);
  assert.match(parsed.ts, /^\d{4}-\d{2}-\d{2}T/);
});
