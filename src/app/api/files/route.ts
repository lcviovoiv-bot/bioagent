import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { acquireUploadBody, readBoundedRequest } from "@/lib/uploads/bounded-request";
import { saveDirectUpload, uploadMaxBytes, UploadError } from "@/lib/uploads/session";
import { ProjectScopeError } from "@/lib/projects/access";
import { readRequestProjectId } from "@/lib/projects/request-scope";

const UPLOAD_FIELDS = new Set(["file", "preserveBytes", "projectId", "project_id", "folderId", "relativePath"]);

export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  let release: (() => void) | undefined;
  try {
    const maxBytes = uploadMaxBytes();
    release = acquireUploadBody();
    // Limit the full envelope before parsing, allowing 1 MiB for metadata.
    const body = await readBoundedRequest(req, maxBytes + 1024 * 1024);
    let form: FormData;
    try {
      form = await new Request(req.url, {
        method: "POST", headers: { "content-type": req.headers.get("content-type") || "" },
        body: new Blob([new Uint8Array(body)]),
      }).formData();
    } catch {
      throw new UploadError("无效的上传表单", 400);
    }
    const fields = new Set<string>();
    for (const [key] of form.entries()) {
      if (!UPLOAD_FIELDS.has(key) || fields.has(key)) {
        throw new UploadError("上传表单字段无效或重复", 400);
      }
      fields.add(key);
    }
    if (!fields.has("file")) throw new UploadError("上传表单缺少文件", 400);
    const projectId = readRequestProjectId(form.get("projectId"), form.get("project_id"));
    if (projectId === "invalid") return NextResponse.json({ error: "invalid_project_id" }, { status: 400 });
    const preserveBytesValues = form.getAll("preserveBytes");
    if (preserveBytesValues.length > 1) {
      return NextResponse.json({ error: "invalid_preserve_bytes" }, { status: 400 });
    }
    const preserveBytesValue = preserveBytesValues[0];
    if (preserveBytesValue !== undefined && preserveBytesValue !== "0" && preserveBytesValue !== "1") {
      return NextResponse.json({ error: "invalid_preserve_bytes" }, { status: 400 });
    }
    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "请选择文件" }, { status: 400 });
    }
    const field = (key: string) => {
      const value = form.get(key);
      if (value === null) return undefined;
      if (typeof value !== "string" || !value.length) throw new UploadError("invalid_" + key);
      return value;
    };
    const saved = await saveDirectUpload({
      userId, file, preserveBytes: preserveBytesValue === "1",
      projectId, folderId: field("folderId"), relativePath: field("relativePath"),
    });
    return NextResponse.json(saved);
  } catch (e) {
    if (e instanceof UploadError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    if (e instanceof ProjectScopeError) {
      return NextResponse.json({ code: e.code, error: e.message }, { status: e.status });
    }
    throw e;
  } finally {
    release?.();
  }
}
