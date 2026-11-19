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
 * Every failure mode of the split must end in a rendered state, never a blank
 * frame: the bridge either answers from the archived 12 MB file (still deployed
 * during rollout) or returns the bundle's own `query snapshot not captured`
 * error. This file runs in its own process, so the bridge caches start empty.
 */

const PUBLIC = new URL("../public/bioagent-apps/atlas/", import.meta.url);
const readText = (relative: string) => readFileSync(new URL(relative, PUBLIC), "utf8");
const readJson = (relative: string) => JSON.parse(readText(relative));

const recorded = readJson("app-query-data.json") as AppQuerySnapshot[];
const index = readJson("app-query-index.json") as AppQueryIndex;

const pathOf = (sql: string) => {
  const normalized = normalizeAppSql(sql);
  const entry = index.files.find((file) => file.len === normalized.length && file.hash === fnv1a32(normalized));
  assert.ok(entry, "the committed index must locate this query");
  return entry.path;
};

type Serve = { status: number; body?: string; from?: string };
let serve: (path: string) => Serve;
const requested: string[] = [];

globalThis.fetch = (async (input: RequestInfo | URL) => {
  const path = String(input).replace(/^.*\/bioagent-apps\/atlas\//, "");
  requested.push(path);
  const { status, body, from } = serve(path);
  const text = body ?? (from ? readText(from) : undefined);
  if (status !== 200 || text === undefined) {
    return { ok: false, text: async () => "", json: async () => undefined } as unknown as Response;
  }
  return { ok: true, text: async () => text, json: async () => JSON.parse(text) } as unknown as Response;
}) as typeof fetch;

test("without a split index the bridge still answers from the archived file", async () => {
  serve = (path) => (path === "app-query-index.json" ? { status: 404 } : { status: 200, from: path });

  const answer = await answerAppQueryForApp("target-atlas", recorded[0].sql);
  assert.equal(answer.ok, true);
  if (answer.ok) assert.deepEqual(answer.data, recorded[0].data);
  assert.deepEqual(requested, ["app-query-index.json", "app-query-data.json"]);
});

test("a missing profile file falls back to the archived file instead of a blank frame", async () => {
  const appPath = pathOf(recorded[2].sql);
  // Index is back (the failed lookup is not cached); the profile shard was never deployed.
  serve = (path) => (path === appPath ? { status: 404 } : { status: 200, from: path });

  const answer = await answerAppQueryForApp("target-atlas", recorded[2].sql);
  assert.equal(answer.ok, true);
  if (answer.ok) assert.deepEqual(answer.data, recorded[2].data);
  // The archived file was already fetched by the previous case; the bridge went
  // index -> missing shard -> cached archive, and still answered.
  assert.deepEqual(requested.slice(2), ["app-query-index.json", appPath]);
});

test("a shard whose bytes do not match its fingerprint is refused, the archive answers", async () => {
  const psen1Path = pathOf(recorded[1].sql);
  const appPath = pathOf(recorded[2].sql);
  // A stale CDN copy / partial deploy: the URL is PSEN1's, the bytes are APP's.
  // The fingerprint in the index is the only thing that can tell them apart.
  serve = (path) => ({ status: 200, from: path === psen1Path ? appPath : path });

  const answer = await answerAppQueryForApp("target-atlas", recorded[1].sql);
  assert.equal(answer.ok, true);
  // …and the answer is PSEN1's recording, not the bytes that were served.
  if (answer.ok) assert.deepEqual(answer.data, recorded[1].data);
  assert.equal(requested.at(-1), psen1Path, "the bridge did ask for the shard first");
  assert.equal(fnv1a32(readText(psen1Path)), index.files.find((file) => file.path === psen1Path)?.fp);
});

test("an unrecorded query is a miss and never reaches the network", async () => {
  const before = requested.length;
  const answer = await answerAppQueryForApp("target-atlas", recorded[1].sql.replaceAll("PSEN1", "SNCA"));
  assert.deepEqual(answer, { ok: false, error: UNCAPTURED_QUERY_ERROR });
  assert.equal(requested.length, before, "no download for a query that was never recorded");
});
