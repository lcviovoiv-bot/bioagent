import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { ensureProject } from "@/lib/hpc/jobs";
import { createProject } from "@/lib/projects/create";
import { listAccessibleProjects, resolveProjectAccess } from "@/lib/projects/access";
import { serializeFile } from "@/lib/uploads/session";
import { isHiddenRunArtifact } from "@/lib/files/hidden-artifacts";

export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const search = new URL(req.url).searchParams;
  const privateHeaders = { headers: { "Cache-Control": "private, no-store" } };
  // Moving a task is still owner-only. Discovery alone never grants a write target.
  if (search.get("scope") === "owned") {
    const projects = await prisma.project.findMany({
      where: { userId }, orderBy: { createdAt: "desc" }, select: { id: true, name: true },
    });
    return NextResponse.json({ projects }, privateHeaders);
  }
  const defaultProject = await ensureProject(userId);
  const projects = await listAccessibleProjects(userId);
  if (search.get("scope") === "picker") {
    return NextResponse.json({ projects, defaultProjectId: defaultProject.id }, privateHeaders);
  }
  const selectedId = search.get("projectId");
  const selected = selectedId ? await resolveProjectAccess(userId, selectedId) : null;
  if (selectedId && (!selected || selected.role === "none")) {
    return NextResponse.json({ error: "not found" }, { ...privateHeaders, status: 404 });
  }
  const project = selected?.project ?? defaultProject;
  const role = selected?.role ?? "owner";
  if (role !== "owner") {
    // The project grant exposes its name. Personal drive uploads and datasets retain their own boundaries.
    return NextResponse.json({ project: { id: project.id, name: project.name }, projects, role, files: [], datasets: [], traceAvailable: false }, privateHeaders);
  }
  // A task's results dock must not show every file the project ever collected.
  // Kernel results are stored under `out/<conversationId>/`, so a conversation
  // filter is a path prefix, not a new column.
  const conversationId = new URL(req.url).searchParams.get("conversationId");
  const scoped = Boolean(conversationId && /^[A-Za-z0-9_-]{1,64}$/.test(conversationId));
  const files = await prisma.projectFile.findMany({
    where: scoped
      ? { projectId: project.id, relPath: { contains: `/out/${conversationId}/` } }
      : { projectId: project.id },
    orderBy: { createdAt: "desc" },
  });
  const datasets = await prisma.dataset.findMany({
    where: { projectId: project.id },
    include: { objects: { orderBy: { createdAt: "asc" } } },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  // `execution_trace*.ipynb` never enters the results list (hidden-artifacts),
  // so the dock cannot gate its "Execution Trace" menu item from `files`.
  // Upstream gates it on the server tree instead; expose that same fact here —
  // computed on the unfiltered rows, scoped to the same conversation prefix.
  const traceAvailable = files.some((file) => isHiddenRunArtifact(file.name || file.relPath));
  return NextResponse.json({
    project,
    projects,
    role,
    files: files.filter((file) => !isHiddenRunArtifact(file.name || file.relPath)).map(serializeFile),
    traceAvailable,
    datasets: datasets.map((d) => ({
      ...d,
      objects: d.objects.map((o) => ({ ...o, sizeBytes: o.sizeBytes.toString() })),
    })),
    dataGuidance: {
      preferred: "TB-level raw data: register Server/CLI paths (no upload)",
      fallback: "When platform ingest is required: CLI sync to object storage",
      webLimit: "Web auto-routes by size: <=50MB direct, 50MB-5GB chunked, >5GB multipart object storage",
    },
  }, privateHeaders);
}

/**
 * 新建项目：名称必填，同用户不允许重名。
 * 错误文案直接给用户看，前端只按 status 兜底，不再各写一套。
 */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const body = (await req.json().catch(() => null)) as { name?: unknown; description?: unknown } | null;
  const name = typeof body?.name === "string" ? body.name : "";
  const description = typeof body?.description === "string" ? body.description : "";
  if (!name.trim()) {
    return NextResponse.json({ error: "项目名不能为空" }, { status: 400 });
  }

  try {
    const result = await createProject({ userId, name, description });
    if (!result.ok) {
      if (result.reason === "duplicate") {
        return NextResponse.json({ error: "已有同名项目，请换一个名字" }, { status: 409 });
      }
      if (result.reason === "too_long") {
        return NextResponse.json({ error: "项目名最多 64 个字符" }, { status: 400 });
      }
      return NextResponse.json({ error: "项目名不能为空" }, { status: 400 });
    }
    return NextResponse.json({ project: { id: result.id, name: result.name, description: result.description } }, { status: 201 });
  } catch {
    return NextResponse.json({ error: "创建失败，请稍后重试" }, { status: 500 });
  }
}
