import { createHash } from "crypto";
import { NextResponse } from "next/server";
import { hashPassword, verifyPassword } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  OPS_PERMISSION_KEYS,
  type AdminRole,
  type OpsPermissionKey,
  type PublicAdmin,
  parsePermissionsJson,
} from "@/lib/ops-permissions";

export {
  OPS_PERMISSION_KEYS,
  OPS_PERMISSION_LABELS,
  SUB_ADMIN_PERMISSION_KEYS,
  parsePermissionsJson,
  serializePermissions,
} from "@/lib/ops-permissions";
export type { AdminRole, OpsPermissionKey, PublicAdmin } from "@/lib/ops-permissions";

export const OPS_ADMIN_ID_HEADER = "x-admin-id";
export const OPS_TOKEN_HEADER = "x-ops-token";

/** Demo seed credentials (documented in README). Rotate in production. */
export const DEMO_OPS_USERNAME = "admin";
export const DEMO_OPS_PASSWORD = "admin123";

export { hashPassword, verifyPassword };

export function issueOpsToken(adminId: string): string {
  return createHash("sha256").update(`kx-ops:${adminId}`).digest("hex").slice(0, 32);
}

export function opsTokenMatches(adminId: string, token: string | null | undefined): boolean {
  if (!token) return false;
  return token === issueOpsToken(adminId);
}

export function publicAdmin(row: {
  id: string;
  username: string;
  role: string;
  permissionsJson: string;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}): PublicAdmin {
  const role: AdminRole = row.role === "super" ? "super" : "sub";
  const permissions =
    role === "super" ? ([...OPS_PERMISSION_KEYS] as OpsPermissionKey[]) : parsePermissionsJson(row.permissionsJson);
  return {
    id: row.id,
    username: row.username,
    role,
    permissions,
    active: row.active,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function headerValue(req: Request, name: string) {
  return req.headers.get(name)?.trim() || "";
}

export function adminHasPermission(
  admin: { role: string; permissionsJson: string },
  permission: OpsPermissionKey,
): boolean {
  if (admin.role === "super") return true;
  if (permission === "admins") return false;
  return parsePermissionsJson(admin.permissionsJson).includes(permission);
}

export type ResolvedOpsAdmin = {
  id: string;
  username: string;
  role: AdminRole;
  permissionsJson: string;
  active: boolean;
  permissions: OpsPermissionKey[];
};

/**
 * Resolve ops admin from X-Admin-Id + X-Ops-Token (or Authorization Bearer).
 * Returns null when missing/invalid/inactive.
 */
export async function resolveOpsAdmin(req: Request): Promise<ResolvedOpsAdmin | null> {
  const adminId = headerValue(req, OPS_ADMIN_ID_HEADER);
  if (!adminId) return null;

  const token =
    headerValue(req, OPS_TOKEN_HEADER) ||
    headerValue(req, "authorization").replace(/^Bearer\s+/i, "");
  if (!opsTokenMatches(adminId, token)) return null;

  const row = await prisma.adminUser.findUnique({ where: { id: adminId } });
  if (!row || !row.active) return null;

  const role: AdminRole = row.role === "super" ? "super" : "sub";
  return {
    id: row.id,
    username: row.username,
    role,
    permissionsJson: row.permissionsJson,
    active: row.active,
    permissions:
      role === "super"
        ? ([...OPS_PERMISSION_KEYS] as OpsPermissionKey[])
        : parsePermissionsJson(row.permissionsJson),
  };
}

export async function requireOpsAdmin(
  req: Request,
  opts?: { permission?: OpsPermissionKey },
): Promise<{ admin: ResolvedOpsAdmin } | { error: NextResponse }> {
  const admin = await resolveOpsAdmin(req);
  if (!admin) {
    return {
      error: NextResponse.json({ error: "未登录或会话无效，请重新登录履约台" }, { status: 401 }),
    };
  }
  if (opts?.permission && !adminHasPermission(admin, opts.permission)) {
    return {
      error: NextResponse.json({ error: "无权限" }, { status: 403 }),
    };
  }
  return { admin };
}

/** Require auth for mutating ops routes; optionally check a section permission. */
export async function requireOpsWrite(
  req: Request,
  permission?: OpsPermissionKey,
): Promise<{ admin: ResolvedOpsAdmin } | { error: NextResponse }> {
  return requireOpsAdmin(req, permission ? { permission } : undefined);
}
