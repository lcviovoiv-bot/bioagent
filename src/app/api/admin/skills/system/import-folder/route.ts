import { NextResponse } from "next/server";
import { adminRead, adminWrite, adminWriteError, inAdminWriteTx } from "@/lib/admin/surface/gate";
import {
  ImportPathRejected,
  ImportRootNotConfigured,
  allowedImportRoots,
  readFolderImports,
  recordFolderImport,
  scanSkillFolder,
} from "@/lib/admin/surface/skills";
import { fail, readJsonObject } from "@/lib/admin/surface/http";

export const dynamic = "force-dynamic";

/**
 * `GET|POST /api/admin/skills/system/import-folder` —— 对应上游同名端点。
 *
 * 这个端点的危险面很直接：管理员给一个路径，服务端去读盘。因此：
 *   1. 必须显式配置 `BIOGENIUS_SKILL_IMPORT_ROOTS`，未配置直接 409，不猜默认目录；
 *   2. 路径必须 realpath 落在允许根目录内（挡住 `..` 与符号链接穿越）；
 *   3. 只读枚举 `*.md`，最深 2 层、最多 500 个，**不搬文件、不执行内容**；
 *   4. GET 看历史登记；POST 默认干跑（`dryRun` 缺省为 true），显式传 false 才落记录。
 */
export async function GET(req: Request) {
  const gate = await adminRead(req, "admin.skills.system.import-folder.read");
  if (gate instanceof NextResponse) return gate;
  return NextResponse.json({
    imports: await readFolderImports(),
    allowedRoots: allowedImportRoots(),
    notice: "只登记导入来源与文件清单，不复制文件、不解析技能正文。",
  });
}

export async function POST(req: Request) {
  const gate = await adminWrite(req);
  if (gate instanceof NextResponse) return gate;
  const body = await readJsonObject(req);
  if (!body) return fail("invalid_body");
  const path = typeof body.path === "string" ? body.path : "";
  if (!path) return fail("path_required");
  const dryRun = body.dryRun !== false;

  let scanned: { resolvedPath: string; files: string[] };
  try {
    scanned = scanSkillFolder(path);
  } catch (error) {
    if (error instanceof ImportRootNotConfigured) return fail("skill_import_root_not_configured", 409);
    if (error instanceof ImportPathRejected) return fail(error.reason, 400);
    return fail("scan_failed", 500);
  }

  if (dryRun) {
    return NextResponse.json({
      dryRun: true,
      resolvedPath: scanned.resolvedPath,
      fileCount: scanned.files.length,
      files: scanned.files.slice(0, 200),
    });
  }

  try {
    const record = {
      path: scanned.resolvedPath,
      fileCount: scanned.files.length,
      files: scanned.files.slice(0, 200),
      adminUserId: gate.credential.adminId,
      importedAt: new Date().toISOString(),
    };
    const result = await inAdminWriteTx(
      gate,
      "admin.skills.system.import-folder.record",
      async (tx) => recordFolderImport(tx, { record }),
      `path=${scanned.resolvedPath}`,
    );
    return NextResponse.json({ dryRun: false, recorded: record, version: result.version }, { status: 201 });
  } catch (error) {
    return adminWriteError(error);
  }
}
