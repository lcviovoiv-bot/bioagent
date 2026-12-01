import { NextResponse } from "next/server";
import { actorFrom } from "@/lib/skills/know-how-http";
import { listSkills } from "@/lib/skills/know-how-store";
import { KNOW_HOW_STATUSES } from "@/lib/skills/know-how";

/**
 * GET /api/know-how/all-skills
 *
 * 上游这条是 401（需登录），我方按可见性裁剪：未登录只看到 `published`，
 * 登录后额外能看到自己的 `private` / `pending_publication`。`?source=` 只用于
 * 运维排查（`official` = 只读镜像，`store` = 覆盖层），默认 `all` 才是产品语义。
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const actor = await actorFrom(req);
  const sourceParam = url.searchParams.get("source");
  const source = sourceParam === "official" || sourceParam === "store" ? sourceParam : "all";
  const statusFilter = url.searchParams.get("status") ?? "all";
  if (statusFilter !== "all" && !KNOW_HOW_STATUSES.includes(statusFilter as never)) {
    return NextResponse.json(
      { error: `status 必须是 ${KNOW_HOW_STATUSES.join(" / ")}`, reason: "invalid_status" },
      { status: 400 },
    );
  }

  const listed = listSkills({
    source,
    status: statusFilter,
    q: url.searchParams.get("q") ?? undefined,
    owner: url.searchParams.get("owner") ?? undefined,
  });

  const visible = listed.skills.filter((summary) => {
    if (summary.status === "published") return true;
    return Boolean(actor.userId) && summary.owner === actor.userId;
  });

  return NextResponse.json({
    skills: visible,
    counts: { ...listed.counts, visible: visible.length },
    invalid: listed.invalid,
    authenticated: Boolean(actor.userId),
    source,
    status: statusFilter,
  });
}
