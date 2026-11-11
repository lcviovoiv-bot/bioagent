import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "crypto";
import type { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { productionRuntime } from "@/lib/runtime-env";

export { productionRuntime } from "@/lib/runtime-env";

export const SESSION_USER_HEADER = "x-user-id";
export const SESSION_TOKEN_HEADER = "x-auth-token";
export const SESSION_COOKIE = "zs_session";
export const OPS_COOKIE = "zs_ops";
export const OPS_CLI_TOKEN_HEADER = "x-ops-cli-token";
export const DEMO_USER_ID = "user-demo";
export const DEMO_LOGIN_PHONE = "13800138000";
export const DEMO_LOGIN_PASSWORD = "demo1234";
/** Prisma seed and Go demo wallet. 200 积分. */
export const DEMO_SEED_AVAILABLE_FEN = 20000;
export const DEMO_ADMIN_USER = "admin";
export const DEMO_ADMIN_PASSWORD = "admin123";
/** Second historical demo phone. Go demopolicy reserves it too. */
export const LEGACY_DEMO_PHONE = "13800000000";
export const SUPER_ADMIN_ROLE = "super";

/**
 * Production must not honor the seeded demo account or the default ops password.
 * Local dev (NODE_ENV unset or development) and the test runner still can:
 * `npm run db:reset` is the local setup. Any of NODE_ENV, APP_ENV,
 * BIOGENIUS_ENV, or BIOAGENT_ENV set to production closes the gate.
 */
export function demoCredentialsAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return !productionRuntime(env);
}

export function reservedDemoPhone(phone: string): boolean {
  const normalized = normalizePhone(phone);
  return normalized === DEMO_LOGIN_PHONE || normalized === LEGACY_DEMO_PHONE;
}

export function productionReservedPhone(phone: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return !demoCredentialsAllowed(env) && reservedDemoPhone(phone);
}

export function productionDemoUser(user: { id: string; phone: string }): boolean {
  return productionRuntime() && (user.id === DEMO_USER_ID || reservedDemoPhone(user.phone));
}

// A changed password has a new hash. Cache only the expensive comparison, not
// the account state that each authorization query must read again.
const defaultAdminPasswordHashes = new Map<string, boolean>();

function isDefaultAdminPasswordHash(passwordHash: string): boolean {
  const cached = defaultAdminPasswordHashes.get(passwordHash);
  if (cached !== undefined) return cached;
  const matches = verifyPassword(DEMO_ADMIN_PASSWORD, passwordHash);
  if (defaultAdminPasswordHashes.size >= 128) defaultAdminPasswordHashes.clear();
  defaultAdminPasswordHashes.set(passwordHash, matches);
  return matches;
}

/** True when a production ops login must be refused because the password is the seeded default. */
export function productionDefaultAdminPassword(
  password: string,
  passwordHash: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return productionRuntime(env) && (password === DEMO_ADMIN_PASSWORD || isDefaultAdminPasswordHash(passwordHash));
}

const USER_SESSION_TTL_SEC = 60 * 60 * 24 * 7;
const ADMIN_SESSION_TTL_SEC = 60 * 60 * 12;
/** AI-ops CLI sessions: shorter than browser ops. */
export const OPS_CLI_SESSION_TTL_SEC = 60 * 60 * 2;

/** Prefix for HMAC-signed browser sessions backed by durable session records. */
const SIGNED_SESSION_PREFIX = "zs1.";
// Legacy ops rows do not record whether the original password was a default.
const OPS_SESSION_PREFIX = "ops2.";

function sessionSigningSecret(): string {
  const fromEnv = (process.env.SESSION_SECRET || process.env.AUTH_SECRET || "").trim();
  if (fromEnv) return fromEnv;
  // Ephemeral Vercel demo only — durable prod must set SESSION_SECRET.
  if (process.env.VERCEL === "1" || process.env.VERCEL_ENV) {
    return "biogenius-vercel-demo-session-v1";
  }
  return "";
}

function b64url(buf: Buffer | string): string {
  const b = typeof buf === "string" ? Buffer.from(buf, "utf8") : buf;
  return b.toString("base64url");
}

function signSessionToken(userId: string, expiresAtMs: number): string {
  const secret = sessionSigningSecret();
  if (!secret) return "";
  const payload = b64url(JSON.stringify({ sub: userId, exp: expiresAtMs, nonce: randomBytes(24).toString("base64url") }));
  const sig = createHmac("sha256", secret).update(`zs1:${payload}`).digest();
  return `${SIGNED_SESSION_PREFIX}${payload}.${b64url(sig)}`;
}

function verifySignedSessionToken(token: string): { userId: string; exp: number } | null {
  if (!token.startsWith(SIGNED_SESSION_PREFIX)) return null;
  const secret = sessionSigningSecret();
  if (!secret) return null;
  const body = token.slice(SIGNED_SESSION_PREFIX.length);
  const dot = body.lastIndexOf(".");
  if (dot <= 0) return null;
  const payload = body.slice(0, dot);
  const sig = body.slice(dot + 1);
  const expected = b64url(createHmac("sha256", secret).update(`zs1:${payload}`).digest());
  try {
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      sub?: unknown;
      exp?: unknown;
    };
    if (typeof parsed.sub !== "string" || !parsed.sub) return null;
    if (typeof parsed.exp !== "number" || !Number.isFinite(parsed.exp)) return null;
    if (parsed.exp <= Date.now()) return null;
    return { userId: parsed.sub, exp: parsed.exp };
  } catch {
    return null;
  }
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  if (!stored || !password) return false;
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  try {
    const expected = Buffer.from(hash, "hex");
    const actual = scryptSync(password, salt, expected.length);
    if (expected.length !== actual.length) return false;
    return timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function hashOpsSessionToken(token: string): string {
  const hash = hashSessionToken(token);
  return token.startsWith(OPS_SESSION_PREFIX) ? `${OPS_SESSION_PREFIX}${hash}` : hash;
}

function acceptedOpsSession(tokenHash: string, passwordHash: string): boolean {
  return !productionRuntime() || (tokenHash.startsWith(OPS_SESSION_PREFIX) && !isDefaultAdminPasswordHash(passwordHash));
}

function newOpaqueToken(): string {
  return randomBytes(32).toString("hex");
}

export function parseCookies(req: Request): Record<string, string> {
  const raw = req.headers.get("cookie") || "";
  const out: Record<string, string> = {};
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const key = part.slice(0, i).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      out[key] = part.slice(i + 1).trim();
    }
  }
  return out;
}

function headerValue(req: Request, name: string) {
  return req.headers.get(name)?.trim() || "";
}

function cookiePair(name: string, value: string, maxAge: number) {
  const secure = productionRuntime() ? "; Secure" : "";
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

export function attachSessionCookie(res: NextResponse, token: string) {
  res.headers.append("Set-Cookie", cookiePair(SESSION_COOKIE, token, USER_SESSION_TTL_SEC));
  return res;
}

export function attachOpsCookie(res: NextResponse, token: string) {
  res.headers.append("Set-Cookie", cookiePair(OPS_COOKIE, token, ADMIN_SESSION_TTL_SEC));
  return res;
}

export function clearSessionCookies(res: NextResponse) {
  res.headers.append("Set-Cookie", cookiePair(SESSION_COOKIE, "", 0));
  return res;
}

export function clearOpsCookie(res: NextResponse) {
  res.headers.append("Set-Cookie", cookiePair(OPS_COOKIE, "", 0));
  return res;
}

export function unauthorized(message = "unauthenticated") {
  return NextResponse.json({ error: message }, { status: 401 });
}

export function forbidden(message = "forbidden") {
  return NextResponse.json({ error: message }, { status: 403 });
}

export async function createUserSession(userId: string): Promise<string> {
  const expiresAt = new Date(Date.now() + USER_SESSION_TTL_SEC * 1000);
  // Signatures protect token integrity; durable Session rows remain the
  // authority for expiry and revocation across instances.
  const signed = signSessionToken(userId, expiresAt.getTime());
  const token = signed || newOpaqueToken();
  try {
    await prisma.session.create({
      data: { userId, tokenHash: hashSessionToken(token), expiresAt },
    });
  } catch {
    throw new Error("session_create_failed");
  }
  return token;
}

export async function createAdminSession(adminUserId: string): Promise<string> {
  const token = (productionRuntime() ? OPS_SESSION_PREFIX : "") + newOpaqueToken();
  const expiresAt = new Date(Date.now() + ADMIN_SESSION_TTL_SEC * 1000);
  await prisma.adminSession.create({
    data: { adminUserId, tokenHash: hashOpsSessionToken(token), expiresAt },
  });
  return token;
}

export async function createOpsCliSession(adminUserId: string): Promise<{ token: string; expiresAt: Date }> {
  const token = (productionRuntime() ? OPS_SESSION_PREFIX : "") + newOpaqueToken();
  const expiresAt = new Date(Date.now() + OPS_CLI_SESSION_TTL_SEC * 1000);
  await prisma.opsSession.create({
    data: { adminUserId, tokenHash: hashOpsSessionToken(token), expiresAt, label: "ai-ops-cli" },
  });
  return { token, expiresAt };
}

export async function revokeUserSessionToken(token: string | null | undefined) {
  if (!token) return;
  await prisma.session.updateMany({
    where: { tokenHash: hashSessionToken(token), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function revokeAdminSessionToken(token: string | null | undefined) {
  if (!token) return;
  await prisma.adminSession.updateMany({
    where: { tokenHash: hashOpsSessionToken(token), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function revokeOpsCliSessionToken(token: string | null | undefined) {
  if (!token) return;
  await prisma.opsSession.updateMany({
    where: { tokenHash: hashOpsSessionToken(token), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

/** The same credential selection must be used for authentication and logout. */
export function readUserSessionToken(req: Request): string {
  const cookies = parseCookies(req);
  return (
    headerValue(req, SESSION_TOKEN_HEADER) ||
    headerValue(req, "authorization").replace(/^Bearer\s+/i, "") ||
    cookies[SESSION_COOKIE] ||
    ""
  );
}

/**
 * Resolve the caller. Query `?userId=` is ignored. Empty token is never a demo fallback.
 * Demo sessions are available only outside production.
 *
 * All tokens require a durable Session row. Instances must share that
 * authority so logout cannot be bypassed by a valid signature.
 */
export async function resolveUserId(
  req: Request,
  opts?: { fallbackDemo?: boolean },
): Promise<string | null> {
  const token = readUserSessionToken(req);
  const headerUser = headerValue(req, SESSION_USER_HEADER);
  const demoFallback = opts?.fallbackDemo && demoCredentialsAllowed() ? DEMO_USER_ID : null;
  if (!token) {
    return demoFallback;
  }

  const signed = verifySignedSessionToken(token);
  if (signed && headerUser && headerUser !== signed.userId) return null;

  const row = await prisma.session.findUnique({
    where: { tokenHash: hashSessionToken(token) },
    select: { userId: true, expiresAt: true, revokedAt: true, user: { select: { phone: true } } },
  }).catch((error: unknown) => {
    if (signed) return null;
    throw error;
  });
  if (!row || row.revokedAt || row.expiresAt.getTime() <= Date.now()) {
    return signed ? null : demoFallback;
  }
  if (signed && signed.userId !== row.userId) return null;
  if (headerUser && headerUser !== row.userId) return null;
  if (productionDemoUser({ id: row.userId, phone: row.user.phone })) {
    await revokeUserSessionToken(token).catch(() => undefined);
    return null;
  }
  return row.userId;
}

export async function requireUserId(req: Request): Promise<string | null> {
  return resolveUserId(req, { fallbackDemo: false });
}

/**
 * 按 ops 令牌本身解析管理员。
 *
 * 已经被 `next/headers` 交出 cookie 值的调用方用它：不要再把 cookie 拼回请求
 * 头（见 `app/admin/layout.tsx`），那里会把 Next 已解码的非 ASCII 值写进头部，
 * 触发 ByteString TypeError。
 */
export async function resolveAdminToken(
  token: string | null | undefined,
): Promise<{ id: string; username: string; role: string } | null> {
  const value = (token || "").trim();
  if (!value) return null;
  const row = await prisma.adminSession.findUnique({
    where: { tokenHash: hashOpsSessionToken(value) },
    include: { admin: true },
  });
  if (!row || row.revokedAt || row.expiresAt.getTime() <= Date.now()) return null;
  if (!row.admin.active) return null;
  if (!acceptedOpsSession(row.tokenHash, row.admin.passwordHash)) {
    await revokeAdminSessionToken(value).catch(() => undefined);
    return null;
  }
  return { id: row.admin.id, username: row.admin.username, role: row.admin.role };
}

export async function resolveAdmin(req: Request): Promise<{ id: string; username: string; role: string } | null> {
  const cookies = parseCookies(req);
  return resolveAdminToken(cookies[OPS_COOKIE] || headerValue(req, "x-ops-token"));
}

export async function requireAdmin(req: Request): Promise<
  { admin: { id: string; username: string; role: string } } | NextResponse
> {
  const admin = await resolveAdmin(req);
  if (admin) return { admin };
  const cli = await resolveOpsCliAdmin(req);
  if (cli) return { admin: cli };
  const userId = await requireUserId(req);
  if (userId) return forbidden("ops_requires_admin_session");
  return unauthorized();
}

export async function resolveOpsCliAdmin(
  req: Request,
): Promise<{ id: string; username: string; role: string; expiresAt: Date } | null> {
  const token = headerValue(req, OPS_CLI_TOKEN_HEADER);
  if (!token) return null;
  const row = await prisma.opsSession.findUnique({
    where: { tokenHash: hashOpsSessionToken(token) },
    include: { admin: true },
  });
  if (!row || row.revokedAt || row.expiresAt.getTime() <= Date.now()) return null;
  if (!row.admin.active) return null;
  if (!acceptedOpsSession(row.tokenHash, row.admin.passwordHash)) {
    await revokeOpsCliSessionToken(token).catch(() => undefined);
    return null;
  }
  return {
    id: row.admin.id,
    username: row.admin.username,
    role: row.admin.role,
    expiresAt: row.expiresAt,
  };
}

/** The exact browser/CLI session that authorized a super-admin request. */
export type SuperAdminCredential = {
  kind: "cli" | "browser";
  tokenHash: string;
  adminId: string;
};

/**
 * Resolve the selected credential once, preserving CLI-first semantics. Write
 * callers must carry `credential` into their transaction and call
 * `reauthorizeSuperAdmin` there; they must not resolve another cookie later.
 */
export async function requireSuperAdminCredential(req: Request): Promise<
  { admin: { id: string; username: string; role: string; expiresAt?: Date }; credential: SuperAdminCredential } | NextResponse
> {
  const cliToken = headerValue(req, OPS_CLI_TOKEN_HEADER);
  if (cliToken) {
    const cli = await resolveOpsCliAdmin(req);
    if (cli) {
      if (cli.role !== SUPER_ADMIN_ROLE) return forbidden("ops_cli_requires_super");
      return { admin: cli, credential: { kind: "cli", tokenHash: hashOpsSessionToken(cliToken), adminId: cli.id } };
    }
  }
  const browserToken = parseCookies(req)[OPS_COOKIE] || headerValue(req, "x-ops-token");
  if (browserToken) {
    const browser = await resolveAdmin(req);
    if (browser) {
      if (browser.role !== SUPER_ADMIN_ROLE) return forbidden("ops_requires_super");
      return { admin: browser, credential: { kind: "browser", tokenHash: hashOpsSessionToken(browserToken), adminId: browser.id } };
    }
  }
  const userId = await requireUserId(req);
  if (userId) return forbidden("ops_requires_admin_session");
  return unauthorized();
}

/** AI-ops CLI: active OpsSession + role === super only. */
export async function requireSuperAdmin(
  req: Request,
): Promise<{ admin: { id: string; username: string; role: string; expiresAt?: Date } } | NextResponse> {
  const gate = await requireSuperAdminCredential(req);
  if (gate instanceof NextResponse) return gate;
  return { admin: gate.admin };
}

/**
 * Re-check the exact selected session under the caller's write transaction.
 * Returns false for revocation, expiry, deactivation, demotion, or a token that
 * belongs to another administrator. Callers must fail closed on false.
 */
export async function reauthorizeSuperAdmin(
  tx: Pick<Prisma.TransactionClient, "adminSession" | "opsSession">,
  credential: SuperAdminCredential,
): Promise<boolean> {
  const row = credential.kind === "cli"
    ? await tx.opsSession.findUnique({ where: { tokenHash: credential.tokenHash }, include: { admin: true } })
    : await tx.adminSession.findUnique({ where: { tokenHash: credential.tokenHash }, include: { admin: true } });
  if (!row) return false;
  return row.adminUserId === credential.adminId
    && !row.revokedAt
    && row.expiresAt.getTime() > Date.now()
    && row.admin.active
    && row.admin.role === SUPER_ADMIN_ROLE
    && acceptedOpsSession(row.tokenHash, row.admin.passwordHash);
}

/** Prefer CLI token; fall back to browser super for review UI. */
export async function requireOpsCliSuper(
  req: Request,
): Promise<{ admin: { id: string; username: string; role: string; expiresAt: Date } } | NextResponse> {
  const cli = await resolveOpsCliAdmin(req);
  if (!cli) {
    const userId = await requireUserId(req);
    if (userId) return forbidden("ops_requires_admin_session");
    return unauthorized("ops_cli_session_required");
  }
  if (cli.role !== SUPER_ADMIN_ROLE) return forbidden("ops_cli_requires_super");
  return { admin: cli };
}

export function publicUser(user: {
  id: string;
  nickname: string;
  avatar: string;
  orgName: string;
  department: string;
  contactName: string;
  phone: string;
  createdAt: Date;
}) {
  return {
    id: user.id,
    nickname: user.nickname,
    avatar: user.avatar,
    orgName: user.orgName,
    department: user.department,
    contactName: user.contactName,
    phone: user.phone,
    createdAt: user.createdAt,
  };
}

const PHONE_RE = /^1\d{10}$/;
export function normalizePhone(phone: string) {
  return phone.replace(/\s|-/g, "").trim();
}
export function isValidPhone(phone: string) {
  return PHONE_RE.test(normalizePhone(phone));
}
