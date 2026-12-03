/**
 * 文件夹导入的读取边界。
 *
 * `POST /api/know-how/imports/folder` 要读**服务器本地**的一个目录。这在多租户
 * 服务里是最容易变成任意文件读取的入口，所以这里立三条硬线：
 *
 * 1. **根目录白名单**：只允许读取 `BIOMNI_KNOWHOW_IMPORT_ROOT` 列出的根（用平台
 *    路径分隔符分隔）之下的路径。未配置时白名单为空 ⇒ 只接受「内联 files」的
 *    导入方式，任何目录路径都被拒。这样默认部署不具备文件系统读能力。
 * 2. **符号链接不算穿墙**：先 `realpath` 再比较前缀，`root/link -> /etc` 会被判
 *    成越界（比较的是解析后的真路径）。
 * 3. **体积与内容限额**：单文件 2MB、总数 400、合计 20MB；含 NUL 的二进制直接
 *    跳过并记录，不做 base64 塞进 JSON —— 技能包是文本包，二进制进去只会让
 *    kernel 落盘出一个不可执行的文件。
 */
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { delimiter, join, relative, resolve, sep } from "node:path";

export const IMPORT_ROOT_ENV = "BIOMNI_KNOWHOW_IMPORT_ROOT";

export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
export const MAX_FILES = 400;

const IGNORED_DIRS = new Set([".git", "node_modules", "__pycache__", ".venv", "venv", ".ipynb_checkpoints", ".next"]);
const IGNORED_FILES = new Set([".DS_Store", "Thumbs.db"]);

export function importRoots(): string[] {
  const raw = (process.env[IMPORT_ROOT_ENV] || "").trim();
  if (!raw) return [];
  return raw
    .split(delimiter)
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      try {
        return realpathSync(resolve(entry));
      } catch {
        return resolve(entry);
      }
    });
}

function within(child: string, parent: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !rel.includes(`..${sep}`) && !resolve(rel).startsWith(".."));
}

export interface FolderReadFailure {
  ok: false;
  reason: "root_not_allowed" | "not_found" | "not_directory" | "empty" | "too_large";
  message: string;
}

export interface FolderReadSuccess {
  ok: true;
  /** 相对路径 → 正文。 */
  files: Record<string, string>;
  skipped: string[];
  bytes: number;
}

/**
 * 读一个导入目录。`path` 必须在白名单根之内（含根本身）。
 */
export function readImportFolder(rawPath: string): FolderReadSuccess | FolderReadFailure {
  const roots = importRoots();
  if (roots.length === 0) {
    return {
      ok: false,
      reason: "root_not_allowed",
      message: `未配置 ${IMPORT_ROOT_ENV}，拒绝读取本地目录`,
    };
  }
  const requested = resolve(rawPath);
  if (!existsSync(requested)) return { ok: false, reason: "not_found", message: "目录不存在" };
  let real: string;
  try {
    real = realpathSync(requested);
  } catch {
    return { ok: false, reason: "not_found", message: "目录不可读" };
  }
  if (!roots.some((root) => within(real, root))) {
    return { ok: false, reason: "root_not_allowed", message: "目录不在允许的导入根之内" };
  }
  let stat;
  try {
    stat = statSync(real);
  } catch {
    return { ok: false, reason: "not_found", message: "目录不可读" };
  }
  if (!stat.isDirectory()) return { ok: false, reason: "not_directory", message: "路径不是目录" };

  const files: Record<string, string> = {};
  const skipped: string[] = [];
  let total = 0;

  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (Object.keys(files).length >= MAX_FILES) return;
      const absolute = join(dir, entry.name);
      const rel = relative(real, absolute).split(sep).join("/");
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) {
          skipped.push(`${rel}/`);
          continue;
        }
        walk(absolute);
        continue;
      }
      if (!entry.isFile() || IGNORED_FILES.has(entry.name)) {
        skipped.push(rel);
        continue;
      }
      let size = 0;
      try {
        size = statSync(absolute).size;
      } catch {
        skipped.push(rel);
        continue;
      }
      if (size > MAX_FILE_BYTES || total + size > MAX_TOTAL_BYTES) {
        skipped.push(rel);
        continue;
      }
      let text: string;
      try {
        text = readFileSync(absolute, "utf-8");
      } catch {
        skipped.push(rel);
        continue;
      }
      if (text.includes("\u0000")) {
        skipped.push(rel);
        continue;
      }
      files[rel] = text;
      total += size;
    }
  };

  try {
    walk(real);
  } catch {
    return { ok: false, reason: "not_found", message: "目录遍历失败" };
  }
  if (Object.keys(files).length === 0) {
    return { ok: false, reason: "empty", message: "目录里没有可导入的文本文件" };
  }
  return { ok: true, files, skipped, bytes: total };
}

/**
 * 扫描结果文件夹，只回相对路径（不读正文）。`apply-result-folder` 判定交付物
 * 齐不齐只需要路径，读正文既慢又多一份泄漏面。
 */
export function scanResultFolder(rawPath: string): { ok: true; paths: string[] } | FolderReadFailure {
  const roots = importRoots();
  const requested = resolve(rawPath);
  if (!existsSync(requested)) return { ok: false, reason: "not_found", message: "目录不存在" };
  let real: string;
  try {
    real = realpathSync(requested);
  } catch {
    return { ok: false, reason: "not_found", message: "目录不可读" };
  }
  // 结果文件夹与导入文件夹共用白名单；白名单为空时只接受内联 path 列表。
  if (roots.length > 0 && !roots.some((root) => within(real, root))) {
    return { ok: false, reason: "root_not_allowed", message: "目录不在允许的导入根之内" };
  }
  if (roots.length === 0) {
    return { ok: false, reason: "root_not_allowed", message: `未配置 ${IMPORT_ROOT_ENV}，请直接提交 paths 列表` };
  }
  const paths: string[] = [];
  const walk = (dir: string, depth: number): void => {
    if (depth > 8) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const absolute = join(dir, entry.name);
      const rel = relative(real, absolute).split(sep).join("/");
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        walk(absolute, depth + 1);
        continue;
      }
      if (entry.isFile()) paths.push(rel);
    }
  };
  try {
    walk(real, 0);
  } catch {
    return { ok: false, reason: "not_found", message: "目录遍历失败" };
  }
  return { ok: true, paths: paths.sort() };
}
