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
 * 内存实现：表还没迁移时用它兜底，让归档/可见性在进程内至少语义正确。
 *
 * 单进程玩具语义，重启即失效——这正是「降级」而不是「实现」的意思。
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
  } catch {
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
  } catch {
    // 列未迁移 / 表未建：不写也不报错，取消本身仍已完成。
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

  return {
    get: async (conversationId) => {
      try {
        const rows = await selectRows(Prisma.sql`"conversationId" = ${conversationId}`);
        return rows[0] ? toState(rows[0]) : null;
      } catch {
        return inMemorySessionStateStore.get(conversationId);
      }
    },
    list: async (conversationIds) => {
      const result = new Map<string, SessionState>();
      if (conversationIds.length === 0) return result;
      try {
        const rows = await selectRows(Prisma.sql`"conversationId" IN (${Prisma.join(conversationIds)})`);
        for (const row of rows) result.set(row.conversationId, toState(row));
        return result;
      } catch {
        return inMemorySessionStateStore.list(conversationIds);
      }
    },
    patch: async (conversationId, patch, now = new Date()) => {
      const current = (await (async () => {
        try {
          const rows = await selectRows(Prisma.sql`"conversationId" = ${conversationId}`);
          return rows[0] ? toState(rows[0]) : { ...EMPTY_SESSION_STATE };
        } catch {
          return (await inMemorySessionStateStore.get(conversationId)) ?? { ...EMPTY_SESSION_STATE };
        }
      })());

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
      } catch {
        // 表未迁移：退回内存，接口不因缺表 500。
        await inMemorySessionStateStore.patch(conversationId, patch, now);
        return next;
      }
    },
  };
}
