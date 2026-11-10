// Keep test databases and generated artifacts outside the repository.
if (!process.env.NODE_ENV) {
  Object.assign(process.env, { NODE_ENV: "test" });
}
process.env.BIOGENIUS_TEST_MODE = "1";
process.env.BIOGENIUS_CONTROL_PROXY = "0";
process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN = "";
process.env.OBJECT_STORE_UPLOAD_SECRET ||= "biogenius-test-upload-secret";
process.env.BIOGENIUS_GATEWAY_TEST_MODE = "1";
process.env.TEST_ARTIFACT_ROOT ||= "";
// Stub SKUs are fail-closed for users; tests that exercise placeholder
// runners must opt in explicitly.
process.env.BIOGENIUS_ALLOW_STUB_PRODUCTION ||= "1";
// Belt and braces only: these deletions do NOT survive the run. Importing
// Prisma Client re-hydrates `.env` into process.env and puts every one of them
// back, which is how a suite that touches the database regained a live Feishu
// channel and pushed real approval notices. The actual guarantee lives in
// src/lib/ops/notify-feishu.ts (`notificationsSuppressed`), which is re-checked
// at send time. Tests that drive the transports with stubs opt back in via
// BIOGENIUS_NOTIFY_ALLOW_IN_TESTS=1.
// Product default is the upstream kernel and biomni-a1. This suite opts out
// so fixtures that still drive the native dialogue keep doing so. Tests of
// the product default pass an explicit env object. A file that deletes these
// keys is on the product default for the rest of that file.
if (process.env.BIOGENIUS_A1_KERNEL === undefined) process.env.BIOGENIUS_A1_KERNEL = "off";
if (process.env.BIOGENIUS_AGENT_PROTOCOL === undefined) process.env.BIOGENIUS_AGENT_PROTOCOL = "off";
delete process.env.BIOGENIUS_FEISHU_WEBHOOK_URL;
delete process.env.BIOGENIUS_FEISHU_WEBHOOK_SECRET;
delete process.env.BIOGENIUS_LARK_NOTIFY_USER;
delete process.env.BIOGENIUS_LARK_CLI_BIN;
