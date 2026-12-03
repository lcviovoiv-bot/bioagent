import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  EngineVersionBadge,
  RunFailureNotice,
  VersionSensitiveNote,
  parseManifestEngine,
} from "../src/components/workbench/biomni/task/RunFailureNotice";
import { formatQuotaCountdown } from "../src/components/workbench/biomni/task/QuotaBanner";
import {
  describeError,
  FAILURE_STAGE_LABELS,
  isQuotaErrorCode,
  UNKNOWN_ERROR_COPY,
} from "../src/lib/agent/error-registry";

/**
 * W3/W4 presentation contract.
 *
 * What a user must be able to read off a failure, in this order: how far the run
 * got, what happened in words, whether retrying is worth anything. And the raw
 * code must be reachable but not leading. A version badge must appear only when
 * the manifest actually states an engine — never as a guessed placeholder.
 */

const zh = (props: Partial<Parameters<typeof RunFailureNotice>[0]>) =>
  renderToStaticMarkup(h(RunFailureNotice, { locale: "zh", ...props }));

describe("RunFailureNotice: stage → cause → retry advice", () => {
  it("names the stage and the human cause for a known retryable code", () => {
    const html = zh({ code: "artifact_publish_failed" });
    assert.ok(html.includes(FAILURE_STAGE_LABELS.artifact_publish), "stage label is shown");
    assert.ok(html.includes(describeError("artifact_publish_failed").copyZh), "registry copy is shown verbatim");
    assert.ok(html.includes("可以重试"), "retryable code says retrying can work");
    assert.ok(!html.includes("重试无用"), "retryable code must not claim retry is pointless");
    // The raw code exists, but only inside the folded <details> block.
    assert.ok(html.includes("<details"), "raw code lives in a collapsible block");
    assert.ok(html.includes("artifact_publish_failed"));
  });

  it("states plainly that retrying will not help for a non-retryable code", () => {
    const html = zh({ code: "a1_adapter_unconfigured" });
    assert.ok(html.includes("重试无用"), "non-retryable code says so");
    assert.ok(!html.includes("可以重试"), "no false hope");
  });

  it("uses the registry's stage when the caller passes no stage", () => {
    const html = zh({ code: "review_model_failed" });
    assert.ok(html.includes(FAILURE_STAGE_LABELS.sandbox_execution));
  });

  it("drops an unknown stage instead of guessing one", () => {
    const html = zh({ code: "mystery_code", stage: "not_a_stage" });
    assert.equal(html.includes("data-failure-stage"), false, "no stage line for an unknown stage");
  });

  it("shows UNKNOWN_ERROR_COPY (never the bare code) for an unregistered code", () => {
    const html = zh({ code: "totally_new_failure" });
    assert.ok(html.includes(UNKNOWN_ERROR_COPY));
    assert.equal(html.includes("data-failure-known=\"true\""), false);
    assert.ok(html.includes("totally_new_failure"), "the raw code stays available in details");
  });

  it("renders English chrome while keeping the registry cause", () => {
    const html = renderToStaticMarkup(h(RunFailureNotice, { code: "payment_required", locale: "en" }));
    assert.ok(html.includes("This run stopped"));
    // `renderToStaticMarkup` escapes `&` in text nodes, so the label arrives as
    // `&amp;`; asserting the unescaped form would fail on correct output.
    assert.ok(html.includes("Billing &amp; start stage"));
    assert.ok(html.includes(describeError("payment_required").copyZh));
  });

  it("never renders an actionable retry button for a non-retryable failure", () => {
    const html = zh({ code: "limit_unconfigured", onRetry: () => undefined });
    assert.equal(html.includes("<button"), false, "no retry button when retrying cannot help");
  });
});

describe("quota gate classification + countdown", () => {
  it("treats every 402-family code as a quota block", () => {
    for (const code of [
      "payment_required",
      "insufficient_balance",
      "a1_kernel_provider_insufficient_balance",
      "budget_exhausted",
      "quota_exceeded",
    ]) {
      assert.equal(isQuotaErrorCode(code), true, `${code} must close the gate`);
    }
    for (const code of ["plan_invalid", "run_not_found", "", null, undefined]) {
      assert.equal(isQuotaErrorCode(code), false, `${String(code)} must not close the gate`);
    }
  });

  it("formats the reset countdown as mm:ss", () => {
    assert.equal(formatQuotaCountdown(0), "00:00");
    assert.equal(formatQuotaCountdown(9_000), "00:09");
    assert.equal(formatQuotaCountdown(125_000), "02:05");
    assert.equal(formatQuotaCountdown(3_600_000), "60:00");
    assert.equal(formatQuotaCountdown(Number.NaN), "00:00");
  });
});

describe("W4 engine version disclosure", () => {
  const manifest = JSON.stringify({
    version: 1,
    engine: { name: "DESeq2", version: "1.42.0", versionSensitive: true },
  });

  it("reads engine name/version from the manifest", () => {
    assert.deepEqual(parseManifestEngine(manifest), {
      name: "DESeq2",
      version: "1.42.0",
      versionSensitive: true,
    });
  });

  it("returns null for anything it cannot trust", () => {
    for (const value of [
      null,
      undefined,
      "",
      "not json",
      "{}",
      JSON.stringify({ engine: { name: "RDKit" } }),
      JSON.stringify({ engine: { name: "  ", version: "2024.03" } }),
      JSON.stringify({ engine: "RDKit" }),
      JSON.stringify([]),
    ]) {
      assert.equal(parseManifestEngine(value as string | null | undefined), null, `null for ${String(value)}`);
    }
  });

  it("renders the badge only when the manifest has an engine", () => {
    const html = renderToStaticMarkup(h(EngineVersionBadge, { manifestJson: manifest, locale: "zh" }));
    assert.ok(html.includes("DESeq2"));
    assert.ok(html.includes("1.42.0"));
    assert.ok(html.includes("data-engine-badge"));
    assert.equal(renderToStaticMarkup(h(EngineVersionBadge, { manifestJson: "{}", locale: "zh" })), "");
  });

  it("labels version-sensitive metrics without asserting a conclusion", () => {
    const html = renderToStaticMarkup(h(VersionSensitiveNote, { locale: "zh" }));
    assert.ok(html.includes("随版本变化"));
    assert.ok(html.includes("不作结论判据"));
  });
});
