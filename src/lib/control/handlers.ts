import { NextResponse } from "next/server";
import { controlServiceToken } from "@/lib/control/config";
import {
  adaptControlUser,
  asConfirmEnvelope,
  asJobEnvelope,
  asJobsEnvelope,
  asWalletEnvelope,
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

async function proxyAuthSession(
  req: Request,
  path: "/v1/auth/login" | "/v1/auth/register",
  bodyJson?: string,
) {
  // `"body" in init` makes callControl skip reading the incoming request, so an
  // absent bodyJson must leave the key out rather than send `body: undefined`
  // (that forwarded an empty POST to biogeniusd on /api/auth/login).
  const headers: Record<string, string> = {};
  if (path === "/v1/auth/register") {
    const token = controlServiceToken();
    if (!token) return NextResponse.json({ error: "control_service_unconfigured" }, { status: 503 });
    headers["X-Biogenius-Service-Token"] = token;
  }
  const up = await callControl(req, path, bodyJson === undefined ? { method: "POST", headers } : { method: "POST", headers, body: bodyJson });
  const http = httpOk(up);
  if (http instanceof NextResponse) return http;
  if (!http.json || typeof http.json !== "object") return passthrough(http);
  // Named distinctly from the sibling helper below: two `const body` in one
  // module made Turbopack fail the build ("the name `body` is defined multiple
  // times") even though the scopes are separate.
  const sessionBody = http.json as Record<string, unknown>;
  const token =
    tokenFromSetCookie(http.setCookies) ||
    (typeof sessionBody.token === "string" ? sessionBody.token : "");
  return jsonWithSetCookies(
    http.status,
    { ...sessionBody, user: adaptControlUser(sessionBody.user), token },
    http.setCookies,
  );
}

export function proxyAuthLogin(req: Request, body?: string) {
  return proxyAuthSession(req, "/v1/auth/login", body);
}

export function proxyAuthRegister(req: Request, body?: string) {
  return proxyAuthSession(req, "/v1/auth/register", body);
}

export async function proxyAuthPasswordReset(req: Request, body?: string) {
  const token = controlServiceToken();
  if (!token) return NextResponse.json({ error: "control_service_unconfigured" }, { status: 503 });
  const headers = { "X-Biogenius-Service-Token": token };
  return callControl(req, "/v1/auth/password-reset", body === undefined ? { method: "POST", headers } : { method: "POST", headers, body }).then((up) => {
    const http = httpOk(up);
    if (http instanceof NextResponse) return http;
    return jsonWithSetCookies(http.status, http.json ?? {}, http.setCookies);
  });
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
  const meBody = http.json as Record<string, unknown>;
  return jsonWithSetCookies(
    http.status,
    { ...meBody, user: adaptControlUser(meBody.user) },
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

/**
 * Direct Go plan confirm. Next HTTP 批准 must not call this: ConfirmPlan inserts
 * adapter=confirm with an empty external id and does not run Next HPC adapters.
 * `body` is the JSON already prepared.
 */
export async function proxyPlanConfirm(req: Request, id: string, body: string) {
  const safe = safeJobId(id);
  if (!safe) return NextResponse.json({ error: "invalid id" }, { status: 400 });
  const up = await callControl(req, `/v1/plans/${safe}/confirm`, { method: "POST", body });
  const http = httpOk(up);
  if (http instanceof NextResponse) return http;
  return jsonWithSetCookies(http.status, asConfirmEnvelope(http.json), http.setCookies);
}
