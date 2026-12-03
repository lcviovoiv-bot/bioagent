import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  answerAppQueryForApp,
  fnv1a32,
  normalizeAppSql,
  UNCAPTURED_QUERY_ERROR,
  type AppQueryIndex,
  type AppQuerySnapshot,
} from "../src/components/workbench/biomni/atlas/app-bridge";

/**
 * Step 1 of the Atlas snapshot split: the dashboard block and the two recorded
 * target profiles live in separate files, located through app-query-index.json.
 *
 * These tests read the real files under public/ so the committed index and the
 * committed split files cannot drift from the archived recording, and they assert
 * the request pattern — the whole point of the split is that opening the app does
 * not download the profile snapshots.
 */

const PUBLIC = new URL("../public/bioagent-apps/atlas/", import.meta.url);
const readText = (relative: string) => readFileSync(new URL(relative, PUBLIC), "utf8");
const readJson = (relative: string) => JSON.parse(readText(relative));

const recorded = readJson("app-query-data.json") as AppQuerySnapshot[];
const index = readJson("app-query-index.json") as AppQueryIndex;

/** Record every URL the bridge asks for, and serve it from public/. */
const requested: string[] = [];
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const path = String(input).replace(/^.*\/bioagent-apps\/atlas\//, "");
  requested.push(path);
  try {
    const body = readText(path);
    return { ok: true, text: async () => body, json: async () => JSON.parse(body) } as unknown as Response;
  } catch {
    return { ok: false, text: async () => "", json: async () => undefined } as unknown as Response;
  }
}) as typeof fetch;

test("the committed index locates every recorded snapshot and ships no SQL text", () => {
  assert.equal(index.version, 1);
  assert.equal(index.files.length, recorded.length, "one index entry per recorded snapshot");
  assert.equal(JSON.stringify(index).includes("WITH selected"), false, "the index must not carry SQL");

  for (const row of recorded) {
    const normalized = normalizeAppSql(row.sql);
    const entry = index.files.find((file) => file.len === normalized.length && file.hash === fnv1a32(normalized));
    assert.ok(entry, `index is missing the entry for ${row.sql.slice(0, 40)}…`);

    // The file name and the index entry both pin the content: the fingerprint in
    // the name is the one the index records, and it is the fingerprint of the
    // bytes actually committed.
    const text = readText(entry.path);
    assert.equal(entry.fp, fnv1a32(text), `${entry.path} must match the fingerprint in the index`);
    assert.ok(entry.path.endsWith(`-${entry.fp}.json`), `${entry.path} must carry its fingerprint in the name`);

    const file = JSON.parse(text) as AppQuerySnapshot[];
    assert.equal(file.length, 1, `${entry.path} holds exactly the one recorded response`);
    assert.equal(normalizeAppSql(file[0].sql), normalized, `${entry.path} belongs to this query`);
    assert.deepEqual(file[0].data, row.data);
  }

  // The dashboard block is the only first-screen file; the two profiles are elsewhere.
  const dashboards = index.files.filter((file) => file.kind === "dashboard");
  assert.equal(dashboards.length, 1);
  assert.match(dashboards[0].path, /^d\/ad-[0-9a-f]{8}\.json$/);
  assert.deepEqual(
    index.files
      .filter((file) => file.kind === "target")
      .map((file) => file.path.replace(/-[0-9a-f]{8}\.json$/, ""))
      .sort(),
    ["p/APP", "p/PSEN1"],
  );
});

test("first screen fetches the index and the dashboard block only; profiles load on demand", async () => {
  const dashboard = recorded[0];
  const psen1 = recorded[1];
  const app = recorded[2];

  const pathOf = (sql: string) => {
    const normalized = normalizeAppSql(sql);
    const entry = index.files.find((file) => file.len === normalized.length && file.hash === fnv1a32(normalized));
    assert.ok(entry);
    return entry.path;
  };
  const dashboardPath = pathOf(dashboard.sql);
  const psen1Path = pathOf(psen1.sql);
  const appPath = pathOf(app.sql);

  const first = await answerAppQueryForApp("target-atlas", dashboard.sql);
  assert.equal(first.ok, true);
  if (first.ok) assert.deepEqual(first.data, dashboard.data);
  assert.deepEqual(requested, ["app-query-index.json", dashboardPath]);

  // A second dashboard query (disease switch back) is answered from memory.
  await answerAppQueryForApp("target-atlas", `\n\t${dashboard.sql.toUpperCase().replace(/\s+/g, "  ")}\n`);
  assert.deepEqual(requested, ["app-query-index.json", dashboardPath], "no second download");

  // Opening a target downloads exactly that target's block.
  const profile = await answerAppQueryForApp("target-atlas", psen1.sql);
  assert.equal(profile.ok, true);
  if (profile.ok) assert.deepEqual(profile.data, psen1.data);
  assert.deepEqual(requested, ["app-query-index.json", dashboardPath, psen1Path]);

  // The other recorded profile still requires its own fetch…
  await answerAppQueryForApp("target-atlas", app.sql);
  assert.deepEqual(requested, ["app-query-index.json", dashboardPath, psen1Path, appPath]);

  // …and an unrecorded target is a miss with no download at all.
  const missed = await answerAppQueryForApp("target-atlas", psen1.sql.replaceAll("PSEN1", "SNCA"));
  assert.deepEqual(missed, { ok: false, error: UNCAPTURED_QUERY_ERROR });
  assert.equal(requested.filter((url) => url.startsWith("p/")).length, 2, "no fetch for an unrecorded target");

  // Repeated clicks on the recorded profile stay in memory.
  await answerAppQueryForApp("target-atlas", app.sql);
  assert.equal(requested.length, 4);
});
