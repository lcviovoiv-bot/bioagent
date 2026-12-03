/**
 * 请求 → actor 的解析点。
 *
 * 为什么单独一层而不是直接调 `localUserIdForRequest`：
 * 1. 认证是*唯一*会把这套只读技能路由拖进 Prisma 的依赖。读面（101 个官方包）
 *    本来只需要文件系统；把认证做成可注入的解析器后，读面测试不需要数据库、
 *    不需要生成 Prisma client。
 * 2. 组织级权限（`OrganizationEntitlement`）落地时，同一个位置换实现即可。
 *
 * 默认解析器是会话 cookie（`localUserIdForRequest`，动态 import，避免模块加载期
 * 就拉进 Prisma）。测试与内部调用可以 `setActorResolver` 注入固定身份。
 */
import type { KnowHowActor } from "./know-how-permissions";

export type ActorResolver = (req: Request) => Promise<KnowHowActor>;

let override: ActorResolver | null = null;

/** 注入/清除解析器。传 `null` 恢复会话解析。 */
export function setActorResolver(resolver: ActorResolver | null): void {
  override = resolver;
}

async function sessionResolver(req: Request): Promise<KnowHowActor> {
  const { localUserIdForRequest } = await import("@/lib/control/session-user");
  const userId = await localUserIdForRequest(req);
  return { userId };
}

export async function resolveActor(req: Request): Promise<KnowHowActor> {
  return override ? override(req) : sessionResolver(req);
}
