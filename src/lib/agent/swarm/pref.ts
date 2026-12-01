/**
 * swarm 开关的**首次曝光**偏好（对齐 INV-02 §1 E1-9 后半段）。
 *
 * 上游（D 7008，偏移 4053）：先写 `localStorage["swarm-mode-tried"] = "true"`，
 * 再 `PATCH /v2/users/me/preferences {"swarm_mode_tried": true}`。
 *
 * 本轮相对上一轮的三处纠正：
 *
 * 1. **删掉 cookie**。上一轮把用户偏好存成 `bioagent.agent_swarm` cookie，那是
 *    凭空发明的键名（E1-1 取证：全仓 0 命中）。swarm 的"开/关"是**旗标 + 会话
 *    布尔位**，用户这一侧的持久状态只有"我试过这个模式"这一个布尔位；
 * 2. **写远端失败不影响本地**。`PATCH /api/users/me/preferences` 不在本轮边界内
 *    （该路由由账号线实现），所以这里必须容错：404/405/网络错误都不抛给用户，
 *    只保留 localStorage。用户点开关不该看到一条"偏好保存失败"。
 * 3. 本文件没有 `next/server`、没有 React：服务端与客户端都能 import，测试可以直接
 *    注入假的 `fetch` 与假的 storage。
 */

/** localStorage 键名（E1-9 逐字对齐）。 */
export const SWARM_TRIED_STORAGE_KEY = "swarm-mode-tried";

/**
 * 偏好的写入端点。
 *
 * 路径按我方账号线的 REST 命名（`/api/users/me/preferences`），**不是**上游的
 * `/v2/users/me/preferences`——我方没有 `/v2` 前缀的统一网关。该路由本轮不存在，
 * 所以调用方必须把它的失败当噪声（见 `recordSwarmModeTried`）。
 */
export const SWARM_PREFERENCES_ENDPOINT = "/api/users/me/preferences";

/** 最小 storage 接口；SSR 时为 null。 */
export interface PreferenceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): PreferenceStorage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    // 隐私模式 / 禁用 cookie 的浏览器里访问 localStorage 会抛。
    return null;
  }
}

/** 是否已经曝光过（读过 localStorage）。SSR 一律 false——服务端不知道浏览器状态。 */
export function readSwarmModeTried(storage: PreferenceStorage | null = defaultStorage()): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(SWARM_TRIED_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

/** 本地标记"已曝光"。返回是否写入成功（配额满时为 false，但不该阻断交互）。 */
export function markSwarmModeTriedLocal(storage: PreferenceStorage | null = defaultStorage()): boolean {
  if (!storage) return false;
  try {
    storage.setItem(SWARM_TRIED_STORAGE_KEY, "true");
    return true;
  } catch {
    return false;
  }
}

/**
 * 把 `swarm_mode_tried` 同步到服务端。
 *
 * 失败一律**吞掉**（但返回 false 让调用方能打日志/埋点），理由：这是一个纯展示
 * 偏好，写入失败的唯一后果是"下次换设备还显示一次首次提示"。为它弹错误提示的
 * 代价远大于收益。
 *
 * `keepalive` 打开：这次 PATCH 常常发生在用户点开升级弹窗、页面可能正在跳转的时刻，
 * 不开 keepalive 会被浏览器在导航时直接掐掉。
 */
export async function persistSwarmModeTried(
  fetchImpl: typeof fetch = fetch,
  endpoint: string = SWARM_PREFERENCES_ENDPOINT,
): Promise<boolean> {
  try {
    const response = await fetchImpl(endpoint, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ swarm_mode_tried: true }),
      keepalive: true,
    });
    return response.ok;
  } catch {
    // 404（路由未上线）/ 405（方法不允许）/ 断网 都走这里。
    return false;
  }
}

/**
 * 首次曝光的完整动作：先本地、再远端。
 *
 * 顺序不能反：本地写入是同步且不会失败的（除了配额），远端要等一个 RTT。
 * 若先等远端，用户在这段时间里关掉页面就两边都没记上，"已试过"会无限重复。
 *
 * 返回 `{ local, remote }` 而不是一个布尔：调用方要能把"本地记上了、远端没记上"
 * 如实写进日志，而不是笼统地说成功或失败。
 */
export async function recordSwarmModeTried(input?: {
  storage?: PreferenceStorage | null;
  fetchImpl?: typeof fetch;
  endpoint?: string;
}): Promise<{ local: boolean; remote: boolean }> {
  const storage = input?.storage ?? defaultStorage();
  const local = markSwarmModeTriedLocal(storage);
  const remote = await persistSwarmModeTried(input?.fetchImpl ?? fetch, input?.endpoint);
  return { local, remote };
}
