import { NextResponse } from "next/server";
import { buildLlmsTxt } from "@/lib/docs/content";

export const dynamic = "force-static";

export async function GET() {
  return new NextResponse(buildLlmsTxt("https://bioagent.cloud"), {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
    },
  });
}
