/**
 * HTTP plumbing shared by the `/api/mcp/*` handlers.
 *
 * Handlers return plain `Response` objects (not `NextResponse`) so the whole
 * surface can be driven from a unit test with a `Request` and no Next runtime
 * beyond the route module itself. `NextResponse` is a `Response`, so Next accepts
 * these unchanged.
 */
import type { McpService } from "./service";
import { McpApiError } from "./service";

export const MCP_NO_STORE: Record<string, string> = { "Cache-Control": "private, no-store" };

const BODY_LIMIT = 64 * 1024;

export function mcpJson(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...MCP_NO_STORE, ...headers },
  });
}

export function mcpError(error: unknown): Response {
  if (error instanceof McpApiError) {
    return mcpJson({ error: error.code, ...(error.detail ? { detail: error.detail } : {}) }, error.status);
  }
  return mcpJson({ error: "mcp_unavailable" }, 503);
}

/** An empty body is valid for `POST …/connection` on a PAT that is already stored. */
export async function readMcpJson(req: Request): Promise<Record<string, unknown>> {
  const declared = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > BODY_LIMIT) throw new McpApiError(413, "body_too_large");
  const raw = (await req.text()).trim();
  if (!raw) return {};
  if (raw.length > BODY_LIMIT) throw new McpApiError(413, "body_too_large");
  const contentType = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (contentType && contentType !== "application/json") throw new McpApiError(415, "unsupported_media_type");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    throw new McpApiError(400, "invalid_json");
  }
  if (Array.isArray(parsed)) return { tools: parsed };
  if (!parsed || typeof parsed !== "object") throw new McpApiError(400, "invalid_json");
  return parsed as Record<string, unknown>;
}

/** Same-origin origin used to build the OAuth redirect URI. */
export function originOf(req: Request): string {
  const configured = (process.env.NEXT_PUBLIC_SITE_URL ?? "").trim();
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      /* fall through to request headers */
    }
  }
  const forwardedHost = (req.headers.get("x-forwarded-host") ?? "").split(",")[0].trim().toLowerCase();
  const host = forwardedHost || (req.headers.get("host") ?? "").split(",")[0].trim().toLowerCase();
  const proto = (req.headers.get("x-forwarded-proto") ?? "").split(",")[0].trim().toLowerCase();
  if (host) {
    let fallbackProto = "http";
    try {
      fallbackProto = new URL(req.url).protocol.replace(":", "") || "http";
    } catch {
      /* keep http */
    }
    const scheme = proto === "https" || proto === "http" ? proto : fallbackProto;
    return `${scheme}://${host}`;
  }
  try {
    return new URL(req.url).origin;
  } catch {
    return "http://localhost";
  }
}

let cached: McpService | null = null;
let injected: McpService | null = null;

/** Test seam: inject a service built on in-memory ports. */
export function setMcpServiceForTest(service: McpService | null): void {
  injected = service;
  cached = null;
}

/** Lazily build (and reuse) the production service. */
export async function mcpService(): Promise<McpService> {
  if (injected) return injected;
  if (!cached) {
    const { createRuntimeMcpService } = await import("./runtime");
    cached = createRuntimeMcpService();
  }
  return cached;
}
