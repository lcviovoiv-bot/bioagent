import assert from "node:assert/strict";
import { test } from "node:test";
import { acquireUploadBody, readBoundedRequest, uploadReadTimeoutMs, withUploadPartBody } from "../src/lib/uploads/bounded-request";
import { enforceUploadCap, saveDirectUpload, uploadMaxBytes } from "../src/lib/uploads/session";

function streamRequest(chunks: Uint8Array[], headers?: HeadersInit): Request {
  return new Request("http://localhost/upload", {
    method: "POST", headers,
    body: new ReadableStream({ start(controller) { for (const chunk of chunks) controller.enqueue(chunk); controller.close(); } }),
    duplex: "half",
  } as RequestInit);
}

test("cap configuration is strict and never silently relaxed", () => {
  const previous = process.env.BIOGENIUS_MAX_UPLOAD_BYTES;
  try {
    delete process.env.BIOGENIUS_MAX_UPLOAD_BYTES;
    assert.equal(uploadMaxBytes(), 50 * 1024 * 1024);
    process.env.BIOGENIUS_MAX_UPLOAD_BYTES = "4";
    enforceUploadCap(4); assert.throws(() => enforceUploadCap(5), { status: 413 });
    for (const value of ["", "0", "-1", "1.0", "52428801", "9007199254740992"]) {
      process.env.BIOGENIUS_MAX_UPLOAD_BYTES = value;
      assert.throws(() => uploadMaxBytes(), { status: 500 });
    }
  } finally {
    if (previous === undefined) delete process.env.BIOGENIUS_MAX_UPLOAD_BYTES;
    else process.env.BIOGENIUS_MAX_UPLOAD_BYTES = previous;
  }
});

test("actual stream is bounded with absent or false content length", async () => {
  const chunks = [new Uint8Array([1, 2]), new Uint8Array([3, 4, 5])];
  assert.deepEqual(await readBoundedRequest(streamRequest(chunks), 5), Buffer.from([1, 2, 3, 4, 5]));
  for (const headers of [undefined, { "content-length": "1" }]) {
    await assert.rejects(readBoundedRequest(streamRequest(chunks, headers), 4), { status: 413 });
  }
});

test("timeout cancels a stalled stream", async () => {
  let cancelled = false;
  const req = new Request("http://localhost/upload", {
    method: "POST", body: new ReadableStream({ cancel() { cancelled = true; } }), duplex: "half",
  } as RequestInit);
  await assert.rejects(readBoundedRequest(req, 5, 10), { status: 408 });
  assert.equal(cancelled, true);
});

test("direct upload slots are bounded and released idempotently", () => {
  const a = acquireUploadBody(), b = acquireUploadBody();
  try { assert.throws(() => acquireUploadBody(), { status: 503 }); }
  finally { a(); a(); b(); }
  const c = acquireUploadBody(); c();
});


test("invalid part metadata is rejected before consuming the body", async () => {
  const session = { userId: "owner", sizeBytes: 4n, method: "chunked", status: "pending", partCount: 1, partSize: 4 } as import("@prisma/client").UploadSession;
  const cases = [
    { session: { ...session, method: "direct" }, part: 0 },
    { session, part: 1 },
    { session: { ...session, status: "completed" }, part: 0 },
  ];
  for (const item of cases) {
    const req = streamRequest([new Uint8Array([1])]);
    await assert.rejects(withUploadPartBody(req, item.session, "owner", item.part, async () => { throw new Error("unexpected"); }));
    assert.equal(req.bodyUsed, false);
  }
  const req = streamRequest([new Uint8Array([1])]);
  await assert.rejects(withUploadPartBody(req, session, "owner", 0, async () => { throw new Error("consumer failed"); }), /consumer failed/);
  const a = acquireUploadBody(), b = acquireUploadBody();
  try { assert.throws(() => acquireUploadBody(), { status: 503 }); } finally { a(); b(); }
});


test("upload read timeout configuration is bounded and fails closed", () => {
  const previous = process.env.BIOGENIUS_UPLOAD_READ_TIMEOUT_MS;
  try {
    delete process.env.BIOGENIUS_UPLOAD_READ_TIMEOUT_MS;
    assert.equal(uploadReadTimeoutMs(), 120_000);
    for (const value of ["1000", "300000"]) {
      process.env.BIOGENIUS_UPLOAD_READ_TIMEOUT_MS = value;
      assert.equal(uploadReadTimeoutMs(), Number(value));
    }
    for (const value of ["", "999", "300001", "1.0", "-1", "9007199254740992"]) {
      process.env.BIOGENIUS_UPLOAD_READ_TIMEOUT_MS = value;
      assert.throws(() => uploadReadTimeoutMs(), { status: 500 });
    }
  } finally {
    if (previous === undefined) delete process.env.BIOGENIUS_UPLOAD_READ_TIMEOUT_MS;
    else process.env.BIOGENIUS_UPLOAD_READ_TIMEOUT_MS = previous;
  }
});


test("direct upload rejects an empty file with a client error before storage", async () => {
  const file = new File([], "empty.txt", { type: "text/plain" });
  await assert.rejects(saveDirectUpload({ userId: "unused", file }), { name: "UploadError", status: 400 });
});
