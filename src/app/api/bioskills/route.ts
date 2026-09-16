import { NextResponse } from "next/server";
import {
  getBioskillsIndex,
  searchBioskills,
  verifyBioskillsRegistryAlignment,
} from "@/lib/pipelines/bioskills";

export const dynamic = "force-dynamic";

/** Read-only BioSkills index: list or search the 185 upstream bioskills subset. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const q = url.searchParams.get("q")?.trim() ?? "";
  const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit") ?? "10") || 10));
  const includeProprietary = url.searchParams.get("includeProprietary") === "1";
  const meta = url.searchParams.get("meta") === "1";

  if (meta) {
    const alignment = verifyBioskillsRegistryAlignment();
    return NextResponse.json({
      root: "upstream/biomaster/.opencode/bioskills",
      alignment,
      refresh: "npm run bioskills:index",
      upstreamRefresh: "git submodule update --init --recursive upstream/biomaster",
    });
  }

  if (q) {
    const hits = searchBioskills(q, { limit, includeProprietary });
    return NextResponse.json({
      query: q,
      count: hits.length,
      skills: hits.map(({ skillPath: _p, ...rest }) => rest),
    });
  }

  const all = getBioskillsIndex();
  const skills = (includeProprietary ? all : all.filter((s) => s.shipped && !s.proprietary)).slice(0, limit);
  return NextResponse.json({
    count: skills.length,
    total: all.length,
    skills: skills.map(({ skillPath: _p, ...rest }) => rest),
  });
}
