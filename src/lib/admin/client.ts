"use client";

/**
 * 后台页面统一的取数入口。
 *
 * 登录态由 `/admin/layout.tsx` 在服务端校验；页面只在会话仍有效时才会渲染。
 * 如果会话在使用中被撤销（另一处退出、token 过期），任何一次 401/403 都会
 * 通知外壳刷新服务端布局，直接回到登录页，而不是每个页面各自维护一套
 * `authed` 状态和“请前往 /ops 登录”的提示。
 */
export const ADMIN_SESSION_EXPIRED_EVENT = "admin-session-expired";

export async function adminFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const response = await fetch(input, {
    ...init,
    cache: "no-store",
    headers: { Accept: "application/json", ...(init?.headers ?? {}) },
  });
  if (response.status === 401 || response.status === 403) {
    window.dispatchEvent(new Event(ADMIN_SESSION_EXPIRED_EVENT));
  }
  return response;
}

export async function readJson<T>(response: Response): Promise<T> {
  return (await response.json().catch(() => ({}))) as T;
}
