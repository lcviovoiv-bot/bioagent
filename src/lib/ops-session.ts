"use client";

import type { OpsPermissionKey, PublicAdmin } from "@/lib/ops-permissions";

export const KX_OPS_TOKEN_KEY = "kx_ops_token";
export const KX_ADMIN_ID_KEY = "kx_adminId";
export const KX_OPS_ADMIN_CACHE_KEY = "kx_ops_admin";

export type OpsSessionAdmin = Pick<
  PublicAdmin,
  "id" | "username" | "role" | "permissions" | "active"
>;

export function getStoredOpsAdminId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return localStorage.getItem(KX_ADMIN_ID_KEY);
  } catch {
    return null;
  }
}

export function getStoredOpsToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return localStorage.getItem(KX_OPS_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function getCachedOpsAdmin(): OpsSessionAdmin | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(KX_OPS_ADMIN_CACHE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as OpsSessionAdmin;
  } catch {
    return null;
  }
}

export function setOpsSession(adminId: string, token: string, admin?: OpsSessionAdmin) {
  localStorage.setItem(KX_ADMIN_ID_KEY, adminId);
  localStorage.setItem(KX_OPS_TOKEN_KEY, token);
  if (admin) {
    localStorage.setItem(KX_OPS_ADMIN_CACHE_KEY, JSON.stringify(admin));
  }
}

export function clearOpsSession() {
  localStorage.removeItem(KX_ADMIN_ID_KEY);
  localStorage.removeItem(KX_OPS_TOKEN_KEY);
  localStorage.removeItem(KX_OPS_ADMIN_CACHE_KEY);
}

export function opsAuthHeaders(extra?: HeadersInit): HeadersInit {
  const adminId = getStoredOpsAdminId();
  const token = getStoredOpsToken();
  const headers = new Headers(extra);
  if (adminId) {
    headers.set("X-Admin-Id", adminId);
    if (token) headers.set("X-Ops-Token", token);
  }
  return headers;
}

export async function opsFetch(input: string, init?: RequestInit) {
  const headers = new Headers(init?.headers);
  if (init?.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return fetch(input, { ...init, headers: opsAuthHeaders(headers) });
}

export function adminCanAccess(
  admin: OpsSessionAdmin | null | undefined,
  section: OpsPermissionKey | string,
): boolean {
  if (!admin || !admin.active) return false;
  if (admin.role === "super") return true;
  if (section === "admins") return false;
  return admin.permissions.includes(section as OpsPermissionKey);
}
