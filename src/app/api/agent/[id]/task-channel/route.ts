/**
 * `GET /api/agent/[id]/task-channel?before=<cursor>` —— 任务通道一页
 * （对齐 INV-02 §1 E1-3 的 `GET /v2/agent/{sid}/task-channel`、§1 E1-4 的轮询条件）。
 *
 * ⚠️ 响应体 schema **未解**（INV-02 §3 第 2 条）：只确证顶层有 `tree_monitor`
 * （布尔/对象）与 `monitors[]`（数组，元素含可判活跃的 status）。本实现给出的
 * `{ tree_monitor, monitors[], events[], next_before, has_more }` 是**最小自洽契约**，
 * 契约的形状与理由写在 `src/lib/agent/swarm/reads.ts` 的文件头。联调拿到真实载荷时
 * 只改那个文件，不要在路由里二次加工 —— 否则"上游到底吐什么"会有两处猜测。
 *
 * 游标分页用 `before`（E1-3 明写的参数名），返回 `next_before`；非法游标退回最新一页
 * （理由见 `paginateNotes`），不返回 400 —— 一个拼错的游标不该让面板变空白。
 */
import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { createPrismaSwarmReadStore, loadRunForSession, loadTaskChannel } from "@/lib/agent/swarm/read-store";
import { swarmDisabledResponse, swarmEnabledForRequest, swarmReadVerdict } from "@/lib/agent/swarm/gate";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const ID = /^[A-Za-z0-9_-]{1,64}$/;
/** 游标是 `时间戳|id`，只允许这两类字符；非法形状直接当"没有游标"。 */
const CURSOR = /^[0-9]{1,16}\|[A-Za-z0-9_-]{1,64}$/;

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!ID.test(id)) return NextResponse.json({ error: "invalid_id" }, { status: 400, headers });

  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", headers["Cache-Control"]);
    return userId;
  }

  const url = new URL(req.url);
  const beforeRaw = url.searchParams.get("before");
  // 形状不符就当第一页要（而不是 400）：这是轮询端点，报错的代价是面板永久空白。
  const before = beforeRaw && CURSOR.test(beforeRaw) ? beforeRaw : null;
  const limitRaw = Number(url.searchParams.get("limit") ?? "");
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(200, Math.floor(limitRaw)) : undefined;

  const store = createPrismaSwarmReadStore(prisma);
  const run = await loadRunForSession(store, userId, id);
  const verdict = swarmReadVerdict({
    enabled: swarmEnabledForRequest(req),
    approved: run?.approvedAt != null,
    hasRun: run != null,
  });
  if (!("ok" in verdict)) return swarmDisabledResponse();

  const page = await loadTaskChannel(store, userId, id, { before, limit });
  if (!page) return NextResponse.json({ error: "not_found" }, { status: 404, headers });

  return NextResponse.json(page, { headers });
}
