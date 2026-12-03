/**
 * `/swarm` 提示词模板与"这是不是一个 swarm 任务"的判定（对齐 INV-02 §1 E1-8）。
 *
 * E1-8 的三段英文是**逐字**取证的上游字面量（D 7008，模块 84755，偏移 61776）。
 * 它们必须原样复用，不能改写、不能翻译、不能"优化一下措辞"——模型对提示词的
 * 措辞极其敏感，换一句话就等于换了一个功能，而我们在对齐协议，不是在做产品改进。
 * `tests/swarm/a04-templates.test.ts` 把三段原文钉成字面量比对。
 *
 * 三段的用途（上游同样分三档）：
 *   1. 显式 `/swarm`：计划先行、等我批准、用 ```swarm 块结尾；
 *   2. 复杂任务自动建议：只在"高度可并行、约 10 个以上 agent"时才计划，否则直接开；
 *   3. 简单指定：直接并行跑，不用计划。
 *
 * 工具名差异见 `SWARM_TOOL_NAME`：上游叫 `manage_biomnis`（我方没有这个工具），
 * 这里的模板逐字保留上游文案，映射由调用方（工具注册处）负责，**不改模板文本**。
 */

/**
 * 三句原文。第一句是显式 `/swarm` 的注入文本；`{TOOL}` 处上游直接写
 * `manage_biomnis`，所以我方必须提供一个映射常量而不是在模板里替换字符串——
 * 替换字符串会让"模板是否逐字一致"永远无法断言。
 */
export const SWARM_PROMPTS = {
  /** 显式 `/swarm` 命令的注入文本（E1-8 的 `l`）。 */
  explicit:
    "Run this as an agent swarm with child tasks (`manage_biomnis`). Plan it first and wait for my approval: in plan mode (`EnterPlanMode`) when you have it, otherwise in a message, ending the plan with a `swarm` block, the graph of the swarm. Start no child tasks until I approve the plan.",
  /** 复杂任务自动建议（E1-8 的第二段）。 */
  complex:
    "Use child tasks (`manage_biomnis`) to help with this work. If it is very complex and highly parallel (about 10 or more agents), plan the swarm first (plan mode, ending with a `swarm` block); otherwise just start them.",
  /** 简单指定（E1-8 的第三段）。 */
  simple:
    "Run this as an agent swarm: start agents for the parts of the work that can run in parallel, then combine their results.",
} as const;

/** 三段按上游数组顺序导出，便于"命中任一即算 swarm"的实现与测试共用。 */
export const SWARM_PROMPT_LIST: readonly string[] = [
  SWARM_PROMPTS.explicit,
  SWARM_PROMPTS.complex,
  SWARM_PROMPTS.simple,
];

/**
 * 上游工具名。
 *
 * 我方工具注册名不叫 `manage_biomnis`；映射只影响工具层，不影响提示词文本。
 * 保留这个常量是为了让"模板里写的是 manage_biomnis"这件事可被代码引用而不是
 * 只在注释里，联调时一眼能看出该注册哪个别名。
 */
export const SWARM_UPSTREAM_TOOL_NAME = "manage_biomnis" as const;

/** 上游 `/swarm` 斜杠命令名。 */
export const SWARM_COMMAND = "/swarm" as const;

export interface SwarmCommandParse {
  /** 剥掉注入文本后的用户正文。 */
  text: string;
  /** 是否命中了 `/swarm`。 */
  swarm: boolean;
}

/**
 * 解析用户输入里的 `/swarm`（E1-8 的 `parseSwarm`）。
 *
 * 上游行为：命中任一段注入文本 → 从正文里 replace 掉那一段、`trimEnd()`，并置
 * `swarm: true`；否则原样返回。
 *
 * 另外接受字首的 `/swarm` 斜杠命令：用户在输入框里打 `/swarm xxx` 是最自然的用法，
 * 而上游的斜杠命令解析在**输入端**（composer）完成、不在这段代码里。两条都支持，
 * 判定顺序固定（先整段命中，再斜杠前缀），避免同一段文本被剥两次。
 */
export function parseSwarmCommand(input: string): SwarmCommandParse {
  const text = typeof input === "string" ? input : "";
  for (const prompt of SWARM_PROMPT_LIST) {
    if (text.includes(prompt)) {
      return { text: text.replace(prompt, "").trimEnd(), swarm: true };
    }
  }
  const trimmed = text.trimStart();
  if (trimmed === SWARM_COMMAND) return { text: "", swarm: true };
  if (trimmed.startsWith(SWARM_COMMAND + " ") || trimmed.startsWith(SWARM_COMMAND + "\n")) {
    return { text: trimmed.slice(SWARM_COMMAND.length).trimStart(), swarm: true };
  }
  return { text, swarm: false };
}

/**
 * 打开/关闭 swarm 时同步注入文本（E1-8 的 `appendSwarm`）。
 *
 * 打开且**尚未命中**任何一段时才追加第一段；关闭时不删除（上游也不删：
 * 用户自己写进来的话不该被系统悄悄改掉，否则撤销一次开关会丢掉正文）。
 */
export function appendSwarm(text: string, enabled: boolean): string {
  const source = typeof text === "string" ? text : "";
  if (!enabled) return source;
  if (SWARM_PROMPT_LIST.some((prompt) => source.includes(prompt))) return source;
  return `${source}\n\n${SWARM_PROMPTS.explicit}`;
}

/** `isSwarmTask` 需要的最小会话形状（字段名与上游一致）。 */
export interface SwarmTaskLike {
  agent_swarm?: boolean | null;
  parent_session_id?: string | null;
  descendant_count?: number | null;
  child_count?: number | null;
}

/**
 * 这条任务是不是 swarm 任务（E1-8）：
 * `agent_swarm === true || !!parent_session_id || (descendant_count || child_count) > 0`。
 *
 * 三个条件是"或"不是"与"：子会话本身就是 swarm 的一部分（父会话可能是老数据、没有
 * `agent_swarm` 位），而有后代的会话即便布尔位丢了也确实是一棵树。漏判的后果是
 * 把成员会话当普通会话渲染、把树入口藏起来。
 */
export function isSwarmTask(session: SwarmTaskLike | null | undefined): boolean {
  if (!session) return false;
  if (session.agent_swarm === true) return true;
  if (typeof session.parent_session_id === "string" && session.parent_session_id.length > 0) return true;
  const descendants = Number(session.descendant_count ?? 0) || 0;
  const children = Number(session.child_count ?? 0) || 0;
  return descendants > 0 || children > 0;
}

export interface RootSessionRef {
  /** 根会话 id；`null` 表示这个会话自己就是根（或不属于任何树）。 */
  sessionId: string | null;
  /** 展示名：根会话的名字（用于"回到主任务"的按钮）。 */
  name: string | null;
}

/** `rootSessionOf` 需要的最小会话形状。 */
export interface RootSessionLike {
  id: string;
  title?: string | null;
  name?: string | null;
  root_session_id?: string | null;
  root_session_name?: string | null;
}

/**
 * 从任意一个会话反查整棵树的根（E1-8 的 `rootSessionOf`）。
 *
 * 没有 `root_session_id` 时**不返回自己**：那样调用方会画出"回到主任务"的按钮，
 * 点下去却停在原地（因为这个会话本来就不属于任何 swarm 树）。返回 `null` 让调用方
 * 明确知道"没有根可回"。`sessionId` 与名字成对返回，避免调用方拿到 id 还要再查一次名。
 */
export function rootSessionOf(session: RootSessionLike | null | undefined): RootSessionRef {
  if (!session) return { sessionId: null, name: null };
  const rootId = typeof session.root_session_id === "string" && session.root_session_id ? session.root_session_id : null;
  if (!rootId) return { sessionId: null, name: null };
  if (rootId === session.id) return { sessionId: rootId, name: session.title ?? session.name ?? null };
  const name = typeof session.root_session_name === "string" && session.root_session_name ? session.root_session_name : null;
  return { sessionId: rootId, name };
}
