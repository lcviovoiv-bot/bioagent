import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { resolveProjectAccess } from "@/lib/projects/access";
import { resolveProjectFileAccess } from "@/lib/files/project-file-access";
import { isHiddenRunArtifact } from "@/lib/files/hidden-artifacts";
import {
  hasPrefix,
  MAX_TREE_DEPTH,
  MAX_TREE_ROWS,
  parseTreePrefix,
  projectRelativeSegments,
} from "@/lib/files/directory";
import {
  ARCHIVE_MAX_FILES,
  FilesArchiveError,
  buildFilesArchive,
  folderContentDisposition,
  type FilesArchiveCode,
} from "@/lib/files/archive";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const STATUS: Record<FilesArchiveCode, number> = {
  bad_request: 400,
  too_many: 400,
  too_large: 413,
  not_found: 404,
  storage_unavailable: 503,
};

/** `?depth=`：相对请求根的层数（文件名算最后一层），缺省 = 全树深度。 */
function parseDepth(raw: string | null): number | null {
  if (raw === null || raw === "") return MAX_TREE_DEPTH;
  if (!/^\d+$/.test(raw)) return null;
  const depth = Number(raw);
  return depth >= 1 && depth <= MAX_TREE_DEPTH ? depth : null;
}

function fail(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers: { "Cache-Control": "private, no-store" } });
}

/**
 * GET /api/projects/[id]/files/archive?path=<相对项目根的目录>&depth=<1..8>
 *
 * 目录级打包下载（上游「下载文件夹」）。与 `POST /api/files/archive` 的区别是
 * 前者由前端点名文件清单，这里由服务端**枚举目录**：
 *  - 权限逐条判定（`resolveProjectFileAccess`），任务产物跟随任务可见性；项目
 *    不可读与不存在都回 404，不泄露存在性。
 *  - 隐藏产物（`execution_trace*.ipynb`）不进包，与文件列表同口径。
 *  - 条目数 ≤ `ARCHIVE_MAX_FILES`，总字节 ≤ `ARCHIVE_MAX_BYTES`；超限直接报错，
 *    不做截断 —— 少几个文件的压缩包比 400 更难发现。
 *  - 包内保留**相对项目根**的路径（`out/<cid>/a.png`），不拍平、不带 user/project 前缀。
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const { id: projectId } = await ctx.params;
  // 先判项目可见性，再解析 path：无关用户拿到 404，而不是被 400 探出项目存在。
  const access = await resolveProjectAccess(userId, projectId);
  if (!access || access.role === "none") return fail("not_found", 404);

  const url = new URL(req.url);
  const prefix = parseTreePrefix(url.searchParams.get("path"));
  if (!prefix.ok) return fail(prefix.error, 400);
  const depth = parseDepth(url.searchParams.get("depth"));
  if (depth === null) return fail("invalid_depth", 400);

  const ownerId = access.project.userId;
  const baseSlash = [ownerId, projectId, ...prefix.segments].join("/");
  const baseBackslash = [ownerId, projectId, ...prefix.segments].join("\\");

  const rows = await prisma.projectFile.findMany({
    where: {
      projectId,
      // relPath 历史上有 `/` 与 `\` 两种落库形态；前缀必须同时覆盖，否则会漏文件。
      OR: [{ relPath: { startsWith: `${baseSlash}/` } }, { relPath: { startsWith: `${baseBackslash}\\` } }],
    },
    select: { id: true, projectId: true, name: true, relPath: true, kind: true, sourceRef: true },
    orderBy: { relPath: "asc" },
    take: MAX_TREE_ROWS + 1,
  });
  const scanTruncated = rows.length > MAX_TREE_ROWS;

  const targets: string[] = [];

  for (const row of rows.slice(0, MAX_TREE_ROWS)) {
    // 显式 folder 行只是目录节点，不是可打包的文件。
    if (row.kind === "folder") continue;
    const segments = projectRelativeSegments(row.relPath, ownerId, projectId);
    if (!segments || !segments.length) continue;
    if (!hasPrefix(segments, prefix.segments)) continue;

    const relative = segments.slice(prefix.segments.length);
    // 与请求目录同名的文件不在「该目录下」。
    if (!relative.length) continue;
    if (relative.length > depth) continue;
    if (isHiddenRunArtifact(row.name || relative[relative.length - 1])) continue;

    // 逐条判定：项目可读不等于这批文件可读。
    const readable = await resolveProjectFileAccess(userId, row);
    if (!readable) continue;

    targets.push(row.relPath);
    if (targets.length > ARCHIVE_MAX_FILES) return fail("too_many", 400);
  }

  if (scanTruncated) return fail("too_many", 400);
  if (!targets.length) return fail("folder_empty", 404);

  const projectPrefix = `${projectId}/`;

  try {
    const { zipBytes, count, skipped } = await buildFilesArchive(userId, targets, {
      // buildFilesArchive 去掉归属人后的路径是 `<projectId>/<subpath>`；目录下载只要 `<subpath>`。
      entryPathOf: (entryPath) => {
        if (!entryPath.startsWith(projectPrefix)) throw new FilesArchiveError("not_found");
        return entryPath.slice(projectPrefix.length);
      },
    });

    const dirName = prefix.segments.length ? prefix.segments[prefix.segments.length - 1] : "";
    return new Response(zipBytes, {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Length": String(zipBytes.byteLength),
        "Content-Disposition": folderContentDisposition(dirName, access.project.name),
        "X-Content-Type-Options": "nosniff",
        "X-Archive-File-Count": String(count),
        "X-Archive-Skipped-Count": String(skipped.length),
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof FilesArchiveError) {
      return fail(error.code === "not_found" ? "not_found" : error.code, STATUS[error.code]);
    }
    return fail("archive_unavailable", 503);
  }
}
