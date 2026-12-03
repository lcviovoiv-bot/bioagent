/**
 * `GET /api/agent/[id]/swarm-workspace?path=` —— 列共享工作区目录
 * （对齐 INV-02 §1 E1-3 的 `GET /v2/agent/{sid}/swarm-workspace`，§4 第 3 条）。
 *
 * 路径校验、符号链接逃逸、目录项排序全部在 `workspace.ts`（纯逻辑 + 可注入 IO）。
 * 这里只把错误码翻成状态码：
 *   `invalid_path` / `path_escape` → 400（请求本身不合法）
 *   `not_found`                    → 404（目录不存在；不区分"没有"与"不可读"）
 *
 * 不缓存：工作区是活的，一次 30s 的缓存会让用户以为刚跑出来的产物不见了。
 */
import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { createPrismaSwarmReadStore, loadRunForSession } from "@/lib/agent/swarm/read-store";
import { swarmDisabledResponse, swarmEnabledForRequest, swarmReadVerdict } from "@/lib/agent/swarm/gate";
import { listWorkspace, workspaceRoot } from "@/lib/agent/swarm/workspace";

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

  const store = createPrismaSwarmReadStore(prisma);
  const run = await loadRunForSession(store, userId, id);
  const verdict = swarmReadVerdict({
    enabled: swarmEnabledForRequest(req),
    approved: run?.approvedAt != null,
    hasRun: run != null,
  });
  if (!("ok" in verdict)) return swarmDisabledResponse();

  // 归属检查必须在碰磁盘之前做完：否则可以用目录是否存在探测别人的会话 id。
  const session = await store.session(userId, id);
  if (!session) return NextResponse.json({ error: "not_found" }, { status: 404, headers });

  const path = new URL(req.url).searchParams.get("path");
  const listed = await listWorkspace({ root: workspaceRoot(), conversationId: id, path });
  if (!listed.ok) {
    const status = listed.code === "not_found" ? 404 : 400;
    return NextResponse.json({ error: listed.code }, { status, headers });
  }
  return NextResponse.json(listed.listing, { headers });
}
