import { NextResponse } from "next/server";
import { CONTROL_SESSION_COOKIE, controlBaseUrl } from "@/lib/control/config";

const MAX_BODY_BYTES = 1_000_000;
const CONTROL_TIMEOUT_MS = 15_000;

export type ControlHttp = {
  kind: "http";
  status: number;
  setCookies: string[];
  text: string;
  json: unknown;
  contentType: string;
};

export type ControlUpstream =
  | { kind: "unreachable" }
  | { kind: "too_large" }
  | { kind: "bad_base" }
  | ControlHttp;

function stripCookieToken(value: string): string {
  return value.replace(/[\r\n;]/g, "").trim();
}

export function readCookie(header: string, name: string): string {
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() !== name) continue;
    const value = part.slice(i + 1).trim();
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return "";
}

/**
 * Same credential order as `requireUserId`: X-Auth-Token, then Bearer, then
 * the zs_session cookie. Go only reads the cookie, so the chosen token is
 * written into the Cookie header forwarded upstream.
 */
export function sessionTokenFromRequest(req: Request): string {
  const header = stripCookieToken(req.headers.get("x-auth-token") || "");
  if (header) return header;
  const auth = req.headers.get("authorization") || "";
  const bearer = auth.match(/^Bearer\s+(\S+)/i);
  if (bearer) return stripCookieToken(bearer[1]);
  return readCookie(req.headers.get("cookie") || "", CONTROL_SESSION_COOKIE);
}

export function cookieHeaderForControl(req: Request): string {
  const incoming = req.headers.get("cookie") || "";
  const token = sessionTokenFromRequest(req);
  if (!token) return incoming;
  const parts = incoming
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part) => {
      const i = part.indexOf("=");
      const key = (i < 0 ? part : part.slice(0, i)).trim();
      return key !== CONTROL_SESSION_COOKIE;
    });
  parts.push(`${CONTROL_SESSION_COOKIE}=${encodeURIComponent(token)}`);
  return parts.join("; ");
}

function readSetCookies(headers: Headers): string[] {
  if (typeof headers.getSetCookie === "function") {
    const list = headers.getSetCookie();
    if (list.length) return list;
  }
  const single = headers.get("set-cookie");
  return single ? [single] : [];
}

function originFromBase(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password || url.search || url.hash) return null;
  if (url.pathname !== "/" && url.pathname !== "") return null;
  return url.origin;
}

export function jsonWithSetCookies(status: number, body: unknown, setCookies: string[]) {
  const res = NextResponse.json(body, { status });
  for (const cookie of setCookies) res.headers.append("Set-Cookie", cookie);
  return res;
}

export function passthrough(up: ControlHttp) {
  const headers = new Headers();
  headers.set("content-type", up.contentType || "application/json; charset=utf-8");
  const res = new NextResponse(up.text, { status: up.status, headers });
  for (const cookie of up.setCookies) res.headers.append("Set-Cookie", cookie);
  return res;
}

export function transportFailure(up: ControlUpstream): NextResponse | null {
  if (up.kind === "unreachable") {
    return NextResponse.json({ error: "control_unreachable" }, { status: 502 });
  }
  if (up.kind === "too_large") {
    return NextResponse.json({ error: "payload_too_large" }, { status: 413 });
  }
  if (up.kind === "bad_base") {
    return NextResponse.json({ error: "control_url_invalid" }, { status: 500 });
  }
  return null;
}

type CallInit = {
  method?: string;
  /** null forces an empty body. Omit to copy the incoming body for write methods. */
  body?: string | null;
  headers?: Record<string, string>;
};

export async function callControl(req: Request, path: string, init?: CallInit): Promise<ControlUpstream> {
  const paymentV2 = new Set([
    "/v2/internal/wallet/payment-recipient",
    "/v2/internal/wallet/payment-credit",
    "/v2/internal/wallet/payment-credit/lookup",
  ]);
  // Reject encoded traversal/separators before URL normalization; validate the
  // final pathname too, so a v1 prefix cannot escape the v2 allowlist.
  if (path.includes("..") || path.includes("\\") || path.includes("?") || path.includes("#") || /%(?:2e|2f|5c|23|3f|25)/i.test(path)) return { kind: "bad_base" };
  try {
    const checked = new URL(path, "http://control.invalid");
    if (checked.origin !== "http://control.invalid" || checked.pathname !== path || checked.search || checked.hash) return { kind: "bad_base" };
  } catch { return { kind: "bad_base" }; }
  if (!path.startsWith("/v1/") && !paymentV2.has(path)) return { kind: "bad_base" };
  const origin = originFromBase(controlBaseUrl());
  if (!origin) return { kind: "bad_base" };

  const method = (init?.method || req.method || "GET").toUpperCase();
  const headers = new Headers();
  headers.set("accept", "application/json");
  if (init?.headers) {
    for (const [key, value] of Object.entries(init.headers)) {
      if (value) headers.set(key, value);
    }
  }
  const cookie = cookieHeaderForControl(req);
  if (cookie) headers.set("cookie", cookie);

  let body: string | undefined;
  if (init && "body" in init) {
    body = init.body ?? undefined;
  } else if (method !== "GET" && method !== "HEAD") {
    const buf = await req.arrayBuffer();
    if (buf.byteLength > MAX_BODY_BYTES) return { kind: "too_large" };
    if (buf.byteLength) body = new TextDecoder().decode(buf);
  }
  if (body !== undefined) {
    headers.set("content-type", req.headers.get("content-type") || "application/json");
  }

  let upstream: Response;
  try {
    upstream = await fetch(`${origin}${path}`, {
      method,
      headers,
      body,
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(CONTROL_TIMEOUT_MS),
    });
  } catch {
    return { kind: "unreachable" };
  }

  const text = await upstream.text();
  let json: unknown;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
  }
  return {
    kind: "http",
    status: upstream.status,
    setCookies: readSetCookies(upstream.headers),
    text,
    json,
    contentType: upstream.headers.get("content-type") || "application/json; charset=utf-8",
  };
}
