import { createHash } from "crypto";
import { prisma } from "@/lib/db";
import { ensureProject } from "@/lib/hpc/jobs";
import { createPresignedUpload, objectUri } from "@/lib/object-store";

export type DatasetSource = "external_path" | "object" | "web";

export function inferObjectKind(name: string): string {
  const n = name.toLowerCase();
  if (/\.(fastq|fq)(\.gz)?$/.test(n)) return "fastq";
  if (/\.bam$|\.sam$/.test(n)) return "bam";
  if (/count/.test(n)) return "counts";
  if (/meta|sample/.test(n)) return "metadata";
  if (/\.(tsv|csv)$/.test(n)) return "table";
  return "other";
}

export function normalizeExternalPath(path: string) {
  const p = path.trim();
  if (!p) throw new Error("路径不能为空");
  if (p.includes("\0")) throw new Error("非法路径");
  if (/^(hpc|file|s3|bgostore):\/\//i.test(p)) return p;
  if (!p.startsWith("/")) throw new Error("外部路径请使用绝对路径，例如 /data/wgs/sample_R1.fastq.gz");
  return `hpc://${p}`;
}

export async function listDatasets(userId: string, projectId?: string | null) {
  const project = await ensureProject(userId, { projectId });
  return prisma.dataset.findMany({
    where: { userId, projectId: project.id },
    include: { objects: { orderBy: { createdAt: "asc" } } },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
}

export async function createDataset(input: {
  userId: string;
  name: string;
  source: DatasetSource;
  note?: string;
  /** 显式写入目标。缺省沿用旧行为（最早创建的项目）。 */
  projectId?: string | null;
}) {
  const project = await ensureProject(input.userId, { projectId: input.projectId });
  return prisma.dataset.create({
    data: {
      userId: input.userId,
      projectId: project.id,
      name: input.name.trim() || "未命名数据集",
      source: input.source,
      status: input.source === "object" ? "uploading" : "ready",
      note: input.note || "",
    },
  });
}

/** Optimal path: register Server/HPC absolute path without copying bytes. */
export async function registerExternalPath(input: {
  userId: string;
  path: string;
  name?: string;
  datasetId?: string;
  datasetName?: string;
  sizeBytes?: number | string;
  sha256?: string;
  /** 显式写入目标。缺省沿用旧行为（最早创建的项目）。 */
  projectId?: string | null;
}) {
  const uri = normalizeExternalPath(input.path);
  const filename = input.name || uri.split("/").pop() || "object";
  // An existing dataset already owns its project; a new one follows the explicit
  // target. Otherwise the project column and the dataset would disagree.
  const owned = input.datasetId
    ? await prisma.dataset.findFirst({ where: { id: input.datasetId, userId: input.userId } })
    : null;
  const project = await ensureProject(input.userId, { projectId: input.projectId ?? owned?.projectId });
  const dataset = owned ?? await createDataset({
    userId: input.userId,
    name: input.datasetName || `HPC · ${filename}`,
    source: "external_path",
    note: "就近计算：仅登记路径，不上传字节",
    projectId: project.id,
  });
  if (!dataset) throw new Error("数据集不存在");
  const obj = await prisma.datasetObject.create({
    data: {
      datasetId: dataset.id,
      name: filename,
      uri,
      objectKey: "",
      kind: inferObjectKind(filename),
      sizeBytes: BigInt(input.sizeBytes || 0),
      sha256: input.sha256 || "",
      status: "registered",
    },
  });
  await prisma.dataset.update({
    where: { id: dataset.id },
    data: { status: "ready", source: "external_path" },
  });
  return {
    project,
    dataset: await prisma.dataset.findUniqueOrThrow({ where: { id: dataset.id }, include: { objects: true } }),
    object: obj,
  };
}

export async function prepareObjectUpload(input: {
  req?: Request;
  userId: string;
  datasetId?: string;
  datasetName?: string;
  filename: string;
  sizeBytes: number;
  sha256?: string;
  /** 显式写入目标。缺省沿用旧行为（最早创建的项目）。 */
  projectId?: string | null;
}) {
  let dataset = input.datasetId
    ? await prisma.dataset.findFirst({ where: { id: input.datasetId, userId: input.userId } })
    : null;
  // The dataset's own project wins: the presigned key must match the row the
  // object will hang off, even when the caller names a different project.
  const project = await ensureProject(input.userId, { projectId: input.projectId ?? dataset?.projectId });
  if (!dataset) {
    dataset = await createDataset({
      userId: input.userId,
      name: input.datasetName || `对象存储 · ${input.filename}`,
      source: "object",
      note: "CLI 直传对象存储（分片/可续传）",
      projectId: project.id,
    });
  }
  const presign = await createPresignedUpload({
    req: input.req,
    userId: input.userId,
    projectId: project.id,
    datasetId: dataset.id,
    filename: input.filename,
    sizeBytes: input.sizeBytes,
    sha256: input.sha256,
  });
  const existing = await prisma.datasetObject.findFirst({
    where: { datasetId: dataset.id, objectKey: presign.objectKey },
  });
  const object = existing
    ? await prisma.datasetObject.update({
        where: { id: existing.id },
        data: {
          name: input.filename,
          uri: presign.uri,
          sizeBytes: BigInt(input.sizeBytes),
          sha256: input.sha256 || existing.sha256,
          status: "uploading",
          kind: inferObjectKind(input.filename),
        },
      })
    : await prisma.datasetObject.create({
        data: {
          datasetId: dataset.id,
          name: input.filename,
          uri: presign.uri,
          objectKey: presign.objectKey,
          kind: inferObjectKind(input.filename),
          sizeBytes: BigInt(input.sizeBytes),
          sha256: input.sha256 || "",
          status: "uploading",
        },
      });
  await prisma.dataset.update({ where: { id: dataset.id }, data: { status: "uploading", source: "object" } });
  return { dataset, object, upload: presign };
}

export async function completeObjectUpload(input: {
  userId: string;
  datasetId: string;
  objectKey: string;
  sizeBytes?: number;
  sha256?: string;
}) {
  const dataset = await prisma.dataset.findFirst({ where: { id: input.datasetId, userId: input.userId } });
  if (!dataset) throw new Error("数据集不存在");
  const object = await prisma.datasetObject.findFirst({
    where: { datasetId: dataset.id, objectKey: input.objectKey },
  });
  if (!object) throw new Error("对象不存在");
  const updated = await prisma.datasetObject.update({
    where: { id: object.id },
    data: {
      status: "uploaded",
      uri: object.uri || objectUri(input.objectKey),
      sizeBytes: input.sizeBytes != null ? BigInt(input.sizeBytes) : object.sizeBytes,
      sha256: input.sha256 || object.sha256,
    },
  });
  const pending = await prisma.datasetObject.count({
    where: { datasetId: dataset.id, status: { in: ["uploading"] } },
  });
  await prisma.dataset.update({
    where: { id: dataset.id },
    data: { status: pending === 0 ? "ready" : "uploading" },
  });
  return updated;
}

export async function datasetFileSpecs(userId: string, projectId: string): Promise<string[]> {
  const datasets = await prisma.dataset.findMany({
    where: { userId, projectId, status: { in: ["ready", "uploading"] } },
    include: { objects: true },
    orderBy: { createdAt: "asc" },
    take: 20,
  });
  const specs: string[] = [];
  for (const ds of datasets) {
    for (const o of ds.objects) {
      if (o.status === "registered" || o.status === "uploaded") {
        specs.push(`${o.uri}: ${o.name} (${o.kind}, dataset=${ds.name})`);
      }
    }
  }
  return specs;
}

export function sha256Hex(buf: Buffer) {
  return createHash("sha256").update(buf).digest("hex");
}

export function serializeDataset<T extends { objects?: { sizeBytes: bigint }[] } & Record<string, unknown>>(ds: T) {
  return {
    ...ds,
    objects: (ds.objects || []).map((o) => ({
      ...o,
      sizeBytes: o.sizeBytes.toString(),
    })),
  };
}
