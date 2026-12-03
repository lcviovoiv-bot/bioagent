import { readLocal, removeLocal, writeLocal } from "./safe-storage";

export const USER_KEY = "zs_userId";
export const TOKEN_KEY = "zs_token";

/**
 * 鉴权头。
 *
 * 读的是本地存储，而**存储被禁用时连访问都会抛**（见 `safe-storage.ts`）。这里原先直接
 * 直接读 localStorage，于是「禁了存储的用户」一进工作台就在 `SessionShareDialog` 的
 * 挂载里炸掉整页 —— nightly 上那条「禁存储时对话页不该崩」的失败就是这么来的。
 * 现在读失败等价于「没登录」，请求照发，服务端决定 401。
 */
export function authHeaders(): HeadersInit {
  if (typeof window === "undefined") return {};
  const userId = readLocal(USER_KEY) ?? "";
  const token = readLocal(TOKEN_KEY) ?? "";
  const h: Record<string, string> = {};
  if (userId) h["X-User-Id"] = userId;
  if (token) {
    h["X-Auth-Token"] = token;
    // Some proxies strip custom headers; Bearer is a second path the server
    // already accepts via resolveUserId.
    h.Authorization = `Bearer ${token}`;
  }
  return h;
}

export function saveSession(userId: string, token: string) {
  writeLocal(USER_KEY, userId);
  writeLocal(TOKEN_KEY, token);
}

export function clearSession() {
  removeLocal(USER_KEY);
  removeLocal(TOKEN_KEY);
}

export function fileAuthQuery() {
  if (typeof window === "undefined") return "";
  const userId = readLocal(USER_KEY) ?? "";
  const token = readLocal(TOKEN_KEY) ?? "";
  const p = new URLSearchParams();
  if (userId) p.set("userId", userId);
  if (token) p.set("token", token);
  return p.toString();
}
