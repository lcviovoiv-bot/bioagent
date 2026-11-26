/**
 * Swarm 开关偏好的**无依赖**读写。
 *
 * 单独一文件的原因：`gate.ts` 要返回 `NextResponse`，不能进客户端包；而开关组件
 * 只需要「读/写这一个 cookie」。把它放在这里，客户端组件不必为了一个布尔值
 * 牵连 `next/server`。
 *
 * 偏好存 cookie 而不加 `UserPreference` 列：本批 `prisma/**` 是冻结区，加列需要
 * 重跑 `prisma generate`，会破坏共享 `node_modules` 的另外两棵工作树。cookie 与
 * `bioagent.locale` 同写法：每浏览器一份、默认 off。
 */

export const SWARM_PREF_COOKIE = "bioagent.agent_swarm";

/** 只认显式开启；缺失/垃圾值一律关闭（默认 off）。 */
export function parseSwarmEnabled(value: string | null | undefined): boolean {
  if (typeof value !== "string") return false;
  const normalized = value.trim().toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "on";
}

/** 从请求头读偏好；纯同步解析，测试可直接构造 Request。 */
export function readSwarmEnabled(req: Request): boolean {
  const header = req.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== SWARM_PREF_COOKIE) continue;
    try {
      return parseSwarmEnabled(decodeURIComponent(part.slice(eq + 1)));
    } catch {
      return false;
    }
  }
  return false;
}

/** 浏览器端读取；SSR 时返回 false（服务端自己按请求头判断）。 */
export function readSwarmPreference(): boolean {
  if (typeof document === "undefined") return false;
  for (const part of document.cookie.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== SWARM_PREF_COOKIE) continue;
    try {
      return parseSwarmEnabled(decodeURIComponent(part.slice(eq + 1)));
    } catch {
      return false;
    }
  }
  return false;
}

/** 浏览器端写入；一年有效期，与语言偏好同款属性。 */
export function writeSwarmPreference(enabled: boolean): void {
  if (typeof document === "undefined") return;
  document.cookie = `${SWARM_PREF_COOKIE}=${enabled ? "1" : "0"}; path=/; max-age=31536000; samesite=lax`;
}
