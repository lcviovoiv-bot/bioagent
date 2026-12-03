import { NextResponse } from "next/server";

import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { canReadProject, resolveProjectAccess } from "@/lib/projects/access";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;
const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 500;

type Node = {
  name: string;
  path: string;
  kind: "dir" | "file";
  size?: number;
  mime?: string;
  result_id?: string;
  created_at?: string;
  children?: Node[];
};

/**
 * `GET /api/files/sessions/[id]/results/tree` —— 上游 `Od`（游标分页）。
 *
 * 产物名可能带 `/`（`out/figures/a.png` 这类由 run 决定的名字），因此这里
 * 按名字里的分隔符聚合成浅树，而不是平铺成一个数组 —— 上游这条接口的
 * UI 是一个可展开的结果树。
 *
 * 分页游标 = 上一页最后一个 `AgentArtifact.id`（与 `results` 同一口径）。
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id } = await ctx.params;

  const run = await prisma.agentRun.findUnique({ where: { id }, select: { id: true, userId: true, projectId: true } });
  if (!run) return NextResponse.json({ error: "result_set_not_found" }, { status: 404, headers: NO_STORE });
  if (run.userId !== userId) {
    const access = await resolveProjectAccess(userId, run.projectId);
    if (!access || !canReadProject(access.role)) {
      return NextResponse.json({ error: "result_set_not_found" }, { status: 404, headers: NO_STORE });
    }
  }

  const url = new URL(req.url);
  const rawLimit = Number(url.searchParams.get("limit") || DEFAULT_LIMIT);
  const limit = Number.isFinite(rawLimit) ? Math.min(MAX_LIMIT, Math.max(1, Math.trunc(rawLimit))) : DEFAULT_LIMIT;
  const cursor = url.searchParams.get("cursor") || undefined;

  const rows = await prisma.agentArtifact.findMany({
    where: { runId: run.id },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    select: { id: true, name: true, mediaType: true, sizeBytes: true, createdAt: true },
  });
  const page = rows.slice(0, limit);

  const root: Node[] = [];
  const dirs = new Map<string, Node>();
  for (const row of page) {
    const parts = (row.name || row.id).split("/").filter(Boolean);
    if (parts.length === 1) {
      root.push({
        name: parts[0],
        path: parts[0],
        kind: "file",
        size: Number(row.sizeBytes),
        mime: row.mediaType,
        result_id: row.id,
        created_at: row.createdAt.toISOString(),
      });
      continue;
    }
    let parent = root;
    let prefix = "";
    for (let i = 0; i < parts.length - 1; i += 1) {
      prefix = prefix ? `${prefix}/${parts[i]}` : parts[i];
      let node = dirs.get(prefix);
      if (!node) {
        node = { name: parts[i], path: prefix, kind: "dir", children: [] };
        dirs.set(prefix, node);
        parent.push(node);
      }
      parent = node.children!;
    }
    parent.push({
      name: parts[parts.length - 1],
      path: parts.join("/"),
      kind: "file",
      size: Number(row.sizeBytes),
      mime: row.mediaType,
      result_id: row.id,
      created_at: row.createdAt.toISOString(),
    });
  }

  return NextResponse.json(
    {
      session_id: run.id,
      nodes: root,
      next_cursor: rows.length > limit ? page[page.length - 1]?.id ?? null : null,
    },
    { headers: NO_STORE },
  );
}
