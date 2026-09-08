"use client";

export const KX_USER_ID_KEY = "kx_userId";
export const KX_TOKEN_KEY = "kx_token";

export type SessionUser = {
  id: string;
  nickname: string;
  orgName: string;
  department?: string;
  phone?: string;
};

export function getStoredUserId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return localStorage.getItem(KX_USER_ID_KEY);
  } catch {
    return null;
  }
}

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return localStorage.getItem(KX_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setSession(userId: string, token: string) {
  localStorage.setItem(KX_USER_ID_KEY, userId);
  localStorage.setItem(KX_TOKEN_KEY, token);
}

export function clearSession() {
  localStorage.removeItem(KX_USER_ID_KEY);
  localStorage.removeItem(KX_TOKEN_KEY);
}

/** Headers for authenticated API calls when a local session exists. */
export function authHeaders(extra?: HeadersInit): HeadersInit {
  const userId = getStoredUserId();
  const token = getStoredToken();
  const headers = new Headers(extra);
  if (userId) {
    headers.set("X-User-Id", userId);
    if (token) headers.set("X-Auth-Token", token);
  }
  return headers;
}

export async function apiFetch(input: string, init?: RequestInit) {
  const headers = new Headers(init?.headers);
  if (init?.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const withAuth = authHeaders(headers);
  return fetch(input, { ...init, headers: withAuth });
}
