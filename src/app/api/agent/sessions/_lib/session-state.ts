/**
 * 会话的「生命周期附加状态」：归档、可见性、fork 血缘、心跳。
 *
 * 为什么单独一张表：`prisma/schema.prisma` 不在 A12 的写入边界（归 INT 统一改），
 * 而归档/可见性/fork 又必须有地方落。表由
 * `prisma/sql/20261201_agent_session_state_create.sql` 建（additive、幂等），
 * 读写走 raw SQL；INT 合并 `prisma/migrations-draft/A12.prisma.snippet` 后可平移到
 * `Conversation` 的列上，本模块的接口不变。
 *
 * 时间列统一 `*Ms INTEGER`（epoch 毫秒），避免与 Prisma 的 DateTime 文本编码
 * 在同一列上打架。
 *
 * **失败语义（本模块的核心契约）**：归档 / 可见性 / fork / 心跳 / 透传参数都是
 * "用户做过的事实"。写失败却回 `200` + 只落在进程内存里，等于让调用方以为事实
 * 已经落库——重启即丢，且前端刷新后又"自己撤销"了。所以 `get` / `list` /
 * `patch` 在 SQL 失败时**抛 `SessionStatePersistenceError`**，不退回内存。
 *
 * 例外是两条"旁路"读写：`readPingedAtMs` 与 `markCancelCutoff`。它们的调用方是
 * `cancel.ts`——取消一个正在烧钱的 run 是主流程，为了写一个诊断性的时间列而让
 * 取消本身 500（run 状态可能已经改完）比丢一个 `cancel_cutoff_at` 更糟。
 * 这两处保留 `null` 语义，但必须 `console.error`，不允许无声。
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";

export const SESSION_STATE_TABLE = "AgentSessionState";

/** `""` = 未设置（沿用项目默认），`project` = 项目内可见，`private` = 仅自己。 */
export const SESSION_VISIBILITIES = ["", "private", "project"] as const;
export type SessionVisibility = (typeof SESSION_VISIBILITIES)[number];

export type SessionState = {
  archivedAt: string | null;
  visibility: SessionVisibility;
  forkedFromId: string | null;
  pingedAt: string | null;
  /** 创建时透传的请求参数（model_profile / auto_mode / agent_swarm …）。 */
  options: Record<string, unknown>;
};

export const EMPTY_SESSION_STATE: SessionState = {
  archivedAt: null,
  visibility: "",
  forkedFromId: null,
  pingedAt: null,
  options: {},
};

export type SessionStatePatch = Partial<{
  archived: boolean;
  visibility: SessionVisibility;
  forkedFromId: string | null;
  pinged: boolean;
  options: Record<string, unknown>;
}>;

export type SessionStateStore = {
  get: (conversationId: string) => Promise<SessionState | null>;
  list: (conversationIds: string[]) => Promise<Map<string, SessionState>>;
  patch: (conversationId: string, patch: SessionStatePatch, now?: Date) => Promise<SessionState>;
};

/** 出错的读写动作。用于日志与客户端错误码区分，不影响控制流。 */
export type SessionStateOperation = "get" | "list" | "patch";

/**
 * 会话附加状态读写失败。
 *
 * 为什么要有这个类型而不是让原始 Prisma 错误直接冒泡：
 *  1. 调用方（route）需要把"缺表/缺列"（可修：跑迁移）与"真写失败"（要查）分开，
 *     靠 `instanceof` 比靠字符串匹配稳；
 *  2. 原始错误信息里带 SQL，必须能被 `console.error` 记全，但不能整段回给客户端。
 *
 * `message` 里保留原因文本（含 `no such table` 之类），路由据此归类 503/500；
 * `reason` 留给日志。
 */
export class SessionStatePersistenceError extends Error {
  readonly operation: SessionStateOperation;
  /** `list` 时为 null（批量操作没有单一会话）。 */
  readonly conversationId: string | null;
  /** 原始错误，仅用于日志，不要回给客户端。 */
  readonly reason: unknown;

  constructor(operation: SessionStateOperation, conversationId: string | null, reason: unknown) {
    const detail = reason instanceof Error ? reason.message : String(reason);
    super(`session_state_${operation}_failed${conversationId ? ` (${conversationId})` : ""}: ${detail}`);
    this.name = "SessionStatePersistenceError";
    this.operation = operation;
    this.conversationId = conversationId;
    this.reason = reason;
  }
}

/** 统一日志前缀：缺表/缺列的告警要在运维日志里一眼可 grep。 */
export function logSessionStateFailure(error: unknown, context: string): void {
  const detail = error instanceof Error ? (error.stack ?? error.message) : String(error);
  console.error(`[session-state] ${context} failed:`, detail);
}

export function isSessionVisibility(value: unknown): value is SessionVisibility {
  return typeof value === "string" && (SESSION_VISIBILITIES as readonly string[]).includes(value);
}

type StateRow = {
  conversationId: string;
  archivedAtMs: number | null;
  visibility: string;
  forkedFromId: string | null;
  pingedAtMs: number | null;
  optionsJson: string;
};

function toState(row: StateRow): SessionState {
  let options: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(row.optionsJson || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) options = parsed as Record<string, unknown>;
  } catch {
    // 坏 JSON 当作没有透传参数：读取端不该因此 500。
  }
  return {
    archivedAt: row.archivedAtMs ? new Date(row.archivedAtMs).toISOString() : null,
    visibility: isSessionVisibility(row.visibility) ? row.visibility : "",
    forkedFromId: row.forkedFromId ?? null,
    pingedAt: row.pingedAtMs ? new Date(row.pingedAtMs).toISOString() : null,
    options,
  };
}

type StateDb = Pick<typeof prisma, "$executeRaw" | "$queryRaw">;

function memoryStore(): SessionStateStore {
  const rows = new Map<string, SessionState>();
  const read = (id: string) => rows.get(id) ?? { ...EMPTY_SESSION_STATE };
  return {
    get: async (id) => rows.get(id) ?? null,
    list: async (ids) => new Map(ids.filter((id) => rows.has(id)).map((id) => [id, read(id)])),
    patch: async (id, patch, now = new Date()) => {
      const current = read(id);
      const next: SessionState = {
        archivedAt:
          patch.archived === undefined ? current.archivedAt : patch.archived ? (current.archivedAt ?? now.toISOString()) : null,
        visibility: patch.visibility ?? current.visibility,
        forkedFromId: patch.forkedFromId === undefined ? current.forkedFromId : patch.forkedFromId,
        pingedAt: patch.pinged === undefined ? current.pingedAt : patch.pinged ? now.toISOString() : current.pingedAt,
        options: patch.options ? { ...current.options, ...patch.options } : current.options,
      };
      rows.set(id, next);
      return next;
    },
  };
}

/**
 * 内存实现。
 *
 * **它不再是生产路径的兜底**：`prismaSessionStateStore` 写失败会抛
 * `SessionStatePersistenceError`，不会掉回这里（那正是"重启即失效"的根源）。
 * 保留导出是为了两件事：单测里当显式的 `stateStore` 注入、以及将来离线演示。
 * 任何在生产调用链上引用它，都等于自愿放弃持久化——review 时要挡住。
 */
export const inMemorySessionStateStore: SessionStateStore = memoryStore();

/**
 * 读最后一次心跳（epoch 毫秒）。没 ping 过、表未建、值损坏都返回 null。
 *
 * 为什么单独一条 `CAST(... AS TEXT)` 查询，而不是走 `get()` 的 `pingedAtMs`：
 * Prisma 5.22 的 SQLite raw 读取会把 `INTEGER` 列塞进 32 位解码，epoch 毫秒
 * （> 2^31）会直接报 `Raw query failed. Code: N/A`——`get()` 会掉进内存兜底，
 * 心跳读出来永远是 null，取消分支就判错了。转成 TEXT 再 `Number()` 绕开这一层，
 * 不改变存储格式，也不动既有的归档/可见性读取路径。
 *
 * **失败时返回 null（不抛）**：唯一调用方是 `cancel.ts#heartbeatAlive`，它的结果
 * 决定"这次取消要不要落 `cancelCutoffAt`"。若在这里抛错，`cancelConversationRuns`
 * 会在改任何 run 之前 500——用户按"停止"按钮却停不掉正在烧钱的任务，代价远大于
 * 一个诊断列读不准。所以保留 null 语义（= 判为"没有心跳"，与"从来没 ping 过"一致），
 * 但必须留日志：静默的 null 才是这次要修的 bug。
 */
export async function readPingedAtMs(conversationId: string, db: StateDb = prisma): Promise<number | null> {
  try {
    const rows = await db.$queryRaw<Array<{ v: string | number | null }>>`
      SELECT CAST("pingedAtMs" AS TEXT) AS v FROM "AgentSessionState" WHERE "conversationId" = ${conversationId} LIMIT 1
    `;
    const raw = rows[0]?.v;
    if (raw === null || raw === undefined || raw === "") return null;
    const ms = Number(raw);
    return Number.isFinite(ms) ? ms : null;
  } catch (error) {
    // 不抛：取消主流程优先。但绝不能无声——缺表/缺列要能在日志里看见。
    logSessionStateFailure(error, `readPingedAtMs(${conversationId})`);
    return null;
  }
}

/**
 * 无活心跳的 cancel 分支写下的中断截止时间（上游 `cancel_cutoff_at`）。
 *
 * 单独一条语句而不是并进 `patch`：`cancelCutoffAt` 是迁移后才有的列，
 * 并进 `selectRows` 的 SELECT 列表会让**迁移前**的库连归档/可见性都读不出来
 * （整条 query 抛错 → 掉进内存兜底）。这里只动这一列，失败就没写。
 *
 * 列是可空 DATETIME：NULL = 这个分支没发生过。写入用 epoch 毫秒，与既有
 * `*Ms` 列一致（SQLite 没有真正的日期类型，Prisma 的 DateTime 也是整数编码）。
 *
 * **失败时返回 null（不抛）**：调用方 `cancelConversationRuns` 在**已经**把 run
 * 推进 `cancelling`/`cancelled` 之后才调它（`cancel.ts:119`），此时抛错会让接口
 * 500——客户端以为取消失败会重试，而 run 其实已经被取消了，是更坏的误导。
 * 返回 null = 这条截止时间没写成功（`cancel_cutoff_at: null` 与"有心跳分支"同形，
 * 运维要靠日志区分），因此失败必须 `console.error`。
 */
export async function markCancelCutoff(
  conversationId: string,
  at: Date,
  db: StateDb = prisma,
): Promise<string | null> {
  const ms = Math.floor(at.getTime());
  try {
    await db.$executeRaw`
      INSERT INTO "AgentSessionState"
        ("conversationId", "archivedAtMs", "visibility", "forkedFromId", "pingedAtMs", "optionsJson", "updatedAtMs", "cancelCutoffAt")
      VALUES (${conversationId}, NULL, '', NULL, NULL, '{}', ${ms}, ${ms})
      ON CONFLICT ("conversationId") DO UPDATE SET
        "cancelCutoffAt" = excluded."cancelCutoffAt",
        "updatedAtMs" = excluded."updatedAtMs"
    `;
    return new Date(ms).toISOString();
  } catch (error) {
    // 列未迁移 / 表未建：取消本身已经完成，不能因为诊断列而回滚用户的"停止"动作。
    logSessionStateFailure(error, `markCancelCutoff(${conversationId})`);
    return null;
  }
}

export function prismaSessionStateStore(db: StateDb = prisma): SessionStateStore {
  const selectRows = async (where: Prisma.Sql) => {
    const rows = await db.$queryRaw<StateRow[]>(Prisma.sql`
      SELECT "conversationId", "archivedAtMs", "visibility", "forkedFromId", "pingedAtMs", "optionsJson"
      FROM "AgentSessionState" WHERE ${where}
    `);
    return rows;
  };

  /**
   * 读当前状态（patch 的合并基准）。
   *
   * 读失败**不再**回落到内存/空对象：空对象会让一次 `{archived:true}` 的 patch
   * 把已存在的 `optionsJson`、`forkedFromId` 一起写空——那是静默数据丢失，比
   * 报错严重得多。
   */
  const readCurrent = async (conversationId: string): Promise<SessionState> => {
    try {
      const rows = await selectRows(Prisma.sql`"conversationId" = ${conversationId}`);
      return rows[0] ? toState(rows[0]) : { ...EMPTY_SESSION_STATE };
    } catch (error) {
      logSessionStateFailure(error, `readCurrent(${conversationId})`);
      throw new SessionStatePersistenceError("get", conversationId, error);
    }
  };

  return {
    get: async (conversationId) => {
      try {
        const rows = await selectRows(Prisma.sql`"conversationId" = ${conversationId}`);
        return rows[0] ? toState(rows[0]) : null;
      } catch (error) {
        logSessionStateFailure(error, `get(${conversationId})`);
        throw new SessionStatePersistenceError("get", conversationId, error);
      }
    },
    list: async (conversationIds) => {
      const result = new Map<string, SessionState>();
      if (conversationIds.length === 0) return result;
      try {
        const rows = await selectRows(Prisma.sql`"conversationId" IN (${Prisma.join(conversationIds)})`);
        for (const row of rows) result.set(row.conversationId, toState(row));
        return result;
      } catch (error) {
        logSessionStateFailure(error, `list(${conversationIds.length})`);
        throw new SessionStatePersistenceError("list", null, error);
      }
    },
    patch: async (conversationId, patch, now = new Date()) => {
      const current = await readCurrent(conversationId);

      const next: SessionState = {
        archivedAt:
          patch.archived === undefined ? current.archivedAt : patch.archived ? (current.archivedAt ?? now.toISOString()) : null,
        visibility: patch.visibility ?? current.visibility,
        forkedFromId: patch.forkedFromId === undefined ? current.forkedFromId : patch.forkedFromId,
        pingedAt: patch.pinged === undefined ? current.pingedAt : patch.pinged ? now.toISOString() : current.pingedAt,
        options: patch.options ? { ...current.options, ...patch.options } : current.options,
      };

      try {
        await db.$executeRaw`
          INSERT INTO "AgentSessionState"
            ("conversationId", "archivedAtMs", "visibility", "forkedFromId", "pingedAtMs", "optionsJson", "updatedAtMs")
          VALUES (
            ${conversationId},
            ${next.archivedAt ? Date.parse(next.archivedAt) : null},
            ${next.visibility},
            ${next.forkedFromId},
            ${next.pingedAt ? Date.parse(next.pingedAt) : null},
            ${JSON.stringify(next.options)},
            ${Math.floor(now.getTime())}
          )
          ON CONFLICT ("conversationId") DO UPDATE SET
            "archivedAtMs" = excluded."archivedAtMs",
            "visibility" = excluded."visibility",
            "forkedFromId" = excluded."forkedFromId",
            "pingedAtMs" = excluded."pingedAtMs",
            "optionsJson" = excluded."optionsJson",
            "updatedAtMs" = excluded."updatedAtMs"
        `;
        return next;
      } catch (error) {
        // 表未迁移 / 锁冲突 / 磁盘只读：一律抛。**绝不**退回内存再 return next——
        // 那会让归档、可见性、心跳看起来成功，重启后全部消失。
        logSessionStateFailure(error, `patch(${conversationId})`);
        throw new SessionStatePersistenceError("patch", conversationId, error);
      }
    },
  };
}
