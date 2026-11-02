import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { execFile, execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { request as httpRequest } from "node:http";
import { mkdirSync, writeFileSync, appendFileSync, realpathSync, readFileSync, existsSync, readdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import { resolve, join, sep } from "node:path";
import { promisify } from "node:util";
import { createNotificationMigrationFixture } from "./helpers/notification-migration-fixture";

// Explicit integration opt-in: ordinary unit runs must not spawn a Next server.
test("real local Next HTTP member authorization, revocation and cache boundary", {
  skip: process.env.BIOGENIUS_RUN_ORG_HTTP !== "1",
  timeout: 480_000,
}, async (t) => {
  const workDeadline = Date.now() + 420_000; // leave at least 60s for cleanup
  function timeout(limit: number) {
    t.signal.throwIfAborted();
    const remaining = workDeadline - Date.now();
    if (remaining <= 0) throw new Error("organization_http_work_deadline");
    return Math.max(1, Math.min(limit, remaining));
  }
  const signal = (limit: number) => AbortSignal.any([t.signal, AbortSignal.timeout(timeout(limit))]);
  const runFile = promisify(execFile);
  const port = Number(process.env.BIOGENIUS_ORG_HTTP_PORT || 45183);
  assert.ok(Number.isInteger(port) && port >= 1024 && port <= 65535);
  const evidence = resolve(process.env.BIOGENIUS_ORG_HTTP_EVIDENCE || `outputs/organization-members-http-${Date.now()}`);
  mkdirSync(evidence, { recursive: true });
  assert.equal(existsSync(join(evidence, "http-results.json")), false, "use a fresh evidence directory; never overwrite a failed attempt");
  // Next and Prisma can load dotenv files independently of the child env.
  // Check names only, including symlinks and directories, before creating the
  // fixture or starting either tool. This is not a defense against concurrent
  // replacement by another process after the check.
  for (const [dir, allowTemplate] of [[process.cwd(), true], [resolve("prisma"), false], [evidence, false]] as const) {
    assert.equal(readdirSync(dir).some((name) => name.toLowerCase().startsWith(".env") &&
      !(allowTemplate && name === ".env.example")), false,
      "dotenv entries are forbidden in the project, Prisma schema, and evidence directories");
  }
  const fixture = createNotificationMigrationFixture("organization-http-");
  const databaseUrl = `file:${fixture.path.replaceAll("\\", "/")}`;
  const events: unknown[] = [];
  const record = (event: Record<string, unknown>) => {
    events.push({ at: new Date().toISOString(), ...event });
    writeFileSync(join(evidence, "http-results.json"), JSON.stringify(events, null, 2));
  };
  // Pass only OS necessities and synthetic test settings to Next/Prisma.
  // Do not inherit production control endpoints, credentials or NODE_OPTIONS.
  const env: NodeJS.ProcessEnv = {};
  for (const key of ["PATH", "SystemRoot", "COMSPEC", "TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "PATHEXT", "WINDIR"])
    if (process.env[key]) env[key] = process.env[key];
  Object.assign(env, {
    DATABASE_URL: databaseUrl, NODE_ENV: "development", NEXT_TELEMETRY_DISABLED: "1",
    BIOGENIUS_TEST_MODE: "1", BIOGENIUS_CONTROL_PROXY: "0", BIOGENIUS_GATEWAY_TEST_MODE: "1",
    BIOGENIUS_CONTROL_SERVICE_TOKEN: "", SESSION_SECRET: "synthetic-local-http-session-secret",
  });
  let child: ChildProcess | undefined;
  let db: import("@prisma/client").PrismaClient | undefined;
  let forcedStop: NodeJS.Timeout | undefined;
  let stopPromise: Promise<void> | undefined;
  let primaryError: unknown;
  let closed = false;
  let closePromise = Promise.resolve();
  async function bindProbe() {
    const probe = createServer();
    await new Promise<void>((done, reject) => {
      probe.once("error", reject);
      probe.listen(port, "127.0.0.1", () => done());
    });
    await new Promise<void>((done, reject) => probe.close((error) => error ? reject(error) : done()));
  }
  async function stop() {
    if (!child || closed) return;
    if (stopPromise) return stopPromise;
    stopPromise = (async () => {
      const owned = child!;
      async function closedWithin(ms: number) {
        let timer: NodeJS.Timeout | undefined;
        try { return await Promise.race([closePromise.then(() => true), new Promise<boolean>((done) => { timer = setTimeout(() => done(false), ms); })]); }
        finally { if (timer) clearTimeout(timer); }
      }
      const kill = (hard: boolean) => {
        // After exit, wait for close only: the numeric PID/PGID may be reused.
        if (!owned.pid || owned.exitCode !== null || owned.signalCode !== null) return;
        try {
          if (process.platform === "win32") {
            // PID belongs to this spawn; never kill by port/name or a reused PID.
            if (owned.exitCode === null) execFileSync("taskkill", ["/PID", String(owned.pid), "/T", "/F"], { windowsHide: true, stdio: "pipe", timeout: 5_000 });
          } else process.kill(-owned.pid, hard ? "SIGKILL" : "SIGTERM");
        } catch (error) {
          if (error && typeof error === "object" && "code" in error && error.code === "ESRCH") return;
          record({ stage: "owned-kill-error", pid: owned.pid, hard, error: String(error) });
          if (process.platform === "win32" && hard && owned.exitCode === null && owned.signalCode === null) {
            try { owned.kill("SIGKILL"); }
            catch (fallbackError) { record({ stage: "owned-kill-fallback-error", pid: owned.pid, error: String(fallbackError) }); }
          }
        }
      };
      kill(false);
      if (!await closedWithin(3_000)) kill(true);
      if (!await closedWithin(8_000) || !closed) {
        owned.unref();
        owned.stdout?.destroy(); owned.stderr?.destroy();
        record({ stage: "owned-close-unconfirmed", pid: owned.pid, retainDatabase: true });
        throw new Error("owned_next_shutdown_timeout");
      }
    })();
    return stopPromise;
  }
  async function waitForPortRelease() {
    const deadline = Date.now() + 15_000;
    for (;;) {
      try { await bindProbe(); return; }
      catch (error) {
        if (!(error && typeof error === "object" && "code" in error && error.code === "EADDRINUSE") || Date.now() >= deadline) throw error;
        await new Promise((done) => setTimeout(done, 200));
      }
    }
  }
  const origin = `http://127.0.0.1:${port}`;
  // Direct HTTP avoids inherited proxy settings and never follows redirects.
  function localGet(path: string, options: { signal: AbortSignal; headers?: Record<string, string> }) {
    return new Promise<Response>((done, reject) => {
      const req = httpRequest(`${origin}${path}`, { method: "GET", agent: false, headers: options.headers, signal: options.signal }, (res) => {
        const chunks: Buffer[] = [];
        let bytes = 0;
        res.on("error", reject);
        res.on("data", (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > 1_048_576) { res.destroy(new Error("member_http_response_too_large")); return; }
          chunks.push(chunk);
        });
        res.on("end", () => {
          try {
            const headers = new Headers();
            for (const [key, value] of Object.entries(res.headers)) {
              if (Array.isArray(value)) for (const item of value) headers.append(key, item);
              else if (value !== undefined) headers.set(key, value);
            }
            done(new Response(new Uint8Array(Buffer.concat(chunks)), { status: res.statusCode ?? 502, headers }));
          } catch (error) { reject(error); }
        });
      });
      req.on("error", (error) => reject(new TypeError(error.message, { cause: error })));
      req.end();
    });
  }
  const abort = () => { void stop().catch((error) => record({ stage: "abort-stop-error", error: String(error) })); };
  t.signal.addEventListener("abort", abort, { once: true });
  try {
    await bindProbe(); // fail on a collision without touching the other process
    const root = realpathSync(process.cwd()) + sep;
    for (const path of ["node_modules/@prisma/client", "node_modules/.prisma/client"])
      assert.ok(realpathSync(path).startsWith(root), "generated Prisma client must be private to this worktree");
    const sourceCopy = join(evidence, "source-schema.prisma");
    writeFileSync(sourceCopy, readFileSync("prisma/schema.prisma"));
    await runFile(process.execPath, ["node_modules/prisma/build/index.js", "format", "--schema", sourceCopy], { env, windowsHide: true, signal: t.signal, timeout: timeout(60_000) });
    const formatted = readFileSync(sourceCopy, "utf8").replaceAll("\r\n", "\n");
    const generated = readFileSync("node_modules/.prisma/client/schema.prisma", "utf8").replaceAll("\r\n", "\n");
    assert.equal(generated, formatted, "private generated client schema must match the formatted candidate source");
    record({ stage: "client-schema", generatedSourceSha256: createHash("sha256").update(generated).digest("hex"), privateClient: true });
    await runFile(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], { env, windowsHide: true, signal: t.signal, timeout: timeout(90_000) });
    fixture.installCanonicalNotifications();
    await runFile("python", ["scripts/apply-biomni-schema.py", fixture.path, "--apply"], { env, windowsHide: true, signal: t.signal, timeout: timeout(30_000) });
    const { PrismaClient } = await import("@prisma/client");
    db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    const prefix = `http-${randomBytes(6).toString("hex")}`;
    const users = ["owner", "member", "foreign"].map((name) => `${prefix}-${name}`);
    const tokens = users.map(() => randomBytes(32).toString("hex"));
    for (let i = 0; i < users.length; i++) {
      await db.user.create({ data: { id: users[i], phone: `${prefix}-${i}`, nickname: users[i], orgName: "synthetic" } });
      await db.session.create({ data: { userId: users[i], tokenHash: createHash("sha256").update(tokens[i]).digest("hex"), expiresAt: new Date(Date.now() + 600_000) } });
    }
    const org = `${prefix}-org`;
    await db.organization.create({ data: { id: org, name: org, slug: org, ownerUserId: users[0] } });
    const foreignOrg = `${prefix}-foreign-org`;
    await db.organization.create({ data: { id: foreignOrg, name: foreignOrg, slug: foreignOrg, ownerUserId: users[2] } });
    await db.organizationMember.create({ data: { organizationId: foreignOrg, userId: users[2], role: "owner" } });
    for (let i = 0; i < 2; i++) await db.organizationMember.create({ data: {
      id: `${prefix}-membership-${i}`, organizationId: org, userId: users[i], role: i === 0 ? "owner" : "member", createdAt: new Date("2026-01-01T00:00:00Z"),
    } });
    record({ stage: "fixture", databasePath: fixture.path, origin, schemaSha256: createHash("sha256").update(await import("node:fs").then((fs) => fs.readFileSync("prisma/schema.prisma"))).digest("hex"), clientDirectory: realpathSync("node_modules/@prisma/client") });
    const log = join(evidence, "next-server.log");
    writeFileSync(log, "");
    const serverBudget = timeout(420_000);
    child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--webpack", "--hostname", "127.0.0.1", "--port", String(port)], { cwd: process.cwd(), env, detached: process.platform !== "win32", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    closePromise = new Promise<void>((done) => child!.once("close", () => { closed = true; done(); }));
    record({ stage: "server-spawn", pid: child.pid, unixPrivateProcessGroup: process.platform !== "win32" });
    child.stdout!.on("data", (chunk) => appendFileSync(log, chunk));
    child.stderr!.on("data", (chunk) => appendFileSync(log, chunk));
    child.on("error", (error) => record({ stage: "spawn-error", error: error.message }));
    forcedStop = setTimeout(() => { record({ stage: "server-time-limit" }); abort(); }, serverBudget);
    const path = `/api/organizations/${org}/members`;
    const deadline = Math.min(workDeadline, Date.now() + 180_000);
    let ready = false;
    while (Date.now() < deadline) {
      assert.equal(child.exitCode, null, "owned Next exited during startup");
      try {
        const response = await localGet(path, { signal: signal(Math.max(1, Math.min(90_000, deadline - Date.now()))) });
        record({ stage: "ready-http", status: response.status });
        assert.equal(response.status, 401, "readiness requires the actual anonymous member endpoint");
        assert.match(response.headers.get("content-type") || "", /application\/json/);
        await response.json(); // inspect status and content type before parsing
        ready = true; break;
      } catch (error) {
        if (!(error instanceof TypeError && error.cause && typeof error.cause === "object" && "code" in error.cause && error.cause.code === "ECONNREFUSED")) throw error;
        await new Promise((done) => setTimeout(done, 500));
      }
    }
    assert.ok(ready, "owned Next readiness deadline exceeded");
    async function read(label: string, expectedStatus: number, token?: string, query = "") {
      const response = await localGet(`${path}${query}`, { headers: token ? { cookie: `zs_session=${token}` } : {}, signal: signal(30_000) });
      record({ stage: label, status: response.status, cacheControl: response.headers.get("cache-control") });
      assert.equal(response.status, expectedStatus, label);
      assert.match(response.headers.get("content-type") || "", /application\/json/);
      const cache = response.headers.get("cache-control") || "";
      assert.match(cache, /(?:^|,)\s*private(?:,|$)/);
      assert.match(cache, /(?:^|,)\s*no-store(?:,|$)/);
      const body = await response.json();
      if (expectedStatus !== 200) assert.equal("members" in body, false);
      return body;
    }
    await read("anonymous", 401);
    const body = await read("owner", 200, tokens[0]);
    assert.deepEqual(body.members.map((row: { userId: string }) => row.userId), users.slice(0, 2));
    assert.equal(await db.organizationAuditEvent.count({ where: { organizationId: org, outcome: "success" } }), 1, "real Next must persist its success audit in this private DB");
    await read("member-denied", 403, tokens[1]);
    await read("foreign-denied", 403, tokens[2]);
    const ownerKey = { organizationId_userId: { organizationId: org, userId: users[0] } };
    await db.organizationMember.update({ where: ownerKey, data: { status: "revoked" } });
    await read("after-committed-revocation-same-url", 403, tokens[0]);
    await db.organizationMember.update({ where: ownerKey, data: { status: "active", role: "member" } });
    await read("after-committed-role-downgrade", 403, tokens[0]);
    await db.organizationMember.update({ where: ownerKey, data: { role: "owner" } });
    await db.organization.update({ where: { id: org }, data: { status: "inactive" } });
    await read("after-committed-org-deactivation", 403, tokens[0]);
    await db.organization.update({ where: { id: org }, data: { status: "active" } });
    const sessionKey = { tokenHash: createHash("sha256").update(tokens[0]).digest("hex") };
    await db.session.update({ where: sessionKey, data: { revokedAt: new Date() } });
    await read("after-opaque-session-revocation", 401, tokens[0]);
    await db.session.update({ where: sessionKey, data: { revokedAt: null } });
    const successBefore = await db.organizationAuditEvent.count({ where: { organizationId: org, outcome: "success" } });
    await db.$executeRawUnsafe("CREATE TRIGGER test_http_audit_failure BEFORE INSERT ON OrganizationAuditEvent BEGIN SELECT RAISE(ABORT, 'test_http_audit_failure'); END");
    try {
      await read("audit-storage-failure", 503, tokens[0]);
      assert.equal(await db.organizationAuditEvent.count({ where: { organizationId: org, outcome: "success" } }), successBefore);
    } finally { await db.$executeRawUnsafe("DROP TRIGGER test_http_audit_failure"); }
    await read("audit-storage-recovery", 200, tokens[0]);
    assert.equal(await db.organizationAuditEvent.count({ where: { organizationId: org, outcome: "success" } }), successBefore + 1);
    const first = await read("pagination-0", 200, tokens[0], "?take=1&skip=0");
    const second = await read("pagination-1", 200, tokens[0], "?take=1&skip=1");
    assert.deepEqual([first.members[0].userId, second.members[0].userId], users.slice(0, 2));
    record({ stage: "passed", note: "real Next development HTTP; between-request transitions, not in-flight or production/TLS evidence" });
  } catch (error) {
    primaryError = error;
    record({ stage: "failed", error: error instanceof Error ? error.message : String(error) });
    throw error;
  } finally {
    if (forcedStop) clearTimeout(forcedStop);
    let cleanupError: unknown;
    try {
      await stop();
      await waitForPortRelease();
      record({ stage: "cleanup", serverStopped: true, portReleased: true });
    } catch (error) {
      cleanupError = error;
      record({ stage: "cleanup-failed", error: String(error) });
    }
    try { await db?.$disconnect(); }
    catch (error) { cleanupError ||= error; record({ stage: "disconnect-failed", error: String(error) }); }
    // Keep the fixture after a failed test or unconfirmed cleanup for diagnosis.
    // A failed recursive removal itself may have already removed some entries.
    let removed = false;
    if (!primaryError && !cleanupError) {
      try { await rm(fixture.root, { recursive: true, force: true }); }
      catch (error) { cleanupError = error; record({ stage: "database-cleanup-failed", error: String(error) }); }
      if (!cleanupError) removed = true;
    }
    record({ stage: "database-cleanup", removed, fixturePath: fixture.root,
      reason: primaryError ? "test-failed" : cleanupError ? "cleanup-failed" : "success" });
    t.signal.removeEventListener("abort", abort);
    if (cleanupError && !primaryError) throw cleanupError;
  }
});
