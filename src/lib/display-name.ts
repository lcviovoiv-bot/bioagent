/**
 * Display-name cleanup for greetings and avatars.
 *
 * Stored nicknames arrive with stray control characters, collapsed runs of
 * spaces and, for CJK names, spaces between single characters ("测 试" ->
 * "测试"), which produced greetings like "你好，测 试". Latin names keep spaces.
 */
const CJK = "\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff";
const CJK_SPACE_RE = new RegExp(`(?<=[${CJK}])\\s+(?=[${CJK}])`, "g");
/** ASCII/CJK sentence punctuation and whitespace that never belongs at an edge. */
const EDGE_PUNCT_RE = /^[,，。；、\s]+|[,，。；、\s]+$/g;

export function cleanDisplayName(raw?: string | null): string {
  const base = (raw || "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!base) return "";
  const tight = base.replace(CJK_SPACE_RE, "").replace(EDGE_PUNCT_RE, "");
  return tight.slice(0, 24);
}
