/**
 * 右侧「结果」区的两种数据源。
 *
 * Biomni 语义下，一次运行的产物属于该次 run（`/results/{run_id}`），不属于
 * 用户数据区。云盘文件与 run 产物在 UI 上是同一个列表，所以这里把两者归一到
 * 同一个行结构：云盘行走 relPath 的 `/api/files/...` 地址（见 apiFilesHref），
 * run 产物走 `/api/agent-runs/{runId}/artifacts/{artifactId}`（由 `href` 固定下来）。
 */

/**
 * ProjectFile 的规范下载/预览地址。
 *
 * ProjectFile.relPath 在库里已经以 `<userId>/<projectId>/...` 开头（上传是
 * `.../in/...`，作业产物是 `.../<jobId>/out/...`，内核结果是
 * `.../out/<conversationId>/...`）。`/api/files/[...path]` 直接按注册的 relPath
 * 查库，并要求 `path[0] === userId`，所以这里绝不能再拼一个 userId —— 那会变成
 * `/api/files/<userId>/<userId>/...`，查不到行，预览 img onerror、下载 404。
 * 对仍传项目相对路径的调用方保留补 userId 的兼容。
 */
export function apiFilesHref(userId: string, relPath: string): string | undefined {
  const clean = (relPath || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!clean) return undefined;
  const uid = (userId || "").trim();
  const withUser = !uid || clean === uid || clean.startsWith(uid + "/") ? clean : uid + "/" + clean;
  return "/api/files/" + withUser.split("/").filter(Boolean).map(encodeURIComponent).join("/");
}

export type ResultFile = {
  id: string;
  name: string;
  /**
   * 展示路径：结果面板剥掉了 <user>/<project> 与 out/<conv> 前缀，只用于渲染与分组。
   * 它不等于存储路径，不能直接拿去请求 /api/files/archive。
   */
  relPath: string;
  time: string;
  size?: number;
  /** 运行产物用 run 级下载地址；云盘文件留空。 */
  href?: string;
  /**
   * store 里的真实存储路径 <user>/<project>/out/<conv>/<name>，用于 /api/files/archive。
   * 服务端按 ProjectFile.relPath 精确匹配，所以打包必须用它而不是展示用的 relPath。
   */
  archivePath?: string;
};

/**
 * 打包 / 复制清单时提交的路径：优先真实存储路径 archivePath；
 * 没有 archivePath 的历史数据回落到 relPath / name，保持原有行为。
 */
export function archivePathOf(
  file: Pick<ResultFile, "archivePath" | "relPath" | "name">,
): string {
  return file.archivePath || file.relPath || file.name;
}

export type RunArtifactRow = { id?: unknown; name?: unknown };

/**
 * 把 `/api/agent-runs/[id]` 返回的 artifacts 映射成结果区一行。
 * 只接受同时有 id 与 name 的行——下载接口按 artifact id 取字节，
 * 没有 id 的条目点开必然 404，宁可不显示。
 */
export function runArtifactsToResultFiles(runId: string, artifacts: unknown): ResultFile[] {
  if (!Array.isArray(artifacts) || !runId) return [];
  const files: ResultFile[] = [];
  for (const raw of artifacts as RunArtifactRow[]) {
    if (!raw || typeof raw !== "object") continue;
    const { id, name } = raw;
    if (typeof id !== "string" || !id || typeof name !== "string" || !name) continue;
    files.push({
      id,
      name,
      relPath: name,
      time: "",
      href: `/api/agent-runs/${encodeURIComponent(runId)}/artifacts/${encodeURIComponent(id)}`,
    });
  }
  return files;
}
