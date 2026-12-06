/**
 * 登录深链的 `next` 参数 —— **全仓唯一一份**白名单与地址构造。
 *
 * 为什么需要它：会话过期时页面只能把用户送回 `/login`。只 replace("/login")
 * 的话，登录页拿到的 `next` 是 null → 一律落 `/new`，用户正在看的
 * `/workbench/t/<id>` 深链在重新登录后丢失。用户的说法是「登录一下任务就不见了」
 * —— 数据一条没丢，是回跳地址丢了。
 *
 * 为什么必须只有一份：`next` 是 URL 参数，等同一个开放重定向入口。登录页
 * （手机号验证码 / 账号密码两个页面）各写一套、每个 401 兜底再各写一套，两个
 * 方向都会出事 —— 一边放松（`//host` 被放行，把用户送到外站）或一边收紧
 * （登录页拦了、别处放行的却没拦）。所以白名单、地址构造、当前页读取都住在这里。
 *
 * 安全边界：
 *   - 只允许**站内绝对路径**，且不做任何规范化/解码 —— `%2F%2Fevil.com` 原文
 *     不以 `/` 开头，必须原地拒绝；任何一次「先 decodeURIComponent 再校验」的
 *     误用都会把开放重定向重新打开。
 *   - `next` 只喂给 `router.replace` / `redirect`，服务端不读、不写 cookie。
 *   - 本文件不加 `"use client"`、不在模块顶层摸 `window`：它同时会被 SSR 与
 *     构建期求值，顶层读 DOM 就是构建失败。
 */

/** next 最大长度：超长 next 是 header / 日志注入面，512 足够放下任何站内深链。 */
const NEXT_MAX_LENGTH = 512;

/** 不构成回跳目标的前缀：协议相对、反斜杠转义、登录页自身、接口、登出。 */
const UNSAFE_PREFIXES = ["//", "/\\", "/login", "/api/", "/logout"];

/**
 * 校验一个 next 候选值；返回 null 表示「不可用」，调用方回落到默认落地页。
 *
 * 与登录页原实现同口径（`startsWith("/")` 且排除 `//` `/\`），额外排除登录页
 * 自身（防 `/login?next=/login?next=...` 死循环）、接口与登出路径（回跳过去只
 * 会落到 JSON 或一个已失效的会话）。
 */
export function safeNextPath(raw?: string | null): string | null {
  if (typeof raw !== "string") return null;
  const candidate = raw.trim();
  if (!candidate) return null;
  if (candidate.length > NEXT_MAX_LENGTH) return null;
  if (!candidate.startsWith("/")) return null;
  if (UNSAFE_PREFIXES.some((prefix) => candidate.startsWith(prefix))) return null;
  // 反斜杠与控制字符都不属于站内路径；留着它们等于把解析差异交给浏览器。
  if (candidate.includes("\\") || /[\u0000-\u001f\u007f]/.test(candidate)) return null;
  return candidate;
}

/** 把 pathname / search / hash 拼成一条站内深链（前导 `?` `#` 归一，不重复拼接）。 */
function joinDeepLink(pathname?: string | null, search?: string | null, hash?: string | null): string {
  const path = (pathname ?? "").trim();
  const query = (search ?? "").trim().replace(/^\?/, "");
  const fragment = (hash ?? "").trim().replace(/^#/, "");
  // 调用方可能已经把 query/hash 拼在 pathname 里（`currentPathNext()` 就是那种形态），
  // 也可能分开传；两种都要收敛成同一条深链，且不许拼出 "??" 或 "##"。
  const withQuery = query && !path.includes("?") ? `${path}?${query}` : path;
  return fragment && !withQuery.includes("#") ? `${withQuery}#${fragment}` : withQuery;
}

/**
 * 构造登录地址：`/login?next=<encoded>`；next 不可用时不带参数。
 *
 * 签名冻结为 `(pathname, search?, hash?)`：401 兜底把「当前页拆成三段」传进来，
 * 由这里统一拼接 + `encodeURIComponent`。分开传而不是让调用方自己拼，是因为
 * `#` 不编码会被浏览器当成登录页自己的锚点 —— 深链的锚点就丢了。
 */
export function loginHref(pathname?: string | null, search?: string | null, hash?: string | null): string {
  const safe = safeNextPath(joinDeepLink(pathname, search, hash));
  return safe ? `/login?next=${encodeURIComponent(safe)}` : "/login";
}

/** 当前页深链（pathname + search + hash）；SSR 或非法值返回 null。 */
export function currentPathNext(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const { pathname, search, hash } = window.location;
    return safeNextPath(joinDeepLink(pathname || "/", search, hash));
  } catch {
    return null;
  }
}

/**
 * 401 分支的唯一出口：`/login?next=<当前页>`。
 *
 * 必须在客户端事件 / effect 内调用（依赖 `window`）。
 */
export function currentLoginHref(): string {
  if (typeof window === "undefined") return "/login";
  try {
    const { pathname, search, hash } = window.location;
    return loginHref(pathname || "/", search, hash);
  } catch {
    return "/login";
  }
}

/**
 * 登录页用法：读地址栏的 `?next=` 并校验。
 *
 * 单独一个函数，是因为「读哪里」与「放行什么」是两件事：`safeNextPath` 只认
 * 传进来的那个值（因此 `safeNextPath(undefined)` 必须拒绝），地址栏读取放在
 * 这里，登录页与账号密码页共用同一份，不再各自抄一遍。
 */
export function nextFromLocation(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return safeNextPath(new URLSearchParams(window.location.search).get("next"));
  } catch {
    return null;
  }
}
