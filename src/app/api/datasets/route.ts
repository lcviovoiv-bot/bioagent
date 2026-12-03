import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import {
  createDataset,
  listDatasets,
  registerExternalPath,
  serializeDataset,
} from "@/lib/datasets";
import { ProjectScopeError } from "@/lib/projects/access";
import { readRequestProjectId } from "@/lib/projects/request-scope";

export async function GET(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const search = new URL(req.url).searchParams;
  const projectId = readRequestProjectId(search.get("projectId"), search.get("project_id"));
  if (projectId === "invalid") return NextResponse.json({ error: "invalid_project_id" }, { status: 400 });
  try {
    const datasets = await listDatasets(userId, projectId);
    return NextResponse.json({
      datasets: datasets.map((d) => serializeDataset(d)),
      guidance: {
        preferred: "就近计算：在 Server/超算上 bioagent dataset register-path /abs/path.fastq.gz",
        fallback: "必须集中存储时：bioagent sync ./fastq --dataset <id>（直传对象存储，不经网页）",
        web: "网页按体积自动分流：≤50MB 直传，50MB–5GB 分片，>5GB 对象存储多分片；TB 级请登记路径",
      },
    });
  } catch (e) {
    if (e instanceof ProjectScopeError) {
      return NextResponse.json({ code: e.code, error: e.message }, { status: e.status });
    }
    throw e;
  }
}

export async function POST(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const body = (await req.json()) as {
    action?: string;
    name?: string;
    source?: "external_path" | "object" | "web";
    path?: string;
    datasetId?: string;
    datasetName?: string;
    sizeBytes?: number | string;
    sha256?: string;
    note?: string;
    projectId?: string;
    project_id?: string;
  };
  const projectId = readRequestProjectId(body.projectId, body.project_id);
  if (projectId === "invalid") return NextResponse.json({ error: "invalid_project_id" }, { status: 400 });

  try {
    if (body.action === "register-path" || body.path) {
      const result = await registerExternalPath({
        userId,
        path: body.path || "",
        name: body.name,
        datasetId: body.datasetId,
        datasetName: body.datasetName || body.name,
        sizeBytes: body.sizeBytes,
        sha256: body.sha256,
        projectId,
      });
      return NextResponse.json({
        dataset: serializeDataset(result.dataset),
        object: {
          ...result.object,
          sizeBytes: result.object.sizeBytes.toString(),
        },
      });
    }

    const dataset = await createDataset({
      userId,
      name: body.name || "新数据集",
      source: body.source || "object",
      note: body.note,
      projectId,
    });
    return NextResponse.json({ dataset: serializeDataset({ ...dataset, objects: [] }) });
  } catch (e) {
    if (e instanceof ProjectScopeError) {
      return NextResponse.json({ code: e.code, error: e.message }, { status: e.status });
    }
    return NextResponse.json({ error: e instanceof Error ? e.message : "dataset failed" }, { status: 400 });
  }
}
