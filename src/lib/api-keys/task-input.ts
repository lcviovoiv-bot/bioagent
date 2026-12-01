import { normalizePublicRole } from "./public-view";
import { MODEL_PROFILE_IDS, normalizeModelProfile, type ModelProfileId } from "@/lib/models/profiles";

/**
 * Input for `POST /experimental/tasks` (WP7-b).
 *
 * Contract: `CreateTaskRequest` — `project_id` required; optional `title`,
 * up to 20 `initial_messages` that must be `user` messages, a `model` tier of
 * standard/fast/max/adaptive, and the `disable_fallbacks` / `plan_mode` /
 * `auto_mode` flags. Unknown keys are rejected (`additionalProperties: false`
 * upstream).
 *
 * `adaptive` joined the upstream enum on 2026-11-28 (the published
 * `CreateTaskRequest.model` schema now lists four values); accepting it here
 * keeps a legal upstream request from being answered `400 invalid_model`.
 *
 * 2026-11-30 (INV-06 §1.4–§1.5 / INV-02 E1-2, E1-10, E1-13) 补齐三块字段：
 *
 * - `model_profile ∈ {standard, fast, premium, adaptive}` —— 上游的真正字段名，
 *   **没有 `max`**。历史上写成 `max` 的请求按 `max → premium` 映射（§4.1）；
 * - `llm`（具体模型 id）与 `model_profile` **互斥**：同时出现是调用方的契约
 *   冲突，路由答 `422 model_profile_llm_conflict`，不是 `400`（§4.6）；
 * - 会话级字段 `agent_swarm` / `session_mode` / `agent_runtime` / `tool_mode` /
 *   `creation_context` / `submit_initial_message` / `attached_*` / `referenced_tasks`。
 *
 * 旧的 `model` 档位字段保留：它已经被本仓的引擎（`BIOAGENT_MODEL_*`）消费，
 * 去掉会让既有调用方静默换模型。三者关系是"同一件事的三种写法"，
 * 因此两两互斥，而不是取其一覆盖另一个。
 */

export const MAX_INITIAL_MESSAGES = 20;
export const MAX_INITIAL_MESSAGE_CHARS = 20_000;
export const MAX_TITLE_CHARS = 200;
export const MODEL_TIERS = ["standard", "fast", "max", "adaptive"] as const;
export type ModelTier = (typeof MODEL_TIERS)[number];

/** `model_profile` 的四个合法值在 `src/lib/models/profiles.ts` 维护（唯一真源）。 */
export const MODEL_PROFILES = MODEL_PROFILE_IDS;
export type ModelProfile = ModelProfileId;

/** `agent_runtime`：两个运行时，`tool_mode` 只在 a3 下有意义（INV-02 E1-10）。 */
export const AGENT_RUNTIMES = ["a2", "a3"] as const;
export type AgentRuntime = (typeof AGENT_RUNTIMES)[number];
export const TOOL_MODES = ["direct", "code"] as const;
export type ToolMode = (typeof TOOL_MODES)[number];

/** `creation_context`：会话页创建 vs 引导流程创建（INV-02 E1-13）。 */
export const CREATION_CONTEXTS = ["conversation", "onboarding"] as const;
export type CreationContext = (typeof CREATION_CONTEXTS)[number];

/** `session_mode` 的默认值；上游只在缺省时取 `"agent"`，其余取值不枚举。 */
export const DEFAULT_SESSION_MODE = "agent";

/** 附件/引用类数组的条数上限：防止一个请求把上下文撑爆。 */
export const MAX_ATTACHED_ITEMS = 50;
const MAX_LLM_CHARS = 120;
const MAX_SESSION_MODE_CHARS = 40;

export type CreateTaskInput = {
  projectId: string;
  title: string;
  initialMessages: string[];
  model: ModelTier | null;
  /** 现行字段名；`model` 与 `llm` 都为空时才是唯一选择来源。 */
  modelProfile: ModelProfile | null;
  /** 具体模型 id（直连）；与 `model` / `model_profile` 互斥。 */
  llm: string | null;
  disableFallbacks: boolean;
  planMode: boolean;
  autoMode: boolean;
  agentSwarm: boolean;
  sessionMode: string;
  agentRuntime: AgentRuntime | null;
  toolMode: ToolMode | null;
  creationContext: CreationContext;
  submitInitialMessage: boolean;
  attachedFiles: string[];
  attachedSkills: string[];
  attachedResources: string[];
  referencedTasks: string[];
};

export type CreateTaskError =
  | "invalid_project_id"
  | "invalid_title"
  | "invalid_initial_messages"
  | "invalid_model"
  | "invalid_flags"
  | "invalid_model_profile"
  | "invalid_llm"
  | "invalid_session_fields"
  | "model_profile_llm_conflict"
  | "unknown_field";

/** 契约冲突（HTTP 422）与字段非法（HTTP 400）是两种错，必须分开回。 */
export const CREATE_TASK_CONFLICT_ERRORS: ReadonlySet<CreateTaskError> = new Set<CreateTaskError>([
  "model_profile_llm_conflict",
]);

/** 路由据此决定状态码：契约冲突用 422，字段非法用 400。 */
export function createTaskErrorStatus(error: CreateTaskError): 400 | 422 {
  return CREATE_TASK_CONFLICT_ERRORS.has(error) ? 422 : 400;
}

export type CreateTaskValidation = { ok: true; value: CreateTaskInput } | { ok: false; error: CreateTaskError };

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const CONTROL = /[\u0000-\u001f\u007f]/;
const ALLOWED = new Set([
  "project_id",
  "title",
  "initial_messages",
  "model",
  "model_profile",
  "llm",
  "disable_fallbacks",
  "plan_mode",
  "auto_mode",
  "agent_swarm",
  "session_mode",
  "agent_runtime",
  "tool_mode",
  "creation_context",
  "submit_initial_message",
  "attached_files",
  "attached_skills",
  "attached_resources",
  "referenced_tasks",
]);

function bool(value: unknown): boolean | null {
  if (value === undefined) return false;
  return typeof value === "boolean" ? value : null;
}

/** 同义 id 列表（文件/技能/资源/任务）：必须是 id 形状的字符串，且不超过上限。 */
function idList(value: unknown): string[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_ATTACHED_ITEMS) return null;
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") return null;
    const trimmed = entry.trim();
    if (!trimmed || trimmed.length > 200 || CONTROL.test(trimmed)) return null;
    out.push(trimmed);
  }
  return out;
}

export function validateCreateTaskInput(input: unknown): CreateTaskValidation {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "invalid_project_id" };
  const body = input as Record<string, unknown>;

  const unknown = Object.keys(body).find((key) => !ALLOWED.has(key));
  if (unknown) return { ok: false, error: "unknown_field" };

  // The contract allows `project_id` only; a task must belong to one project.
  const projectId = typeof body.project_id === "string" ? body.project_id.trim() : "";
  if (!ID.test(projectId)) return { ok: false, error: "invalid_project_id" };

  let title = "";
  if (body.title !== undefined && body.title !== null) {
    if (typeof body.title !== "string") return { ok: false, error: "invalid_title" };
    title = body.title.trim();
    if (title.length > MAX_TITLE_CHARS || CONTROL.test(title)) return { ok: false, error: "invalid_title" };
  }

  const initialMessages: string[] = [];
  if (body.initial_messages !== undefined) {
    if (!Array.isArray(body.initial_messages) || body.initial_messages.length > MAX_INITIAL_MESSAGES) {
      return { ok: false, error: "invalid_initial_messages" };
    }
    for (const entry of body.initial_messages) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return { ok: false, error: "invalid_initial_messages" };
      const row = entry as Record<string, unknown>;
      if (row.role !== undefined && normalizePublicRole(String(row.role)) !== "user") {
        return { ok: false, error: "invalid_initial_messages" };
      }
      const content = typeof row.content === "string" ? row.content.trim() : "";
      if (!content || content.length > MAX_INITIAL_MESSAGE_CHARS) return { ok: false, error: "invalid_initial_messages" };
      initialMessages.push(content);
    }
  }

  let model: ModelTier | null = null;
  if (body.model !== undefined && body.model !== null) {
    if (typeof body.model !== "string" || !(MODEL_TIERS as readonly string[]).includes(body.model)) {
      return { ok: false, error: "invalid_model" };
    }
    model = body.model as ModelTier;
  }

  // --- 模型选择：`llm` / `model_profile` / 旧 `model` 三者只能有一个 ---
  const hasLlm = body.llm !== undefined && body.llm !== null && body.llm !== "";
  const hasProfile = body.model_profile !== undefined && body.model_profile !== null && body.model_profile !== "";

  let llm: string | null = null;
  if (hasLlm) {
    if (typeof body.llm !== "string") return { ok: false, error: "invalid_llm" };
    const trimmed = body.llm.trim();
    if (!trimmed || trimmed.length > MAX_LLM_CHARS || CONTROL.test(trimmed)) return { ok: false, error: "invalid_llm" };
    llm = trimmed;
  }

  let modelProfile: ModelProfile | null = null;
  if (hasProfile) {
    const normalized = normalizeModelProfile(body.model_profile);
    if (!normalized.ok) return { ok: false, error: "invalid_model_profile" };
    modelProfile = normalized.profile;
  }

  // 互斥是**契约冲突**：上游把它写成 `...(o && {llm:o})` / `...(!o && i && {model_profile:i})`，
  // 同时出现时服务端只会静默丢掉一个；这里明确回 422，不猜调用方想用哪个。
  const selectors = [llm ? "llm" : null, modelProfile ? "model_profile" : null, model ? "model" : null].filter(
    (value): value is string => value !== null,
  );
  if (selectors.length > 1) return { ok: false, error: "model_profile_llm_conflict" };

  const disableFallbacks = bool(body.disable_fallbacks);
  const planMode = bool(body.plan_mode);
  const autoMode = bool(body.auto_mode);
  const agentSwarm = bool(body.agent_swarm);
  const submitInitialMessage = bool(body.submit_initial_message);
  if (
    disableFallbacks === null ||
    planMode === null ||
    autoMode === null ||
    agentSwarm === null ||
    submitInitialMessage === null
  ) {
    return { ok: false, error: "invalid_flags" };
  }

  let sessionMode = DEFAULT_SESSION_MODE;
  if (body.session_mode !== undefined && body.session_mode !== null) {
    if (typeof body.session_mode !== "string") return { ok: false, error: "invalid_session_fields" };
    const trimmed = body.session_mode.trim();
    if (!trimmed || trimmed.length > MAX_SESSION_MODE_CHARS || CONTROL.test(trimmed)) {
      return { ok: false, error: "invalid_session_fields" };
    }
    sessionMode = trimmed;
  }

  let agentRuntime: AgentRuntime | null = null;
  if (body.agent_runtime !== undefined && body.agent_runtime !== null) {
    if (
      typeof body.agent_runtime !== "string" ||
      !(AGENT_RUNTIMES as readonly string[]).includes(body.agent_runtime)
    ) {
      return { ok: false, error: "invalid_session_fields" };
    }
    agentRuntime = body.agent_runtime as AgentRuntime;
  }

  let toolMode: ToolMode | null = null;
  if (body.tool_mode !== undefined && body.tool_mode !== null) {
    if (typeof body.tool_mode !== "string" || !(TOOL_MODES as readonly string[]).includes(body.tool_mode)) {
      return { ok: false, error: "invalid_session_fields" };
    }
    toolMode = body.tool_mode as ToolMode;
  }
  // `tool_mode` 只属于 a3：a2 没有工具执行面，给了就是调用方理解错了契约。
  if (toolMode && agentRuntime !== "a3") return { ok: false, error: "invalid_session_fields" };

  let creationContext: CreationContext = "conversation";
  if (body.creation_context !== undefined && body.creation_context !== null) {
    if (
      typeof body.creation_context !== "string" ||
      !(CREATION_CONTEXTS as readonly string[]).includes(body.creation_context)
    ) {
      return { ok: false, error: "invalid_session_fields" };
    }
    creationContext = body.creation_context as CreationContext;
  }

  const attachedFiles = idList(body.attached_files);
  const attachedSkills = idList(body.attached_skills);
  const attachedResources = idList(body.attached_resources);
  const referencedTasks = idList(body.referenced_tasks);
  if (!attachedFiles || !attachedSkills || !attachedResources || !referencedTasks) {
    return { ok: false, error: "invalid_session_fields" };
  }

  // `submit_initial_message` 只在真有初始消息时才有意义：空提交是调用方的错，
  // 不是"发一条空消息"（上游 `D` 对象里该字段恒为 `!0`，与 content 同时出现）。
  if (submitInitialMessage && initialMessages.length === 0) {
    return { ok: false, error: "invalid_initial_messages" };
  }

  return {
    ok: true,
    value: {
      projectId,
      title,
      initialMessages,
      model,
      modelProfile,
      llm,
      disableFallbacks,
      planMode,
      autoMode,
      agentSwarm,
      sessionMode,
      agentRuntime,
      toolMode,
      creationContext,
      submitInitialMessage,
      attachedFiles,
      attachedSkills,
      attachedResources,
      referencedTasks,
    },
  };
}
