/**
 * 请求体/查询串里的显式写入目标。两种命名都收：`projectId`（浏览器）
 * 与 `project_id`（CLI / 第三方脚本）。
 *
 * 返回：
 *   string   —— 显式目标，交给 ensureProject / requireWritableProject 判定；
 *   null     —— 未提供，调用方沿用旧行为（默认项目）；
 *   "invalid"—— 类型或长度不合法，调用方应回 400，不能当成「未提供」。
 */
export function readRequestProjectId(...values: unknown[]): string | null | "invalid" {
  let seen: string | null = null;
  for (const value of values) {
    if (value === undefined || value === null || value === "") continue;
    if (typeof value !== "string" || value.length > 64) return "invalid";
    if (seen !== null && seen !== value) return "invalid";
    seen = value;
  }
  return seen;
}
