import { NextResponse } from "next/server";
import { adminRead, adminWrite } from "@/lib/admin/surface/gate";
import { changelogAssetUpload } from "@/lib/admin/surface/changelogs";
import { fail, queryOf, readJsonObject } from "@/lib/admin/surface/http";

export const dynamic = "force-dynamic";

function badTypeOrSize(contentType: string, sizeBytes: number) {
  if (!/^(image\/|application\/pdf|text\/|application\/json|application\/zip)/i.test(contentType)) return "unsupported_content_type";
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > 25 * 1024 * 1024) return "invalid_size";
  return null;
}

/**
 * `GET|POST /api/admin/changelog-assets/upload-url` —— 对应上游同名端点。
 *
 * 只签发**上传地址**，不落文件本体：库里存的是 `objectKey` + 元数据，实际字节进
 * 对象存储（本地模式走 `/api/object-store/put`，S3 模式走预签名 PUT）。
 * 两个方法语义相同：GET 用 query（便于 CDN/前端直链测试），POST 用 JSON body。
 * 都要求 super-admin，且只允许图片/PDF/文本/JSON/zip，单文件 ≤ 25 MiB。
 */
export async function GET(req: Request) {
  const gate = await adminRead(req, "admin.changelog-assets.upload-url.read");
  if (gate instanceof NextResponse) return gate;
  const q = queryOf(req);
  const filename = q.get("filename") ?? "";
  const contentType = q.get("contentType") ?? "application/octet-stream";
  const sizeBytes = Number(q.get("sizeBytes") ?? "0");
  if (!filename) return fail("filename_required");
  const invalid = badTypeOrSize(contentType, sizeBytes);
  if (invalid) return fail(invalid, invalid === "invalid_size" ? 413 : 400);
  const signed = await changelogAssetUpload({ req, adminUserId: gate.admin.id, filename, sizeBytes, contentType });
  return NextResponse.json({ method: "PUT", contentType, ...signed });
}

export async function POST(req: Request) {
  const gate = await adminWrite(req);
  if (gate instanceof NextResponse) return gate;
  const body = await readJsonObject(req);
  if (!body) return fail("invalid_body");
  const filename = typeof body.filename === "string" ? body.filename : "";
  const contentType = typeof body.contentType === "string" ? body.contentType : "application/octet-stream";
  const sizeBytes = Number(body.sizeBytes ?? 0);
  if (!filename) return fail("filename_required");
  const invalid = badTypeOrSize(contentType, sizeBytes);
  if (invalid) return fail(invalid, invalid === "invalid_size" ? 413 : 400);
  const signed = await changelogAssetUpload({
    req,
    adminUserId: gate.credential.adminId,
    filename,
    sizeBytes,
    contentType,
  });
  return NextResponse.json({ method: "PUT", contentType, ...signed }, { status: 201 });
}
