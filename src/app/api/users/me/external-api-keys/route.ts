import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { GET as listApiKeys, POST as createApiKey } from "@/app/api/settings/api-keys/route";
import { DELETE as revokeApiKey } from "@/app/api/settings/api-keys/[id]/route";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;

/**
 * `GET/POST/DELETE /api/users/me/external-api-keys`
 *
 * Delegates directly to `/api/settings/api-keys` and `/api/settings/api-keys/[id]`.
 * Plaintext keys are never returned on GET; only returned once on POST.
 */
export async function GET(req: Request) {
  return listApiKeys(req);
}

export async function POST(req: Request) {
  return createApiKey(req);
}

export async function DELETE(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", NO_STORE["Cache-Control"]);
    return userId;
  }

  const url = new URL(req.url);
  let id = (url.searchParams.get("id") || url.searchParams.get("key_id") || "").trim();
  if (!id) {
    const body = (await req.json().catch(() => null)) as { id?: unknown; key_id?: unknown } | null;
    const raw = body?.id ?? body?.key_id;
    id = typeof raw === "string" ? raw.trim() : "";
  }
  if (!id) {
    return NextResponse.json({ error: "key_id_required" }, { status: 400, headers: NO_STORE });
  }

  return revokeApiKey(req, { params: Promise.resolve({ id }) });
}
