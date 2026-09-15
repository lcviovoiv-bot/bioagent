import { NextResponse } from "next/server";
import { resolveUserId } from "@/lib/auth";
import { completeUploadSession, UploadError } from "@/lib/uploads/session";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = (await resolveUserId(req))!;
  const { id } = await ctx.params;
  try {
    const result = await completeUploadSession({ userId, uploadId: id });
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof UploadError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
