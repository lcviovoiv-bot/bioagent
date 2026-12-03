/**
 * 项目产物路径的解析（结果集合用）。
 *
 * 单独成文件而不是写在 route.ts 里：App Router 的 `route.ts` 只允许导出 HTTP
 * 方法与该段的段配置，多导出一个工具函数会被构建期校验挡下来。
 */
export const OUT_SEGMENT = "/out/";

/** 从 `out/<conversationId>/…` 或 `…/out/<conversationId>/…` 反解会话 id；解不出就是项目级产物。 */
export function conversationIdFromPath(relPath: string): string | null {
  const match = /(?:^|\/)out\/([A-Za-z0-9_-]{1,64})\//.exec(relPath);
  return match ? match[1] : null;
}

/** 这条产物是否属于某个会话（供结果集合按会话收窄时复用）。 */
export function isConversationArtifact(relPath: string, conversationId: string): boolean {
  return relPath.includes(`${OUT_SEGMENT}${conversationId}/`);
}
