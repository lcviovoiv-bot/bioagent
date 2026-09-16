import { NextResponse } from "next/server";
import { resolveUserId } from "@/lib/auth";
import {
  createDataset,
  listDatasets,
  registerExternalPath,
  serializeDataset,
} from "@/lib/datasets";

export async function GET(req: Request) {
  const userId = await resolveUserId(req, { fallbackDemo: false });
  if (!userId) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  const datasets = await listDatasets(userId);
  return NextResponse.json({
    datasets: datasets.map((d) => serializeDataset(d)),
    guidance: {
      preferred: "就近计算：在 Server/超算上 biogenius dataset register-path /abs/path.fastq.gz",
      fallback: "必须集中存储时：biogenius sync ./fastq --dataset <id>（直传对象存储，不经网页）",
      web: "网页按体积自动分流：≤50MB 直传，50MB–5GB 分片，>5GB 对象存储多分片；TB 级请登记路径",
    },
  });
}

export async function POST(req: Request) {
  const userId = await resolveUserId(req, { fallbackDemo: false });
  if (!userId) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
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
  };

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
    });
    return NextResponse.json({ dataset: serializeDataset({ ...dataset, objects: [] }) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "dataset failed" }, { status: 400 });
  }
}
