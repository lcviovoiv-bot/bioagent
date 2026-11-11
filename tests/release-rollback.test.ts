import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

const record = join(process.cwd(), "deploy/tencent-cloud/record-release.sh");
const health = join(process.cwd(), "deploy/tencent-cloud/health-gate.sh");
const rollback = join(process.cwd(), "deploy/tencent-cloud/rollback-release.sh");
const activate = join(process.cwd(), "deploy/tencent-cloud/activate-release.sh");
const shell = process.env.RELEASE_TEST_BASH || "bash";
const python = process.env.RELEASE_TEST_PYTHON || "python3";
const unsupported = process.platform === "win32" && !process.env.RELEASE_TEST_BASH;

function artifact(directory: string, gitSha: string, buildId: string, sourceDigest: string) {
  mkdirSync(directory, { recursive: true });
  const digest = createHash("sha256");
  digest.update(`${JSON.stringify(["", "directory"])}\n`);
  const contents = `${buildId}\n`;
  digest.update(`${JSON.stringify(["BUILD_ID", "file", createHash("sha256").update(contents).digest("hex")])}\n`);
  writeFileSync(join(directory, "BUILD_ID"), contents);
  writeFileSync(join(directory, "release-provenance.json"), JSON.stringify({
    version: 2,
    source: { gitSha, digest: sourceDigest },
    buildId,
    payload: { digest: digest.digest("hex"), files: 1 },
  }));
}

test("staged releases restore source, dependencies, artifacts and identity on failure", { skip: unsupported }, (t) => {
  const root = mkdtempSync(join(tmpdir(), "release-record-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const app = join(root, "app");
  const bin = join(root, "bin");
  const live = join(app, ".next");
  const incoming = join(root, "upload");
  const previous = join(root, "releases", "previous-release");
  const deploy = join(app, "deploy", "tencent-cloud");
  const version = join(app, "VERSION");
  mkdirSync(bin, { recursive: true });
  mkdirSync(deploy, { recursive: true });
  const stub = (name: string, body: string) => writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  stub("id", 'printf 0');
  stub("chown", 'test -d "$3"');
  stub("sudo", `shift 2
    case "$*" in
      *"checkout --detach --no-overwrite-ignore $CANDIDATE_SHA")
        if [ "\${FAIL_SWITCH:-}" = source ]; then "$@" >/dev/null || exit; exit 6; fi ;;
    esac
    exec "$@"`);
  stub("mv", `case "\${FAIL_SWITCH:-}:$*" in
    deps:*release-candidates*/node_modules*" $APP_DIR/node_modules"|artifact:*incoming*" $APP_DIR/.next") exit 9 ;;
  esac
  exec /usr/bin/mv "$@"`);
  if (process.platform === "win32") {
    stub("flock", "exit 0");
    stub("chmod", "exit 0");
  }
  if (process.env.RELEASE_TEST_PYTHON) stub("python3", 'exec "$RELEASE_TEST_PYTHON" "$@"');
  stub("systemctl", 'printf "%s\\n" "$*" >> "$APP_ROOT/systemctl.log"; if [ "$1" = stop ] && [ "$FAIL_STOP" = 1 ]; then exit 10; fi');
  stub("journalctl", 'exit 0');
  stub("curl", `case "$*" in
    *"/api/auth/me"*) printf '%s' "\${AUTH_STATUS:-401}" ;;
    *":43129/health"*) if [ "$(cat "$APP_DIR/.next/BUILD_ID")" = "\${UNHEALTHY_GATEWAY_BUILD:-}" ]; then printf 503; else printf 200; fi ;;
    *"/health"*) if [ "$(cat "$APP_DIR/.next/BUILD_ID")" = "\${UNHEALTHY_BUILD:-}" ]; then printf 503; else printf 200; fi ;;
    *) printf 200 ;;
  esac`);
  writeFileSync(join(deploy, "deploy.sh"), `#!/bin/sh
  if [ "\${PREPARE_RELEASE_ONLY:-0}" = 1 ]; then
    [ "$(cat "$APP_DIR/.next/BUILD_ID")" = build-b ] || exit 2
    [ "$(cat "$APP_DIR/source.txt")" = source-b ] || exit 2
    [ "$(cat "$APP_DIR/node_modules/version")" = deps-b ] || exit 2
    exit "\${PREPARE_EXIT:-0}"
  fi
  [ "\${START_RELEASE_ONLY:-0}" = 1 ] || exit 3
  [ "$(cat "$APP_DIR/.next/BUILD_ID")" = build-b ] || exit 4
  [ "$(cat "$APP_DIR/VERSION")" = "$ORIGINAL_SHA" ] || exit 5
  if [ "\${START_TAMPER_ID:-0}" = 1 ]; then printf invalid > "$APP_DIR/.next/release-provenance.json"; fi
  exit "\${START_EXIT:-0}"
  `);
  writeFileSync(join(deploy, "preflight-env.sh"), 'exit "${PREFLIGHT_EXIT:-0}"\n');
  writeFileSync(join(deploy, "release-provenance.mjs"), `import { readFileSync } from 'node:fs';
if (readFileSync('node_modules/version', 'utf8') !== 'deps-b') process.exit(2);
`);
  writeFileSync(join(app, ".gitignore"), readFileSync(".gitignore"));
  writeFileSync(join(app, "source.txt"), "source-a\n");
  const git = (cwd: string, ...args: string[]) => {
    const result = spawnSync("git", ["-c", "core.autocrlf=false", "-c", "user.name=Release Fixture",
      "-c", "user.email=release@example.invalid", "-C", cwd, ...args], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  git(app, "init", "-b", "live");
  git(app, "config", "core.autocrlf", "false");
  git(app, "add", ".");
  git(app, "commit", "-m", "old release");
  const previousSha = git(app, "rev-parse", "HEAD");
  git(app, "switch", "-c", "candidate");
  writeFileSync(join(app, "source.txt"), "source-b\n");
  git(app, "commit", "-am", "new release");
  const nextSha = git(app, "rev-parse", "HEAD");
  git(app, "switch", "live");
  const candidate = join(root, "release-candidates", nextSha);
  mkdirSync(join(root, "release-candidates"));
  git(app, "worktree", "add", "--detach", candidate, nextSha);
  const sourceDigest = (directory: string) => {
    const digest = createHash("sha256");
    for (const name of git(directory, "ls-files").split(/\r?\n/).sort()) {
      digest.update(JSON.stringify([name, "file", createHash("sha256").update(readFileSync(join(directory, name))).digest("hex")]) + "\n");
    }
    return digest.digest("hex");
  };
  for (const [dir, value] of [[app, "deps-a"], [candidate, "deps-b"]]) {
    mkdirSync(join(dir, "node_modules"));
    writeFileSync(join(dir, "node_modules", "version"), value);
  }
  const nextDigest = sourceDigest(candidate);
  mkdirSync(join(app, "prisma"));
  mkdirSync(join(app, "blobs"));
  writeFileSync(join(root, "biogenius.env"), "BIOGENIUS_GATEWAY_PORT=43129\n");
  writeFileSync(join(app, "prisma", "dev.db"), "persistent ledger");
  writeFileSync(join(app, "blobs", "state"), "persistent work");
  artifact(live, previousSha, "build-a", sourceDigest(app));
  artifact(incoming, nextSha, "build-b", nextDigest);
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, APP_DIR: app, APP_ROOT: root,
    SHIP_DOMAIN: "https://example.invalid", HEALTH_TRIES: "1", CANDIDATE_SHA: nextSha, ORIGINAL_SHA: previousSha };
  const run = (script: string, args: string[] = [], extra = {}) => spawnSync(shell, [script, ...args], {
    env: { ...env, ...extra }, encoding: "utf8", timeout: 20_000,
  });
  const assertOk = (result: ReturnType<typeof run>) => assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const ship = (extra = {}) => run(activate, ["ship", incoming, nextSha], extra);
  assertOk(run(record, ["commit"]));
  const before = readFileSync(join(root, "releases/current.json"), "utf8");

  const oldDigest = sourceDigest(app);
  artifact(live, nextSha, "build-a", oldDigest);
  assert.match(ship().stderr, /release_source_mismatch/);
  artifact(live, previousSha, "build-a", oldDigest);
  const preflightFailure = ship({ PREFLIGHT_EXIT: "7" });
  assert.equal(preflightFailure.status, 7, preflightFailure.stderr);
  writeFileSync(join(incoming, "BUILD_ID"), "tampered");
  assert.match(ship().stderr, /release_source_mismatch/);
  artifact(incoming, nextSha, "build-b", "f".repeat(64));
  assert.match(ship().stderr, /release_source_mismatch/);
  artifact(incoming, nextSha, "build-b", nextDigest);
  assert.equal(existsSync(join(root, "systemctl.log")), false);

  const assertRestored = () => {
    assert.equal(git(app, "rev-parse", "HEAD"), previousSha);
    assert.equal(git(app, "symbolic-ref", "--short", "HEAD"), "live");
    assert.equal(readFileSync(join(app, "source.txt"), "utf8").trim(), "source-a");
    assert.equal(readFileSync(join(app, "node_modules", "version"), "utf8"), "deps-a");
    assert.equal(readFileSync(join(candidate, "node_modules", "version"), "utf8"), "deps-b");
    assert.equal(readFileSync(join(live, "BUILD_ID"), "utf8").trim(), "build-a");
    assert.equal(readFileSync(join(app, "prisma", "dev.db"), "utf8"), "persistent ledger");
    assert.equal(readFileSync(join(app, "blobs", "state"), "utf8"), "persistent work");
    assert.equal(readFileSync(version, "utf8").trim(), previousSha);
    assert.equal(readFileSync(join(root, "releases/current.json"), "utf8"), before);
  };
  const stopFailure = ship({ FAIL_STOP: "1" });
  assert.equal(stopFailure.status, 10, stopFailure.stderr);
  assertRestored();
  for (const fail of ["source", "deps", "artifact"]) {
    const failed = ship({ FAIL_SWITCH: fail });
    assert.equal(failed.status, fail === "source" ? 6 : 9, failed.stderr);
    assertRestored();
  }
  const prepareFailure = ship({ PREPARE_EXIT: "7" });
  assert.equal(prepareFailure.status, 7, prepareFailure.stderr);
  assertRestored();
  const startFailure = ship({ START_EXIT: "8" });
  assert.equal(startFailure.status, 8, startFailure.stderr);
  assertRestored();
  assert.notEqual(ship({ AUTH_STATUS: "503" }).status, 0);
  assertRestored();
  assert.notEqual(ship({ UNHEALTHY_GATEWAY_BUILD: "build-b" }).status, 0);
  assertRestored();
  assert.notEqual(ship({ START_TAMPER_ID: "1" }).status, 0);
  assertRestored();

  assertOk(ship());
  assert.equal(git(app, "rev-parse", "HEAD"), nextSha);
  assert.equal(readFileSync(join(app, "node_modules", "version"), "utf8"), "deps-b");
  assert.equal(readFileSync(version, "utf8").trim(), nextSha);
  assert.equal(readFileSync(join(previous, ".next", "BUILD_ID"), "utf8").trim(), "build-a");
  assert.notEqual(run(rollback, [], { UNHEALTHY_BUILD: "build-a" }).status, 0);
  assert.notEqual(run(rollback, [], { UNHEALTHY_GATEWAY_BUILD: "build-a" }).status, 0);
  assert.equal(git(app, "rev-parse", "HEAD"), nextSha);
  assert.equal(readFileSync(join(app, "node_modules", "version"), "utf8"), "deps-b");
  assert.equal(readFileSync(version, "utf8").trim(), nextSha);
  assert.equal(readFileSync(join(previous, ".next", "BUILD_ID"), "utf8").trim(), "build-a");
  assertOk(run(rollback));
  assert.equal(git(app, "rev-parse", "HEAD"), previousSha);
  assert.equal(readFileSync(join(app, "node_modules", "version"), "utf8"), "deps-a");
  assert.equal(readFileSync(version, "utf8").trim(), previousSha);
  assert.equal(readFileSync(join(live, "BUILD_ID"), "utf8").trim(), "build-a");
});

test("health-gate accepts /health and fails closed when nothing answers", { skip: unsupported }, async () => {
  const server = spawn(python, ["-c", `
from http.server import BaseHTTPRequestHandler, HTTPServer
class H(BaseHTTPRequestHandler):
    def do_GET(self):
        code = 200 if self.path in ("/health", "/api/health") else 503 if self.path == "/unhealthy" else 404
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
    const ok = spawnSync(shell, [health, `http://127.0.0.1:${port}/health`], {
      encoding: "utf8",
      env: { ...process.env, HEALTH_TRIES: "2" },
    });
    assert.equal(ok.status, 0, ok.stderr);
    const probeEnv = { ...process.env, HEALTH_TRIES: "1" };
    const fallback = `http://127.0.0.1:${port}/api/health`;
    const legacy = spawnSync(shell, [health, `http://127.0.0.1:${port}/missing`, fallback], { encoding: "utf8", env: probeEnv });
    assert.equal(legacy.status, 0, legacy.stderr);
    assert.match(legacy.stdout, /fallback/);
    const unhealthy = spawnSync(shell, [health, `http://127.0.0.1:${port}/unhealthy`, fallback], { encoding: "utf8", env: probeEnv });
    assert.notEqual(unhealthy.status, 0);
    assert.match(unhealthy.stderr, /503/);
    const missing = spawnSync(shell, [health, "http://127.0.0.1:1/health"], {
      encoding: "utf8",
      env: { ...process.env, HEALTH_TRIES: "1" },
    });
    assert.notEqual(missing.status, 0);
  } finally {
    server.kill("SIGTERM");
  }
});

test("rollback script is the one documented command and stays syntax-clean", { skip: unsupported }, () => {
  for (const file of [record, health, rollback, activate]) {
    const syntax = spawnSync(shell, ["-n", file], { encoding: "utf8" });
    assert.equal(syntax.status, 0, `${file}\n${syntax.stderr}`);
  }
  const doc = readFileSync("deploy/tencent-cloud/ROLLBACK.md", "utf8");
  assert.match(doc, /sudo bash \/opt\/biogenius\/app\/deploy\/tencent-cloud\/rollback-release\.sh/);
  const deploy = readFileSync("deploy/tencent-cloud/deploy.sh", "utf8");
  assert.match(deploy, /record-release\.sh/);
  assert.match(deploy, /health-gate\.sh/);
  assert.match(deploy, /if \[\[ "\$\{START_RELEASE_ONLY:-0\}" != 1 \]\]; then\r?\n\s+GATEWAY_UNIT_SRC=/);
});
