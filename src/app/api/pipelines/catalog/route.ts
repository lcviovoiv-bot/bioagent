import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { pipelineCatalog } from "@/lib/pipelines/nf-core-catalog";

export const dynamic = "force-dynamic";

/**
 * `GET /v2/pipelines/catalog` —— nf-core / Nextflow 流水线目录。
 *
 * 响应形状按 INV-05 §1.2 的 zod schema 逐字对齐：
 * `{pipelines:[{name,pipeline_url,description,revision,documentation_url,
 *   required_inputs[],generated_outputs[],dag:{nodes[],edges[[a,b]]}|null}]}`。
 *
 * 这**不是** 66 个 `hpcToolId` 的来源（该 schema 里没有 `hpcToolId`/`toolType`/
 * `availability`，三重否证见 §1.2），两套目录不可互相替代。
 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const catalog = pipelineCatalog();
  return NextResponse.json(catalog, {
    headers: { "cache-control": "no-store" },
  });
}
