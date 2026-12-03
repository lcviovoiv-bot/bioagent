/**
 * A08 — 服务端本地状态存储（无 schema 变更的过渡实现）
 *
 * 为什么存在：INV-07 §1.4 证明上游 changelog 已读状态**只存 localStorage**，因此
 * 「跨设备 last_read_at 合规留痕」必须新表；但 A08 的写入边界禁止改
 * `prisma/schema.prisma`（归 INT 合并）。在 `prisma/migrations-draft/A08.prisma.snippet`
 * 落地前，用户级小状态（听写语言偏好、changelog 已读回执、扩展偏好、注销/导出作业）
 * 统一写本机受控目录，接口契约与未来表结构一一对应，迁移只需换存储实现。
 *
 * 硬约束：
 *  - 文件名只接受 `[A-Za-z0-9._-]`，用户主键一律 sha256 后再落盘（不把 uid/手机号写进路径）；
 *  - 写入走 临时文件 + rename 原子替换，权限 0600；
 *  - 根目录默认 `<cwd>/.data/biomni-state`，可用 `BIOMNI_STATE_DIR` 覆盖（测试隔离用）；
 *  - 路径逃逸（`..`、绝对路径）一律抛错，不做「尽量修复」。
 */
import { createHash, randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";

export const STATE_ROOT_ENV = "BIOMNI_STATE_DIR";

export function stateRoot(): string {
  const configured = process.env[STATE_ROOT_ENV]?.trim();
  return configured ? resolve(configured) : join(process.cwd(), ".data", "biomni-state");
}

/** 只允许单层、无点号歧义的段名；任何用户输入先经 `hashedKey`。 */
function safeSegment(value: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value)) throw new Error("state_segment_invalid");
  return value;
}

export function statePath(...segments: string[]): string {
  if (segments.length === 0) throw new Error("state_segment_invalid");
  const root = stateRoot();
  const full = join(root, ...segments.map(safeSegment));
  const prefix = root.endsWith(sep) ? root : `${root}${sep}`;
  if (!full.startsWith(prefix)) throw new Error("state_path_escape");
  return full;
}

/** 把用户主键/任意 id 映射为不可逆文件名，避免 PII 出现在磁盘路径上。 */
export function hashedKey(id: string): string {
  if (typeof id !== "string" || id.length === 0 || id.length > 256) throw new Error("state_key_invalid");
  return createHash("sha256").update(id).digest("hex");
}

export async function readStateJson<T>(segments: string[]): Promise<T | null> {
  try {
    const raw = await readFile(statePath(...segments), "utf8");
    return JSON.parse(raw) as T;
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return null;
    // 损坏的 JSON 不能当成"没有状态"：向上抛，由调用方决定 fail-closed。
    throw error;
  }
}

export async function writeStateJson(segments: string[], value: unknown): Promise<void> {
  const target = statePath(...segments);
  const directory = target.slice(0, target.lastIndexOf(sep));
  await mkdir(directory, { recursive: true });
  const temporary = `${target}.${randomBytes(8).toString("hex")}.tmp`;
  await writeFile(temporary, JSON.stringify(value), { encoding: "utf8", mode: 0o600 });
  await rename(temporary, target);
  // rename 保留临时文件权限；再显式收一次，避免 umask 差异。
  await chmod(target, 0o600).catch(() => undefined);
}

/** 二进制写入（头像等小对象）；同样是 临时文件 + rename + 0600。 */
export async function writeStateBytes(segments: string[], bytes: Uint8Array): Promise<void> {
  const target = statePath(...segments);
  const directory = target.slice(0, target.lastIndexOf(sep));
  await mkdir(directory, { recursive: true });
  const temporary = `${target}.${randomBytes(8).toString("hex")}.tmp`;
  await writeFile(temporary, bytes, { mode: 0o600 });
  await rename(temporary, target);
  await chmod(target, 0o600).catch(() => undefined);
}

export async function readStateBytes(segments: string[]): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await readFile(statePath(...segments)));
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
}

export async function deleteStateFile(segments: string[]): Promise<void> {
  await unlink(statePath(...segments)).catch((error: unknown) => {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return;
    throw error;
  });
}

/** 列出某目录下的文件（不含子目录），用于后台作业扫描。目录不存在返回空数组。 */
export async function listStateDir(segments: string[]): Promise<string[]> {
  try {
    const entries = await readdir(statePath(...segments), { withFileTypes: true });
    return entries.filter((entry) => entry.isFile() && !entry.name.endsWith(".tmp")).map((entry) => entry.name);
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return [];
    throw error;
  }
}
