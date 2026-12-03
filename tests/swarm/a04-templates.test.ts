/**
 * A04-W3 —— `/swarm` 提示词模板、旗标/闸门、首次曝光偏好（对齐 INV-02 §1 E1-8 / E1-9、
 * §2 M5、§4 第 1/8 条）。
 *
 * 三段英文是**取证来的上游字面量**，所以这里把它们抄成字面量逐字比对：一旦有人
 * "顺手优化一下措辞"，测试立刻红。这不是过度约束——模型对提示词措辞极敏感，改一句话
 * 等于换一个功能，而本轮的任务是对齐协议。
 *
 * 旗标与闸门分开测：旗标回答"这个部署允不允许"，闸门回答"这个请求能不能过"。
 * 上一轮把两者混成一个 cookie 名，于是"关掉按钮"和"接口拒绝"变成同一件事，接口
 * 仍然能被直接 POST。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SWARM_COMMAND,
  SWARM_PROMPTS,
  SWARM_PROMPT_LIST,
  SWARM_UPSTREAM_TOOL_NAME,
  appendSwarm,
  isSwarmTask,
  parseSwarmCommand,
  rootSessionOf,
} from "../../src/lib/agent/swarm/prompt-templates";
import {
  AGENT_SWARM_FLAG,
  SUB_AGENTS_FLAG,
  flagIsConfigured,
  readBooleanFlag,
  resolveRunSwitches,
  runSwitchesForEnv,
  subAgentsFlagEnabled,
  swarmFlagEnabled,
} from "../../src/lib/agent/swarm/flag";
import {
  SWARM_DISABLED_CODE,
  swarmEnabledForRequest,
  swarmGateAllows,
  swarmGateVerdict,
  swarmReadVerdict,
} from "../../src/lib/agent/swarm/gate";
import {
  SWARM_PREFERENCES_ENDPOINT,
  SWARM_TRIED_STORAGE_KEY,
  markSwarmModeTriedLocal,
  persistSwarmModeTried,
  readSwarmModeTried,
  recordSwarmModeTried,
  type PreferenceStorage,
} from "../../src/lib/agent/swarm/pref";

/** INV-02 §1 E1-8（D 7008 模块 84755 偏移 61776）的三段原文，逐字抄写。 */
const E1_8_EXPLICIT =
  "Run this as an agent swarm with child tasks (`manage_biomnis`). Plan it first and wait for my approval: in plan mode (`EnterPlanMode`) when you have it, otherwise in a message, ending the plan with a `swarm` block, the graph of the swarm. Start no child tasks until I approve the plan.";
const E1_8_COMPLEX =
  "Use child tasks (`manage_biomnis`) to help with this work. If it is very complex and highly parallel (about 10 or more agents), plan the swarm first (plan mode, ending with a `swarm` block); otherwise just start them.";
const E1_8_SIMPLE =
  "Run this as an agent swarm: start agents for the parts of the work that can run in parallel, then combine their results.";

/* ---------------------------------------------------------------- *
 * E1-8 文案
 * ---------------------------------------------------------------- */

test("三段提示词与 E1-8 逐字一致（含 ending the plan with a `swarm` block）", () => {
  assert.equal(SWARM_PROMPTS.explicit, E1_8_EXPLICIT);
  assert.equal(SWARM_PROMPTS.complex, E1_8_COMPLEX);
  assert.equal(SWARM_PROMPTS.simple, E1_8_SIMPLE);
  assert.deepEqual([...SWARM_PROMPT_LIST], [E1_8_EXPLICIT, E1_8_COMPLEX, E1_8_SIMPLE], "顺序也是契约的一部分");
});

test("两处关键措辞在位：swarm 块结尾、10 个以上 agent 的阈值", () => {
  assert.equal(SWARM_PROMPTS.explicit.includes("ending the plan with a `swarm` block"), true);
  assert.equal(SWARM_PROMPTS.complex.includes("about 10 or more agents"), true);
  assert.equal(SWARM_PROMPTS.complex.includes("plan the swarm first"), true);
});

test("工具名常量与模板里的字面量一致（映射点唯一）", () => {
  assert.equal(SWARM_UPSTREAM_TOOL_NAME, "manage_biomnis");
  for (const prompt of SWARM_PROMPT_LIST) {
    if (prompt.includes("child tasks")) assert.equal(prompt.includes(SWARM_UPSTREAM_TOOL_NAME), true);
  }
  assert.equal(SWARM_COMMAND, "/swarm");
});

test("parseSwarmCommand：命中注入文本就把它剥掉并置 swarm", () => {
  const parsed = parseSwarmCommand(`分析这批数据\n\n${E1_8_EXPLICIT}`);
  assert.equal(parsed.swarm, true);
  assert.equal(parsed.text, "分析这批数据");

  const complex = parseSwarmCommand(`${E1_8_COMPLEX}帮我把这批样本跑完`);
  assert.equal(complex.swarm, true);
  assert.equal(complex.text.startsWith("帮我把这批样本跑完"), true);
});

test("parseSwarmCommand：斜杠命令 /swarm 与 /swarm 正文", () => {
  assert.deepEqual(parseSwarmCommand("/swarm"), { text: "", swarm: true });
  assert.deepEqual(parseSwarmCommand("  /swarm 分析数据"), { text: "分析数据", swarm: true });
  assert.deepEqual(parseSwarmCommand("普通消息"), { text: "普通消息", swarm: false });
  // 词边界：不是命令前缀而是普通文本。
  assert.deepEqual(parseSwarmCommand("/swarming"), { text: "/swarming", swarm: false });
});

test("appendSwarm：打开时追加一次、已有任何一段就不重复追加、关闭不删正文", () => {
  const once = appendSwarm("分析", true);
  assert.equal(once.endsWith(E1_8_EXPLICIT), true);
  assert.equal(appendSwarm(once, true), once, "幂等：不能每次开都追加一段");
  assert.equal(appendSwarm("分析", false), "分析", "关闭不删用户正文");
  assert.equal(appendSwarm(`${E1_8_SIMPLE}`, true), E1_8_SIMPLE, "命中第三段也算已有");
});

test("isSwarmTask：三个条件取或（布尔位 / 父子关系 / 有后代）", () => {
  assert.equal(isSwarmTask({ agent_swarm: true }), true);
  assert.equal(isSwarmTask({ parent_session_id: "p1" }), true);
  assert.equal(isSwarmTask({ descendant_count: 3 }), true);
  assert.equal(isSwarmTask({ child_count: 1 }), true);
  assert.equal(isSwarmTask({}), false);
  assert.equal(isSwarmTask({ parent_session_id: "" }), false, "空串不算父会话");
  assert.equal(isSwarmTask({ descendant_count: 0, child_count: 0 }), false);
  assert.equal(isSwarmTask(null), false);
});

test("rootSessionOf：没有 root_session_id 时不返回自己（否则按钮点了停在原地）", () => {
  assert.deepEqual(rootSessionOf({ id: "a" }), { sessionId: null, name: null });
  assert.deepEqual(rootSessionOf({ id: "a", root_session_id: "r", root_session_name: "主任务" }), {
    sessionId: "r",
    name: "主任务",
  });
  assert.deepEqual(rootSessionOf({ id: "r", root_session_id: "r", title: "主任务" }), {
    sessionId: "r",
    name: "主任务",
  });
  assert.deepEqual(rootSessionOf(null), { sessionId: null, name: null });
});

/* ---------------------------------------------------------------- *
 * 旗标（部署级）
 * ---------------------------------------------------------------- */

const env = (value: unknown): NodeJS.ProcessEnv =>
  ({ BIOMNI_FEATURE_FLAGS: JSON.stringify(value) }) as NodeJS.ProcessEnv;

test("旗标键名是连字符 agent-swarm，默认关闭（beta 能力不显式打开不花钱）", () => {
  assert.equal(AGENT_SWARM_FLAG, "agent-swarm");
  assert.equal(SUB_AGENTS_FLAG, "enable-general-subagents");
  assert.equal(swarmFlagEnabled({} as NodeJS.ProcessEnv), false);
  assert.equal(swarmFlagEnabled(env({ "agent-swarm": true })), true);
  assert.equal(swarmFlagEnabled(env({ agent_swarm: true })), false, "下划线键名不认（E1-1 取证的是连字符）");
  assert.equal(swarmFlagEnabled(env({ "agent-swarm": "true" })), false, "只认布尔真值");
});

test("旗标：坏配置按关闭处理，不抛也不放行", () => {
  assert.equal(readBooleanFlag("agent-swarm", { BIOMNI_FEATURE_FLAGS: "{" } as NodeJS.ProcessEnv), false);
  assert.equal(readBooleanFlag("agent-swarm", { BIOMNI_FEATURE_FLAGS: "[1]" } as NodeJS.ProcessEnv), false);
  assert.equal(flagIsConfigured("agent-swarm", { BIOMNI_FEATURE_FLAGS: "{" } as NodeJS.ProcessEnv), false);
  assert.equal(flagIsConfigured("agent-swarm", env({ "agent-swarm": false })), true, "显式 false 算配置过");
});

test("subAgents 开关独立解析（enable-general-subagents 与 swarm 无关）", () => {
  assert.equal(subAgentsFlagEnabled(env({ "agent-swarm": true })), false);
  assert.equal(subAgentsFlagEnabled(env({ "enable-general-subagents": true })), true);
});

test("resolveRunSwitches：会话位优先于旗标，已运行的会话不因旗标关闭而失联", () => {
  assert.deepEqual(resolveRunSwitches({ flag: false, sessionFlag: true }), {
    agent_swarm: true,
    allowed: true,
    reason: "",
  });
  assert.deepEqual(resolveRunSwitches({ flag: true, sessionFlag: false }), {
    agent_swarm: true,
    allowed: true,
    reason: "",
  });
  assert.deepEqual(resolveRunSwitches({ flag: false, sessionFlag: null }), {
    agent_swarm: false,
    allowed: false,
    reason: "flag_off",
  });
  assert.equal(runSwitchesForEnv(null, env({ "agent-swarm": true })).agent_swarm, true);
  assert.equal(runSwitchesForEnv(undefined, {} as NodeJS.ProcessEnv).allowed, false);
});

/* ---------------------------------------------------------------- *
 * 闸门（请求级）
 * ---------------------------------------------------------------- */

test("闸门：旗标关闭 → 403 swarm_disabled（不是把按钮藏起来）", () => {
  assert.deepEqual(swarmGateVerdict({ enabled: false }), { status: 403, code: SWARM_DISABLED_CODE });
  assert.deepEqual(swarmGateVerdict({ enabled: true }), { ok: true });
  assert.equal(SWARM_DISABLED_CODE, "swarm_disabled");
});

test("闸门：旗标开则放行；测试模式且旗标未配置时保留旧测试行为", () => {
  const req = new Request("http://localhost/api/x");
  assert.equal(swarmEnabledForRequest(req, env({ "agent-swarm": true })), true);
  assert.equal(swarmEnabledForRequest(req, env({ "agent-swarm": false })), false);
  assert.equal(
    swarmEnabledForRequest(req, { BIOMNI_TEST_MODE: "1" } as NodeJS.ProcessEnv),
    true,
    "旗标落地前的路由测试不配旗标，不能被新闸整组打成 403",
  );
  assert.equal(
    swarmEnabledForRequest(req, { BIOMNI_TEST_MODE: "1", BIOMNI_FEATURE_FLAGS: '{"agent-swarm":false}' } as NodeJS.ProcessEnv),
    false,
    "显式 false 必须能测到 403 分支",
  );
  assert.equal(swarmGateAllows(req, env({ "agent-swarm": true })), true);
  assert.equal(swarmGateAllows(req, env({ "agent-swarm": false })), false);
});

test("读路径：已批准的 swarm 在旗标关闭时仍然可读；未批准的仍 403；普通会话放行", () => {
  assert.deepEqual(swarmReadVerdict({ enabled: false, approved: true, hasRun: true }), { ok: true });
  assert.deepEqual(swarmReadVerdict({ enabled: false, approved: false, hasRun: true }), {
    status: 403,
    code: SWARM_DISABLED_CODE,
  });
  assert.deepEqual(swarmReadVerdict({ enabled: false, approved: false, hasRun: false }), { ok: true });
  assert.deepEqual(swarmReadVerdict({ enabled: true, approved: false, hasRun: true }), { ok: true });
});

/* ---------------------------------------------------------------- *
 * 首次曝光偏好（E1-9 后半段）
 * ---------------------------------------------------------------- */

function fakeStorage(initial: Record<string, string> = {}): PreferenceStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
  };
}

test("偏好：键名逐字对齐，SSR（无 storage）读 false 且写不抛", () => {
  assert.equal(SWARM_TRIED_STORAGE_KEY, "swarm-mode-tried");
  assert.equal(SWARM_PREFERENCES_ENDPOINT, "/api/users/me/preferences", "不是上游 /v2 前缀");
  assert.equal(readSwarmModeTried(null), false);
  assert.equal(markSwarmModeTriedLocal(null), false);
  const storage = fakeStorage();
  assert.equal(readSwarmModeTried(storage), false);
  assert.equal(markSwarmModeTriedLocal(storage), true);
  assert.equal(readSwarmModeTried(storage), true);
});

test("偏好：远端写入失败一律吞掉（路由未上线不能变成用户可见错误）", async () => {
  const notFound = (async () => new Response(null, { status: 404 })) as unknown as typeof fetch;
  assert.equal(await persistSwarmModeTried(notFound), false);
  const ok = (async () => new Response(null, { status: 204 })) as unknown as typeof fetch;
  assert.equal(await persistSwarmModeTried(ok), true);
  const offline = (async () => {
    throw new Error("network down");
  }) as unknown as typeof fetch;
  assert.equal(await persistSwarmModeTried(offline), false);

  let seen: { url: string; body: unknown; method?: string } | null = null;
  const spy = (async (url: string, init?: RequestInit) => {
    seen = { url, method: init?.method, body: JSON.parse(String(init?.body)) };
    return new Response(null, { status: 200 });
  }) as unknown as typeof fetch;
  await persistSwarmModeTried(spy, "/api/users/me/preferences");
  assert.deepEqual(seen, {
    url: "/api/users/me/preferences",
    method: "PATCH",
    body: { swarm_mode_tried: true },
  });
});

test("偏好：先本地、再远端（先等 RTT 会让用户关页就两边都没记上）", async () => {
  const storage = fakeStorage();
  const order: string[] = [];
  const original = storage.setItem.bind(storage);
  storage.setItem = (key: string, value: string) => {
    order.push(`local:${key}`);
    original(key, value);
  };
  const fetchImpl = (async () => {
    order.push("remote");
    return new Response(null, { status: 200 });
  }) as unknown as typeof fetch;

  const result = await recordSwarmModeTried({ storage, fetchImpl });
  assert.deepEqual(result, { local: true, remote: true });
  assert.deepEqual(order, [`local:${SWARM_TRIED_STORAGE_KEY}`, "remote"]);
  assert.equal(storage.data.get(SWARM_TRIED_STORAGE_KEY), "true");
});
