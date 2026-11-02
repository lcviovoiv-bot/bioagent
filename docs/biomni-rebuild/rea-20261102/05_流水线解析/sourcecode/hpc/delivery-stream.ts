import type { ChildProcess } from "node:child_process";
import { PassThrough, Readable } from "node:stream";

/** A delivery is complete only after its archive process exits successfully. */
export function deliveryProcessStream(child: ChildProcess, signal?: AbortSignal): ReadableStream<Uint8Array> {
  if (!child.stdout || !child.stderr) throw new Error("delivery_archive_pipes_missing");
  const output = new PassThrough();
  const web = Readable.toWeb(output) as ReadableStream<Uint8Array>;
  let closed = false;
  const fail = () => output.destroy(new Error("delivery_archive_failed"));
  const abort = () => output.destroy(new Error("delivery_archive_aborted"));

  output.once("close", () => {
    signal?.removeEventListener("abort", abort);
    if (!closed) child.kill();
  });
  child.once("error", fail);
  child.stdout.once("error", fail);
  child.stderr.once("error", fail);
  // Never let an unread diagnostics pipe block the archive process.
  child.stderr.resume();
  // stdout EOF alone does not certify success: tar may exit nonzero afterward.
  child.stdout.pipe(output, { end: false });
  child.once("close", (code) => {
    closed = true;
    if (code === 0) output.end();
    else fail();
  });
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  return web;
}
