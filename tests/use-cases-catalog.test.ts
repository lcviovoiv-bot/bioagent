import test from "node:test";
import assert from "node:assert/strict";
import {
  USE_CASES,
  USE_CASE_DOMAINS,
  USE_CASE_SOURCE,
  findUseCase,
} from "../src/lib/use-cases";

/**
 * The catalogue is the public face of a read-only capture: 20 sessions, 2,778
 * messages, 1,372 tool calls and 418 delivered files. The three sum equalities
 * below are the reconciliation gate — if a number drifts, the data is wrong,
 * not the assertion. Never relax them to make an edit pass.
 */

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

test("catalogue holds exactly twenty use cases with unique kebab-case slugs", () => {
  assert.equal(USE_CASES.length, 20);
  const slugs = USE_CASES.map((item) => item.slug);
  assert.equal(new Set(slugs).size, slugs.length, "duplicate slug");
  for (const slug of slugs) {
    assert.match(slug, KEBAB, slug);
  }
});

test("every case carries reviewed English and Chinese copy plus a method note", () => {
  for (const item of USE_CASES) {
    assert.ok(item.title.trim(), `${item.slug}: title`);
    assert.ok(item.titleZh.trim(), `${item.slug}: titleZh`);
    assert.ok(item.summary.trim(), `${item.slug}: summary`);
    assert.ok(item.summaryZh.trim(), `${item.slug}: summaryZh`);
    assert.ok(item.method.trim(), `${item.slug}: method`);
    assert.ok(item.method.length >= 80, `${item.slug}: method too short`);
    assert.ok(item.method.length <= 140, `${item.slug}: method too long`);
  }
});

test("every case lists at least one real tool and three findings", () => {
  for (const item of USE_CASES) {
    assert.ok(item.tools.length >= 1, `${item.slug}: no tools`);
    assert.ok(item.tools.length <= 8, `${item.slug}: more than eight tools`);
    for (const tool of item.tools) {
      assert.ok(tool.trim().length > 0, `${item.slug}: empty tool name`);
    }
    assert.equal(
      new Set(item.tools).size,
      item.tools.length,
      `${item.slug}: duplicate tool name`,
    );
    assert.ok(item.highlights.length >= 3, `${item.slug}: fewer than three highlights`);
    assert.ok(item.highlights.length <= 5, `${item.slug}: more than five highlights`);
    for (const point of item.highlights) {
      assert.ok(point.trim().length > 0, `${item.slug}: empty highlight`);
      assert.ok(point.length <= 40, `${item.slug}: highlight longer than 40 chars`);
    }
  }
});

test("scale fields are positive integers", () => {
  for (const item of USE_CASES) {
    for (const field of ["messages", "toolCalls"] as const) {
      const value = item[field];
      assert.ok(Number.isInteger(value) && value > 0, `${item.slug}: ${field}`);
    }
    const { count } = item.artifacts;
    assert.ok(Number.isInteger(count) && count > 0, `${item.slug}: artifacts.count`);
    assert.ok(item.artifacts.kinds.length >= 1, `${item.slug}: no artifact kinds`);
  }
});

test("message, tool-call and file totals reconcile with the capture manifest", () => {
  const messages = USE_CASES.reduce((sum, item) => sum + item.messages, 0);
  const toolCalls = USE_CASES.reduce((sum, item) => sum + item.toolCalls, 0);
  const files = USE_CASES.reduce((sum, item) => sum + item.artifacts.count, 0);

  assert.equal(messages, USE_CASE_SOURCE.messages, "messages total");
  assert.equal(toolCalls, USE_CASE_SOURCE.toolCalls, "tool-call total");
  assert.equal(files, USE_CASE_SOURCE.files, "delivered-file total");
  assert.equal(USE_CASES.length, USE_CASE_SOURCE.cases, "case total");
});

test("domains resolve to a published label and slugs resolve to one case", () => {
  const known = new Set(USE_CASE_DOMAINS.map((item) => item.id));
  for (const item of USE_CASES) {
    assert.ok(known.has(item.domain), `${item.slug}: unknown domain ${item.domain}`);
    assert.equal(findUseCase(item.slug)?.slug, item.slug);
  }
  assert.equal(findUseCase("not-a-real-case"), undefined);
});
