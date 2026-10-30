import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { loadBioAgentAdminConsole } from "@/lib/ops/biomni/console-data";
import { BIOAGENT_ADMIN_CATALOG } from "@/lib/ops/biomni/catalog";
import type { AdminConsoleSection, ConsoleQuery } from "@/lib/ops/biomni/console-types";

export const dynamic = "force-dynamic";

const SECTIONS = new Set(BIOAGENT_ADMIN_CATALOG.map((entry) => entry.id));
const PRIVATE_NO_STORE = { "Cache-Control": "private, no-store" };

function errorResponse(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers: PRIVATE_NO_STORE });
}

function boundedInteger(raw: string | null, fallback: number, min: number, max: number): number | null {
  if (raw === null || raw === "") return fallback;
  if (!/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= min && value <= max ? value : null;
}

/**
 * Search terms are rejected when out of bounds instead of being silently
 * truncated: a shortened term would quietly change what the numbers count.
 */
function boundedText(raw: string | null, max: number): string | null {
  if (raw === null) return "";
  const value = raw.trim();
  if (value.length > max) return null;
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;
  return value;
}

export async function GET(req: Request) {
  let gate;
  try {
    gate = await requireSuperAdmin(req);
  } catch {
    return errorResponse("admin_console_unavailable", 503);
  }
  if (gate instanceof NextResponse) {
    gate.headers.set("Cache-Control", "private, no-store");
    return gate;
  }

  const url = new URL(req.url);
  const section = url.searchParams.get("section");
  if (!section || !SECTIONS.has(section)) return errorResponse("unsupported_console_section", 400);
  const take = boundedInteger(url.searchParams.get("take"), 25, 1, 100);
  const skip = boundedInteger(url.searchParams.get("skip"), 0, 0, 100_000);
  const days = boundedInteger(url.searchParams.get("days"), 7, 1, 31);
  if (take === null || skip === null || days === null) return errorResponse("invalid_console_paging", 400);
  const q = boundedText(url.searchParams.get("q"), 120);
  const status = boundedText(url.searchParams.get("status"), 40);
  if (q === null || status === null) return errorResponse("invalid_console_query", 400);

  const query: ConsoleQuery = {
    section: section as AdminConsoleSection,
    take,
    skip,
    days,
    q,
    status,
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
    return NextResponse.json({ ...data, admin: gate.admin.username }, { headers: PRIVATE_NO_STORE });
  } catch {
    return errorResponse("admin_console_unavailable", 503);
  }
}
