import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { listAccessibleProjects, resolveProjectAccess } from "@/lib/projects/access";
import { readRequestProjectId } from "@/lib/projects/request-scope";
import { resolveProjectFileAccess } from "@/lib/files/project-file-access";
import { isHiddenRunArtifact } from "@/lib/files/hidden-artifacts";
import { projectRelativeSegments } from "@/lib/files/directory";
import { excerpt } from "@/lib/search/excerpt";

export const dynamic = "force-dynamic";

/**
 * GET /api/files/search（对齐上游 `GET /v2/agent/files/uploads/search`）
 *
 * 范围只有一条：`q` 在**自己可读**的文件名与相对路径里做大小写不敏感子串
 * 匹配。口径与会话搜索（`/api/conversations/search`）保持一致 —— 空查询是
 * 「没给搜索词」而不是客户端错误，回 200 空数组。
 *
 * 可读集合：`listAccessibleProjects`（owner / 成员 / workspaceAccess 已定的
 * 集合）给出候选项目；但**每一条命中仍逐条过 `resolveProjectFileAccess`**
 * —— 任务产物跟随任务可见性，共享项目里的私有任务文件不能因为项目可读就
 * 出现在结果里；不可读的条目直接不出现，不返回 hidden 标记（存在性本身
 * 也是信息）。
 *
 * 防全表扫：单次最多读取 5000 行候选，超过即 `truncated: true`；命中按
 * 「名字命中优先，其次最近更新」排序后取 `limit` 条。
 */
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const MAX_SCAN_ROWS = 5000;
/** 逐条判权限时的并发上限 —— 只是 SQLite 的本地小查询，16 路足够压住延迟。 */
const ACCESS_CONCURRENCY = 16;

type HitRow = {
  id: string;
  projectId: string;
  name: string;
  relPath: string;
  mime: string;
  size: bigint | number;
  sourceRef: string;
  createdAt: Date;
};

type Candidate = {
  row: HitRow;
  /** 名字命中优先（0），仅路径命中其次（1）。 */
  rank: 0 | 1;
  path: string;
  name: string;
  projectName: string;
  size: number;
  updatedAt: string;
};

type SearchItem = {
  fileId: string;
  name: string;
  path: string;
  projectId: string;
  projectName: string;
  size: number;
  mime: string;
  updatedAt: string;
  snippet: string;
};

function readLimit(raw: string | null): number {
  const parsed = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(parsed)) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(1, parsed));
}

/** 只接受 cuid/测试 id 这类安全字符，明显畸形的直接 400，不拿去查库。 */
const PROJECT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function projectNotFound() {
  // 不区分「不存在」与「不可读」：存在性本身也是信息。
  return NextResponse.json({ error: "not found" }, { status: 404 });
}

export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const url = new URL(req.url);
  // 空白查询是「没给搜索词」，不是客户端错误：回空结果而不是 400。
  const q = (url.searchParams.get("q") ?? "").trim();
  if (!q) {
    return NextResponse.json(
      { results: [], truncated: false },
      { headers: { "cache-control": "private, no-store" } },
    );
  }
  const needle = q.toLowerCase();
  const limit = readLimit(url.searchParams.get("limit"));

  const requestedProjectId = readRequestProjectId(
    url.searchParams.get("projectId"),
    url.searchParams.get("project_id"),
  );
  if (requestedProjectId === "invalid" || (requestedProjectId && !PROJECT_ID_PATTERN.test(requestedProjectId))) {
    return NextResponse.json({ error: "invalid_project_id" }, { status: 400 });
  }

  // projectId → { ownerUserId, name }；只放当前用户可读的项目。
  const scope = new Map<string, { ownerUserId: string; name: string }>();

  if (requestedProjectId) {
    const access = await resolveProjectAccess(userId, requestedProjectId);
    if (!access || access.role === "none") return projectNotFound();
    scope.set(access.project.id, { ownerUserId: access.project.userId, name: access.project.name });
  } else {
    const accessible = await listAccessibleProjects(userId);
    if (!accessible.length) {
      return NextResponse.json(
        { results: [], truncated: false },
        { headers: { "cache-control": "private, no-store" } },
      );
    }
    // 名单由 listAccessibleProjects 判权，这里只补 ownerUserId（拼相对路径要去掉）。
    const owners = await prisma.project.findMany({
      where: { id: { in: accessible.map((p) => p.id) } },
      select: { id: true, userId: true, name: true },
    });
    for (const project of owners) scope.set(project.id, { ownerUserId: project.userId, name: project.name });
  }

  if (!scope.size) {
    return NextResponse.json(
      { results: [], truncated: false },
      { headers: { "cache-control": "private, no-store" } },
    );
  }

  const rows = (await prisma.projectFile.findMany({
    where: {
      projectId: { in: [...scope.keys()] },
      // 目录行不是「文件」，不进搜索结果；隐藏的运行态笔记本另按基名过滤。
      kind: { not: "folder" },
      OR: [{ name: { contains: q } }, { relPath: { contains: q } }],
    },
    select: {
      id: true,
      projectId: true,
      name: true,
      relPath: true,
      mime: true,
      size: true,
      sourceRef: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: MAX_SCAN_ROWS + 1,
  })) as HitRow[];

  const truncated = rows.length > MAX_SCAN_ROWS;

  // 先做零成本过滤（隐藏产物 / 拼不出相对路径 / 大小写复核），再逐条判权限。
  const pending: Array<{ row: HitRow; rank: 0 | 1; path: string; name: string }> = [];
  for (const row of rows.slice(0, MAX_SCAN_ROWS)) {
    const project = scope.get(row.projectId);
    if (!project) continue;
    const name = row.name || row.relPath.replace(/\\/g, "/").split("/").pop() || "";
    if (isHiddenRunArtifact(name)) continue;
    const segments = projectRelativeSegments(row.relPath, project.ownerUserId, row.projectId);
    if (!segments || !segments.length) continue;
    const path = segments.join("/");
    const nameHit = name.toLowerCase().includes(needle);
    const pathHit = path.toLowerCase().includes(needle);
    if (!nameHit && !pathHit) continue;
    pending.push({ row, rank: nameHit ? 0 : 1, path, name });
  }

  const candidates: Candidate[] = [];
  for (let i = 0; i < pending.length; i += ACCESS_CONCURRENCY) {
    const chunk = pending.slice(i, i + ACCESS_CONCURRENCY);
    // 关键：权限按「这一条」判，而不是只判项目角色。
    const readable = await Promise.all(chunk.map((item) => resolveProjectFileAccess(userId, item.row)));
    chunk.forEach((item, index) => {
      if (!readable[index]) return;
      const project = scope.get(item.row.projectId)!;
      candidates.push({
        row: item.row,
        rank: item.rank,
        path: item.path,
        name: item.name,
        projectName: project.name,
        size: typeof item.row.size === "bigint" ? Number(item.row.size) : item.row.size,
        updatedAt: item.row.createdAt.toISOString(),
      });
    });
  }

  candidates.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? 1 : -1;
    return a.row.id < b.row.id ? 1 : -1;
  });

  const results: SearchItem[] = candidates.slice(0, limit).map((item) => ({
    fileId: item.row.id,
    name: item.name,
    path: item.path,
    projectId: item.row.projectId,
    projectName: item.projectName,
    size: item.size,
    mime: item.row.mime,
    updatedAt: item.updatedAt,
    // 片段取自「相对项目根」的路径：不含归属人 id，命中点前后各 40 字符。
    snippet: excerpt(item.path, needle),
  }));

  return NextResponse.json(
    { results, truncated },
    { headers: { "cache-control": "private, no-store" } },
  );
}
