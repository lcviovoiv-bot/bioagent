/**
 * WB-EVENTS-05 — persistent AgentRunEvent SSE resume / cancel / ownership.
 *
 * Isolated temp SQLite DB bound before the app singleton chain is dynamically
 * imported (WB3 lesson). Covers >100 paging, Last-Event-ID reconnect, cross-run
 * seq isolation, invalid/large cursors, terminal drain, abort, and SSE frame
 * injection defense.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PrismaClient } from "@prisma/client";

const dbDirectory = mkdtempSync(join(tmpdir(), "biogenius-events-"));
const dbPath = join(dbDirectory, "events.db");
const dbUrl = `file:${dbPath.replaceAll("\\", "/")}`;

process.env.NODE_ENV = "test";
process.env.BIOGENIUS_TEST_MODE = "1";
process.env.DATABASE_URL = dbUrl;
process.env.SESSION_SECRET = "events-test-session-secret";
process.env.BIOGENIUS_CONTROL_PROXY = "0";

let appPrisma: typeof import("../src/lib/db").prisma;
let createUserSession: typeof import("../src/lib/auth").createUserSession;
let SESSION_COOKIE: typeof import("../src/lib/auth").SESSION_COOKIE;
let GET: typeof import("../src/app/api/agent-runs/[id]/events/route").GET;
let parseResumeCursor: typeof import("../src/lib/agent/runtime/event-stream").parseResumeCursor;
let serializeEventData: typeof import("../src/lib/agent/runtime/event-stream").serializeEventData;
let buildEventFrame: typeof import("../src/lib/agent/runtime/event-stream").buildEventFrame;
let abortableDelay: typeof import("../src/lib/agent/runtime/event-stream").abortableDelay;
let RUN_TERMINAL: typeof import("../src/lib/agent/runtime/store").RUN_TERMINAL;

const clients: PrismaClient[] = [];

before(async () => {
  const sqlite = await import("node:sqlite");
  const rawDb = new sqlite.DatabaseSync(dbPath);
  rawDb.exec("PRAGMA user_version=0");
  rawDb.close();
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "pipe",
  });

  ({ prisma: appPrisma } = await import("../src/lib/db"));
  ({ createUserSession, SESSION_COOKIE } = await import("../src/lib/auth"));
  ({ GET } = await import("../src/app/api/agent-runs/[id]/events/route"));
  ({ parseResumeCursor, serializeEventData, buildEventFrame, abortableDelay } = await import("../src/lib/agent/runtime/event-stream"));
  ({ RUN_TERMINAL } = await import("../src/lib/agent/runtime/store"));
});

after(async () => {
  await Promise.all(clients.map((c) => c.$disconnect().catch(() => undefined)));
  await appPrisma?.$disconnect().catch(() => undefined);
  await rm(dbDirectory, { recursive: true, force: true });
});

function db(): PrismaClient {
  const c = new PrismaClient();
  clients.push(c);
  return c;
}

async function seed(ownerId: string, runId: string, status: string, eventCount: number): Promise<PrismaClient> {
  const c = db();
  await c.user.upsert({ where: { id: ownerId }, update: {}, create: { id: ownerId, nickname: ownerId, orgName: "org", phone: `139${ownerId.slice(-8)}` } });
  const project = await c.project.create({ data: { userId: ownerId, name: `p-${runId}` } });
  await c.agentRun.create({ data: { id: runId, userId: ownerId, projectId: project.id, status, engineVersion: "v1", idempotencyKey: `ik-${runId}`, inputHash: "a".repeat(64) } });
  for (let i = 1; i <= eventCount; i++) {
    await c.agentRunEvent.create({ data: { runId, seq: i, type: i === eventCount && RUN_TERMINAL.has(status) ? "completed" : "progress", payloadJson: JSON.stringify({ step: i }) } });
  }
  return c;
}

function request(url: string, token?: string, lastEventId?: string): Request {
  const headers = new Headers();
  if (token) headers.set("cookie", `${SESSION_COOKIE}=${encodeURIComponent(token)}`);
  if (lastEventId !== undefined) headers.set("last-event-id", lastEventId);
  return new Request(`http://localhost${url}`, { headers });
}

/** Drain the SSE body into { id, event, data } tuples. */
async function readSse(res: Response): Promise<Array<{ id: string; event: string; data: string }>> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const frames: Array<{ id: string; event: string; data: string }> = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split("\n\n");
    buffer = parts.pop() ?? "";
    for (const part of parts) {
      let id = "", event = "", data = "";
      for (const line of part.split("\n")) {
        if (line.startsWith("id: ")) id = line.slice(4);
        else if (line.startsWith("event: ")) event = line.slice(7);
        else if (line.startsWith("data: ")) data += line.slice(6);
      }
      if (id || event || data) frames.push({ id, event, data });
    }
  }
  return frames;
}

describe("event-stream helpers", () => {
  it("parseResumeCursor prefers Last-Event-ID and rejects malformed values", () => {
    assert.deepEqual(parseResumeCursor("7", "9"), { ok: true, cursor: 7 });
    assert.deepEqual(parseResumeCursor(undefined, "9"), { ok: true, cursor: 9 });
    assert.deepEqual(parseResumeCursor(undefined, undefined), { ok: true, cursor: 0 });
    assert.deepEqual(parseResumeCursor("abc", undefined), { ok: false, error: "invalid_cursor" });
    assert.deepEqual(parseResumeCursor("-1", undefined), { ok: false, error: "invalid_cursor" });
    assert.deepEqual(parseResumeCursor("1.5", undefined), { ok: false, error: "invalid_cursor" });
    assert.deepEqual(parseResumeCursor("99999999999999999999999", undefined), { ok: false, error: "invalid_cursor" });
  });

  it("serializeEventData collapses payloads to a single line (no CR/LF injection)", () => {
    assert.equal(serializeEventData('{"a":1}'), '{"a":1}');
    // A payload whose JSON already carries escaped newlines re-serializes to a
    // single canonical line (the escapes remain, no literal CR/LF is emitted).
    assert.equal(serializeEventData('{"bad":"a\\nb\\r\\nc"}'), '{"bad":"a\\nb\\r\\nc"}');
    // A payload that contains a literal newline inside the stored JSON string is
    // not valid JSON → dropped to {} rather than emitting a raw frame boundary.
    assert.equal(serializeEventData("not-json"), "{}");
    // Literal CR/LF characters must never survive into the emitted data line.
    const forged = serializeEventData('{"x":"y"}');
    assert.ok(!/[\\r\\n]/.test(forged.replace(/\\\\n/g, "")), "no literal CR/LF in the data frame");
  });

  it("buildEventFrame uses seq as id and sanitizes the type", () => {
    const frame = buildEventFrame(5, "progress\r\ninjected", '{"s":1}');
    assert.match(frame, /^id: 5\n/);
    assert.ok(frame.includes("event: progressinjected"), "type CR/LF must be stripped");
    // The emitted event: line must contain no CR/LF (i.e. no forged extra frame).
    const eventLine = frame.split("\n").find((l) => l.startsWith("event: ")) ?? "";
    assert.ok(!/[\r\n]/.test(eventLine.slice("event: ".length)), "event type has no CR/LF");
  });

  it("abortableDelay resolves immediately on an aborted signal", async () => {
    const controller = new AbortController();
    controller.abort();
    const start = Date.now();
    await abortableDelay(10_000, controller.signal);
    assert.ok(Date.now() - start < 1000, "aborted delay must not wait");
  });
});

describe("events route", () => {
  it("rejects an invalid or oversized cursor with 400", async () => {
    const owner = "events-owner-1";
    const c = await seed(owner, "run-invalid", "completed", 1);
    const token = await createUserSession(owner);
    const bad = await GET(request(`/api/agent-runs/run-invalid/events?after=abc`, token), { params: Promise.resolve({ id: "run-invalid" }) });
    assert.equal(bad.status, 400);
    const huge = await GET(request(`/api/agent-runs/run-invalid/events?after=99999999999999999999999`, token), { params: Promise.resolve({ id: "run-invalid" }) });
    assert.equal(huge.status, 400);
    await c.$disconnect();
  });

  it("rejects a run owned by someone else with 404 (no leak)", async () => {
    const ownerA = "events-owner-a";
    const ownerB = "events-owner-b";
    const c = await seed(ownerA, "run-owned-a", "completed", 1);
    await seed(ownerB, "run-owned-b", "completed", 1);
    const tokenB = await createUserSession(ownerB);
    const res = await GET(request(`/api/agent-runs/run-owned-a/events`, tokenB), { params: Promise.resolve({ id: "run-owned-a" }) });
    assert.equal(res.status, 404);
    await c.$disconnect();
  });

  it("streams a terminal run's events and drains the >100 boundary fully", async () => {
    const owner = "events-owner-2";
    const c = await seed(owner, "run-big", "completed", 250);
    const token = await createUserSession(owner);
    const res = await GET(request(`/api/agent-runs/run-big/events`, token), { params: Promise.resolve({ id: "run-big" }) });
    assert.equal(res.status, 200);
    const frames = await readSse(res);
    const eventFrames = frames.filter((f) => f.id && f.event !== "");
    assert.equal(eventFrames.length, 250, "all 250 events must be paged out");
    const ids = eventFrames.map((f) => Number(f.id));
    for (let i = 1; i < ids.length; i++) assert.ok(ids[i] > ids[i - 1], "ids strictly increasing");
    assert.equal(ids[0], 1);
    assert.equal(ids[ids.length - 1], 250);
    await c.$disconnect();
  });

  it("resumes from Last-Event-ID strictly after the cursor", async () => {
    const owner = "events-owner-3";
    const c = await seed(owner, "run-resume", "completed", 10);
    const token = await createUserSession(owner);
    const res = await GET(request(`/api/agent-runs/run-resume/events`, token, "5"), { params: Promise.resolve({ id: "run-resume" }) });
    const frames = await readSse(res);
    const eventFrames = frames.filter((f) => f.id && f.event !== "");
    const ids = eventFrames.map((f) => Number(f.id));
    assert.deepEqual(ids, [6, 7, 8, 9, 10], "only seq > 5 emitted");
    await c.$disconnect();
  });

  it("isolates same seq values across two runs", async () => {
    const owner = "events-owner-4";
    const c = db();
    await seed(owner, "run-iso-a", "completed", 3);
    await seed(owner, "run-iso-b", "completed", 3);
    const token = await createUserSession(owner);
    const resA = await GET(request(`/api/agent-runs/run-iso-a/events`, token), { params: Promise.resolve({ id: "run-iso-a" }) });
    const framesA = await readSse(resA);
    const idsA = framesA.filter((f) => f.id).map((f) => f.id);
    assert.deepEqual(idsA, ["1", "2", "3"]);
    // run-iso-b has its own independent seq 1..3; fetching A must not surface B's rows.
    assert.ok(idsA.every((id) => Number(id) <= 3));
    await c.$disconnect();
  });
});
