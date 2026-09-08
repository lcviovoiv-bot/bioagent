import { existsSync, mkdirSync } from "fs";
import { join } from "path";

export const RESULT_ZIP_MAX_BYTES = 80 * 1024 * 1024; // 80MB
export const RESULT_ZIP_DIR = "uploads/test-results";

const ZIP_MIMES = new Set([
  "application/zip",
  "application/x-zip-compressed",
  "application/octet-stream",
]);

export function resultZipAbsPath(relativePath: string) {
  return join(process.cwd(), relativePath);
}

export function ensureResultZipDir(sessionId: string) {
  const dir = join(process.cwd(), RESULT_ZIP_DIR, sessionId);
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function isZipUpload(fileName: string, mime: string) {
  const lower = (fileName || "").toLowerCase();
  const okExt = lower.endsWith(".zip");
  const okMime = !mime || ZIP_MIMES.has(mime) || mime === "application/x-zip";
  return okExt && okMime;
}

export function resultZipExists(relativePath: string) {
  if (!relativePath) return false;
  return existsSync(resultZipAbsPath(relativePath));
}

export function serializeResultZipMeta(row: {
  resultZipPath?: string | null;
  resultZipName?: string | null;
  resultZipUploadedAt?: Date | null;
  id: string;
}) {
  if (!row.resultZipPath || !resultZipExists(row.resultZipPath)) {
    return null;
  }
  return {
    name: row.resultZipName || "测试结果.zip",
    uploadedAt: row.resultZipUploadedAt?.toISOString() ?? null,
    path: row.resultZipPath,
    opsDownloadUrl: `/api/ops/test-orders/${row.id}/result-zip`,
  };
}
