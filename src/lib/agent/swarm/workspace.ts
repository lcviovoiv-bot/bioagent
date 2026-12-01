/**
 * swarm 共享工作区（对齐 INV-02 §1 E1-3 的 `swarm-workspace` /
 * `swarm-workspace/url`，§4 第 3 条）。
 *
 * 上游只有两个动作：
 *   - `GET /v2/agent/{sid}/swarm-workspace?path=` —— 列一个目录；
 *   - `GET /v2/agent/{sid}/swarm-workspace/url?key=&inline=true|false` —— 换一个
 *     **临时签名 URL** 再去取文件（`L()` 的返回值直接读 `.url`，E1-3 明写）。
 * 所以文件内容从来不由这两个端点直接吐，签名 URL 才是唯一的下载入口。
 *
 * 本文件的三条安全约束（任何一条破掉都是任意文件读取）：
 *
 * 1. **路径逃逸**：`resolve` 之后必须仍在会话目录之下。先拒 `..` 段、再拒绝对路径、
 *    最后做前缀校验 —— 只做 `..` 检查挡不住符号链接和 URL 编码后的变体。
 * 2. **符号链接**：`resolve` 是纯字符串运算，`link -> /etc` 这种目录项能绕过前缀
 *    校验。所以列目录与下载都先 `realpath` 再比对真实根目录。
 * 3. **签名**：HMAC-SHA256(secret, `${key}\n${expires}`)，带过期时间。密钥缺失时
 *    **不**回落到固定默认值（那等于公开密钥），而是让路由返回 503
 *    `url_signing_unavailable` —— 明确拒绝比悄悄变弱安全得多。
 *
 * 副作用（fs）被收进 `WorkspaceFs` 接口：纯函数（路径解析、签名）与 IO 分开，
 * 测试可以用真实临时目录，也可以完全不过磁盘。
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { Dirent } from "node:fs";
import { lstat, readdir, realpath, stat } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";

/** 工作区根目录环境变量；缺省 `<cwd>/.swarm-workspace`。 */
export const WORKSPACE_ROOT_ENV = "BIOMNI_SWARM_WORKSPACE_ROOT";
/** 签名密钥环境变量（首选）。 */
export const URL_SECRET_ENV = "BIOMNI_SWARM_URL_SECRET";
/** 派生签名密钥的备用来源（已部署的 control service token）。 */
export const URL_SECRET_FALLBACK_ENV = "BIOMNI_CONTROL_SERVICE_TOKEN";
/** 签名密钥缺失时的错误码，路由据此返回 503。 */
export const URL_SIGNING_UNAVAILABLE = "url_signing_unavailable" as const;

/** 签名 URL 默认有效期：10 分钟。够用户点开一个文件，又不至于变成永久公开链接。 */
export const SIGNED_URL_TTL_MS = 10 * 60 * 1000;
/** 上限：24 小时。调用方想签更久必须显式传，且被这里夹住。 */
export const SIGNED_URL_MAX_TTL_MS = 24 * 60 * 60 * 1000;

/** 会话 id 的形状与路由的 `ID` 正则一致，避免目录名带 `..` 或分隔符。 */
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** 解析工作区根目录。会话目录是它下面的一级子目录。 */
export function workspaceRoot(env: NodeJS.ProcessEnv = process.env, cwd: string = process.cwd()): string {
  const raw = env[WORKSPACE_ROOT_ENV]?.trim();
  const root = raw && raw.length > 0 ? raw : join(cwd, ".swarm-workspace");
  return resolve(root);
}

/**
 * 一个会话的工作区目录。
 *
 * 每次调用都重新校验 id：调用方可能是路由（已校验）也可能是内部调用（未校验），
 * 把校验放在这里是最省事的"不可能忘"位置。
 */
export function sessionWorkspaceDir(root: string, conversationId: string): string {
  if (!SAFE_ID.test(conversationId)) {
    throw new Error(`invalid conversation id for workspace: ${conversationId.slice(0, 80)}`);
  }
  return resolve(root, conversationId);
}

export type WorkspacePathError = "invalid_path" | "path_escape" | "not_found";

export type WorkspacePathResult =
  | { ok: true; absolute: string; key: string }
  | { ok: false; code: WorkspacePathError };

/**
 * `?path=` / `?key=` → 绝对路径。
 *
 * 接受三种写法，语义都是"相对会话目录"：`""` / `"."`（根）、`a/b.txt`、`/a/b.txt`
 * （前导斜杠按根处理，因为 UI 里拼路径时很容易多一个斜杠，为此报错没有意义）。
 * 拒绝：任何 `..` 段、`\0`、Windows 盘符（`C:`）、以及任何 normalize 后仍跳出根的路径。
 *
 * `key` 与 `path` 用同一个函数：两者都是"工作区内的相对路径"，分开实现就会有
 * 一条入口忘记校验。
 */
export function resolveWorkspacePath(root: string, conversationId: string, rawPath: string | null | undefined): WorkspacePathResult {
  const base = sessionWorkspaceDir(root, conversationId);
  const incoming = typeof rawPath === "string" ? rawPath : "";
  if (incoming.includes("\0")) return { ok: false, code: "invalid_path" };
  const segments = incoming.replace(/^\/+/, "").split("/");
  if (segments.some((segment) => segment === "..")) return { ok: false, code: "path_escape" };
  // 绝对路径（含 Windows 盘符）一律拒：`isAbsolute("/a")` 在 win32 与 posix 上表现不同，
  // 先剥前导斜杠再判，剩下的 `C:` 之类会被 isAbsolute 抓住。
  const stripped = incoming.replace(/^\/+/, "");
  if (isAbsolute(stripped) || /^[A-Za-z]:/.test(stripped)) return { ok: false, code: "invalid_path" };

  const absolute = resolve(base, stripped);
  if (absolute !== base && !absolute.startsWith(base + sep)) return { ok: false, code: "path_escape" };
  const key = relative(base, absolute).split(sep).join("/");
  return { ok: true, absolute, key };
}

/**
 * 真实路径校验：`realpath` 之后必须仍在（真实化的）根之下。
 *
 * 这是唯一能挡住 `link -> /etc` 的检查，所以列目录、下载、签名三个阶段都要过一遍。
 * 目标不存在时返回 `not_found`（路由据此 404，不区分"没有"与"越权"）。
 */
export async function assertRealPathInside(base: string, target: string): Promise<{ ok: true; real: string } | { ok: false; code: WorkspacePathError }> {
  let realBase: string;
  let realTarget: string;
  try {
    realBase = await realpath(base);
  } catch {
    // 工作区根还不存在（第一次访问）：没有可列的东西，按"没有"处理而不是 500。
    return { ok: false, code: "not_found" };
  }
  try {
    realTarget = await realpath(target);
  } catch {
    return { ok: false, code: "not_found" };
  }
  if (realTarget !== realBase && !realTarget.startsWith(realBase + sep)) return { ok: false, code: "path_escape" };
  return { ok: true, real: realTarget };
}

export interface WorkspaceEntry {
  /** 相对会话目录的 key（前端拿它去换签名 URL）。 */
  key: string;
  name: string;
  kind: "file" | "dir";
  size: number;
  /** 修改时间（ISO）；拿不到时为 null。 */
  modified_at: string | null;
}

export interface WorkspaceListing {
  /** 当前目录的相对 key（根为 ""）。 */
  path: string;
  entries: WorkspaceEntry[];
}

/** 目录项排序：目录在前，然后按名字。稳定顺序让 UI 不会每次刷新都跳动。 */
function byDirThenName(a: WorkspaceEntry, b: WorkspaceEntry): number {
  if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
  return a.name.localeCompare(b.name);
}

/**
 * 列一个目录。
 *
 * 单个目录项读不到元数据（并发删除、坏软链）时**跳过该项并继续**，不让一条坏项
 * 把整个 listing 变成 500 —— 用户想看的是目录，不是一条错误提示。
 * 但跳过的项会记一行日志（`console.error`），否则"文件消失了"会变成不可解释现象。
 */
export async function listWorkspace(input: {
  root: string;
  conversationId: string;
  path?: string | null;
}): Promise<{ ok: true; listing: WorkspaceListing } | { ok: false; code: WorkspacePathError }> {
  const resolved = resolveWorkspacePath(input.root, input.conversationId, input.path);
  if (!resolved.ok) return resolved;
  const base = sessionWorkspaceDir(input.root, input.conversationId);
  const real = await assertRealPathInside(base, resolved.absolute);
  if (!real.ok) return real;

  let dirents: Dirent[];
  try {
    dirents = await readdir(real.real, { withFileTypes: true, encoding: "utf8" });
  } catch (error) {
    console.error("swarm_workspace_readdir_failed", { key: resolved.key, error: String(error).slice(0, 200) });
    return { ok: false, code: "not_found" };
  }

  const entries: WorkspaceEntry[] = [];
  for (const dirent of dirents) {
    const name = dirent.name;
    const key = resolved.key ? `${resolved.key}/${name}` : name;
    const absolute = join(real.real, name);
    // 软链可能是逃逸入口：先 lstat 看是不是链接，再用真实路径复核。
    if (dirent.isSymbolicLink()) {
      const checked = await assertRealPathInside(base, absolute);
      if (!checked.ok) {
        console.error("swarm_workspace_symlink_skipped", { key, code: checked.code });
        continue;
      }
    }
    const kind: WorkspaceEntry["kind"] = dirent.isDirectory() ? "dir" : "file";
    let size = 0;
    let modified: string | null = null;
    try {
      const info = await stat(absolute);
      size = kind === "file" ? info.size : 0;
      modified = info.mtime.toISOString();
    } catch (error) {
      console.error("swarm_workspace_stat_failed", { key, error: String(error).slice(0, 200) });
      continue;
    }
    entries.push({ key, name, kind, size, modified_at: modified });
  }
  entries.sort(byDirThenName);
  return { ok: true, listing: { path: resolved.key, entries } };
}

/**
 * 下载目标的解析（签名 URL 用）。
 *
 * 与 `listWorkspace` 同一条路径校验链，额外要求**必须是普通文件**：对目录发
 * Content-Disposition 只会得到一个浏览器无法处理的响应。`lstat` 判 `isSymbolicLink`
 * 后仍走 `realpath` 复核，理由同上。
 */
export async function resolveDownloadTarget(input: {
  root: string;
  conversationId: string;
  key: string;
}): Promise<{ ok: true; absolute: string; name: string; size: number } | { ok: false; code: WorkspacePathError }> {
  const resolved = resolveWorkspacePath(input.root, input.conversationId, input.key);
  if (!resolved.ok) return resolved;
  if (!resolved.key) return { ok: false, code: "invalid_path" };
  const base = sessionWorkspaceDir(input.root, input.conversationId);
  const real = await assertRealPathInside(base, resolved.absolute);
  if (!real.ok) return real;
  try {
    const info = await stat(real.real);
    if (!info.isFile()) return { ok: false, code: "invalid_path" };
    const link = await lstat(resolved.absolute);
    if (link.isSymbolicLink()) {
      // 软链已经通过 realpath 复核，说明它指向工作区内；允许读，但记一行便于审计。
      console.error("swarm_workspace_symlink_download", { key: resolved.key });
    }
    return { ok: true, absolute: real.real, name: basename(real.real), size: info.size };
  } catch {
    return { ok: false, code: "not_found" };
  }
}

/* ---------------------------------------------------------------- *
 * 签名 URL
 * ---------------------------------------------------------------- */

/**
 * 签名密钥。
 *
 * 首选 `BIOMNI_SWARM_URL_SECRET`；否则用 `BIOMNI_CONTROL_SERVICE_TOKEN` 派生
 * （`sha256("biomni-swarm-url:" + token)`），这样没单独配密钥的部署也能工作，而
 * 两个都没配时**返回 null**。绝不使用固定默认值：那会让所有部署共享同一个密钥，
 * 一个部署泄露 = 全部部署可伪造。
 */
export function urlSigningSecret(env: NodeJS.ProcessEnv = process.env): string | null {
  const direct = env[URL_SECRET_ENV]?.trim();
  if (direct && direct.length >= 16) return direct;
  const fallback = env[URL_SECRET_FALLBACK_ENV]?.trim();
  if (fallback && fallback.length >= 16) {
    return createHash("sha256").update(`biomni-swarm-url:${fallback}`).digest("hex");
  }
  return null;
}

/** 签名载荷：`key\nexpires`。把过期时间签进去，改过期时间就等于改签名。 */
function signingPayload(key: string, expiresAtMs: number): string {
  return `${key}\n${expiresAtMs}`;
}

export function signWorkspaceKey(input: { key: string; expiresAtMs: number; secret: string }): string {
  return createHmac("sha256", input.secret).update(signingPayload(input.key, input.expiresAtMs)).digest("hex");
}

export type SignedUrlVerdict =
  | { ok: true; key: string; expiresAtMs: number }
  | { ok: false; code: "missing_signature" | "bad_signature" | "expired" | "invalid_key" };

/**
 * 校验签名。
 *
 * 顺序刻意是「先验签、后判过期」：反过来，一个过期但签名错的请求会得到
 * `expired`，等于告诉攻击者"密钥猜对了"。验签用 `timingSafeEqual`（等长比较，
 * 长度不同直接判失败——`timingSafeEqual` 会对不等长抛错）。
 */
export function verifyWorkspaceSignature(input: {
  key: string;
  expires: string | null | undefined;
  signature: string | null | undefined;
  secret: string;
  now?: number;
}): SignedUrlVerdict {
  const key = typeof input.key === "string" ? input.key : "";
  if (!key) return { ok: false, code: "invalid_key" };
  if (!input.signature) return { ok: false, code: "missing_signature" };
  const expiresAtMs = Number(input.expires);
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= 0) return { ok: false, code: "bad_signature" };
  const expected = signWorkspaceKey({ key, expiresAtMs: Math.floor(expiresAtMs), secret: input.secret });
  const given = input.signature.toLowerCase();
  if (given.length !== expected.length) return { ok: false, code: "bad_signature" };
  if (!timingSafeEqual(Buffer.from(expected, "utf8"), Buffer.from(given, "utf8"))) {
    return { ok: false, code: "bad_signature" };
  }
  const now = input.now ?? Date.now();
  if (Math.floor(expiresAtMs) <= now) return { ok: false, code: "expired" };
  return { ok: true, key, expiresAtMs: Math.floor(expiresAtMs) };
}

/**
 * 签发一个指向同族下载路由的 URL。
 *
 * 路径固定为 `/api/agent/{conversationId}/swarm-workspace/file`（签名 URL 从不指向
 * 外部域名，也不接受调用方指定路径），这样下载端点只需要"验签 + 校验 key"，
 * 不需要再判"这张签名是给谁的"。
 */
export function signedWorkspaceUrl(input: {
  conversationId: string;
  key: string;
  secret: string;
  ttlMs?: number;
  inline?: boolean;
  now?: number;
}): { url: string; expires_at: string; file: string } {
  const now = input.now ?? Date.now();
  const ttl = Math.min(SIGNED_URL_MAX_TTL_MS, Math.max(1_000, Math.floor(input.ttlMs ?? SIGNED_URL_TTL_MS)));
  const expiresAtMs = now + ttl;
  const signature = signWorkspaceKey({ key: input.key, expiresAtMs, secret: input.secret });
  const query = new URLSearchParams({
    key: input.key,
    expires: String(expiresAtMs),
    signature,
    ...(input.inline ? { inline: "true" } : {}),
  });
  return {
    url: `/api/agent/${encodeURIComponent(input.conversationId)}/swarm-workspace/file?${query.toString()}`,
    expires_at: new Date(expiresAtMs).toISOString(),
    file: input.key,
  };
}

/**
 * `inline` 只影响 `Content-Disposition`（E1-3 的 `inline=true|false`）。
 *
 * 文件名做保守转义：`"` 与换行会破坏头部结构，`;` 会让 `filename*` 解析错位。
 * 非 ASCII 走 RFC 5987 的 `filename*`，同时保留一个 ASCII 兜底名——老浏览器只认前者
 * 里的 ASCII 那个。
 */
export function contentDisposition(kind: "inline" | "attachment", name: string): string {
  const safeAscii = name.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_").replace(/[\r\n;]/g, "_");
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${kind}; filename="${safeAscii}"; filename*=UTF-8''${encoded}`;
}
