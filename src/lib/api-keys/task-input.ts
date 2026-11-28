import { normalizePublicRole } from "./public-view";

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
 */

export const MAX_INITIAL_MESSAGES = 20;
export const MAX_INITIAL_MESSAGE_CHARS = 20_000;
export const MAX_TITLE_CHARS = 200;
export const MODEL_TIERS = ["standard", "fast", "max", "adaptive"] as const;
export type ModelTier = (typeof MODEL_TIERS)[number];

export type CreateTaskInput = {
  projectId: string;
  title: string;
  initialMessages: string[];
  model: ModelTier | null;
  disableFallbacks: boolean;
  planMode: boolean;
  autoMode: boolean;
};

export type CreateTaskError =
  | "invalid_project_id"
  | "invalid_title"
  | "invalid_initial_messages"
  | "invalid_model"
  | "invalid_flags"
  | "unknown_field";

export type CreateTaskValidation = { ok: true; value: CreateTaskInput } | { ok: false; error: CreateTaskError };

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const CONTROL = /[\u0000-\u001f\u007f]/;
const ALLOWED = new Set([
  "project_id",
  "title",
  "initial_messages",
  "model",
  "disable_fallbacks",
  "plan_mode",
  "auto_mode",
]);

function bool(value: unknown): boolean | null {
  if (value === undefined) return false;
  return typeof value === "boolean" ? value : null;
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

  const disableFallbacks = bool(body.disable_fallbacks);
  const planMode = bool(body.plan_mode);
  const autoMode = bool(body.auto_mode);
  if (disableFallbacks === null || planMode === null || autoMode === null) {
    return { ok: false, error: "invalid_flags" };
  }

  return {
    ok: true,
    value: { projectId, title, initialMessages, model, disableFallbacks, planMode, autoMode },
  };
}
