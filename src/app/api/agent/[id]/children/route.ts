/**
 * `GET /api/agent/[id]/children?limit=&skip=` —— 子会话分页列表
 * （对齐 INV-02 §1 E1-3 的 `GET /v2/agent/{sid}/children`）。
 *
 * 为什么它和 `child-tree` 并存：上游是两个端点（E1-3 端点表里 `Ag()`/`A()` 与
 * `mb()`/`U()` 并列），一个给"侧栏/树入口"的分页列表、一个给"整棵树"。取数复用了
 * 同一棵树（一次查询），但**响应形状**保持分页语义，免得调用方把两种形状混用。
 *
 * offset 语义（`limit`/`skip`）是上游给的，不是我们的选择；`limit` 夹在 1..100，
 * 一个 `limit=100000` 就能把整棵树拉进内存。
 */
import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { createPrismaSwarmReadStore, loadChildren, loadRunForSession } from "@/lib/agent/swarm/read-store";
import { swarmDisabledResponse, swarmEnabledForRequest, swarmReadVerdict } from "@/lib/agent/swarm/gate";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!ID.test(id)) return NextResponse.json({ error: "invalid_id" }, { status: 400, headers });

  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", headers["Cache-Control"]);
    return userId;
  }

  const url = new URL(req.url);
  const limit = url.searchParams.get("limit");
  const skip = url.searchParams.get("skip");

  const store = createPrismaSwarmReadStore(prisma);
  const run = await loadRunForSession(store, userId, id);
  const verdict = swarmReadVerdict({
    enabled: swarmEnabledForRequest(req),
    approved: run?.approvedAt != null,
    hasRun: run != null,
  });
  if (!("ok" in verdict)) return swarmDisabledResponse();

  const page = await loadChildren(store, userId, id, { limit, skip });
  if (!page) return NextResponse.json({ error: "not_found" }, { status: 404, headers });

  return NextResponse.json({ children: page.children, limit: page.limit, skip: page.skip, total: page.total, has_more: page.has_more, next_skip: page.next_skip }, { headers });
}
