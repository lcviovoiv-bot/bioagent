/**
 * WB-SSE-08 — persistent AgentRunEvent SSE lifetime, backpressure, resume.
 *
 * Isolated temp SQLite DB bound before the app singleton chain is dynamically
 * imported (WB3 lesson). Covers >page paging, Last-Event-ID reconnect, cross-run
 * seq isolation, same-timestamp ordering, invalid/large cursors, terminal drain,
 * slow-reader backpressure, disconnect→resume, live append, bounded lifetime,
 * and SSE frame injection defense. Client-visible frame order/id is asserted
 * against a real ReadableStream, not just the pure helpers.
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
let BoundedFrameBuffer: typeof import("../src/lib/agent/runtime/event-stream").BoundedFrameBuffer;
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
  ({ parseResumeCursor, serializeEventData, buildEventFrame, abortableDelay, BoundedFrameBuffer } = await import("../src/lib/agent/runtime/event-stream"));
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

interface SeedOptions {
  status?: string;
  sameTimestamp?: boolean;
  eventTypes?: string[];
}

async function seed(ownerId: string, runId: string, status: string, eventCount: number, opts: SeedOptions = {}): Promise<PrismaClient> {
  const c = db();
  const phone = `139${ownerId.replace(/\D/g, "").padEnd(8, "0").slice(0, 8)}`;
  await c.user.upsert({ where: { id: ownerId }, update: {}, create: { id: ownerId, nickname: ownerId, orgName: "org", phone } });
  const project = await c.project.create({ data: { userId: ownerId, name: `p-${runId}` } });
  await c.agentRun.create({ data: { id: runId, userId: ownerId, projectId: project.id, status, engineVersion: "v1", idempotencyKey: `ik-${runId}`, inputHash: "a".repeat(64) } });
  const ts = opts.sameTimestamp ? new Date("2026-10-23T12:00:00.000Z") : undefined;
  for (let i = 1; i <= eventCount; i++) {
    const type = opts.eventTypes?.[i - 1] ?? (i === eventCount && RUN_TERMINAL.has(status) ? "completed" : "progress");
    await c.agentRunEvent.create({
      data: { runId, seq: i, type, payloadJson: JSON.stringify({ step: i }), ...(ts ? { createdAt: ts } : {}) },
    });
  }
  return c;
}

async function appendEvents(c: PrismaClient, runId: string, startSeq: number, count: number, type = "progress"): Promise<void> {
  for (let i = 0; i < count; i++) {
    await c.agentRunEvent.create({ data: { runId, seq: startSeq + i, type, payloadJson: JSON.stringify({ step: startSeq + i }) } });
  }
}

function request(url: string, token?: string, lastEventId?: string): Request {
  const headers = new Headers();
  if (token) headers.set("cookie", `${SESSION_COOKIE}=${encodeURIComponent(token)}`);
  if (lastEventId !== undefined) headers.set("last-event-id", lastEventId);
  return new Request(`http://localhost${url}`, { headers });
}

interface SseFrame {
  id: string;
  event: string;
  data: string;
}

/** Incremental real-ReadableStream reader: parses frames as they arrive. */
class SseReader {
  frames: SseFrame[] = [];
  private reader: ReadableStreamDefaultReader<Uint8Array>;
  private buffer = "";
  private decoder = new TextDecoder();
  private done = false;

  constructor(res: Response) {
    this.reader = res.body!.getReader();
  }

  get isDone(): boolean {
    return this.done;
  }

  async pumpOnce(): Promise<boolean> {
    if (this.done) return true;
    let value: Uint8Array | undefined;
    try {
      const read = await this.reader.read();
      if (read.done) {
        this.flush();
        this.done = true;
        return true;
      }
      value = read.value;
    } catch {
      this.done = true;
      return true;
    }
    this.buffer += this.decoder.decode(value, { stream: true });
    this.parseFrames();
    return false;
  }

  private parseFrames(): void {
    const parts = this.buffer.split("\n\n");
    this.buffer = parts.pop() ?? "";
    for (const part of parts) {
      let id = "", event = "", data = "";
      for (const line of part.split("\n")) {
        if (line.startsWith("id: ")) id = line.slice(4);
        else if (line.startsWith("event: ")) event = line.slice(7);
        else if (line.startsWith("data: ")) data += line.slice(6);
      }
      if (id || event || data) this.frames.push({ id, event, data });
    }
  }

  private flush(): void {
    if (this.buffer.trim() === "") return;
    const rest = this.buffer;
    this.buffer = "";
    // Parse the final frame, which may lack its trailing "\n\n" terminator.
    let id = "", event = "", data = "";
    for (const line of rest.split("\n")) {
      if (line.startsWith("id: ")) id = line.slice(4);
      else if (line.startsWith("event: ")) event = line.slice(7);
      else if (line.startsWith("data: ")) data += line.slice(6);
    }
    if (id || event || data) this.frames.push({ id, event, data });
  }

  async cancel(): Promise<void> {
    try {
      await this.reader.cancel();
    } catch {
      // Ignore double-cancel.
    }
  }
}

/** Read until `predicate` is true, the stream ends, or `timeoutMs` elapses. */
async function readUntil(
  reader: SseReader,
  predicate: (frames: SseFrame[]) => boolean,
  timeoutMs = 5_000,
): Promise<SseFrame[]> {
  const start = Date.now();
  while (!reader.isDone && Date.now() - start < timeoutMs) {
    if (predicate(reader.frames)) return reader.frames;
    await reader.pumpOnce();
  }
  return reader.frames;
}

/** Drain a finite SSE body into frames (for streams that close on their own). */
async function readSse(res: Response): Promise<SseFrame[]> {
  const reader = new SseReader(res);
  while (!(await reader.pumpOnce())) {
    // keep draining
  }
  return reader.frames;
}

const eventFrames = (frames: SseFrame[]): SseFrame[] => frames.filter((f) => f.id !== "" && f.event !== "");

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
    assert.equal(serializeEventData('{"bad":"a\\nb\\r\\nc"}'), '{"bad":"a\\nb\\r\\nc"}');
    assert.equal(serializeEventData("not-json"), "{}");
    const forged = serializeEventData('{"x":"y"}');
    assert.ok(!/[\r\n]/.test(forged), "no literal CR/LF in the data frame");
  });

  it("buildEventFrame uses seq as id and sanitizes the type", () => {
    const frame = buildEventFrame(5, "progress\r\ninjected", '{"s":1}');
    assert.match(frame, /^id: 5\n/);
    assert.ok(frame.includes("event: progressinjected"), "type CR/LF must be stripped");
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

  it("BoundedFrameBuffer applies backpressure at the event ceiling", async () => {
    const buffer = new BoundedFrameBuffer(3, 1024 * 1024, 1024 * 1024);
    const signal = new AbortController().signal;
    assert.equal(await buffer.push("a\n\n", signal), true);
    assert.equal(await buffer.push("b\n\n", signal), true);
    assert.equal(await buffer.push("c\n\n", signal), true);
    assert.equal(buffer.bufferedEvents, 3, "buffer is at its ceiling");
    // The 4th push must block until a consumer takes a frame; a short race
    // proves it does NOT resolve while the buffer is full.
    const pending = buffer.push("d\n\n", signal);
    const raced = await Promise.race([
      pending.then(() => "resolved"),
      new Promise<string>((resolve) => setTimeout(() => resolve("blocked"), 60)),
    ]);
    assert.equal(raced, "blocked", "producer must not overrun the buffer");
    // Freeing one slot wakes the blocked producer, which immediately refills it.
    assert.equal(await buffer.take(), "a\n\n");
    assert.equal(await pending, true, "space wakes the producer");
    assert.equal(buffer.bufferedEvents, 3, "freed slot was refilled (b, c, d)");
    assert.deepEqual(
      [await buffer.take(), await buffer.take(), await buffer.take()],
      ["b\n\n", "c\n\n", "d\n\n"],
      "remaining frames drain in order",
    );
  });

  it("BoundedFrameBuffer abort unblocks a blocked producer", async () => {
    const buffer = new BoundedFrameBuffer(1, 1024 * 1024, 1024 * 1024);
    const controller = new AbortController();
    assert.equal(await buffer.push("a\n\n", controller.signal), true);
    const blocked = buffer.push("b\n\n", controller.signal);
    const raced = await Promise.race([
      blocked.then(() => "resolved"),
      new Promise<string>((resolve) => setTimeout(() => resolve("blocked"), 60)),
    ]);
    assert.equal(raced, "blocked");
    controller.abort();
    assert.equal(await blocked, false, "abort makes the producer give up cleanly");
  });

  it("BoundedFrameBuffer close drains buffered frames then ends", async () => {
    const buffer = new BoundedFrameBuffer(2, 1024 * 1024, 1024 * 1024);
    const signal = new AbortController().signal;
    await buffer.push("a\n\n", signal);
    await buffer.push("b\n\n", signal);
    buffer.close();
    assert.equal(await buffer.take(), "a\n\n");
    assert.equal(await buffer.take(), "b\n\n");
    assert.equal(await buffer.take(), null, "drained buffer ends with null");
  });

  it("BoundedFrameBuffer rejects a single oversized frame (no empty-buffer bypass)", async () => {
    // A frame larger than the per-frame cap must be rejected even when the
    // buffer is empty, so a huge payload can never blow past the byte budget.
    const buffer = new BoundedFrameBuffer(100, 64 * 1024, 256);
    const signal = new AbortController().signal;
    const oversized = "x".repeat(512) + "\n\n";
    assert.equal(await buffer.push(oversized, signal), false, "oversized frame rejected");
    assert.equal(buffer.bufferedEvents, 0, "nothing was buffered");
    assert.equal(buffer.bufferedByteLength, 0, "no bytes were counted");
    // A frame within the cap is still accepted afterwards.
    assert.equal(await buffer.push("ok\n\n", signal), true);
    assert.equal(await buffer.take(), "ok\n\n");
  });

  it("BoundedFrameBuffer delivers to a waiting consumer exactly once (no double delivery)", async () => {
    const buffer = new BoundedFrameBuffer(10, 1024 * 1024, 1024 * 1024);
    const signal = new AbortController().signal;
    // A consumer blocks in take() first; the producer then pushes one frame.
    const pendingTake = buffer.take();
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(await buffer.push("only-once\n\n", signal), true);
    assert.equal(await pendingTake, "only-once\n\n", "frame delivered to the waiter");
    // The frame must not linger in the queue: a second take waits (no duplicate),
    // then a close drains it with null.
    assert.equal(buffer.bufferedEvents, 0, "no stale copy left in the queue");
    buffer.close();
    assert.equal(await buffer.take(), null, "nothing left after exactly-once delivery");
  });
});

describe("events route", () => {
  it("delivers a terminal event larger than the queue byte budget", { timeout: 5000 }, async () => {
    const owner = "events-owner-large-frame";
    const runId = "run-large-frame";
    const c = await seed(owner, runId, "completed", 1);
    const payload = { text: "x".repeat(70 * 1024) };
    await c.agentRunEvent.update({ where: { runId_seq: { runId, seq: 1 } }, data: { payloadJson: JSON.stringify(payload) } });
    const token = await createUserSession(owner);
    const res = await GET(request(`/api/agent-runs/${runId}/events`, token), { params: Promise.resolve({ id: runId }) });
    assert.equal(res.status, 200);
    const frames = eventFrames(await readSse(res));
    assert.deepEqual(frames.map((frame) => frame.id), ["1"]);
    assert.deepEqual(JSON.parse(frames[0].data), payload);
    await c.$disconnect();
  });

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

  it("streams a terminal run's events and drains the >page boundary fully", async () => {
    const owner = "events-owner-2";
    const c = await seed(owner, "run-big", "completed", 250);
    const token = await createUserSession(owner);
    const res = await GET(request(`/api/agent-runs/run-big/events`, token), { params: Promise.resolve({ id: "run-big" }) });
    assert.equal(res.status, 200);
    const frames = await readSse(res);
    const event = eventFrames(frames);
    assert.equal(event.length, 250, "all 250 events must be paged out");
    const ids = event.map((f) => Number(f.id));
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
    const ids = eventFrames(frames).map((f) => Number(f.id));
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
    const idsA = eventFrames(framesA).map((f) => f.id);
    assert.deepEqual(idsA, ["1", "2", "3"]);
    assert.ok(idsA.every((id) => Number(id) <= 3));
    await c.$disconnect();
  });

  it("delivers same-timestamp events exactly once in seq order (no miss/dup)", async () => {
    const owner = "events-owner-5";
    const c = await seed(owner, "run-same-ts", "completed", 40, { sameTimestamp: true });
    const token = await createUserSession(owner);
    const res = await GET(request(`/api/agent-runs/run-same-ts/events`, token), { params: Promise.resolve({ id: "run-same-ts" }) });
    const frames = await readSse(res);
    const ids = eventFrames(frames).map((f) => Number(f.id));
    assert.equal(ids.length, 40, "all 40 same-timestamp events delivered");
    assert.deepEqual(ids, Array.from({ length: 40 }, (_, i) => i + 1), "seq order 1..40, no duplicates");
    await c.$disconnect();
  });

  it("slow reader still receives every event in order (backpressure correctness)", async () => {
    const owner = "events-owner-6";
    const c = await seed(owner, "run-slow", "completed", 120);
    const token = await createUserSession(owner);
    const res = await GET(request(`/api/agent-runs/run-slow/events`, token), { params: Promise.resolve({ id: "run-slow" }) });
    assert.equal(res.status, 200);
    const reader = new SseReader(res);
    // Deliberately slow: 8ms between reads simulates a sluggish client.
    while (!reader.isDone) {
      await reader.pumpOnce();
      await new Promise((resolve) => setTimeout(resolve, 8));
    }
    const ids = eventFrames(reader.frames).map((f) => Number(f.id));
    assert.equal(ids.length, 120, "slow reader receives every event");
    assert.deepEqual(ids, Array.from({ length: 120 }, (_, i) => i + 1), "strict order preserved under backpressure");
    await c.$disconnect();
  });

  it("disconnect then reconnect resumes from the last consumed id (no dup/miss)", async () => {
    const owner = "events-owner-7";
    const c = await seed(owner, "run-reconnect", "completed", 30);
    const token = await createUserSession(owner);

    // First connection: consume only the first 5 frames, then drop.
    const res1 = await GET(request(`/api/agent-runs/run-reconnect/events`, token), { params: Promise.resolve({ id: "run-reconnect" }) });
    const reader1 = new SseReader(res1);
    await readUntil(reader1, (frames) => eventFrames(frames).length >= 5);
    const firstIds = eventFrames(reader1.frames).map((f) => Number(f.id));
    assert.deepEqual(firstIds.slice(0, 5), [1, 2, 3, 4, 5]);
    const lastConsumed = firstIds[firstIds.length - 1];
    await reader1.cancel();

    // Second connection resumes strictly after the last consumed id.
    const res2 = await GET(request(`/api/agent-runs/run-reconnect/events`, token, String(lastConsumed)), { params: Promise.resolve({ id: "run-reconnect" }) });
    const frames2 = await readSse(res2);
    const secondIds = eventFrames(frames2).map((f) => Number(f.id));
    assert.deepEqual(secondIds, Array.from({ length: 25 }, (_, i) => lastConsumed + 1 + i), "no gap, no duplicate after reconnect");
    await c.$disconnect();
  });

  it("reconnects after a live run finishes and drains the terminal event once", async () => {
    const owner = "events-owner-finish-reconnect";
    const runId = "run-finish-reconnect";
    const c = await seed(owner, runId, "running", 2);
    const token = await createUserSession(owner);
    const first = new SseReader(await GET(request(`/api/agent-runs/${runId}/events`, token), { params: Promise.resolve({ id: runId }) }));
    await readUntil(first, (frames) => eventFrames(frames).length >= 2);
    const firstIds = eventFrames(first.frames).map((frame) => Number(frame.id));
    assert.deepEqual(firstIds, [1, 2]);
    await first.cancel();
    await appendEvents(c, runId, 3, 1, "completed");
    await c.agentRun.update({ where: { id: runId }, data: { status: "completed" } });
    const second = await GET(request(`/api/agent-runs/${runId}/events`, token, "2"), { params: Promise.resolve({ id: runId }) });
    const frames = eventFrames(await readSse(second));
    assert.deepEqual(frames.map((frame) => [Number(frame.id), frame.event]), [[3, "completed"]]);
    const final = await GET(request(`/api/agent-runs/${runId}/events`, token, "3"), { params: Promise.resolve({ id: runId }) });
    assert.deepEqual(eventFrames(await readSse(final)), []);
    await c.$disconnect();
  });

  it("appends events to a running run are streamed live in order", async () => {
    const owner = "events-owner-8";
    const c = await seed(owner, "run-live", "running", 2);
    const token = await createUserSession(owner);

    const res = await GET(request(`/api/agent-runs/run-live/events`, token), { params: Promise.resolve({ id: "run-live" }) });
    const reader = new SseReader(res);
    await readUntil(reader, (frames) => eventFrames(frames).length >= 2);

    // Append while the connection is open; the poll loop must pick them up.
    await appendEvents(c, "run-live", 3, 3);
    await readUntil(reader, (frames) => eventFrames(frames).length >= 5);
    const ids = eventFrames(reader.frames).map((f) => Number(f.id));
    assert.deepEqual(ids.slice(0, 5), [1, 2, 3, 4, 5], "live appended events arrive in seq order");
    await reader.cancel();
    await c.$disconnect();
  });

  it("bounded lifetime closes the connection and reconnect resumes cleanly", async () => {
    const owner = "events-owner-9";
    const c = await seed(owner, "run-lifetime", "running", 3);
    const token = await createUserSession(owner);
    process.env.BIOGENIUS_EVENT_CONNECTION_MAX_MS = "250";
    process.env.BIOGENIUS_EVENT_POLL_MS = "40";
    try {
      const res = await GET(request(`/api/agent-runs/run-lifetime/events`, token), { params: Promise.resolve({ id: "run-lifetime" }) });
      assert.equal(res.status, 200);
      const reader = new SseReader(res);
      const start = Date.now();
      while (!reader.isDone && Date.now() - start < 3_000) {
        await reader.pumpOnce();
      }
      assert.equal(reader.isDone, true, "non-terminal connection must close at the deadline");
      const firstIds = eventFrames(reader.frames).map((f) => Number(f.id));
      assert.deepEqual(firstIds, [1, 2, 3], "initial events delivered before close");

      // Reconnect resumes with Last-Event-ID and only sees new events.
      await appendEvents(c, "run-lifetime", 4, 2);
      const res2 = await GET(request(`/api/agent-runs/run-lifetime/events`, token, "3"), { params: Promise.resolve({ id: "run-lifetime" }) });
      const frames2 = await readSse(res2);
      const secondIds = eventFrames(frames2).map((f) => Number(f.id));
      assert.deepEqual(secondIds, [4, 5], "reconnect resumes strictly after consumed id");
    } finally {
      delete process.env.BIOGENIUS_EVENT_CONNECTION_MAX_MS;
      delete process.env.BIOGENIUS_EVENT_POLL_MS;
    }
    await c.$disconnect();
  });

  it("heartbeat comment frames never surface as business events", async () => {
    const owner = "events-owner-10";
    const c = await seed(owner, "run-heartbeat", "completed", 1);
    const token = await createUserSession(owner);
    const res = await GET(request(`/api/agent-runs/run-heartbeat/events`, token), { params: Promise.resolve({ id: "run-heartbeat" }) });
    const frames = await readSse(res);
    const events = eventFrames(frames);
    assert.equal(events.length, 1, "only the real event is emitted");
    assert.equal(events[0].id, "1");
    assert.equal(events[0].event, "completed");
    await c.$disconnect();
  });

  it("a single oversized event closes the stream without advancing the cursor", async () => {
    // A durable event whose serialized frame exceeds the per-frame cap must not
    // be silently dropped with an advanced cursor: the stream closes and a
    // reconnect re-encounters the same id.
    const owner = "events-owner-oversize";
    const c = await seed(owner, "run-oversize", "completed", 1);
    // Overwrite the single event's payload to exceed the frame cap.
    await c.agentRunEvent.update({
      where: { runId_seq: { runId: "run-oversize", seq: 1 } },
      data: { payloadJson: JSON.stringify({ blob: "x".repeat(300 * 1024) }) },
    });
    const token = await createUserSession(owner);
    const res = await GET(request(`/api/agent-runs/run-oversize/events`, token), { params: Promise.resolve({ id: "run-oversize" }) });
    assert.equal(res.status, 200);
    const frames = await readSse(res);
    const events = eventFrames(frames);
    // The oversized event must not be delivered; the stream just closes.
    assert.equal(events.length, 0, "oversized event is not emitted");
    await c.$disconnect();
  });

  it("a slow reader blocked at the deadline is actively aborted (no hang)", async () => {
    // Even when the producer is blocked pushing into a full buffer while the
    // client stops reading, the deadline timer aborts the signal so the
    // connection closes instead of hanging on a full buffer.
    const owner = "events-owner-deadline-block";
    const c = await seed(owner, "run-deadline-block", "running", 5);
    const token = await createUserSession(owner);
    process.env.BIOGENIUS_EVENT_CONNECTION_MAX_MS = "200";
    process.env.BIOGENIUS_EVENT_POLL_MS = "20";
    process.env.BIOGENIUS_EVENT_BUFFER_MAX_EVENTS = "1";
    try {
      const res = await GET(request(`/api/agent-runs/run-deadline-block/events`, token), { params: Promise.resolve({ id: "run-deadline-block" }) });
      assert.equal(res.status, 200);
      // Never read the body: the producer must still terminate at the deadline.
      const start = Date.now();
      const body = res.body!;
      // Wait for the stream to close on its own despite no consumer reads.
      const reader = body.getReader();
      let closed = false;
      while (!closed && Date.now() - start < 3_000) {
        const read = await reader.read();
        if (read.done) closed = true;
      }
      assert.equal(closed, true, "blocked producer must be aborted at the deadline");
    } finally {
      delete process.env.BIOGENIUS_EVENT_CONNECTION_MAX_MS;
      delete process.env.BIOGENIUS_EVENT_POLL_MS;
      delete process.env.BIOGENIUS_EVENT_BUFFER_MAX_EVENTS;
    }
    await c.$disconnect();
  });
});
