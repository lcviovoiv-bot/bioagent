import { createHash, randomBytes, scryptSync, timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export const SESSION_USER_HEADER = "x-user-id";
export const SESSION_TOKEN_HEADER = "x-auth-token";
export const SESSION_COOKIE_USER = "zs_user";
export const SESSION_COOKIE_TOKEN = "zs_token";
export const DEMO_USER_ID = "user-demo";
export const DEMO_LOGIN_PHONE = "13800138000";
export const DEMO_LOGIN_PASSWORD = "demo1234";
export const DEMO_ADMIN_USER = "admin";
export const DEMO_ADMIN_PASSWORD = "admin123";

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

export function issueToken(userId: string): string {
  return createHash("sha256").update(`zs:${userId}`).digest("hex").slice(0, 32);
}

export function tokenMatches(userId: string, token: string | null | undefined): boolean {
  if (!userId || !token) return false;
  return token === issueToken(userId);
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

function headerValue(req: Request, name: string) {
  return req.headers.get(name)?.trim() || "";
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

function cookiePair(name: string, value: string, maxAge: number) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

export function attachSessionCookies(res: NextResponse, userId: string, token: string) {
  res.headers.append("Set-Cookie", cookiePair(SESSION_COOKIE_USER, userId, 60 * 60 * 24 * 30));
  res.headers.append("Set-Cookie", cookiePair(SESSION_COOKIE_TOKEN, token, 60 * 60 * 24 * 30));
  return res;
}

export function clearSessionCookies(res: NextResponse) {
  res.headers.append("Set-Cookie", cookiePair(SESSION_COOKIE_USER, "", 0));
  res.headers.append("Set-Cookie", cookiePair(SESSION_COOKIE_TOKEN, "", 0));
  return res;
}

export function unauthorized(message = "unauthenticated") {
  return NextResponse.json({ error: message }, { status: 401 });
}

export async function resolveUserId(
  req: Request,
  opts?: { fallbackDemo?: boolean },
): Promise<string | null> {
  const cookies = parseCookies(req);
  const fromHeader = headerValue(req, SESSION_USER_HEADER);
  const fromCookie = cookies[SESSION_COOKIE_USER] || "";
  const candidate = fromHeader || fromCookie;
  const token =
    headerValue(req, SESSION_TOKEN_HEADER) ||
    headerValue(req, "authorization").replace(/^Bearer\s+/i, "") ||
    cookies[SESSION_COOKIE_TOKEN] ||
    "";

  if (!candidate || !tokenMatches(candidate, token)) {
    return opts?.fallbackDemo ? DEMO_USER_ID : null;
  }
  const exists = await prisma.user.findUnique({ where: { id: candidate }, select: { id: true } });
  if (exists) return exists.id;
  return opts?.fallbackDemo ? DEMO_USER_ID : null;
}

export async function requireUserId(req: Request): Promise<string | null> {
  return resolveUserId(req, { fallbackDemo: false });
}

export async function isOpsAdmin(req: Request): Promise<boolean> {
  const username = headerValue(req, "x-admin-user");
  const password = headerValue(req, "x-admin-password");
  if (!username || !password) return false;
  const row = await prisma.adminUser.findUnique({ where: { username } });
  return Boolean(row?.active && verifyPassword(password, row.passwordHash));
}

const PHONE_RE = /^1\d{10}$/;
export function normalizePhone(phone: string) {
  return phone.replace(/\s|-/g, "").trim();
}
export function isValidPhone(phone: string) {
  return PHONE_RE.test(normalizePhone(phone));
}
