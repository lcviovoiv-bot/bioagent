import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { deleteProjectFile, UploadError } from "@/lib/uploads/session";

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const { id } = await ctx.params;
  try {
    const result = await deleteProjectFile({ userId, fileId: id });
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof UploadError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
