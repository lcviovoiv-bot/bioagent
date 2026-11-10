import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const record = join(process.cwd(), "deploy/tencent-cloud/record-release.sh");
const health = join(process.cwd(), "deploy/tencent-cloud/health-gate.sh");
const rollback = join(process.cwd(), "deploy/tencent-cloud/rollback-release.sh");

function provenance(gitSha: string, digest: string, buildId: string) {
  return JSON.stringify({
    version: 2,
    source: { gitSha, digest: "source" },
    buildId,
    payload: { digest, files: 1 },
  });
}

test("record-release keeps one previous payload and writes VERSION", () => {
  const root = mkdtempSync(join(tmpdir(), "release-record-"));
  const app = join(root, "app");
  const previousSha = "a".repeat(40);
  const nextSha = "b".repeat(40);
  mkdirSync(join(app, ".next/cache"), { recursive: true });
  writeFileSync(join(app, ".next/release-provenance.json"), provenance(previousSha, "d".repeat(64), "build-a"));
  writeFileSync(join(app, ".next/cache/stale"), "cache");
  const env = { ...process.env, APP_DIR: app, APP_ROOT: root };

  const snap = spawnSync("bash", [record, "snapshot"], { env, encoding: "utf8" });
  assert.equal(snap.status, 0, snap.stderr);
  assert.equal(readFileSync(join(root, "releases/previous.json"), "utf8").includes(previousSha), true);
  assert.equal(spawnSync("test", ["-d", join(app, ".next")]).status, 1);
  assert.equal(spawnSync("test", ["-e", join(root, "releases/previous-next/cache")]).status, 1);

  mkdirSync(join(app, ".next"), { recursive: true });
  writeFileSync(join(app, ".next/release-provenance.json"), provenance(nextSha, "e".repeat(64), "build-b"));
  const commit = spawnSync("bash", [record, "commit"], { env, encoding: "utf8" });
  assert.equal(commit.status, 0, commit.stderr);
  assert.equal(readFileSync(join(app, "VERSION"), "utf8").trim(), nextSha);
  const current = JSON.parse(readFileSync(join(root, "releases/current.json"), "utf8")) as { payloadDigest: string };
  assert.equal(current.payloadDigest, "e".repeat(64));

  const restored = spawnSync("bash", [record, "restore"], { env, encoding: "utf8" });
  assert.equal(restored.status, 0, restored.stderr);
  assert.equal(readFileSync(join(app, "VERSION"), "utf8").trim(), previousSha);
  assert.match(readFileSync(join(app, ".next/release-provenance.json"), "utf8"), /build-a/);
  rmSync(root, { recursive: true, force: true });
});

test("health-gate accepts /health and fails closed when nothing answers", async () => {
  const server = spawn("python3", ["-c", `
from http.server import BaseHTTPRequestHandler, HTTPServer
class H(BaseHTTPRequestHandler):
    def do_GET(self):
        code = 200 if self.path == "/health" else 404
        self.send_response(code)
        self.end_headers()
    def log_message(self, *args):
        pass
server = HTTPServer(("127.0.0.1", 0), H)
print(server.server_address[1], flush=True)
server.serve_forever()
`], { stdio: ["ignore", "pipe", "pipe"] });
  const port = await new Promise<string>((resolve, reject) => {
    let buf = "";
    server.stdout?.on("data", (chunk) => {
      buf += String(chunk);
      const line = buf.split("\n")[0]?.trim();
      if (line) resolve(line);
    });
    server.once("exit", (code) => reject(new Error(`health server exited ${code}`)));
  });
  try {
    const ok = spawnSync("bash", [health, `http://127.0.0.1:${port}/health`], {
      encoding: "utf8",
      env: { ...process.env, HEALTH_TRIES: "2" },
    });
    assert.equal(ok.status, 0, ok.stderr);
    const missing = spawnSync("bash", [health, "http://127.0.0.1:1/health"], {
      encoding: "utf8",
      env: { ...process.env, HEALTH_TRIES: "1" },
    });
    assert.notEqual(missing.status, 0);
  } finally {
    server.kill("SIGTERM");
  }
});

test("rollback script is the one documented command and stays syntax-clean", () => {
  for (const file of [record, health, rollback]) {
    const syntax = spawnSync("bash", ["-n", file], { encoding: "utf8" });
    assert.equal(syntax.status, 0, `${file}\n${syntax.stderr}`);
  }
  const doc = readFileSync("deploy/tencent-cloud/ROLLBACK.md", "utf8");
  assert.match(doc, /sudo bash \/opt\/biogenius\/app\/deploy\/tencent-cloud\/rollback-release\.sh/);
  const deploy = readFileSync("deploy/tencent-cloud/deploy.sh", "utf8");
  assert.match(deploy, /record-release\.sh/);
  assert.match(deploy, /health-gate\.sh/);
});
