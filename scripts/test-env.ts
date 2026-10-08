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
delete process.env.BIOGENIUS_FEISHU_WEBHOOK_URL;
delete process.env.BIOGENIUS_FEISHU_WEBHOOK_SECRET;
delete process.env.BIOGENIUS_LARK_NOTIFY_USER;
delete process.env.BIOGENIUS_LARK_CLI_BIN;
