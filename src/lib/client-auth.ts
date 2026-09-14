export const USER_KEY = "zs_userId";
export const TOKEN_KEY = "zs_token";

export function authHeaders(): HeadersInit {
  if (typeof window === "undefined") return {};
  const userId = localStorage.getItem(USER_KEY) || "";
  const token = localStorage.getItem(TOKEN_KEY) || "";
  const h: Record<string, string> = {};
  if (userId) h["X-User-Id"] = userId;
  if (token) h["X-Auth-Token"] = token;
  return h;
}

export function saveSession(userId: string, token: string) {
  localStorage.setItem(USER_KEY, userId);
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearSession() {
  localStorage.removeItem(USER_KEY);
  localStorage.removeItem(TOKEN_KEY);
}

export function fileAuthQuery() {
  if (typeof window === "undefined") return "";
  const userId = localStorage.getItem(USER_KEY) || "";
  const token = localStorage.getItem(TOKEN_KEY) || "";
  const p = new URLSearchParams();
  if (userId) p.set("userId", userId);
  if (token) p.set("token", token);
  return p.toString();
}
