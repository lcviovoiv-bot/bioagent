/**
 * Test-only fake Biomni A1 worker.
 *
 * Mirrors the worker's two endpoints exactly as `createA1WorkerExecutor` calls
 * them:
 *   POST   /v1/chat/a1/exec            -> { status, text } | { code }
 *   DELETE /v1/chat/a1/session/:id     -> anything
 *
 * It is a real `node:http` server on 127.0.0.1, so the production executor's
 * fetch path (headers, body, timeout/abort, redirect, status mapping) is
 * exercised end to end without a Python worker or any provider.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export type FakeWorkerRequest = {
  method: string;
  path: string;
  authorization: string;
  contentType: string;
  body: string;
  json: Record<string, unknown> | null;
};

export type FakeWorkerReply = {
  status?: number;
  headers?: Record<string, string>;
  body?: string;
  /** Wait this long before writing the reply (timeout/abort tests). */
  delayMs?: number;
  /** Never answer; only the client's timeout/abort can end the request. */
  hang?: boolean;
};

export type FakeWorker = {
  baseUrl: string;
  requests: FakeWorkerRequest[];
  close(): Promise<void>;
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

export async function startFakeWorker(
  handler: (request: FakeWorkerRequest) => FakeWorkerReply | Promise<FakeWorkerReply> = () => ({
    status: 200,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ status: "completed", text: "42\n" }),
  }),
): Promise<FakeWorker> {
  const requests: FakeWorkerRequest[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      const body = await readBody(req);
      let json: Record<string, unknown> | null = null;
      try { json = body ? JSON.parse(body) as Record<string, unknown> : null; } catch { json = null; }
      const request: FakeWorkerRequest = {
        method: req.method ?? "",
        path: req.url ?? "",
        authorization: String(req.headers.authorization ?? ""),
        contentType: String(req.headers["content-type"] ?? ""),
        body,
        json,
      };
      requests.push(request);
      let reply: FakeWorkerReply;
      try {
        reply = await handler(request);
      } catch {
        reply = { status: 500, body: JSON.stringify({ code: "fixture_handler_failed" }) };
      }
      if (reply.hang) return; // left open on purpose.
      if (reply.delayMs) await sleep(reply.delayMs);
      // A client that already timed out or aborted closes the socket; writing
      // then throws ERR_STREAM_WRITE_AFTER_END / ECONNRESET on some platforms.
      if (res.destroyed || res.writableEnded) return;
      res.writeHead(reply.status ?? 200, {
        "content-type": "application/json",
        ...reply.headers,
      });
      res.end(reply.body ?? "");
    })().catch(() => {
      if (!res.destroyed && !res.writableEnded) res.destroy();
    });
  });
  server.keepAliveTimeout = 1000;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    baseUrl,
    requests,
    async close() {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
