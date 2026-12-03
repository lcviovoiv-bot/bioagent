/**
 * 往「已捕获的 Atlas 应用」里补一个 target 快照（W8）。
 *
 * 背景：target 列表里的条目点进去才报 `query snapshot not captured`。要让
 * 列表能预先标注「未采集」，索引里必须先有这一条——而索引不是手写的，是
 * 由真实抓取结果生成的。这个脚本就是那条补录通道：按与前端完全相同的
 * 指纹规则（`src/lib/atlas/fingerprint`）写入快照并更新索引。
 *
 * 用法：
 *   npx tsx scripts/atlas-add-target.ts \
 *     --root data/atlas/licensed/target-atlas \
 *     --sql "SELECT * FROM targets WHERE gene = 'APOE'" \
 *     --profile ./apoe-profile.json
 *
 *   npx tsx scripts/atlas-add-target.ts --self-test   # 无数据也能验证脚本本身
 *
 * 前置：`--root` 下必须已有 `app-query-index.json`（由
 * `scripts/atlas-split-snapshots.mjs` 生成）。没有索引时脚本会明确报错，
 * 而不是自己造一个——伪造索引会让前端把不存在的快照当成可读数据。
 *
 * 许可：本脚本只做"把已授权的抓取结果写进受控目录"，不做任何网络请求，
 * 也不判断许可。授权校验在 `scripts/atlas-import.ts`（导入阶段）完成；
 * 未经许可的数据不要走到这一步。
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { fnv1a32, normalizeAppSql } from "../src/lib/atlas/fingerprint";

type IndexEntry = {
  path: string;
  kind: "dashboard" | "target";
  fp: string;
  len: number;
  hash: string;
  bytes?: number;
};

type AppQueryIndex = { version: 1; files: IndexEntry[] };

export type AddTargetInput = {
  kind?: IndexEntry["kind"];
  /** 应用静态根目录（含 app-query-index.json 与 d/ 子目录）。 */
  root: string;
  /** 该靶点在应用里使用的精确查询语句。 */
  sql: string;
  /** 抓取到的 profile 数据（原样写入快照的 data 字段）。 */
  profile: unknown;
};

export type AddTargetResult = {
  status: "added" | "already-present";
  path: string;
  fp: string;
  hash: string;
};

export class SnapshotIndexMissingError extends Error {
  readonly code = "snapshot_index_missing";
  readonly path: string;
  constructor(indexPath: string) {
    super(
      `没有找到 ${indexPath}。先跑 scripts/atlas-split-snapshots.mjs 生成索引，再补录 target——` +
        "自己造一个索引会让列表把不存在的快照当成可读数据。",
    );
    this.name = "SnapshotIndexMissingError";
    this.path = indexPath;
  }
}

function readIndex(root: string): AppQueryIndex {
  const file = join(root, "app-query-index.json");
  if (!existsSync(file)) {
    throw new SnapshotIndexMissingError(file);
  }
  const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
  const files = (parsed as { files?: unknown })?.files;
  if (!Array.isArray(files) || (parsed as { version?: unknown }).version !== 1) {
    throw new Error(`${file} 不是可识别的 v1 索引，拒绝在其上追加。`);
  }
  return parsed as AppQueryIndex;
}

/** 文件名里的可读前缀：优先取 `gene = 'X'` 里的 X，否则退回 SQL 前几段。 */
function slugFor(sql: string): string {
  const gene = /gene\s*=\s*'([A-Za-z0-9_.-]+)'/i.exec(sql)?.[1];
  const base = gene ?? normalizeAppSql(sql).replace(/[^a-z0-9]+/g, "-").slice(0, 24);
  return (base || "target").toLowerCase();
}

/**
 * 幂等：同一条 SQL 已收录（hash 相同）时不再写第二份文件，也不重复登记索引，
 * 只回报 `already-present`。这样脚本可以在部署流程里重复执行。
 */
export function addTarget(input: AddTargetInput): AddTargetResult {
  return withSnapshotWriteLock(input.root, () => appendToIndex(input));
}

// Both the Atlas index and MJFF archive are read-modify-write files.
//
// The lock is a directory because mkdir is the only atomic "create if absent"
// primitive every filesystem we run on has. A bare mkdir leaves no evidence of
// who held it, so a killed process used to wedge every later --apply with an
// uncaught EEXIST. The directory now carries owner.json (pid + start time) and
// a stale holder (dead pid, or older than STALE_LOCK_MS) is reclaimed with one
// explanatory line instead of a crash.

export const SNAPSHOT_LOCK_DIR = ".snapshot-write.lock";
export const SNAPSHOT_LOCK_FILE = "owner.json";
export const STALE_LOCK_MS = 30 * 60 * 1000;

type LockOwner = { pid: number; startedAt: string };

export class SnapshotWriteLockedError extends Error {
  readonly code = "snapshot_write_locked";
  readonly path: string;
  constructor(lockPath: string, owner: Partial<LockOwner> | null) {
    const held =
      owner && typeof owner.pid === "number"
        ? `（持有者 pid=${owner.pid}${owner.startedAt ? `，开始于 ${owner.startedAt}` : ""}）`
        : "（锁目录内没有 owner.json，无法确定持有者）";
    super(`快照写入锁被占用：${lockPath}${held}`);
    this.name = "SnapshotWriteLockedError";
    this.path = lockPath;
  }
}

function readLockOwner(lock: string): Partial<LockOwner> | null {
  try {
    const parsed = JSON.parse(readFileSync(join(lock, SNAPSHOT_LOCK_FILE), "utf8")) as Partial<LockOwner>;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function pidAlive(pid: unknown): boolean {
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the pid exists but belongs to another user — still alive.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function lockAgeMs(lock: string): number {
  try {
    return Date.now() - statSync(lock).mtimeMs;
  } catch {
    return 0;
  }
}

/** A lock is stale only when its owner is provably gone or it is far too old. */
function lockIsStale(lock: string, owner: Partial<LockOwner> | null): boolean {
  if (owner && typeof owner.pid === "number") {
    // A recycled pid can point at an unrelated live process, so age is a second
    // opinion: these writes take milliseconds, never half an hour.
    return !pidAlive(owner.pid) || lockAgeMs(lock) > STALE_LOCK_MS;
  }
  return lockAgeMs(lock) > STALE_LOCK_MS;
}

function acquireLock(lock: string): boolean {
  try {
    mkdirSync(lock);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  }
  writeFileSync(join(lock, SNAPSHOT_LOCK_FILE), JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }), "utf8");
  return true;
}

function releaseLock(lock: string): void {
  try {
    rmSync(join(lock, SNAPSHOT_LOCK_FILE), { force: true });
  } catch {
    /* the directory removal below still fails closed if the file cannot go */
  }
  rmdirSync(lock);
}

/**
 * Reclaim a stale lock by renaming it first: rename is atomic, so exactly one
 * of two concurrent reclaimers wins and the loser never deletes the winner's
 * freshly created lock.
 */
function reclaimStaleLock(lock: string, observed: Partial<LockOwner> | null): boolean {
  const again = readLockOwner(lock);
  const sameHolder = (again?.pid ?? null) === (observed?.pid ?? null) && (again?.startedAt ?? null) === (observed?.startedAt ?? null);
  if (!sameHolder || !lockIsStale(lock, again)) return false;
  const claimed = `${lock}.stale-${process.pid}-${Date.now()}`;
  try {
    renameSync(lock, claimed);
  } catch {
    return false;
  }
  rmSync(claimed, { recursive: true, force: true });
  console.error(
    `[atlas-add-target] 回收陈旧锁 ${lock}（pid=${again?.pid ?? "未知"}` +
      `${again?.startedAt ? `，开始于 ${again.startedAt}` : `，mtime 已超过 ${Math.round(STALE_LOCK_MS / 60000)} 分钟`}）`,
  );
  return true;
}

export function withSnapshotWriteLock<T>(root: string, write: () => T): T {
  const lock = join(root, SNAPSHOT_LOCK_DIR);
  if (!acquireLock(lock)) {
    const observed = readLockOwner(lock);
    if (!lockIsStale(lock, observed) || !reclaimStaleLock(lock, observed) || !acquireLock(lock)) {
      throw new SnapshotWriteLockedError(lock, observed);
    }
  }
  try {
    return write();
  } finally {
    releaseLock(lock);
  }
}

function appendToIndex({ root, sql, profile, kind = "target" }: AddTargetInput): AddTargetResult {
  const index = readIndex(root);
  const normalized = normalizeAppSql(sql);
  if (!normalized) throw new Error("SQL 为空：没有可记录的查询。");
  const hash = fnv1a32(normalized);

  const existing = index.files.find((entry) => entry.kind === kind && entry.hash === hash && entry.len === normalized.length);
  if (existing) {
    return { status: "already-present", path: existing.path, fp: existing.fp, hash };
  }

  // 快照文件的字节就是被指纹的对象：写成什么就必须按写成的字节算 fp。
  const payload = JSON.stringify([{ sql, data: profile }]);
  const fp = fnv1a32(payload);
  const relPath = `d/${slugFor(sql)}-${fp.slice(0, 8)}.json`;
  const target = join(root, relPath);
  mkdirSync(join(root, "d"), { recursive: true });
  writeFileSync(target, payload, "utf8");

  // 写完立刻回读，确认落盘字节与索引登记的 fp 一致——否则前端会把它当 404。
  const written = readFileSync(target, "utf8");
  if (fnv1a32(written) !== fp) {
    throw new Error(`写入后指纹不一致（${relPath}）：落盘内容被改动，拒绝登记索引。`);
  }

  index.files.push({ path: relPath, kind, fp, len: normalized.length, hash, bytes: payload.length });
  const indexPath = join(root, "app-query-index.json");
  const tmp = `${indexPath}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(index, null, 2)}\n`, "utf8");
  renameSync(tmp, indexPath);

  return { status: "added", path: relPath, fp, hash };
}

/* ---------------------------------------------------------------- *
 * CLI
 * ---------------------------------------------------------------- */

function flag(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function selfTest(): void {
  const dir = mkdtempSync(join(tmpdir(), "atlas-add-target-"));
  const sql = "SELECT * FROM targets WHERE gene = 'APOE'";
  try {
    writeFileSync(join(dir, "app-query-index.json"), JSON.stringify({ version: 1, files: [] }), "utf8");
    const first = addTarget({ root: dir, sql, profile: { gene: "APOE", score: 0.42 } });
    if (first.status !== "added") throw new Error("首次补录应写入");
    const index = JSON.parse(readFileSync(join(dir, "app-query-index.json"), "utf8")) as AppQueryIndex;
    if (index.files.length !== 1) throw new Error("索引应恰好一条");
    const entry = index.files[0]!;
    const text = readFileSync(join(dir, entry.path), "utf8");
    if (fnv1a32(text) !== entry.fp) throw new Error("索引 fp 与文件字节不一致");
    if (entry.hash !== fnv1a32(normalizeAppSql(sql))) throw new Error("索引 hash 与 SQL 不一致");

    const second = addTarget({ root: dir, sql, profile: { gene: "APOE", score: 0.99 } });
    if (second.status !== "already-present") throw new Error("重复补录必须幂等");
    const after = JSON.parse(readFileSync(join(dir, "app-query-index.json"), "utf8")) as AppQueryIndex;
    if (after.files.length !== 1) throw new Error("重复补录不得新增索引条目");

    let refused = false;
    try {
      addTarget({ root: mkdtempSync(join(tmpdir(), "atlas-no-index-")), sql, profile: {} });
    } catch {
      refused = true;
    }
    if (!refused) throw new Error("缺索引时必须拒绝，不得自己造索引");

    console.log("[atlas-add-target] self-test 通过");
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

function main(): void {
  if (process.argv.includes("--self-test")) {
    selfTest();
    return;
  }
  const root = flag("root");
  const sql = flag("sql");
  const profilePath = flag("profile");
  if (!root || !sql || !profilePath) {
    console.error(
      '用法: tsx scripts/atlas-add-target.ts --root <dir> --sql "<query>" --profile <json>\n' +
        "      tsx scripts/atlas-add-target.ts --self-test",
    );
    process.exit(2);
  }
  const profile = JSON.parse(readFileSync(resolve(profilePath), "utf8")) as unknown;
  const result = addTarget({ root: resolve(root), sql, profile });
  console.log(
    result.status === "added"
      ? `[atlas-add-target] 已补录 ${result.path}（fp=${result.fp}）`
      : `[atlas-add-target] 已存在，跳过 ${result.path}`,
  );
}

if (process.argv[1] && /atlas-add-target\.(ts|js|mjs)$/.test(process.argv[1])) {
  main();
}
