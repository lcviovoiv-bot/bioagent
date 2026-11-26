/**
 * 搜索结果片段的唯一口径 —— 会话搜索与文件搜索共用，避免两款搜索的
 * 「命中点前后各 40 字符」规则慢慢漂移。
 *
 * 口径：
 *  - 先把空白压平成单个空格并 trim，片段永远是一行；
 *  - 在压平后的文本里找命中点（大小写不敏感），前后各取 40 个字符；
 *  - 两端超界时补 `…`，不超界不加（不做「总是省略」的无意义截断）。
 */

export const SNIPPET_RADIUS = 40;

export function flattenSnippet(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** `needle` 必须已经是小写 —— 调用方负责一次 `toLowerCase()`，避免逐条重复。 */
export function excerpt(text: string, needle: string): string {
  const flat = flattenSnippet(text);
  const at = flat.toLowerCase().indexOf(needle);
  if (at < 0) {
    const head = flat.slice(0, SNIPPET_RADIUS * 2);
    return flat.length > head.length ? `${head}…` : head;
  }
  const start = Math.max(0, at - SNIPPET_RADIUS);
  const end = Math.min(flat.length, at + needle.length + SNIPPET_RADIUS);
  return `${start > 0 ? "…" : ""}${flat.slice(start, end)}${end < flat.length ? "…" : ""}`;
}
