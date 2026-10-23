import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { loadBioAgentAdminConsole } from "@/lib/ops/biomni/console-data";
import { BIOAGENT_ADMIN_CATALOG } from "@/lib/ops/biomni/catalog";
import type { AdminConsoleSection, ConsoleQuery } from "@/lib/ops/biomni/console-types";

export const dynamic = "force-dynamic";

const SECTIONS = new Set(BIOAGENT_ADMIN_CATALOG.map((entry) => entry.id));

function boundedInteger(raw: string | null, fallback: number, min: number, max: number): number | null {
  if (raw === null || raw === "") return fallback;
  if (!/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= min && value <= max ? value : null;
}

export async function GET(req: Request) {
  const gate = await requireSuperAdmin(req);
  if (gate instanceof NextResponse) return gate;

  const url = new URL(req.url);
  const section = url.searchParams.get("section");
  if (!section || !SECTIONS.has(section)) return NextResponse.json({ error: "unsupported_console_section" }, { status: 400 });
  const take = boundedInteger(url.searchParams.get("take"), 25, 1, 100);
  const skip = boundedInteger(url.searchParams.get("skip"), 0, 0, 100_000);
  const days = boundedInteger(url.searchParams.get("days"), 7, 1, 31);
  if (take === null || skip === null || days === null) return NextResponse.json({ error: "invalid_console_paging" }, { status: 400 });

  const query: ConsoleQuery = {
    section: section as AdminConsoleSection,
    take,
    skip,
    days,
    q: (url.searchParams.get("q") ?? "").trim().slice(0, 120),
    status: (url.searchParams.get("status") ?? "").trim().slice(0, 40),
  };

  try {
    const data = await loadBioAgentAdminConsole(prisma, query);
    await prisma.opsAudit.create({
      data: {
        adminUserId: gate.admin.id,
        action: "bioagent.admin.read",
        note: `section=${query.section}; take=${take}; skip=${skip}`,
      },
    });
    return NextResponse.json({ ...data, admin: gate.admin.username }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "admin_console_unavailable" }, { status: 503 });
  }
}
