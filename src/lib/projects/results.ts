/**
 * 项目结果发布（对齐上游 results 链路）。
 *
 * 上游口径（`/v2/projects/{p}/project-files/...`）：
 *   proposals → `publish` / `dismiss` → `publications` → `unpublish` / `revisions`
 *
 * 我方不建「提案表」：`out/<conversationId>/` 下的产物本身就是候选，凡是
 * `ProjectPublication` 里没有「已发布且未撤下」的行、也没被忽略的，都算待处理提案。
 * 这样提案永远跟真实文件一致 —— 文件被删，提案自然消失，不需要对账。
 *
 * 三种状态都落在同一行（唯一键 `projectId + relPath`）：
 *   publishedAt != null 且 unpublishedAt == null → 已发布（出现在结果列表）
 *   unpublishedAt != null                        → 撤下（回到提案，可再发一版）
 *   dismissedAt != null                          → 忽略（不再提示，除非显式再发）
 * 再次发布会把 version +1，并把旧版本追加进 `revisionsJson`。
 */

import { prisma } from "@/lib/db";
import { isHiddenRunArtifact } from "@/lib/files/hidden-artifacts";

/** 内核把任务产物写在 `out/<conversationId>/` 下（results 路由同口径）。 */
const OUT_SEGMENT = "/out/";

export type ProjectProposal = {
  /** `ProjectFile.id` —— 发布接口用它定位文件，不用路径。 */
  id: string;
  name: string;
  relPath: string;
  mime: string;
  size: number;
  sha256: string;
  conversationId: string;
  createdAt: string;
  /** 之前发布过又撤下了：UI 可以显示「重新发布」。 */
  previouslyPublished: boolean;
};

export type PublicationRevision = {
  version: number;
  fileId: string;
  relPath: string;
  sha256: string;
  size: number;
  publishedAt: string;
  publishedByUserId: string;
};

export type ProjectPublicationDTO = {
  id: string;
  fileId: string;
  name: string;
  relPath: string;
  mime: string;
  size: number;
  sha256: string;
  version: number;
  revisions: PublicationRevision[];
  sourceConversationId: string;
  publishedByUserId: string;
  publishedAt: string | null;
};

type PublicationRow = {
  id: string;
  fileId: string;
  name: string;
  relPath: string;
  mime: string;
  size: bigint | number;
  sha256: string;
  version: number;
  revisionsJson: string;
  sourceConversationId: string;
  publishedByUserId: string;
  publishedAt: Date | null;
  unpublishedAt: Date | null;
  dismissedAt: Date | null;
};

function decodeRevisions(raw: string): PublicationRevision[] {
  try {
    const parsed: unknown = JSON.parse(raw || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is PublicationRevision => !!item && typeof item === "object" && typeof (item as { version?: unknown }).version === "number");
  } catch {
    return [];
  }
}

export function toPublicationDTO(row: PublicationRow): ProjectPublicationDTO {
  return {
    id: row.id,
    fileId: row.fileId,
    name: row.name,
    relPath: row.relPath,
    mime: row.mime,
    size: Number(row.size),
    sha256: row.sha256,
    version: row.version,
    revisions: decodeRevisions(row.revisionsJson),
    sourceConversationId: row.sourceConversationId,
    publishedByUserId: row.publishedByUserId,
    publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
  };
}

/** 会话 id 是路径里的第一段：`<user>/<project>/out/<conversationId>/<file>`。 */
export function conversationIdFromOutPath(relPath: string): string {
  const marker = OUT_SEGMENT;
  const at = relPath.lastIndexOf(marker);
  if (at < 0) return "";
  const rest = relPath.slice(at + marker.length);
  const slash = rest.indexOf("/");
  return slash > 0 ? rest.slice(0, slash) : "";
}

/**
 * 结果列表 = 已发布未撤下；提案 = `out/` 下既没发布也没忽略的产物。
 * 两个查询并发，提案侧只取最近 200 条（侧栏只显示一屏，多的去文件页看）。
 */
export async function listProjectResults(projectId: string, take = 200) {
  const [publishedRows, outFiles] = await Promise.all([
    prisma.projectPublication.findMany({
      where: { projectId, publishedAt: { not: null }, unpublishedAt: null },
      orderBy: { publishedAt: "desc" },
      take,
    }),
    prisma.projectFile.findMany({
      where: { projectId, relPath: { contains: OUT_SEGMENT } },
      orderBy: { createdAt: "desc" },
      take: take * 2,
    }),
  ]);

  const publications = publishedRows.map(toPublicationDTO);
  const publishedPaths = new Set(publishedRows.map((row) => row.relPath));

  // 同一 relPath 的历史行（忽略 / 已撤下）决定提案要不要提示「重新发布」。
  const handled = await prisma.projectPublication.findMany({
    where: { projectId },
    select: { relPath: true, dismissedAt: true, unpublishedAt: true, publishedAt: true },
  });
  const handledByPath = new Map(handled.map((row) => [row.relPath, row]));

  const seen = new Set<string>();
  const proposals: ProjectProposal[] = [];
  for (const file of outFiles) {
    if (isHiddenRunArtifact(file.name || file.relPath)) continue;
    if (publishedPaths.has(file.relPath)) continue;
    if (seen.has(file.relPath)) continue;
    const prior = handledByPath.get(file.relPath);
    // 被忽略的提案不再主动出现；用户可以在文件页显式再发一次。
    if (prior?.dismissedAt && !prior.unpublishedAt) continue;
    seen.add(file.relPath);
    proposals.push({
      id: file.id,
      name: file.name,
      relPath: file.relPath,
      mime: file.mime,
      size: Number(file.size),
      sha256: file.sha256,
      conversationId: conversationIdFromOutPath(file.relPath),
      createdAt: file.createdAt.toISOString(),
      previouslyPublished: Boolean(prior?.publishedAt),
    });
    if (proposals.length >= take) break;
  }

  return { proposals, publications };
}

export type PublishOutcome =
  | { ok: true; publication: ProjectPublicationDTO }
  | { ok: false; error: "file_not_found" | "not_a_result" };

/**
 * 发布一个产物。重复发布同一路径 = 升版本：`revisionsJson` 追加一条，
 * `version` 与数组长度保持一致，`dismissedAt` / `unpublishedAt` 清空。
 */
export async function publishProjectResult(input: {
  projectId: string;
  fileId: string;
  userId: string;
}): Promise<PublishOutcome> {
  const file = await prisma.projectFile.findFirst({
    where: { id: input.fileId, projectId: input.projectId },
  });
  if (!file) return { ok: false, error: "file_not_found" };
  // 只有任务产物（`out/`）能当结果发布。用户上传（`in/`）走的是共享云盘那条
  // 路径；把它们混进结果列表会让"结果"变成"文件"的同义词。
  if (!file.relPath.includes(OUT_SEGMENT)) return { ok: false, error: "not_a_result" };

  const existing = await prisma.projectPublication.findUnique({
    where: { projectId_relPath: { projectId: input.projectId, relPath: file.relPath } },
  });

  const now = new Date();
  const baseRevisions = existing ? decodeRevisions(existing.revisionsJson) : [];
  const version = (existing?.version ?? 0) + 1;
  const revision: PublicationRevision = {
    version,
    fileId: file.id,
    relPath: file.relPath,
    sha256: file.sha256,
    size: Number(file.size),
    publishedAt: now.toISOString(),
    publishedByUserId: input.userId,
  };
  const revisions = [...baseRevisions, revision].slice(-50);

  const data = {
    fileId: file.id,
    name: file.name,
    relPath: file.relPath,
    mime: file.mime,
    size: file.size,
    sha256: file.sha256,
    version,
    revisionsJson: JSON.stringify(revisions),
    sourceConversationId: conversationIdFromOutPath(file.relPath),
    publishedByUserId: input.userId,
    publishedAt: now,
    unpublishedAt: null,
    dismissedAt: null,
  };

  const row = await prisma.projectPublication.upsert({
    where: { projectId_relPath: { projectId: input.projectId, relPath: file.relPath } },
    create: { projectId: input.projectId, ...data },
    update: data,
  });
  return { ok: true, publication: toPublicationDTO(row) };
}

/** 忽略一条提案：写 `dismissedAt`，不删除历史版本。 */
export async function dismissProjectResult(input: { projectId: string; fileId: string }) {
  const file = await prisma.projectFile.findFirst({
    where: { id: input.fileId, projectId: input.projectId },
  });
  if (!file) return { ok: false as const, error: "file_not_found" as const };
  const now = new Date();
  await prisma.projectPublication.upsert({
    where: { projectId_relPath: { projectId: input.projectId, relPath: file.relPath } },
    create: {
      projectId: input.projectId,
      fileId: file.id,
      relPath: file.relPath,
      name: file.name,
      mime: file.mime,
      size: file.size,
      sha256: file.sha256,
      version: 0,
      dismissedAt: now,
    },
    update: { dismissedAt: now },
  });
  return { ok: true as const };
}

/** 取消发布：保留行与版本历史，只写 `unpublishedAt`（提案会重新出现）。 */
export async function unpublishProjectResult(input: { projectId: string; publicationId: string }) {
  const row = await prisma.projectPublication.findFirst({
    where: { id: input.publicationId, projectId: input.projectId },
  });
  if (!row) return { ok: false as const, error: "publication_not_found" as const };
  const updated = await prisma.projectPublication.update({
    where: { id: row.id },
    data: { unpublishedAt: new Date() },
  });
  return { ok: true as const, publication: toPublicationDTO(updated) };
}
