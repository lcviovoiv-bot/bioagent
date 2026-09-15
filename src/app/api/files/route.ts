import { NextResponse } from "next/server";
import { resolveUserId } from "@/lib/auth";
import { saveDirectUpload, UploadError } from "@/lib/uploads/session";

export async function POST(req: Request) {
  const userId = (await resolveUserId(req))!;
  try {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "请选择文件" }, { status: 400 });
    }
    const saved = await saveDirectUpload({ userId, file });
    return NextResponse.json({ file: saved });
  } catch (e) {
    if (e instanceof UploadError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
