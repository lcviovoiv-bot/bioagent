import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { sessionStatuses } from "../../../sessions/_lib/session-store";
import { rollupSessionStatuses } from "../../../sessions/_lib/sessions";

/**
 * `GET /api/agent/user/sessions/status` —— 多会话运行态。
 *
 * 侧栏徽标与「还有几个在跑」都读这一条：`rollup.active` 只算 running+queued，
 * 刚建好还没跑的线程单列成 `awaiting`，否则徽标会因为「建了个空任务」一直亮。
 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const rows = await sessionStatuses(userId);
  const rollup = rollupSessionStatuses(rows.map((row) => row.status));
  return NextResponse.json({
    ...rollup,
    sessions: rows.slice(0, 200),
    truncated: rows.length > 200,
  });
}
