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
