/**
 * 结果区下载的共用工具。
 *
 * 原先 `saveBlob` / `filenameFromDisposition` / `traceFilename` 都埋在
 * `TaskDock.tsx` 里，只有 TaskDock 自己用。把「下载全部」菜单抽成
 * `DownloadAllMenu.tsx` 之后两边都要用，留在 TaskDock 会形成
 * TaskDock ↔ DownloadAllMenu 的循环 import，所以挪到这里。
 */

/** 触发一次浏览器下载；结果区「全部打包」与目录下载共用。 */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Pick the download name out of `Content-Disposition`, RFC 5987 first. */
export function filenameFromDisposition(disposition: string | null): string | null {
  if (!disposition) return null;
  const starred = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  if (starred) {
    try {
      return decodeURIComponent(starred[1]);
    } catch {
      /* fall through to the ASCII form */
    }
  }
  const plain = /filename="([^"]+)"/i.exec(disposition);
  return plain ? plain[1] : null;
}

/** 执行轨迹的落盘名：服务端给了就用它，否则按会话 id 拼。 */
export function traceFilename(disposition: string | null, conversationId: string): string {
  return filenameFromDisposition(disposition) ?? `execution_trace_${conversationId}.ipynb`;
}
