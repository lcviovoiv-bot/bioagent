import { NextResponse } from "next/server";
import {
  adaptControlUser,
  asBillEnvelope,
  asJobEnvelope,
  asJobsEnvelope,
  asWalletEnvelope,
  jobCreateFromPlanConfirm,
  tokenFromSetCookie,
} from "@/lib/control/adapt";
import { callControl, jsonWithSetCookies, passthrough, transportFailure, type ControlUpstream } from "@/lib/control/proxy";

function upstreamError(up: ControlUpstream): NextResponse | null {
  const transport = transportFailure(up);
  if (transport) return transport;
  if (up.kind === "http" && (up.status < 200 || up.status >= 300)) return passthrough(up);
  return null;
}

function httpOk(up: ControlUpstream): Extract<ControlUpstream, { kind: "http" }> | NextResponse {
  const err = upstreamError(up);
  if (err) return err;
  return up as Extract<ControlUpstream, { kind: "http" }>;
}

export function safeJobId(id: string): string | null {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) return null;
  return id;
}

export async function proxyAuthLogin(req: Request) {
  const up = await callControl(req, "/v1/auth/login", { method: "POST" });
  const http = httpOk(up);
  if (http instanceof NextResponse) return http;
  if (!http.json || typeof http.json !== "object") return passthrough(http);
  const body = http.json as Record<string, unknown>;
  const token = tokenFromSetCookie(http.setCookies) || (typeof body.token === "string" ? body.token : "");
  return jsonWithSetCookies(
    http.status,
    { ...body, user: adaptControlUser(body.user), token },
    http.setCookies,
  );
}

export async function proxyAuthLogout(req: Request) {
  const up = await callControl(req, "/v1/auth/logout", { method: "POST" });
  const transport = transportFailure(up);
  if (transport) return transport;
  return passthrough(up as Extract<ControlUpstream, { kind: "http" }>);
}

export async function proxyAuthMe(req: Request) {
  const up = await callControl(req, "/v1/me", { method: "GET" });
  const http = httpOk(up);
  if (http instanceof NextResponse) return http;
  if (!http.json || typeof http.json !== "object") return passthrough(http);
  const body = http.json as Record<string, unknown>;
  return jsonWithSetCookies(
    http.status,
    { ...body, user: adaptControlUser(body.user) },
    http.setCookies,
  );
}

export async function proxyWalletGet(req: Request) {
  const up = await callControl(req, "/v1/wallet", { method: "GET" });
  const http = httpOk(up);
  if (http instanceof NextResponse) return http;
  return jsonWithSetCookies(http.status, asWalletEnvelope(http.json), http.setCookies);
}

export async function proxyWalletRecharge(req: Request) {
  const up = await callControl(req, "/v1/wallet/recharge", { method: "POST" });
  const http = httpOk(up);
  if (http instanceof NextResponse) return http;
  return jsonWithSetCookies(http.status, asWalletEnvelope(http.json), http.setCookies);
}

async function proxyWalletBill(req: Request, path: "/v1/wallet/freeze" | "/v1/wallet/settle" | "/v1/wallet/forfeit") {
  const up = await callControl(req, path, { method: "POST" });
  const http = httpOk(up);
  if (http instanceof NextResponse) return http;
  return jsonWithSetCookies(http.status, asBillEnvelope(http.json), http.setCookies);
}

export function proxyWalletFreeze(req: Request) {
  return proxyWalletBill(req, "/v1/wallet/freeze");
}

export function proxyWalletSettle(req: Request) {
  return proxyWalletBill(req, "/v1/wallet/settle");
}

export function proxyWalletForfeit(req: Request) {
  return proxyWalletBill(req, "/v1/wallet/forfeit");
}

/**
 * Flag-on plan confirm. Go has no plan table; confirm's billing effect is
 * freeze-then-submit, which is `POST /v1/jobs`. Flag off never calls this.
 */
export async function proxyPlanConfirm(req: Request, id: string) {
  const safe = safeJobId(id);
  if (!safe) return NextResponse.json({ error: "invalid id" }, { status: 400 });
  const text = await req.text();
  if (text.length > 1_000_000) return NextResponse.json({ error: "payload_too_large" }, { status: 413 });
  let raw: unknown = {};
  if (text.trim()) {
    try {
      raw = JSON.parse(text);
    } catch {
      return NextResponse.json({ error: "invalid body" }, { status: 400 });
    }
  }
  const up = await callControl(req, "/v1/jobs", {
    method: "POST",
    body: JSON.stringify(jobCreateFromPlanConfirm(safe, raw)),
  });
  const http = httpOk(up);
  if (http instanceof NextResponse) return http;
  return jsonWithSetCookies(http.status, asJobEnvelope(http.json), http.setCookies);
}

export async function proxyJobsList(req: Request) {
  const up = await callControl(req, "/v1/jobs", { method: "GET" });
  const http = httpOk(up);
  if (http instanceof NextResponse) return http;
  return jsonWithSetCookies(http.status, asJobsEnvelope(http.json), http.setCookies);
}

export async function proxyJobsCreate(req: Request) {
  const up = await callControl(req, "/v1/jobs", { method: "POST" });
  const http = httpOk(up);
  if (http instanceof NextResponse) return http;
  return jsonWithSetCookies(http.status, asJobEnvelope(http.json), http.setCookies);
}

async function proxyJobPost(req: Request, id: string, action: "sync" | "cancel") {
  const safe = safeJobId(id);
  if (!safe) return NextResponse.json({ error: "invalid id" }, { status: 400 });
  const up = await callControl(req, `/v1/jobs/${safe}/${action}`, { method: "POST", body: null });
  const http = httpOk(up);
  if (http instanceof NextResponse) return http;
  return jsonWithSetCookies(http.status, asJobEnvelope(http.json), http.setCookies);
}

export async function proxyJobGet(req: Request, id: string) {
  const safe = safeJobId(id);
  if (!safe) return NextResponse.json({ error: "invalid id" }, { status: 400 });
  const up = await callControl(req, `/v1/jobs/${safe}`, { method: "GET" });
  const http = httpOk(up);
  if (http instanceof NextResponse) return http;
  return jsonWithSetCookies(http.status, asJobEnvelope(http.json), http.setCookies);
}

export function proxyJobSync(req: Request, id: string) {
  return proxyJobPost(req, id, "sync");
}

export function proxyJobCancel(req: Request, id: string) {
  return proxyJobPost(req, id, "cancel");
}
