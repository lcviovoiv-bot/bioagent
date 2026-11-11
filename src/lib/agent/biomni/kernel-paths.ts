/**
 * User-facing redaction of kernel-internal paths.
 *
 * The upstream A1 kernel executes in its own work dir (`/var/lib/biomni-kernel`)
 * and the model quotes those paths in its answer ("图片已保存至 /var/lib/...png").
 * Researchers must see the result file, never the server's filesystem layout, so
 * every path is rewritten to the artifact name before it is persisted or shown.
 *
 * Pure string helpers: safe to import from both the server engine and client
 * components (no node builtins).
 */

const KERNEL_PATH_RE = /\/var\/lib\/biomni-kernel(?:\/[^\s"'`<>()\[\]{}，。；、]*)?/g;
const LAKE_DIR_RE = /\b(?:biomni_data\/)?data_lake\/([^\s"'`<>()\[\]{}，。；、]+)/g;

function baseName(path: string): string {
  const clean = path.replace(/[.,;:]+$/, "");
  const parts = clean.split("/").filter(Boolean);
  return parts.length ? parts[parts.length - 1] : "";
}

/** Rewrite one kernel/workdir path occurrence into 「结果文件」 wording. */
export function redactKernelPaths(text: string): string {
  if (!text) return text;
  return text
    .replace(KERNEL_PATH_RE, (match) => {
      const name = baseName(match);
      return name ? `结果文件「${name}」` : "结果文件";
    })
    .replace(LAKE_DIR_RE, (match, name: string) => {
      const base = baseName(String(name));
      return base ? `结果文件「${base}」` : match;
    })
    // A bare mention of the sandbox root is still an internal detail.
    .replace(/\bbiomni-kernel\b/g, "执行环境");
}

/** True when the text still carries a kernel-internal absolute path. */
export function hasKernelPath(text: string): boolean {
  if (!text) return false;
  KERNEL_PATH_RE.lastIndex = 0;
  return KERNEL_PATH_RE.test(text);
}
