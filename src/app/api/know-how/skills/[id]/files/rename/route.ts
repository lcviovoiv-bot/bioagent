import { NextResponse } from "next/server";
import { actorFrom, denialResponse, loadOr404 } from "@/lib/skills/know-how-http";
import { decideMutate, decideRead } from "@/lib/skills/know-how-permissions";
import { normalizeRelativePath, summarize } from "@/lib/skills/know-how";
import { saveSkill } from "@/lib/skills/know-how-store";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * `GET /api/know-how/skills/[id]/files/rename`
 *
 * Matches upstream `401 unauthorized` probe semantics: unauthenticated calls
 * fail with 401; authenticated GETs fail closed with 405 unless a literal
 * `rename` file exists in a readable skill package.
 */
export async function GET(req: Request, { params }: Params) {
  const actor = await actorFrom(req);
  if (!actor.userId) {
    return denialResponse({ reason: "unauthenticated", status: 401 });
  }
  const { id } = await params;
  const loaded = loadOr404(id);
  if (!loaded.ok) return loaded.response;
  const decision = decideRead(actor, loaded.document);
  if (!decision.ok) return denialResponse(decision);
  const literal = loaded.document.files["rename"];
  if (!literal) {
    return NextResponse.json(
      { error: "use POST or PATCH to rename a skill file", reason: "method_not_allowed" },
      { status: 405, headers: { Allow: "POST, PATCH" } },
    );
  }
  return NextResponse.json({
    id: loaded.document.id,
    path: "rename",
    chars: literal.chars,
    bytes: new TextEncoder().encode(literal.text).length,
    text: literal.text,
  });
}

async function handleRename(req: Request, { params }: Params) {
  const actor = await actorFrom(req);
  if (!actor.userId) {
    return denialResponse({ reason: "unauthenticated", status: 401 });
  }
  const { id } = await params;
  const loaded = loadOr404(id);
  if (!loaded.ok) return loaded.response;

  const gate = decideMutate(actor, loaded.document);
  if (!gate.ok) return denialResponse(gate);

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "invalid_body", reason: "invalid_body" }, { status: 400 });
  }

  const from = normalizeRelativePath(body.from ?? body.old_path ?? body.oldPath ?? body.source ?? body.path);
  const to = normalizeRelativePath(body.to ?? body.new_path ?? body.newPath ?? body.target ?? body.new_name);
  if (!from || !to) {
    return NextResponse.json({ error: "invalid_path", reason: "invalid_path" }, { status: 400 });
  }

  const existing = loaded.document.files[from];
  if (!existing) {
    return NextResponse.json({ error: `文件不存在：${from}`, reason: "not_found" }, { status: 404 });
  }

  if (from === to) {
    return NextResponse.json({
      skill: summarize(loaded.document),
      from,
      to,
      entrypoint: loaded.document.entrypoint,
      changed: false,
    });
  }

  if (loaded.document.files[to]) {
    return NextResponse.json({ error: `目标文件已存在：${to}`, reason: "conflict" }, { status: 409 });
  }

  const nextFiles = { ...loaded.document.files };
  delete nextFiles[from];
  nextFiles[to] = existing;

  const nextEntrypoint = loaded.document.entrypoint === from ? to : loaded.document.entrypoint;
  const nextDoc = {
    ...loaded.document,
    entrypoint: nextEntrypoint,
    files: nextFiles,
  };
  const saved = saveSkill(nextDoc);
  return NextResponse.json({
    skill: summarize(nextDoc),
    from,
    to,
    entrypoint: nextDoc.entrypoint,
    changed: true,
    path: saved.path,
  });
}

export async function POST(req: Request, ctx: Params) {
  return handleRename(req, ctx);
}

export async function PATCH(req: Request, ctx: Params) {
  return handleRename(req, ctx);
}
