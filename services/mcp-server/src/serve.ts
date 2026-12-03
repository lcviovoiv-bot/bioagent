/**
 * `node:http` adapter.
 *
 * The handler speaks Fetch (`Request` → `Response`); this module is the only
 * place that knows about sockets. Tests use the handler directly; production and
 * the socket-level smoke test go through here.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

export type FetchHandler = (request: Request) => Promise<Response>;

function proto(req: IncomingMessage): string {
  const forwarded = String(req.headers["x-forwarded-proto"] ?? "").split(",")[0].trim().toLowerCase();
  if (forwarded === "https" || forwarded === "http") return forwarded;
  return "http";
}

function headersOf(req: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) for (const entry of value) headers.append(key, entry);
    else headers.set(key, value);
  }
  return headers;
}

async function bodyOf(req: IncomingMessage): Promise<Buffer | undefined> {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "DELETE" || req.method === "OPTIONS") return undefined;
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const buffer = Buffer.concat(chunks);
  return buffer.length ? buffer : undefined;
}

export function toNodeHandler(handler: FetchHandler) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const host = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? "127.0.0.1");
    const url = `${proto(req)}://${host}${req.url ?? "/"}`;
    let request: Request;
    try {
      const body = await bodyOf(req);
      request = new Request(url, {
        method: req.method ?? "GET",
        headers: headersOf(req),
        ...(body ? { body: new Uint8Array(body) } : {}),
      });
    } catch {
      res.statusCode = 400;
      res.end("bad_request");
      return;
    }

    try {
      const response = await handler(request);
      res.statusCode = response.status;
      response.headers.forEach((value, key) => {
        // `set-cookie` must not be folded into a comma list.
        if (key.toLowerCase() === "set-cookie") res.appendHeader(key, value);
        else res.setHeader(key, value);
      });
      const payload = Buffer.from(await response.arrayBuffer());
      res.end(payload);
    } catch (error) {
      res.statusCode = 500;
      res.setHeader("content-type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ error: "internal_error", detail: (error as Error)?.message ?? "" }));
    }
  };
}

export type RunningServer = { server: Server; port: number; origin: string; close: () => Promise<void> };

/** Listen on an ephemeral port when `port` is 0 — the shape tests want. */
export async function startServer(handler: FetchHandler, options: { port: number; host: string }): Promise<RunningServer> {
  const server = createServer(toNodeHandler(handler));
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, options.host, () => resolve());
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : options.port;
  const host = options.host === "0.0.0.0" ? "127.0.0.1" : options.host;
  return {
    server,
    port,
    origin: `http://${host}:${port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeIdleConnections?.();
      }),
  };
}
