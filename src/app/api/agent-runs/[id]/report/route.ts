import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { buildReport, renderReportHtml } from "@/lib/agent/runtime/run-report";

export const dynamic = "force-dynamic";

/**
 * Read-only run report: `GET /api/agent-runs/[id]/report`.
 *
 * Returns JSON by default; `?format=html` (or an `Accept: text/html` header)
 * returns the same report structure rendered as self-contained HTML. Both come
 * from the single `buildReport` source, so they cannot disagree.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof Response) return userId;

  const { id } = await ctx.params;
  let report: Awaited<ReturnType<typeof buildReport>>;
  try {
    report = await buildReport(userId, id);
  } catch {
    return NextResponse.json(
      { error: "report_unavailable" },
      { status: 500, headers: { "cache-control": "private, no-store", "x-content-type-options": "nosniff" } },
    );
  }
  if (report === null) return NextResponse.json({ error: "run_not_found" }, { status: 404 });

  const url = new URL(req.url);
  const wantsHtml = url.searchParams.get("format") === "html" || /text\/html/.test(req.headers.get("accept") ?? "");

  const headers = new Headers({
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
    "content-disposition": "inline",
  });

  if (wantsHtml) {
    headers.set("content-type", "text/html; charset=utf-8");
    return new NextResponse(renderReportHtml(report), { status: 200, headers });
  }

  headers.set("content-type", "application/json; charset=utf-8");
  return new NextResponse(JSON.stringify(report), { status: 200, headers });
}
