import { test } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import {
  MAX_PROFILES_PER_USER,
  MAX_TOKENS_CEILING,
  profileCapabilityCheck,
  resolveModelProfile,
  validateModelProfile,
} from "../src/lib/agent/biomni/model-profile";

test("a minimal profile validates", () => {
  const result = validateModelProfile({ name: "  日常  ", source: "Anthropic", model: "claude-sonnet-4-5" });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.value, {
    name: "日常",
    source: "Anthropic",
    model: "claude-sonnet-4-5",
    baseUrl: "",
    temperature: null,
    maxTokens: 0,
  });
});

test("the source must come from the upstream list", () => {
  assert.deepEqual(validateModelProfile({ name: "x", source: "OpenRouter", model: "m" }), {
    ok: false,
    error: "invalid_source",
  });
  assert.deepEqual(validateModelProfile({ name: "x", source: "", model: "m" }), { ok: false, error: "invalid_source" });
});

test("names and models are bounded and control-free", () => {
  assert.deepEqual(validateModelProfile({ name: "", source: "OpenAI", model: "m" }), { ok: false, error: "invalid_name" });
  assert.deepEqual(validateModelProfile({ name: "n".repeat(61), source: "OpenAI", model: "m" }), {
    ok: false,
    error: "invalid_name",
  });
  assert.deepEqual(validateModelProfile({ name: "n", source: "OpenAI", model: "" }), {
    ok: false,
    error: "invalid_model",
  });
  assert.deepEqual(validateModelProfile({ name: "n", source: "OpenAI", model: "m\u0000" }), {
    ok: false,
    error: "invalid_model",
  });
});

test("base urls follow the stored-URL policy", () => {
  assert.deepEqual(validateModelProfile({ name: "n", source: "OpenAI", model: "m", baseUrl: "http://example.com/v1" }), {
    ok: false,
    error: "invalid_base_url",
  });
  assert.deepEqual(validateModelProfile({ name: "n", source: "OpenAI", model: "m", baseUrl: "https://u:p@x.com/v1" }), {
    ok: false,
    error: "invalid_base_url",
  });
  const local = validateModelProfile({ name: "n", source: "Ollama", model: "llama3", baseUrl: "http://127.0.0.1:11434" });
  assert.equal(local.ok && local.value.baseUrl, "http://127.0.0.1:11434/");
  // Custom is the one source that requires an endpoint.
  assert.deepEqual(validateModelProfile({ name: "n", source: "Custom", model: "m" }), {
    ok: false,
    error: "custom_requires_base_url",
  });
});

test("temperature and maxTokens are validated against the provider matrix", () => {
  assert.deepEqual(validateModelProfile({ name: "n", source: "OpenAI", model: "m", temperature: 3 }), {
    ok: false,
    error: "invalid_temperature",
  });
  assert.deepEqual(validateModelProfile({ name: "n", source: "OpenAI", model: "m", maxTokens: -1 }), {
    ok: false,
    error: "invalid_max_tokens",
  });
  assert.deepEqual(validateModelProfile({ name: "n", source: "OpenAI", model: "m", maxTokens: MAX_TOKENS_CEILING + 1 }), {
    ok: false,
    error: "invalid_max_tokens",
  });
  // Ollama does not accept max_tokens upstream, so a non-zero cap must be refused.
  assert.deepEqual(validateModelProfile({ name: "n", source: "Ollama", model: "m", maxTokens: 1024 }), {
    ok: false,
    error: "capability_unsupported",
  });
  const ok = validateModelProfile({ name: "n", source: "OpenAI", model: "m", maxTokens: 1024, temperature: 0.7 });
  assert.equal(ok.ok && ok.value.maxTokens, 1024);
  assert.equal(ok.ok && ok.value.temperature, 0.7);
});

test("resolution prefers requested, then default, then first", () => {
  const profiles = [
    { id: "a", isDefault: false },
    { id: "b", isDefault: true },
  ];
  assert.equal(resolveModelProfile(profiles, "a")?.id, "a");
  assert.equal(resolveModelProfile(profiles, "missing")?.id, "b");
  assert.equal(resolveModelProfile(profiles)?.id, "b");
  assert.equal(resolveModelProfile([{ id: "a", isDefault: false }])?.id, "a");
  assert.equal(resolveModelProfile([], "a"), null);
});

test("the capability summary mirrors the provider matrix", () => {
  assert.equal(profileCapabilityCheck({ source: "OpenAI", maxTokens: 1024 }).ok, true);
  const ollama = profileCapabilityCheck({ source: "Ollama", maxTokens: 1024 });
  assert.equal(ollama.ok, false);
  assert.deepEqual(ollama.missing, ["maxTokens"]);
  assert.equal(MAX_PROFILES_PER_USER, 10);
});
test("the reviewed SQL file creates the profile table with its constraints", () => {
  const dir = mkdtempSync(join(tmpdir(), "model-profile-"));
  try {
    const db = new DatabaseSync(join(dir, "db.sqlite"));
    db.exec(`CREATE TABLE "User" ("id" TEXT NOT NULL PRIMARY KEY);`);
    db.exec(readFileSync("prisma/sql/20261109_model_profile.sql", "utf8"));
    db.exec(`INSERT INTO "User"(id) VALUES('u1');`);
    db.prepare(`INSERT INTO "ModelProfile"(id, userId, name, source, model) VALUES(?, ?, ?, ?, ?)`).run(
      "p1",
      "u1",
      "日常",
      "Anthropic",
      "claude-sonnet-4-5",
    );
    const row = db
      .prepare(`SELECT baseUrl, maxTokens, isDefault, temperature FROM "ModelProfile" WHERE id='p1'`)
      .get() as { baseUrl: string; maxTokens: number; isDefault: number; temperature: number | null };
    assert.equal(row.baseUrl, "");
    assert.equal(row.maxTokens, 0);
    assert.equal(row.isDefault, 0);
    assert.equal(row.temperature, null);
    db.prepare(`INSERT INTO "ModelProfile"(id, userId, name, source, model, temperature, isDefault) VALUES(?, ?, ?, ?, ?, ?, ?)`).run(
      "p2",
      "u1",
      "备用",
      "OpenAI",
      "gpt-5",
      0.3,
      1,
    );
    // (userId, name) is unique.
    assert.throws(() =>
      db.prepare(`INSERT INTO "ModelProfile"(id, userId, name, source, model) VALUES(?, ?, ?, ?, ?)`).run(
        "p3",
        "u1",
        "日常",
        "OpenAI",
        "gpt-5",
      ),
    );
    db.exec(readFileSync("prisma/sql/20261109_model_profile.sql", "utf8"));
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
