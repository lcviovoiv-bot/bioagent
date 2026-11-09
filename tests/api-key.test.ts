import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  API_KEY_PREFIX_LENGTH,
  MAX_ACTIVE_KEYS,
  displayPrefix,
  generateApiKey,
  hasScope,
  hashApiKey,
  normalizeScopes,
  parseBearerKey,
  safeHashEquals,
  validateKeyName,
} from "../src/lib/api-keys/key";
import { createRateLimiter } from "../src/lib/api-keys/rate-limit";

test("generated keys carry the marker, a stable prefix and the hash of the plaintext", () => {
  const fixed = Buffer.from("abcdefghijklmnopqrstuvwx", "utf8");
  const generated = generateApiKey(() => fixed);
  assert.match(generated.plaintext, /^bra_[A-Za-z0-9_-]{32}$/);
  assert.equal(generated.prefix.length, API_KEY_PREFIX_LENGTH);
  assert.equal(generated.prefix, generated.plaintext.slice(4, 4 + API_KEY_PREFIX_LENGTH));
  assert.equal(generated.keyHash, hashApiKey(generated.plaintext));
  assert.match(generated.keyHash, /^[0-9a-f]{64}$/);
  assert.ok(!generated.keyHash.includes(generated.plaintext));
});

test("bearer parsing accepts only well-formed keys", () => {
  const key = generateApiKey().plaintext;
  assert.equal(parseBearerKey(`Bearer ${key}`), key);
  assert.equal(parseBearerKey(`bearer ${key}`), key);
  assert.equal(parseBearerKey(null), null);
  assert.equal(parseBearerKey("Basic abc"), null);
  assert.equal(parseBearerKey("Bearer sk_live_123"), null);
  assert.equal(parseBearerKey(`Bearer ${key} extra`), null);
  assert.equal(parseBearerKey("Bearer bra_short"), null);
});

test("hash comparison is constant-time and rejects malformed input", () => {
  const hash = hashApiKey("bra_x");
  assert.equal(safeHashEquals(hash, hash), true);
  assert.equal(safeHashEquals(hash, hashApiKey("bra_y")), false);
  assert.equal(safeHashEquals(hash, "not-a-hash"), false);
  assert.equal(safeHashEquals("", hash), false);
});

test("scopes come from the closed allowlist", () => {
  assert.deepEqual(normalizeScopes("tasks:read"), ["tasks:read"]);
  assert.deepEqual(normalizeScopes("tasks:read tasks:read"), ["tasks:read"]);
  assert.deepEqual(normalizeScopes("admin"), []);
  assert.deepEqual(normalizeScopes(undefined), []);
  assert.equal(hasScope("tasks:read", "tasks:read"), true);
  assert.equal(hasScope("tasks:write", "tasks:read"), false);
});

test("key names are validated and the display prefix hides the secret", () => {
  assert.deepEqual(validateKeyName("  CI pipeline  "), { ok: true, name: "CI pipeline" });
  assert.deepEqual(validateKeyName(""), { ok: false, error: "invalid_name" });
  assert.deepEqual(validateKeyName("n".repeat(61)), { ok: false, error: "invalid_name" });
  assert.equal(displayPrefix("abcdefgh"), "bra_abcdefgh…");
  assert.equal(MAX_ACTIVE_KEYS, 5);
});

test("the rate limiter allows up to the limit and resets after the window", () => {
  let clock = 1_000;
  const limit = createRateLimiter({ limit: 2, windowMs: 10_000, now: () => clock });
  assert.deepEqual(limit("k"), { allowed: true, remaining: 1, resetAt: 11_000 });
  assert.deepEqual(limit("k"), { allowed: true, remaining: 0, resetAt: 11_000 });
  assert.deepEqual(limit("k"), { allowed: false, remaining: 0, resetAt: 11_000 });
  // A different key has its own bucket.
  assert.equal(limit("other").allowed, true);
  clock = 11_001;
  assert.equal(limit("k").allowed, true);
});

test("the reviewed SQL file creates the key table with its constraints", () => {
  const dir = mkdtempSync(join(tmpdir(), "api-key-"));
  try {
    const db = new DatabaseSync(join(dir, "db.sqlite"));
    db.exec(`CREATE TABLE "User" ("id" TEXT NOT NULL PRIMARY KEY);`);
    db.exec(readFileSync("prisma/sql/20261109_api_key.sql", "utf8"));
    db.exec(`INSERT INTO "User"(id) VALUES('u1');`);
    db.prepare(`INSERT INTO "ApiKey"(id, userId, name, prefix, keyHash) VALUES(?, ?, ?, ?, ?)`).run(
      "k1",
      "u1",
      "CI",
      "abcdefgh",
      hashApiKey("bra_test"),
    );
    const row = db.prepare(`SELECT scopes, revokedAt, lastUsedAt FROM "ApiKey" WHERE id='k1'`).get() as {
      scopes: string;
      revokedAt: string | null;
      lastUsedAt: string | null;
    };
    assert.equal(row.scopes, "tasks:read");
    assert.equal(row.revokedAt, null);
    assert.equal(row.lastUsedAt, null);
    // Duplicate hash must fail (unique index).
    assert.throws(() =>
      db.prepare(`INSERT INTO "ApiKey"(id, userId, name, prefix, keyHash) VALUES(?, ?, ?, ?, ?)`).run(
        "k2",
        "u1",
        "dup",
        "abcdefgh",
        hashApiKey("bra_test"),
      ),
    );
    db.exec(readFileSync("prisma/sql/20261109_api_key.sql", "utf8"));
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
