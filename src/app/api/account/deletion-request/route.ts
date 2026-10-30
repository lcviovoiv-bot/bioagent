import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireUserId, unauthorized } from "@/lib/auth";

const CATEGORY = "account_deletion";
const TITLE = "账户注销与数据删除申请";

type Body = { reason?: unknown; confirmation?: unknown };

export async function POST(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "请求格式无效" }, { status: 400 });
  }

  const confirmation = typeof body.confirmation === "string" ? body.confirmation.trim() : "";
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (confirmation !== "注销") {
    return NextResponse.json({ error: "请输入“注销”以确认" }, { status: 400 });
  }
  if (reason.length > 1000) {
    return NextResponse.json({ error: "原因不能超过 1000 字" }, { status: 400 });
  }

  const existing = await prisma.feedback.findFirst({
    where: { userId, category: CATEGORY, status: "pending" },
    orderBy: { createdAt: "desc" },
    select: { id: true, createdAt: true },
  });
  if (existing) {
    return NextResponse.json({
      requestId: existing.id,
      status: "pending",
      submittedAt: existing.createdAt,
      duplicate: true,
    });
  }

  const request = await prisma.feedback.create({
    data: {
      userId,
      category: CATEGORY,
      title: TITLE,
      content: reason ? `申请原因：${reason}` : "用户未填写原因",
      contact: "",
      status: "pending",
    },
    select: { id: true, createdAt: true, status: true },
  });

  return NextResponse.json({
    requestId: request.id,
    status: request.status,
    submittedAt: request.createdAt,
    duplicate: false,
  });
}
