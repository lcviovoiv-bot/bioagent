import { createReadStream, existsSync } from "fs";
import { basename } from "path";
import { Readable } from "stream";
import { NextResponse } from "next/server";
import { resolveUserId } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { resultZipAbsPath } from "@/lib/intake/result-zip";
import { getOrder } from "@/lib/tools";

export const runtime = "nodejs";

function contentDisposition(filename: string) {
  const ascii = filename.replace(/[^\x20-\x7E]/g, "_") || "result.zip";
  const encoded = encodeURIComponent(filename);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const userId = await resolveUserId(req);
  if (!userId) return NextResponse.json({ error: "未登录" }, { status: 401 });
  const order = await getOrder(userId, id);
  if (!order) return NextResponse.json({ error: "订单不存在" }, { status: 404 });
  if (order.kind !== "test" && order.kind !== "mixed") {
    return NextResponse.json({ error: "非检测订单" }, { status: 400 });
  }
  if (!order.quoteId) {
    return NextResponse.json({ error: "尚未上传测试结果" }, { status: 404 });
  }

  const session = await prisma.intakeSession.findFirst({
    where: {
      quoteId: order.quoteId,
      resultZipPath: { not: "" },
    },
    orderBy: { resultZipUploadedAt: "desc" },
  });

  if (!session?.resultZipPath) {
    return NextResponse.json({ error: "尚未上传测试结果" }, { status: 404 });
  }

  const abs = resultZipAbsPath(session.resultZipPath);
  if (!existsSync(abs)) {
    return NextResponse.json({ error: "测试结果文件不存在" }, { status: 404 });
  }

  const stream = Readable.toWeb(createReadStream(abs)) as unknown as BodyInit;
  const name = session.resultZipName || basename(session.resultZipPath) || "测试结果.zip";
  return new NextResponse(stream, {
    status: 200,
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": contentDisposition(name),
      "Cache-Control": "no-store",
    },
  });
}
