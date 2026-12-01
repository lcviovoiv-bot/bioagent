/**
 * `GET /api/agent/[id]/swarm-workspace/url?key=&inline=true|false` —— 签发临时下载 URL
 * （对齐 INV-02 §1 E1-3 的 `GET /v2/agent/{sid}/swarm-workspace/url`）。
 *
 * 上游 `L()` 的返回值**直接读 `.url`**（E1-3），所以响应体必须有一个字符串 `url`
 * 字段；我方额外带 `expires_at` 与 `file`，让客户端能提前刷新而不是等 404。
 *
 * 三条约束：
 * 1. 密钥缺失 → 503 `url_signing_unavailable`。绝不回落到固定默认密钥：那等于
 *    所有部署共享一把钥匙，一处泄露即全局可伪造。
 * 2. `key` 必须通过工作区路径校验（`resolveDownloadTarget`）：签名只证明"这张 URL
 *    是我们签的"，不证明"这个 key 属于这个会话"。
 * 3. `inline` 只影响**下载**路由的 `Content-Disposition`，不影响签名内容——
 *    所以它不进签名载荷（改了它换不来越权，只是显示方式）。
 */
import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { createPrismaSwarmReadStore, loadRunForSession } from "@/lib/agent/swarm/read-store";
import { swarmDisabledResponse, swarmEnabledForRequest, swarmReadVerdict } from "@/lib/agent/swarm/gate";
import {
  URL_SIGNING_UNAVAILABLE,
  resolveDownloadTarget,
  signedWorkspaceUrl,
  urlSigningSecret,
  workspaceRoot,
} from "@/lib/agent/swarm/workspace";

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

  const session = await store.session(userId, id);
  if (!session) return NextResponse.json({ error: "not_found" }, { status: 404, headers });

  const secret = urlSigningSecret();
  if (!secret) {
    // 配置问题，不是用户问题：503 且给出明确码，运维日志里一眼能定位。
    console.error("swarm_url_signing_unavailable", { conversationId: id });
    return NextResponse.json({ error: URL_SIGNING_UNAVAILABLE }, { status: 503, headers });
  }

  const search = new URL(req.url).searchParams;
  const key = search.get("key") ?? "";
  const inline = search.get("inline") === "true";

  const target = await resolveDownloadTarget({ root: workspaceRoot(), conversationId: id, key });
  if (!target.ok) {
    const status = target.code === "not_found" ? 404 : 400;
    return NextResponse.json({ error: target.code }, { status, headers });
  }

  const signed = signedWorkspaceUrl({
    conversationId: id,
    // 用规范化后的 key 签名（`./a/b` 与 `a/b` 必须得到同一张签名，否则缓存与去重失效）。
    key: key.replace(/^\/+/, ""),
    secret,
    inline,
  });
  return NextResponse.json(signed, { headers });
}
