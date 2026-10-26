import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { deliveryProcessStream } from "../src/lib/hpc/delivery-stream";

function processWith(script: string) {
  return spawn(process.execPath, ["-e", script], { stdio: ["ignore", "pipe", "pipe"] });
}

test("delivery preserves bytes and ends after successful process exit", { timeout: 5000 }, async () => {
  const child = processWith("process.stdout.write(Buffer.from([0,1,128,255]));");
  const body = await new Response(deliveryProcessStream(child)).arrayBuffer();
  assert.deepEqual(Buffer.from(body), Buffer.from([0, 1, 128, 255]));
  assert.equal(child.exitCode, 0);
});

test("empty and partial output from failed archives reject the download", { timeout: 5000 }, async () => {
  for (const script of [
    "process.exitCode=1;",
    "process.stdout.write('partial');process.exitCode=1;",
    "process.stdout.end('partial');setTimeout(()=>{process.exitCode=1;},40);",
  ]) {
    const child = processWith(script);
    await assert.rejects(new Response(deliveryProcessStream(child)).arrayBuffer(), /delivery_archive_failed/);
  }
});

test("diagnostic output cannot fill the stderr pipe and stall delivery", { timeout: 5000 }, async () => {
  const child = processWith("process.stderr.write('x'.repeat(2*1024*1024),()=>process.stdout.write('archive')); ");
  assert.equal(await new Response(deliveryProcessStream(child)).text(), "archive");
});

test("missing archive executable errors the stream without an unhandled process error", { timeout: 5000 }, async () => {
  const child = spawn("synthetic-missing-archive-executable", [], { stdio: ["ignore", "pipe", "pipe"] });
  await assert.rejects(new Response(deliveryProcessStream(child)).arrayBuffer(), /delivery_archive_failed/);
});

test("request abort and response cancellation terminate the archive process", { timeout: 5000 }, async () => {
  const child = processWith("setInterval(()=>{},1000);");
  const controller = new AbortController();
  const closed = once(child, "close");
  const body = new Response(deliveryProcessStream(child, controller.signal)).arrayBuffer();
  controller.abort(new Error("private reason"));
  await assert.rejects(body, /delivery_archive_aborted/);
  await closed;
  assert.equal(child.killed, true);

  const cancelled = processWith("setInterval(()=>{},1000);");
  const cancelledClosed = once(cancelled, "close");
  await deliveryProcessStream(cancelled).cancel();
  await cancelledClosed;
  assert.equal(cancelled.killed, true);
});

test("an already aborted request closes its newly spawned archive", { timeout: 5000 }, async () => {
  const child = processWith("setInterval(()=>{},1000);");
  const closed = once(child, "close");
  await assert.rejects(new Response(deliveryProcessStream(child, AbortSignal.abort())).arrayBuffer(), /delivery_archive_aborted/);
  await closed;
});
