import { NextResponse } from "next/server";
import { actorFrom } from "@/lib/skills/know-how-http";
import { DENIAL_MESSAGES, decidePublish } from "@/lib/skills/know-how-permissions";
import {
  isKnowHowStatus,
  isValidSkillId,
  normalizeRelativePath,
  parseKnowHowDocument,
  summarize,
} from "@/lib/skills/know-how";
import { saveSkill } from "@/lib/skills/know-how-store";
import { readImportFolder } from "@/lib/skills/know-how-import";

/**
 * POST /api/know-how/imports/folder
 *
 * 两种载荷，一条路径：
 * - `{"folder":"/abs/path"}`：读服务器本地目录（须在 `BIOMNI_KNOWHOW_IMPORT_ROOT`
 *   白名单内，见 `know-how-import.ts`）。
 * - `{"files":{"SKILL.md":"…","scripts/x.py":"…"}}`：客户端直接把文件夹内容发上来
 *   （浏览器 `webkitdirectory` 就是这条），不触发任何本地读。
 *
 * 两条都要过同一个 `parseKnowHowDocument`，所以「导入的包」与「官方包」在形态上
 * 不可能分叉。默认落 `private`：导入不等于发布，发布是另一个动作。
 */
export async function POST(req: Request) {
  const actor = await actorFrom(req);
  if (!actor.userId) {
    return NextResponse.json(
      { error: DENIAL_MESSAGES.unauthenticated, reason: "unauthenticated" },
      { status: 401 },
    );
  }

  let body: {
    id?: unknown;
    folder?: unknown;
    files?: unknown;
    entrypoint?: unknown;
    status?: unknown;
    name?: unknown;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "请求格式错误", reason: "invalid_body" }, { status: 400 });
  }

  let files: Record<string, string> = {};
  let skipped: string[] = [];
  let folder: string | null = null;

  if (body.files && typeof body.files === "object" && !Array.isArray(body.files)) {
    for (const [rawPath, value] of Object.entries(body.files as Record<string, unknown>)) {
      if (typeof value !== "string") continue;
      const safe = normalizeRelativePath(rawPath);
      if (!safe) {
        skipped.push(rawPath);
        continue;
      }
      files[safe] = value;
    }
  } else if (typeof body.folder === "string" && body.folder.trim()) {
    const read = readImportFolder(body.folder.trim());
    if (!read.ok) {
      return NextResponse.json({ error: read.message, reason: read.reason }, { status: 400 });
    }
    files = read.files;
    skipped = read.skipped;
    folder = body.folder.trim();
  }

  if (Object.keys(files).length === 0) {
    return NextResponse.json(
      { error: "需要 folder 或非空 files", reason: "no_input" },
      { status: 400 },
    );
  }

  const requestedId =
    typeof body.id === "string" && body.id.trim()
      ? body.id.trim()
      : folder
        ? folder.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || ""
        : "";
  if (!isValidSkillId(requestedId)) {
    return NextResponse.json(
      { error: `id 非法：${JSON.stringify(requestedId)}（需字母数字开头，仅 . _ -）`, reason: "invalid_id" },
      { status: 422 },
    );
  }

  const requestedStatus = body.status === undefined ? "private" : body.status;
  if (!isKnowHowStatus(requestedStatus)) {
    return NextResponse.json(
      { error: "status 只能是 private / pending_publication / published", reason: "invalid_status" },
      { status: 400 },
    );
  }
  if (requestedStatus === "published") {
    const publish = decidePublish(actor);
    if (!publish.ok) {
      return NextResponse.json(
        { error: "导入时不能直接置为已发布，请走 request-publication", reason: "not_reviewer" },
        { status: 403 },
      );
    }
  }

  const parsed = parseKnowHowDocument(
    {
      id: requestedId,
      ...(typeof body.entrypoint === "string" ? { entrypoint: body.entrypoint } : {}),
      status: requestedStatus,
      files: Object.fromEntries(Object.entries(files).map(([p, text]) => [p, { chars: text.length, text }])),
      owner: actor.userId,
      org_visibility: requestedStatus === "published" ? "public" : "private",
      _meta: {
        skill: requestedId,
        ...(typeof body.name === "string" ? { name: body.name } : {}),
        source: folder ? "folder" : "inline",
      },
    },
    { id: requestedId, defaultStatus: "private" },
  );
  if (!parsed.ok) {
    return NextResponse.json(
      { error: parsed.message, reason: parsed.reason },
      { status: 422 },
    );
  }

  const saved = saveSkill(parsed.document);
  return NextResponse.json(
    {
      skill: summarize(parsed.document),
      imported: Object.keys(files).length,
      skipped,
      warnings: parsed.warnings,
      path: saved.path,
    },
    { status: 201 },
  );
}
