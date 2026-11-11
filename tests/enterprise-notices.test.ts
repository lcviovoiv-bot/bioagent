import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_ENTERPRISE_NOTICE_CHARS,
  MAX_ENTERPRISE_SIGNAL_CHARS,
  readEnterpriseNotices,
} from "../src/lib/runtime/enterprise-notices";
import {
  enterpriseDismissKey,
  enterpriseOnboardingBannerCopy,
  enterpriseSignalSourceLine,
  enterpriseUploadBannerCopy,
} from "../src/lib/runtime/enterprise-notice-view";

const OFF = {
  enabled: false,
  uploadNotice: null,
  uploadNoticeMode: "info",
  onboardingNotice: null,
  signalSource: null,
} as const;

test("an empty environment renders nothing", () => {
  assert.deepEqual(readEnterpriseNotices({}), OFF);
});

test("the four enterprise variables are read at request time", () => {
  const config = readEnterpriseNotices({
    ENTERPRISE_UPLOAD_NOTICE: "Uploads are scanned before analysis.",
    ENTERPRISE_UPLOAD_NOTICE_MODE: "warning",
    ENTERPRISE_ONBOARDING_NOTICE: "Welcome, Acme lab.",
    ENTERPRISE_SIGNAL_SOURCE: "clickhouse",
  });
  assert.equal(config.enabled, true);
  assert.equal(config.uploadNotice, "Uploads are scanned before analysis.");
  assert.equal(config.uploadNoticeMode, "warning");
  assert.equal(config.onboardingNotice, "Welcome, Acme lab.");
  assert.equal(config.signalSource, "clickhouse");
});

test("the Biomni NEXT_PUBLIC spellings work and the plain name wins", () => {
  assert.equal(
    readEnterpriseNotices({ NEXT_PUBLIC_ENTERPRISE_UPLOAD_NOTICE: "legacy notice" }).uploadNotice,
    "legacy notice",
  );
  const mixed = readEnterpriseNotices({
    NEXT_PUBLIC_ENTERPRISE_ONBOARDING_NOTICE: "old",
    ENTERPRISE_ONBOARDING_NOTICE: "new",
  });
  assert.equal(mixed.onboardingNotice, "new");
});

test("mode is presentation-only: warning opts in, anything else is info", () => {
  assert.equal(readEnterpriseNotices({ ENTERPRISE_UPLOAD_NOTICE: "x" }).uploadNoticeMode, "info");
  assert.equal(
    readEnterpriseNotices({ ENTERPRISE_UPLOAD_NOTICE: "x", ENTERPRISE_UPLOAD_NOTICE_MODE: "WARNING" })
      .uploadNoticeMode,
    "warning",
  );
  assert.equal(
    readEnterpriseNotices({ ENTERPRISE_UPLOAD_NOTICE: "x", ENTERPRISE_UPLOAD_NOTICE_MODE: "modal" })
      .uploadNoticeMode,
    "info",
  );
});

test("a blank or whitespace-only value is unset, not an empty banner", () => {
  const config = readEnterpriseNotices({
    ENTERPRISE_UPLOAD_NOTICE: "   ",
    ENTERPRISE_ONBOARDING_NOTICE: "",
    ENTERPRISE_SIGNAL_SOURCE: "\n\t",
  });
  assert.deepEqual(config, OFF);
});

test("values are collapsed to one line, control characters removed, length capped", () => {
  const config = readEnterpriseNotices({
    ENTERPRISE_UPLOAD_NOTICE: `line one\n\u0000line   two ${"x".repeat(MAX_ENTERPRISE_NOTICE_CHARS)}`,
    ENTERPRISE_SIGNAL_SOURCE: "a".repeat(MAX_ENTERPRISE_SIGNAL_CHARS + 30),
  });
  assert.ok(!/[\u0000-\u001f]/.test(config.uploadNotice ?? ""));
  assert.ok((config.uploadNotice ?? "").startsWith("line one line two"));
  assert.equal((config.uploadNotice ?? "").length, MAX_ENTERPRISE_NOTICE_CHARS);
  assert.equal((config.signalSource ?? "").length, MAX_ENTERPRISE_SIGNAL_CHARS);
});

test("enabled is false when only a blank notice was configured", () => {
  assert.equal(readEnterpriseNotices({ ENTERPRISE_SIGNAL_SOURCE: "" }).enabled, false);
  assert.equal(readEnterpriseNotices({ ENTERPRISE_SIGNAL_SOURCE: "documentdb" }).enabled, true);
});

test("a malformed environment never throws", () => {
  assert.doesNotThrow(() =>
    readEnterpriseNotices({
      ENTERPRISE_UPLOAD_NOTICE: "\u0000\u0007",
      ENTERPRISE_UPLOAD_NOTICE_MODE: "::::",
      ENTERPRISE_ONBOARDING_NOTICE: "\u0000",
      ENTERPRISE_SIGNAL_SOURCE: "\u0000",
    }),
  );
});

test("banner copy is localized and absent for unset notices", () => {
  const config = readEnterpriseNotices({
    ENTERPRISE_UPLOAD_NOTICE: "Notice A",
    ENTERPRISE_UPLOAD_NOTICE_MODE: "warning",
    ENTERPRISE_ONBOARDING_NOTICE: "Notice B",
  });
  assert.deepEqual(enterpriseUploadBannerCopy(config, "zh"), {
    label: "企业上传提示",
    message: "Notice A",
    tone: "warning",
  });
  assert.deepEqual(enterpriseUploadBannerCopy(config, "en"), {
    label: "Enterprise upload notice",
    message: "Notice A",
    tone: "warning",
  });
  assert.equal(enterpriseOnboardingBannerCopy(config, "zh")?.label, "企业开通提示");
  assert.equal(enterpriseUploadBannerCopy({ ...config, uploadNotice: null }, "zh"), null);
  assert.equal(enterpriseOnboardingBannerCopy({ ...config, onboardingNotice: null }, "en"), null);
});

test("the signal source is an attribution line, not a notice", () => {
  const config = readEnterpriseNotices({ ENTERPRISE_SIGNAL_SOURCE: "clickhouse-eu" });
  assert.equal(enterpriseSignalSourceLine(config, "zh"), "信号来源：clickhouse-eu");
  assert.equal(enterpriseSignalSourceLine(config, "en"), "Signal source: clickhouse-eu");
  assert.equal(enterpriseSignalSourceLine(readEnterpriseNotices({}), "zh"), null);
  assert.equal(enterpriseUploadBannerCopy(config, "zh"), null);
});

test("the dismissal key is per notice kind and changes with the message", () => {
  const config = readEnterpriseNotices({ ENTERPRISE_UPLOAD_NOTICE: "A", ENTERPRISE_ONBOARDING_NOTICE: "B" });
  assert.notEqual(enterpriseDismissKey("upload", config), enterpriseDismissKey("onboarding", config));
  assert.equal(
    enterpriseDismissKey("upload", { ...config, onboardingNotice: "changed" }),
    enterpriseDismissKey("upload", config),
  );
  assert.notEqual(
    enterpriseDismissKey("upload", config),
    enterpriseDismissKey("upload", { ...config, uploadNotice: "A2" }),
  );
});

test("/api/health exposes the enterprise blob additively", async () => {
  const keys = [
    "ENTERPRISE_UPLOAD_NOTICE",
    "ENTERPRISE_UPLOAD_NOTICE_MODE",
    "ENTERPRISE_ONBOARDING_NOTICE",
    "ENTERPRISE_SIGNAL_SOURCE",
    "NEXT_PUBLIC_ENTERPRISE_UPLOAD_NOTICE",
    "NEXT_PUBLIC_ENTERPRISE_UPLOAD_NOTICE_MODE",
    "NEXT_PUBLIC_ENTERPRISE_ONBOARDING_NOTICE",
    "NEXT_PUBLIC_ENTERPRISE_SIGNAL_SOURCE",
  ];
  const saved = keys.map((key) => [key, process.env[key]] as const);
  for (const key of keys) delete process.env[key];
  try {
    const { GET } = await import("../src/app/api/health/route");
    const response = await GET();
    const body = (await response.json()) as { status: string; enterprise?: unknown };
    assert.equal(body.status, "ok");
    assert.deepEqual(body.enterprise, OFF);
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
