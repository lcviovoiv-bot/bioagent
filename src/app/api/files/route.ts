import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { saveDirectUpload, UploadError } from "@/lib/uploads/session";

export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  try {
    const form = await req.formData();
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
    const saved = await saveDirectUpload({ userId, file, preserveBytes: preserveBytesValue === "1" });
    return NextResponse.json(saved);
  } catch (e) {
    if (e instanceof UploadError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
