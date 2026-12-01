/**
 * Tool → BioAgent request map.
 *
 * One entry per tool in the captured contract, each stating the exact upstream
 * call it makes. Keeping this declarative is the point: the parity question is
 * "does `send_message` hit the same resource the `/v1` client would", and that
 * is answerable by reading this table instead of tracing handlers.
 *
 * Nine tools mirror `/api/v1/*` (the public API). `list_workspaces` and
 * `switch_workspace` have no `/v1` counterpart — they are product-internal, as
 * they are upstream — and go to the organization endpoints with the internal
 * marker set.
 */
import type { ForwardRequest } from "./forward";
import { asArray, asRecord, asString, nestedId } from "./forward";

export type ToolArgs = Record<string, unknown>;

/** Shared result envelope. Mirrors the contract's `Output[ConversationResult]`. */
export type ToolOutput = {
  type: string;
  note: string;
  url?: string;
  url_md?: string;
  [key: string]: unknown;
};

export type BuiltRequest = ForwardRequest;

export type RouteSpec = {
  name: string;
  /** Build the first (and for most tools only) upstream request. */
  request: (args: ToolArgs, ctx: RouteContext) => BuiltRequest;
  /** Turn the upstream response into the tool result. */
  render: (upstream: unknown, args: ToolArgs, ctx: RouteContext) => ToolOutput;
  /**
   * Optional second leg. `start_new_task` needs the task id from leg one to send
   * the first message; `upload_file` needs the file id to finalize.
   */
  followUp?: (first: unknown, args: ToolArgs, ctx: RouteContext) => BuiltRequest | null;
  /** Combine both legs into the final result. */
  combine?: (first: unknown, second: unknown | null, args: ToolArgs, ctx: RouteContext) => ToolOutput;
  /** Long-poll handled by the caller, not a single request. */
  longPoll?: boolean;
};

export type RouteContext = { webBaseUrl: string };

function taskUrl(ctx: RouteContext, projectId: string, taskId: string): string {
  const project = projectId ? `${encodeURIComponent(projectId)}/` : "";
  return `${ctx.webBaseUrl}/projects/${project}tasks/${encodeURIComponent(taskId)}`;
}

function projectUrl(ctx: RouteContext, projectId: string): string {
  return `${ctx.webBaseUrl}/projects/${encodeURIComponent(projectId)}`;
}

function str(args: ToolArgs, key: string): string {
  return typeof args[key] === "string" ? (args[key] as string).trim() : "";
}

function num(args: ToolArgs, key: string): number | undefined {
  const value = args[key];
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return undefined;
}

function flag(args: ToolArgs, key: string): boolean | undefined {
  const value = args[key];
  return typeof value === "boolean" ? value : undefined;
}

/** `{items: [...]}` or a bare array. */
function items(value: unknown): unknown[] {
  const record = asRecord(value);
  if (Array.isArray(record.items)) return record.items;
  if (Array.isArray(record.data)) return record.data;
  return asArray(value);
}

export const ROUTES: RouteSpec[] = [
  {
    name: "start_new_task",
    request: (args) => ({
      method: "POST",
      path: "/api/v1/experimental/tasks",
      body: {
        project_id: str(args, "project_id"),
        ...(str(args, "task_name") ? { name: str(args, "task_name") } : {}),
        metadata: { source: "mcp" },
      },
    }),
    followUp: (first, args) => {
      const taskId = nestedId(first, "task");
      if (!taskId) return null;
      return {
        method: "POST",
        path: `/api/v1/experimental/tasks/${encodeURIComponent(taskId)}/messages`,
        body: {
          message: str(args, "message"),
          ...(Array.isArray(args.file_ids) ? { file_ids: args.file_ids } : {}),
          ...(flag(args, "auto_mode") !== undefined ? { auto_mode: flag(args, "auto_mode") } : {}),
          ...(str(args, "model") ? { model: str(args, "model") } : {}),
        },
      };
    },
    combine: (first, second, args, ctx) => {
      const taskId = nestedId(first, "task") || nestedId(second, "task");
      const projectId = str(args, "project_id");
      const message = asRecord(second);
      const status = asString(message.status) || asString(asRecord(first).status) || "running";
      return {
        type: "task_started",
        task_id: taskId,
        message_id: nestedId(message, "message") || asString(message.id),
        status,
        url: taskUrl(ctx, projectId, taskId),
        note: `Started a task in project ${projectId || "(default)"}; poll wait_for_next_update for progress.`,
        raw: second ?? first,
      };
    },
    render: (upstream, args, ctx) => {
      const taskId = nestedId(upstream, "task");
      return {
        type: "task_started",
        task_id: taskId,
        url: taskUrl(ctx, str(args, "project_id"), taskId),
        note: "Task created.",
        raw: upstream,
      };
    },
  },
  {
    name: "send_message",
    request: (args) => ({
      method: "POST",
      path: `/api/v1/experimental/tasks/${encodeURIComponent(str(args, "task_id"))}/messages`,
      body: {
        message: str(args, "message"),
        ...(str(args, "project_id") ? { project_id: str(args, "project_id") } : {}),
        ...(Array.isArray(args.file_ids) ? { file_ids: args.file_ids } : {}),
      },
    }),
    render: (upstream, args, ctx) => {
      const record = asRecord(upstream);
      const taskId = str(args, "task_id");
      return {
        type: "message_sent",
        task_id: taskId,
        message_id: nestedId(record, "message") || asString(record.id),
        status: asString(record.status) || "running",
        url: taskUrl(ctx, str(args, "project_id"), taskId),
        note: "Message accepted; the agent is running.",
        raw: upstream,
      };
    },
  },
  {
    name: "wait_for_next_update",
    longPoll: true,
    request: (args) => ({
      method: "GET",
      path: `/api/v1/experimental/tasks/${encodeURIComponent(str(args, "task_id"))}`,
    }),
    render: (upstream, args, ctx) => {
      const record = asRecord(upstream);
      const taskId = str(args, "task_id");
      return {
        type: "task_update",
        task_id: taskId,
        status: asString(record.status) || null,
        latest: asString(record.latest) || asString(record.summary),
        url: taskUrl(ctx, asString(record.project_id) || str(args, "project_id"), taskId),
        note: "Task state snapshot.",
        raw: upstream,
      };
    },
  },
  {
    name: "list_tasks",
    request: (args) => ({
      method: "GET",
      path: "/api/v1/experimental/tasks",
      query: {
        project_id: str(args, "project_id"),
        limit: num(args, "limit"),
        before_id: str(args, "before_id"),
        after_id: str(args, "after_id"),
      },
    }),
    render: (upstream, args) => {
      const record = asRecord(upstream);
      const tasks = items(upstream);
      return {
        type: "task_list",
        tasks,
        has_more: Boolean(record.has_more),
        note: `${tasks.length} task${tasks.length === 1 ? "" : "s"} in project ${str(args, "project_id")}.`,
        raw: upstream,
      };
    },
  },
  {
    name: "request_review",
    request: (args) => ({
      method: "POST",
      path: `/api/v1/experimental/tasks/${encodeURIComponent(str(args, "task_id"))}/review`,
      body: {},
    }),
    render: (upstream, args, ctx) => {
      const taskId = str(args, "task_id");
      return {
        type: "review_requested",
        task_id: taskId,
        status: asString(asRecord(upstream).status) || "requested",
        url: taskUrl(ctx, str(args, "project_id"), taskId),
        note: "Scientific review requested. This spends reviewer capacity.",
        raw: upstream,
      };
    },
  },
  {
    name: "list_result_files",
    request: (args) => ({
      method: "GET",
      path: `/api/v1/experimental/tasks/${encodeURIComponent(str(args, "task_id"))}/results`,
    }),
    render: (upstream, args) => {
      const files = items(upstream);
      return {
        type: "result_files",
        files,
        task_id: str(args, "task_id"),
        note: `${files.length} result file${files.length === 1 ? "" : "s"}. Downloading is not exposed over MCP.`,
        raw: upstream,
      };
    },
  },
  {
    name: "upload_file",
    request: (args) => {
      const content = typeof args.content === "string" ? args.content : "";
      return {
        method: "POST",
        path: "/api/v1/experimental/files",
        body: {
          project_id: str(args, "project_id"),
          filename: str(args, "filename"),
          mime_type: str(args, "mime_type") || "text/plain",
          size: Buffer.byteLength(content, "utf8"),
          content,
        },
      };
    },
    followUp: (first) => {
      const fileId = nestedId(first, "file");
      if (!fileId) return null;
      if (asRecord(first).finalized === true) return null;
      return {
        method: "POST",
        path: `/api/v1/experimental/files/${encodeURIComponent(fileId)}/finalize`,
        body: {},
      };
    },
    combine: (first, second, args) => {
      const fileId = nestedId(first, "file");
      return {
        type: "file_uploaded",
        file_id: fileId,
        filename: str(args, "filename"),
        bytes: Buffer.byteLength(typeof args.content === "string" ? args.content : "", "utf8"),
        note: `Uploaded ${str(args, "filename")}. Pass this file_id to start_new_task/send_message to attach it.`,
        raw: second ?? first,
      };
    },
    render: (upstream, args) => ({
      type: "file_uploaded",
      file_id: nestedId(upstream, "file"),
      filename: str(args, "filename"),
      note: "File stored.",
      raw: upstream,
    }),
  },
  {
    name: "list_files",
    request: (args) => ({
      method: "GET",
      path: "/api/v1/experimental/files",
      query: {
        project_id: str(args, "project_id"),
        limit: num(args, "limit"),
        before_id: str(args, "before_id"),
        after_id: str(args, "after_id"),
      },
    }),
    render: (upstream, args) => {
      const files = items(upstream);
      return {
        type: "file_list",
        files,
        note: `${files.length} file${files.length === 1 ? "" : "s"} in project ${str(args, "project_id")}.`,
        raw: upstream,
      };
    },
  },
  {
    name: "create_project",
    request: (args) => ({
      method: "POST",
      path: "/api/v1/projects",
      body: {
        name: str(args, "name"),
        ...(str(args, "description") ? { description: str(args, "description") } : {}),
        ...(args.metadata !== undefined ? { metadata: args.metadata } : {}),
      },
    }),
    render: (upstream, args, ctx) => {
      const projectId = nestedId(upstream, "project");
      return {
        type: "project_created",
        project_id: projectId,
        name: str(args, "name"),
        url: projectUrl(ctx, projectId),
        note: `Created project ${str(args, "name")}.`,
        raw: upstream,
      };
    },
  },
  {
    name: "list_projects",
    request: (args) => ({
      method: "GET",
      path: "/api/v1/projects",
      query: {
        limit: num(args, "limit"),
        include_activity: flag(args, "include_activity"),
        before_id: str(args, "before_id"),
        after_id: str(args, "after_id"),
      },
    }),
    render: (upstream) => {
      const projects = items(upstream);
      return {
        type: "project_list",
        projects,
        has_more: Boolean(asRecord(upstream).has_more),
        note: `${projects.length} project${projects.length === 1 ? "" : "s"}.`,
        raw: upstream,
      };
    },
  },
  {
    name: "list_workspaces",
    request: () => ({ method: "GET", path: "/api/organizations", internal: true }),
    render: (upstream) => {
      const workspaces = items(upstream);
      return {
        type: "workspace_list",
        workspaces,
        note: `${workspaces.length} workspace${workspaces.length === 1 ? "" : "s"} visible to this account.`,
        raw: upstream,
      };
    },
  },
  {
    name: "switch_workspace",
    request: (args) => ({
      method: "POST",
      path: "/api/organizations/active",
      internal: true,
      body: { organizationId: str(args, "workspace_id"), workspace_id: str(args, "workspace_id") },
    }),
    render: (upstream, args) => ({
      type: "workspace_switched",
      workspace_id: str(args, "workspace_id"),
      note: `Active workspace is now ${str(args, "workspace_id")}.`,
      raw: upstream,
    }),
  },
];

export const ROUTE_BY_NAME: ReadonlyMap<string, RouteSpec> = new Map(ROUTES.map((route) => [route.name, route]));
