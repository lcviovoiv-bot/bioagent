/**
 * `GET /api/agent/[id]/child-tree` —— 子会话树快照
 * （对齐 INV-02 §1 E1-3 的 `GET /v2/agent/{sid}/child-tree`，§2 M3）。
 *
 * 数据面是**只读快照 + 轮询**：这个端点没有 SSE、没有 `text/event-stream`、
 * 没有 `ReadableStream`（INV-02 §1 E1-5 / §2 M1）。别在这里加"推送"——
 * 商业版那 4 个端点全是 GET 快照，客户端用 React Query 按活跃度重取。
 *
 * 路由只做四件事：校验参数、认证、调取数层、包 `Cache-Control: private, no-store`。
 * 别人的会话一律 404（`loadChildTree` 用 `userId` 过滤，存在性不可区分）。
 */
import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import {
  createPrismaSwarmReadStore,
  loadChildTree,
  loadRunForSession,
} from "@/lib/agent/swarm/read-store";
import { swarmDisabledResponse, swarmEnabledForRequest, swarmReadVerdict } from "@/lib/agent/swarm/gate";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
/** 与既有路由同一条 id 形状约束（`agent-runs/[id]/swarm/[swarmId]` 用的就是这条）。 */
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

  const tree = await loadChildTree(store, userId, id);
  if (!tree) return NextResponse.json({ error: "not_found" }, { status: 404, headers });

  // 顶层键与上游的读法保持一致：`root` / `nodes` / 计数（`reads.ts` 逐个字段解释）。
  return NextResponse.json({ tree }, { headers });
}
