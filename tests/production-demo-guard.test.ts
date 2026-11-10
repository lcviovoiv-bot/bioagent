import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  demoCredentialsAllowed,
  hashPassword,
  productionDefaultAdminPassword,
  productionReservedPhone,
} from "../src/lib/auth";
import { DEV_PAY_NOTIFY_SECRET, notifySecret } from "../src/lib/payments/notify";

const preflight = join(process.cwd(), "deploy/tencent-cloud/preflight-env.sh");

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

function runPreflight(body: string, cwd = process.cwd()) {
  const dir = mkdtempSync(join(tmpdir(), "preflight-env-"));
  const file = join(dir, "biogenius.env");
  writeFileSync(file, body);
  const result = spawnSync("bash", [preflight, file, "production"], { cwd, encoding: "utf8" });
  rmSync(dir, { recursive: true, force: true });
  return result;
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

test("notifySecret rejects the development fallback in production even if test mode is set", () => {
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
    assert.throws(() => notifySecret(), /PAYMENT_NOTIFY_SECRET/);
    process.env.PAYMENT_NOTIFY_SECRET = "real-notify-secret";
    assert.equal(notifySecret(), "real-notify-secret");
    delete process.env.PAYMENT_NOTIFY_SECRET;
    process.env.OBJECT_STORE_UPLOAD_SECRET = DEV_PAY_NOTIFY_SECRET;
    assert.throws(() => notifySecret(), /PAYMENT_NOTIFY_SECRET/);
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

test("prisma seed exits before writing when production is set", () => {
  const result = spawnSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "prisma/seed.ts"], {
    encoding: "utf8",
    env: {
      ...process.env,
      NODE_ENV: "production",
      DATABASE_URL: "file:/tmp/biogenius-seed-must-not-open.db",
    },
  });
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}\n${result.stderr}`, /demo_seed_disabled_in_production/);
});

test("preflight passes a production env with a real notify secret and no demo database", () => {
  const result = runPreflight(productionEnv({}));
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});

test("preflight refuses the development pay secret, a missing secret, and seeded rows", () => {
  const fallback = runPreflight(productionEnv({ PAYMENT_NOTIFY_SECRET: DEV_PAY_NOTIFY_SECRET }));
  assert.notEqual(fallback.status, 0);
  assert.match(`${fallback.stdout}\n${fallback.stderr}`, /PAYMENT_NOTIFY_SECRET/);

  const missing = runPreflight(productionEnv({ PAYMENT_NOTIFY_SECRET: "" }));
  assert.notEqual(missing.status, 0);
  assert.match(`${missing.stdout}\n${missing.stderr}`, /PAYMENT_NOTIFY_SECRET 未设置/);

  const dir = mkdtempSync(join(tmpdir(), "preflight-db-"));
  const db = join(dir, "prisma", "dev.db");
  spawnSync("mkdir", ["-p", join(dir, "prisma")]);
  const hash = hashPassword("admin123");
  const wrote = spawnSync(
    "python3",
    [
      "-c",
      "import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute('CREATE TABLE User (id TEXT, phone TEXT)'); c.execute('CREATE TABLE AdminUser (username TEXT, passwordHash TEXT)'); c.execute('INSERT INTO User VALUES (?,?)', ('user-demo','13800138000')); c.execute('INSERT INTO AdminUser VALUES (?,?)', ('admin', sys.argv[2])); c.commit()",
      db,
      hash,
    ],
    { encoding: "utf8" },
  );
  assert.equal(wrote.status, 0, wrote.stderr);
  const seeded = runPreflight(
    productionEnv({ DATABASE_URL: `file:${db}` }),
  );
  assert.notEqual(seeded.status, 0);
  const text = `${seeded.stdout}\n${seeded.stderr}`;
  assert.match(text, /演示用户/);
  assert.match(text, /管理员 admin/);
  rmSync(dir, { recursive: true, force: true });
});
