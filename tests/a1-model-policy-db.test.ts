import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PrismaClient } from "@prisma/client";
import { freezeA1ModelPolicy, verifyA1ModelPolicy } from "../src/lib/agent/runtime/a1-model-policy";

test("real SQLite transaction freezes one version and rolls back duplicate or missing configuration", async () => {
  const dbPath = join(mkdtempSync(join(tmpdir(), "a1-policy-db-")), "test.db");
  const url = `file:${dbPath.replaceAll("\\", "/")}`;
  const initial = new DatabaseSync(dbPath);
  initial.exec("PRAGMA user_version=0");
  initial.close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  const raw = new DatabaseSync(dbPath);
  raw.exec(readFileSync(resolve("prisma/sql/20261028_a1_model_approval.sql"), "utf8"));
  raw.close();
  const db = new PrismaClient({ datasources: { db: { url } } });
  const binding = { runId: "run1", revisionId: "revision1", revision: 1, userId: "user1", projectId: "project1", inputHash: "a".repeat(64) };
  const value = { enabled: true, model: "deepseek-chat", rateVersion: "v1", rateSource: "operator", inputMicrofenPerMillion: 10, outputMicrofenPerMillion: 20, promptValidatorId: "bound-v1", contextSource: "operator", validUntil: "2099-01-01T00:00:00.000Z", maxCostMicrofen: 100, maxRequests: 2, maxPromptTokens: 1000, maxCompletionTokens: 100 };
  try {
    await assert.rejects(db.$transaction(tx => freezeA1ModelPolicy(tx, binding)), /policy_unavailable/);
    assert.equal(await db.agentModelApproval.count(), 0);
    await db.platformConfig.create({ data: { namespace: "model-routing", key: "a1-platform-model-policy", valueJson: JSON.stringify(value), version: 1, updatedByAdminId: "admin" } });
    const outcomes = await Promise.allSettled([db.$transaction(tx => freezeA1ModelPolicy(tx, binding)), db.$transaction(tx => freezeA1ModelPolicy(tx, binding))]);
    assert.equal(outcomes.filter(result => result.status === "fulfilled").length, 1);
    assert.equal(await db.agentModelApproval.count(), 1);
    const row = await db.agentModelApproval.findUniqueOrThrow({ where: { runId: binding.runId } });
    verifyA1ModelPolicy(row, binding);
    await db.platformConfig.update({ where: { namespace_key: { namespace: "model-routing", key: "a1-platform-model-policy" } }, data: { version: 2, valueJson: JSON.stringify({ ...value, inputMicrofenPerMillion: 999 }) } });
    verifyA1ModelPolicy(await db.agentModelApproval.findUniqueOrThrow({ where: { runId: binding.runId } }), binding);
    await assert.rejects(db.agentModelApproval.update({ where: { runId: binding.runId }, data: { inputHash: "b".repeat(64) } }));
    assert.throws(() => verifyA1ModelPolicy(row, { ...binding, revision: 2 }), /binding_invalid/);
  } finally { await db.$disconnect(); }
});
