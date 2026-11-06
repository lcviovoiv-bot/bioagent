import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";

export const SETTINGS_NO_STORE = { "Cache-Control": "private, no-store" } as const;
const DEFAULT_BODY_LIMIT = 8 * 1024;

export class SettingsHttpError extends Error {
  constructor(public status: number, public code: string) {
    super(code);
    this.name = "SettingsHttpError";
  }
}

export function settingsJson(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: SETTINGS_NO_STORE });
}

export function settingsError(error: unknown): NextResponse {
  if (error instanceof SettingsHttpError) {
    return settingsJson({ error: error.code }, error.status);
  }
  return settingsJson({ error: "settings_unavailable" }, 503);
}

/** Authenticate the settings caller and mark auth failures as private/no-store. */
export async function requireSettingsUser(req: Request): Promise<string | NextResponse> {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", SETTINGS_NO_STORE["Cache-Control"]);
  }
  return userId;
}

/**
 * Reject cross-site browser writes while allowing same-origin requests and
 * non-browser clients that do not send an Origin header.
 */
export function assertSameOrigin(req: Request): void {
  const origin = req.headers.get("origin");
  if (!origin) return;
  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    throw new SettingsHttpError(403, "cross_origin_forbidden");
  }
  const host = (
    req.headers.get("x-forwarded-host") ||
    req.headers.get("host") ||
    new URL(req.url).host ||
    ""
  )
    .split(",")[0]
    .trim()
    .toLowerCase();
  if (!host) return;
  if (originHost !== host) throw new SettingsHttpError(403, "cross_origin_forbidden");
}

/** Read a bounded JSON object. Content-Length is advisory; the actual bytes win. */
export async function readJsonObject(req: Request, limit = DEFAULT_BODY_LIMIT): Promise<Record<string, unknown>> {
  const contentType = (req.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") throw new SettingsHttpError(415, "unsupported_media_type");
  const declared = Number(req.headers.get("content-length") || "");
  if (Number.isFinite(declared) && declared > limit) throw new SettingsHttpError(413, "body_too_large");
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.byteLength > limit) throw new SettingsHttpError(413, "body_too_large");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new SettingsHttpError(400, "invalid_json");
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new SettingsHttpError(400, "invalid_json");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new SettingsHttpError(400, "invalid_json");
  return value as Record<string, unknown>;
}
