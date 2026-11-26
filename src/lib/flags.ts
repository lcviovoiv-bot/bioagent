/**
 * 运行时旗标（对齐上游 `feature_flags.*`）。
 *
 * 上游把旗标随会话下发（`feature_flags.enable_team_sharing` 等），前端用它和
 * `org.type` 一起算「这个工作区能不能分享」。我方没有旗标服务，就用一份
 * 部署级 JSON（`BIOMNI_FEATURE_FLAGS`）承载同样的键名，默认值与上游账号实测一致。
 *
 * 只做两件事：读环境、给默认值。业务判定在 `organizations/sharing.ts`，
 * 免得旗标模块偷偷变成权限模块。
 */
export type FeatureFlags = {
  /** 团队/企业工作区才可能开启分享；个人工作区恒为 false（由 org.type 决定）。 */
  enable_team_sharing: boolean;
  enable_team_workspaces: boolean;
  /**
   * 集群（swarm）特性是否在本部署开放。
   *
   * 这是三层闸的第一层（旗标 → 套餐 → 用户偏好），默认开：本仓把 swarm 视为
   * 已上线的能力，运营要关时用 `BIOMNI_FEATURE_FLAGS` 显式写 false。三层都为真
   * 才允许客户端展示「生成计划」入口；服务端的 403 闸仍独立生效。
   */
  agent_swarm: boolean;
};

const DEFAULTS: FeatureFlags = {
  // 与上游实测账号一致：旗标是开的，真正挡住分享的是 org.type === "personal"。
  enable_team_sharing: true,
  enable_team_workspaces: true,
  agent_swarm: true,
};

export function featureFlags(env: NodeJS.ProcessEnv = process.env): FeatureFlags {
  const raw = env.BIOMNI_FEATURE_FLAGS?.trim();
  if (!raw) return { ...DEFAULTS };
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return { ...DEFAULTS };
    const merged = { ...DEFAULTS };
    for (const key of Object.keys(DEFAULTS) as Array<keyof FeatureFlags>) {
      const value = parsed[key];
      if (typeof value === "boolean") merged[key] = value;
    }
    return merged;
  } catch {
    // 配置写坏了按默认值走：旗标不该让整条请求 500。
    return { ...DEFAULTS };
  }
}
