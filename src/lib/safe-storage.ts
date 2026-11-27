/**
 * 安全的本地存储读写。
 *
 * 浏览器在禁用存储时（隐私模式、第三方 cookie 被拦、企业策略、部分 WebView），
 * `window.localStorage` 这个**属性访问本身**就抛 `SecurityError` —— 不是 `getItem`
 * 返回 null。所以任何裸的 `localStorage.getItem(...)` 都能在渲染期把整页炸掉。
 *
 * 这不是理论问题：`tests/clarification-message-order.test.tsx` 的
 * 「blocked local storage does not crash the conversation on mount」在 nightly 上
 * 一直是红的，栈顶就是从 `authHeaders()` 抛出去、一路打进 `SessionShareDialog` 的挂载。
 *
 * 约定：
 * - 读失败当「没有这个键」（返回 null），**不要**把它和空字符串混起来 ——
 *   调用点里有 `!== null` 这种「曾经写过」判定，返回 "" 会把语义改掉；
 * - 写/删失败静默：登录态没存下最多下次重登，不该阻止页面渲染；
 * - 需要诊断用 `lastStorageError()`，不要在调用点各自 try/catch。
 */

let lastError: unknown = null;

/** 最近一次被吞掉的存储错误；诊断用，不影响控制流。 */
export function lastStorageError(): unknown {
  return lastError;
}

function storage(): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage;
  } catch (error) {
    lastError = error;
    return null;
  }
}

/** 读一个键；不存在、无 window、或存储被禁用都返回 null。 */
export function readLocal(key: string): string | null {
  try {
    return storage()?.getItem(key) ?? null;
  } catch (error) {
    lastError = error;
    return null;
  }
}

/** 写一个键；失败静默（配额外加 try 也没用，这里已经吞了）。 */
export function writeLocal(key: string, value: string): void {
  try {
    storage()?.setItem(key, value);
  } catch (error) {
    lastError = error;
  }
}

/** 删一个键；失败静默。 */
export function removeLocal(key: string): void {
  try {
    storage()?.removeItem(key);
  } catch (error) {
    lastError = error;
  }
}
