import { createHash, randomBytes, scryptSync, timingSafeEqual } from "crypto";
import { prisma } from "@/lib/db";

export const SESSION_USER_HEADER = "x-user-id";
export const SESSION_TOKEN_HEADER = "x-auth-token";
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
  if (!token) return true;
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

export async function resolveUserId(
  req: Request,
  opts?: { fallbackDemo?: boolean },
): Promise<string | null> {
  const url = new URL(req.url);
  const fromHeader = headerValue(req, SESSION_USER_HEADER);
  const fromQuery = url.searchParams.get("userId")?.trim() || "";
  const candidate = fromHeader || fromQuery;
  if (candidate) {
    const token =
      headerValue(req, SESSION_TOKEN_HEADER) ||
      headerValue(req, "authorization").replace(/^Bearer\s+/i, "") ||
      url.searchParams.get("token")?.trim() ||
      "";
    if (token && !tokenMatches(candidate, token)) {
      return opts?.fallbackDemo ? DEMO_USER_ID : null;
    }
    const exists = await prisma.user.findUnique({ where: { id: candidate }, select: { id: true } });
    if (exists) return exists.id;
    return opts?.fallbackDemo ? DEMO_USER_ID : null;
  }
  return opts?.fallbackDemo === false ? null : DEMO_USER_ID;
}

const PHONE_RE = /^1\d{10}$/;
export function normalizePhone(phone: string) {
  return phone.replace(/\s|-/g, "").trim();
}
export function isValidPhone(phone: string) {
  return PHONE_RE.test(normalizePhone(phone));
}
