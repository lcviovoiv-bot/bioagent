/**
 * 上游对「运行态产物」的过滤规则 —— 照抄，不自作主张。
 *
 * 上游文件列表的过滤函数（`DEEP-DIVE-20261124-auth-session.md` §2 逐字引用）：
 *   `if (!n || !l || n.endsWith(".ipynb") && n.startsWith("execution_trace")) return []`
 * 也就是说 `execution_trace*.ipynb` 会出现在 results 接口的原始数组里，但**不进取数
 * 列表**：它是沙箱里的运行态笔记本，不是用户产物，也没有导出入口。
 *
 * 我方同一口径：列表接口把这类文件名滤掉，字节仍可下载（用户明说要看时不拦），
 * 删除/搬移也不受影响 —— 只影响「文件列表里看不看得见」。只看基名，因为 relPath
 * 里带 userId/projectId/out/<conversationId>/ 前缀。
 */
export function isHiddenRunArtifact(nameOrPath: unknown): boolean {
  const raw = typeof nameOrPath === "string" ? nameOrPath : "";
  if (!raw) return false;
  const base = raw.replace(/\\/g, "/").split("/").pop() ?? "";
  return base.endsWith(".ipynb") && base.startsWith("execution_trace");
}
