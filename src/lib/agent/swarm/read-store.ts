/**
 * swarm 只读数据面的取数层（对齐 INV-02 §1 E1-3 的 4+1 个端点）。
 *
 * 拆成这一层的唯一原因：路由要薄。`GET /api/agent/[id]/child-tree` 这类文件只做
 * 「校验 id → `requireLinkedUser` → 调一个函数 → 包 `Cache-Control` → 交给纯函数成形」，
 * 其他一切（查询、鉴权过滤、把行拼成树）都在这里。这样：
 *
 *   - 契约可以脱离数据库断言：`SwarmReadStore` 是接口，测试注入假对象；
 *   - 归属过滤只有一处：每个查询都带 `userId`，"别人的资源一律 404"不需要在每个
 *     路由里各写一遍（写 N 遍就会有 Nth+1 遍漏掉）。
 *
 * 为什么不直接用 `prisma` 类型：`prisma/schema.prisma` 本轮冻结，字段集合随时可能
 * 加列；用一个窄接口可以把"这次只读这 6 个字段"写成契约，加列不会让本文件变红。
 */
import type {
  ChildTree,
  ChildrenPage,
  MemberRow,
  NoteRow,
  RunRow,
  SessionRow,
  TaskChannelPage,
} from "./reads";
import { buildChildTree, buildTaskChannel, pageChildren } from "./reads";

/** 取数接口。五个方法对应五个端点需要的最小数据面。 */
export interface SwarmReadStore {
  /** 会话行（带归属过滤：别人的会话读出来是 null，不是 403）。 */
  session(userId: string, conversationId: string): Promise<SessionRow | null>;
  /** 一棵树里的全部后代会话（不含根）。 */
  descendants(userId: string, rootId: string): Promise<SessionRow[]>;
  /** 这些子会话对应的成员账本行（非成员会话没有行）。 */
  members(userId: string, conversationIds: readonly string[]): Promise<MemberRow[]>;
  /** 会话对应的 swarm run；非 swarm 会话为 null。 */
  run(userId: string, conversationId: string): Promise<RunRow | null>;
  /** run 的黑板事件，新 → 旧，最多 `limit` 条。 */
  notes(swarmRunId: string, limit: number): Promise<NoteRow[]>;
}

/** `prisma` 的最小结构投影（只声明本文件用到的模型与方法）。 */
export interface SwarmPrismaLike {
  conversation: {
    findFirst(args: unknown): Promise<SessionRow | null>;
    findMany(args: unknown): Promise<SessionRow[]>;
  };
  swarmMember: { findMany(args: unknown): Promise<MemberRow[]> };
  swarmRun: { findFirst(args: unknown): Promise<RunRow | null> };
  swarmNote: { findMany(args: unknown): Promise<NoteRow[]> };
}

const SESSION_SELECT = {
  id: true,
  userId: true,
  title: true,
  parentSessionId: true,
  rootSessionId: true,
  descendantCount: true,
  agentSwarm: true,
  context: true,
  createdAt: true,
} as const;

const MEMBER_SELECT = {
  conversationId: true,
  nodeName: true,
  ordinal: true,
  suffix: true,
  role: true,
  round: true,
  status: true,
  errorCode: true,
} as const;

const RUN_SELECT = {
  id: true,
  status: true,
  round: true,
  maxRounds: true,
  approvedAt: true,
  goal: true,
  errorCode: true,
} as const;

const NOTE_SELECT = {
  id: true,
  memberId: true,
  round: true,
  kind: true,
  key: true,
  text: true,
  createdAt: true,
} as const;

/**
 * 生产实现。
 *
 * 注意 `descendants` 的两个条件：`rootSessionId` 覆盖"任意深度的后代"，
 * `parentSessionId` 覆盖"根的直接子会话"（老数据可能没填 `rootSessionId`）。
 * 只用前者会让老树少一半节点，只用后者只能拿到一层。
 */
export function createPrismaSwarmReadStore(db: SwarmPrismaLike): SwarmReadStore {
  return {
    async session(userId, conversationId) {
      return db.conversation.findFirst({
        where: { id: conversationId, userId },
        select: SESSION_SELECT,
      });
    },
    async descendants(userId, rootId) {
      const rows = await db.conversation.findMany({
        where: {
          userId,
          OR: [{ parentSessionId: rootId }, { rootSessionId: rootId }],
        },
        select: SESSION_SELECT,
        orderBy: { createdAt: "asc" },
      });
      // 根自己也可能命中 `rootSessionId === rootId`（自指），去掉它。
      return rows.filter((row) => row.id !== rootId);
    },
    async members(userId, conversationIds) {
      const ids = [...new Set(conversationIds.filter(Boolean))];
      if (ids.length === 0) return [];
      return db.swarmMember.findMany({
        where: { userId, conversationId: { in: ids } },
        select: MEMBER_SELECT,
        orderBy: [{ round: "asc" }, { nodeName: "asc" }, { ordinal: "asc" }],
      });
    },
    async run(userId, conversationId) {
      return db.swarmRun.findFirst({
        where: { userId, conversationId },
        select: RUN_SELECT,
      });
    },
    async notes(swarmRunId, limit) {
      return db.swarmNote.findMany({
        where: { swarmRunId },
        select: NOTE_SELECT,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: Math.max(1, Math.min(500, Math.floor(limit))),
      });
    },
  };
}

/**
 * 一棵树的全量快照：根 + 后代 + 成员。
 * 返回 null 表示"这个会话不属于你或不存在"——两者对调用方必须不可区分（404）。
 */
export async function loadChildTree(
  store: SwarmReadStore,
  userId: string,
  conversationId: string,
): Promise<ChildTree | null> {
  const root = await store.session(userId, conversationId);
  if (!root) return null;
  const descendants = await store.descendants(userId, conversationId);
  const members = await store.members(userId, [conversationId, ...descendants.map((row) => row.id)]);
  return buildChildTree({ root, descendants, members });
}

/**
 * 一页 channel。`limit` 多取一条用来判断 `has_more`——正好取 `limit` 条时无法区分
 * "刚好到底"和"还有下一页"，那种边界 bug 会表现为"最后一页点不出来"。
 */
export async function loadTaskChannel(
  store: SwarmReadStore,
  userId: string,
  conversationId: string,
  options?: { before?: string | null; limit?: number },
): Promise<TaskChannelPage | null> {
  const root = await store.session(userId, conversationId);
  if (!root) return null;
  const run = await store.run(userId, conversationId);
  const descendants = await store.descendants(userId, conversationId);
  const members = await store.members(userId, [conversationId, ...descendants.map((row) => row.id)]);
  const notes = run ? await store.notes(run.id, Math.max(1, (options?.limit ?? 50) + 1)) : [];
  return buildTaskChannel({
    run,
    members,
    notes,
    before: options?.before ?? null,
    limit: options?.limit,
  });
}

/** `/children?limit=&skip=`：基于同一棵树切片，不做第二次查询。 */
export async function loadChildren(
  store: SwarmReadStore,
  userId: string,
  conversationId: string,
  options?: { limit?: number | string | null; skip?: number | string | null },
): Promise<ChildrenPage | null> {
  const tree = await loadChildTree(store, userId, conversationId);
  if (!tree) return null;
  return pageChildren(tree.nodes, options);
}

/** 这个会话对应的 run（鉴权用）。非 swarm 会话为 null 不是错误。 */
export async function loadRunForSession(
  store: SwarmReadStore,
  userId: string,
  conversationId: string,
): Promise<RunRow | null> {
  return store.run(userId, conversationId);
}
