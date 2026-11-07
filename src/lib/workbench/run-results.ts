/**
 * 右侧「结果」区的两种数据源。
 *
 * Biomni 语义下，一次运行的产物属于该次 run（`/results/{run_id}`），不属于
 * 用户数据区。云盘文件与 run 产物在 UI 上是同一个列表，所以这里把两者归一到
 * 同一个行结构：云盘行走 `/api/files/{userId}/{relPath}`，run 产物走
 * `/api/agent-runs/{runId}/artifacts/{artifactId}`（由 `href` 固定下来）。
 */

export type ResultFile = {
  id: string;
  name: string;
  relPath: string;
  time: string;
  size?: number;
  /** 运行产物用 run 级下载地址；云盘文件留空。 */
  href?: string;
};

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
