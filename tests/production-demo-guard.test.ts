import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  demoCredentialsAllowed,
  hashPassword,
  productionDefaultAdminPassword,
  productionReservedPhone,
} from "../src/lib/auth";
import { DEV_PAY_NOTIFY_SECRET, notifySecret } from "../src/lib/payments/notify";

const preflight = join(process.cwd(), "deploy/tencent-cloud/preflight-env.sh");
const shell = process.env.RELEASE_TEST_BASH || "bash";
const skipShell = process.platform === "win32" && !process.env.RELEASE_TEST_BASH;

function productionEnv(extra: Record<string, string> = {}) {
  const values: Record<string, string> = {
    BIOGENIUS_WORK_DIR_ROOTS: "/opt/biogenius/app/blobs",
    SMS_SANDBOX: "0",
    SMS_PROVIDER: "tencent",
    PAYMENT_SANDBOX: "0",
    DATABASE_URL: "file:/tmp/biogenius-preflight-missing/prisma/dev.db",
    PAYMENT_NOTIFY_SECRET: "replace-with-a-real-secret",
    ...extra,
  };
  return Object.entries(values)
    .filter(([, value]) => value !== "")
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
}

function runPreflight(body: string, force = "production") {
  const dir = mkdtempSync(join(tmpdir(), "preflight-env-"));
  try {
    const file = join(dir, "biogenius.env");
    writeFileSync(file, body);
    const env: NodeJS.ProcessEnv = { ...process.env, PYTHONIOENCODING: "utf-8" };
    if (env.RELEASE_TEST_PYTHON) {
      const bin = join(dir, "bin");
      mkdirSync(bin);
      writeFileSync(join(bin, "python3"), '#!/bin/sh\nexec "$RELEASE_TEST_PYTHON" "$@"\n', { mode: 0o755 });
      env.PATH = `${bin}${delimiter}${process.env.PATH}`;
    }
    return spawnSync(shell, [preflight, file, force], { env, encoding: "utf8" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("production refuses demo phones and the default admin password", () => {
  const production = { NODE_ENV: "production" } as NodeJS.ProcessEnv;
  const testEnv = { NODE_ENV: "test" } as NodeJS.ProcessEnv;
  assert.equal(demoCredentialsAllowed(production), false);
  assert.equal(demoCredentialsAllowed({ BIOGENIUS_ENV: "production" } as NodeJS.ProcessEnv), false);
  assert.equal(demoCredentialsAllowed({ APP_ENV: "production" } as NodeJS.ProcessEnv), false);
  assert.equal(demoCredentialsAllowed({ BIOAGENT_ENV: "production" } as NodeJS.ProcessEnv), false);
  assert.equal(demoCredentialsAllowed(testEnv), true);
  assert.equal(demoCredentialsAllowed({} as NodeJS.ProcessEnv), true);
  assert.equal(productionReservedPhone("138-0013-8000", production), true);
  assert.equal(productionReservedPhone("13800000000", production), true);
  assert.equal(productionReservedPhone("13900008001", production), false);
  assert.equal(productionReservedPhone("13800138000", testEnv), false);
  const hash = hashPassword("admin123");
  assert.equal(productionDefaultAdminPassword("someone-else", hash, production), true);
  assert.equal(productionDefaultAdminPassword("admin123", hashPassword("a-real-password"), production), true);
  assert.equal(productionDefaultAdminPassword("a-real-password", hashPassword("a-real-password"), production), false);
  assert.equal(productionDefaultAdminPassword("admin123", hash, testEnv), false);
});

test("notifySecret requires a dedicated production key even if test mode is set", () => {
  const prev = {
    secret: process.env.PAYMENT_NOTIFY_SECRET,
    upload: process.env.OBJECT_STORE_UPLOAD_SECRET,
    test: process.env.BIOGENIUS_TEST_MODE,
    node: process.env.NODE_ENV,
    app: process.env.APP_ENV,
    bio: process.env.BIOGENIUS_ENV,
    agent: process.env.BIOAGENT_ENV,
  };
  delete process.env.OBJECT_STORE_UPLOAD_SECRET;
  delete process.env.APP_ENV;
  delete process.env.BIOGENIUS_ENV;
  delete process.env.BIOAGENT_ENV;
  process.env.BIOGENIUS_TEST_MODE = "1";
  process.env.NODE_ENV = "production";
  process.env.PAYMENT_NOTIFY_SECRET = DEV_PAY_NOTIFY_SECRET;
  try {
    for (const secret of [DEV_PAY_NOTIFY_SECRET, "  admin123 ", "demo1234", " "]) {
      process.env.PAYMENT_NOTIFY_SECRET = secret;
      assert.throws(() => notifySecret(), /PAYMENT_NOTIFY_SECRET/);
    }
    process.env.PAYMENT_NOTIFY_SECRET = "real-notify-secret";
    assert.equal(notifySecret(), "real-notify-secret");
    process.env.OBJECT_STORE_UPLOAD_SECRET = " real-notify-secret ";
    assert.throws(() => notifySecret(), /PAYMENT_NOTIFY_SECRET/);
    delete process.env.PAYMENT_NOTIFY_SECRET;
    process.env.OBJECT_STORE_UPLOAD_SECRET = "separate-upload-fixture";
    assert.throws(() => notifySecret(), /PAYMENT_NOTIFY_SECRET/);
    process.env.NODE_ENV = "test";
    process.env.APP_ENV = "production";
    assert.throws(() => notifySecret(), /PAYMENT_NOTIFY_SECRET/);
    delete process.env.APP_ENV;
    assert.equal(notifySecret(), "separate-upload-fixture");
  } finally {
    const restore = (key: string, value: string | undefined) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    };
    restore("PAYMENT_NOTIFY_SECRET", prev.secret);
    restore("OBJECT_STORE_UPLOAD_SECRET", prev.upload);
    restore("BIOGENIUS_TEST_MODE", prev.test);
    restore("NODE_ENV", prev.node);
    restore("APP_ENV", prev.app);
    restore("BIOGENIUS_ENV", prev.bio);
    restore("BIOAGENT_ENV", prev.agent);
  }
});

test("prisma seed exits before writing when production is set", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "blocked-prisma-seed-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "seed.db");
  const result = spawnSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "prisma/seed.ts"], {
    encoding: "utf8",
    env: {
      ...process.env,
      NODE_ENV: "production",
      DATABASE_URL: `file:${file.replaceAll("\\", "/")}`,
    },
  });
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}\n${result.stderr}`, /demo_seed_disabled_in_production/);
  assert.equal(existsSync(file), false);
});

test("preflight passes a production env with a real notify secret and no demo database", { skip: skipShell }, () => {
  const result = runPreflight(productionEnv({}));
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});

test("preflight refuses fallback, default, shared and missing production keys", { skip: skipShell }, () => {
  for (const secret of [DEV_PAY_NOTIFY_SECRET, "'  admin123 '", '" demo1234 "']) {
    const result = runPreflight(productionEnv({ PAYMENT_NOTIFY_SECRET: secret }));
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /PAYMENT_NOTIFY_SECRET/);
    assert.ok(!result.stderr.includes(secret));
  }
  const shared = runPreflight(productionEnv({ PAYMENT_NOTIFY_SECRET: "shared-fixture", OBJECT_STORE_UPLOAD_SECRET: "shared-fixture" }));
  assert.notEqual(shared.status, 0);
  assert.match(shared.stderr, /PAYMENT_NOTIFY_SECRET 必须独立于 OBJECT_STORE_UPLOAD_SECRET/);
  assert.ok(!shared.stderr.includes("shared-fixture"));

  const missing = runPreflight(productionEnv({ BIOAGENT_ENV: "production", PAYMENT_NOTIFY_SECRET: "", OBJECT_STORE_UPLOAD_SECRET: "upload-only" }), "");
  assert.notEqual(missing.status, 0);
  assert.match(`${missing.stdout}\n${missing.stderr}`, /PAYMENT_NOTIFY_SECRET 未设置/);
});

test("preflight refuses seeded rows without modifying the database", { skip: skipShell }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "preflight-db-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = join(dir, "prisma", "dev.db");
  mkdirSync(join(dir, "prisma"));
  const sqlite = new DatabaseSync(db);
  try {
    sqlite.exec("CREATE TABLE User (id TEXT, phone TEXT); CREATE TABLE AdminUser (username TEXT, passwordHash TEXT)");
    sqlite.prepare("INSERT INTO User VALUES (?,?)").run("historical-user", "138-0013-8000");
    sqlite.prepare("INSERT INTO AdminUser VALUES (?,?)").run("admin", hashPassword("admin123"));
  } finally {
    sqlite.close();
  }
  const before = readFileSync(db);
  const pwd = spawnSync(shell, ["-c", "pwd -P"], { cwd: dir, encoding: "utf8" });
  assert.equal(pwd.status, 0, pwd.stderr);
  const dbPath = `${pwd.stdout.trim()}/prisma/dev.db`;
  const seeded = runPreflight(
    productionEnv({ DATABASE_URL: `file:${dbPath}` }),
  );
  assert.notEqual(seeded.status, 0);
  const text = `${seeded.stdout}\n${seeded.stderr}`;
  assert.match(text, /演示用户/);
  assert.match(text, /管理员 admin/);
  assert.deepEqual(readFileSync(db), before);
});
