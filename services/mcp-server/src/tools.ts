/**
 * The twelve tools, served verbatim from the captured contract.
 *
 * The contract fixture is not reformatted, renamed, or re-described here: a test
 * asserts the objects this module hands to `tools/list` are deeply equal to the
 * capture. Any difference is a parity bug, not a preference.
 */
import rawContract from "../contract/mcp-tools-2026-11-30.json";
import type { McpServerConfig } from "./config";
import type { ForwardContext, Forwarder } from "./forward";
import { asRecord, asString } from "./forward";
import { ROUTE_BY_NAME, type ToolArgs } from "./routes";

export type JsonSchema = Record<string, unknown>;

export type ToolDefinition = {
  name: string;
  description: string;
  inputSchema: JsonSchema;
  outputSchema?: JsonSchema;
  annotations?: Record<string, unknown>;
};

export type McpContract = {
  captured_at: string;
  source: string;
  protocolVersion: string;
  serverInfo: Record<string, unknown>;
  capabilities: Record<string, unknown>;
  tool_names: string[];
  tools: ToolDefinition[];
};

export const CONTRACT = rawContract as unknown as McpContract;

/** A defensive copy: a caller mutating the result must not corrupt the contract. */
export function listTools(): ToolDefinition[] {
  return CONTRACT.tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
    ...(tool.outputSchema ? { outputSchema: tool.outputSchema } : {}),
    ...(tool.annotations ? { annotations: tool.annotations } : {}),
  }));
}

export function findTool(name: string): ToolDefinition | null {
  return CONTRACT.tools.find((tool) => tool.name === name) ?? null;
}

/* ------------------------------------------------------------- validation */

export type ValidationResult = { ok: true; value: ToolArgs } | { ok: false; errors: string[] };

function typeOf(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  return typeof value;
}

function matchesType(value: unknown, expected: string): boolean {
  const actual = typeOf(value);
  if (expected === "number") return actual === "number" || actual === "integer";
  if (expected === "integer") return actual === "integer";
  return actual === expected;
}

function checkSchema(value: unknown, schema: JsonSchema, path: string, errors: string[]): void {
  const anyOf = schema.anyOf;
  if (Array.isArray(anyOf)) {
    const satisfied = anyOf.some((branch) => {
      const probe: string[] = [];
      checkSchema(value, asRecord(branch) as JsonSchema, path, probe);
      return probe.length === 0;
    });
    if (!satisfied) errors.push(`${path}: value does not match any allowed type`);
    return;
  }

  const expected = asString(schema.type);
  if (expected && !matchesType(value, expected)) {
    errors.push(`${path}: expected ${expected}, got ${typeOf(value)}`);
    return;
  }

  const enumValues = schema.enum;
  if (Array.isArray(enumValues) && !enumValues.includes(value)) {
    errors.push(`${path}: must be one of ${enumValues.map((entry) => JSON.stringify(entry)).join(", ")}`);
  }

  if (expected === "object") {
    const record = asRecord(value);
    const properties = asRecord(schema.properties);
    const required = Array.isArray(schema.required) ? schema.required.filter((entry): entry is string => typeof entry === "string") : [];
    for (const key of required) {
      if (!(key in record) || record[key] === undefined) errors.push(`${path}.${key}: required`);
    }
    for (const [key, child] of Object.entries(properties)) {
      if (record[key] === undefined) continue;
      checkSchema(record[key], asRecord(child) as JsonSchema, `${path}.${key}`, errors);
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(record)) {
        if (!(key in properties)) errors.push(`${path}.${key}: unknown argument`);
      }
    }
  }

  if (expected === "array" && Array.isArray(value) && schema.items) {
    const itemSchema = asRecord(schema.items) as JsonSchema;
    value.forEach((entry, index) => checkSchema(entry, itemSchema, `${path}[${index}]`, errors));
  }
}

/**
 * Validate against the subset of JSON Schema the contract actually uses
 * (`type`, `anyOf`, `enum`, `items`, `required`, `additionalProperties`).
 * Unknown keys are *dropped* rather than rejected: pydantic rejects them
 * upstream, but dropping keeps a slightly chatty client working, and the
 * contract marks the object schemas without `additionalProperties: false`.
 */
export function validateToolInput(tool: ToolDefinition, input: unknown): ValidationResult {
  const args = asRecord(input);
  const errors: string[] = [];
  checkSchema(args, tool.inputSchema, "arguments", errors);
  if (errors.length) return { ok: false, errors };
  const value: ToolArgs = {};
  const properties = asRecord(tool.inputSchema.properties);
  for (const [key, raw] of Object.entries(args)) {
    if (!(key in properties) || raw === undefined) continue;
    value[key] = raw;
  }
  return { ok: true, value };
}

/* ------------------------------------------------------------------ calls */

export type ToolCallDeps = {
  forwarder: Forwarder;
  config: McpServerConfig;
  context: ForwardContext;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
};

export type ToolCallResult = {
  content: Array<{ type: "text"; text: string }>;
  structuredContent: Record<string, unknown>;
  isError?: boolean;
};

const TEXT_LIMIT = 8_000;

function renderText(structured: Record<string, unknown>): string {
  const note = asString(structured.note);
  const body = JSON.stringify(structured, null, 2);
  const text = note ? `${note}\n\n${body}` : body;
  return text.length > TEXT_LIMIT ? `${text.slice(0, TEXT_LIMIT)}\n…(truncated)` : text;
}

function envelope(structured: Record<string, unknown>, isError = false): ToolCallResult {
  return {
    content: [{ type: "text", text: renderText(structured) }],
    structuredContent: structured,
    ...(isError ? { isError: true } : {}),
  };
}

function errorEnvelope(code: string, detail: string, extra: Record<string, unknown> = {}): ToolCallResult {
  return envelope({ type: "error", note: `${code}: ${detail}`, error: code, raw: detail, ...extra }, true);
}

/** Terminal task states — a poll stops as soon as one of these appears. */
const TERMINAL = new Set(["succeeded", "completed", "failed", "cancelled", "canceled", "error", "expired"]);

function progressCount(snapshot: unknown): number {
  const record = asRecord(snapshot);
  for (const key of ["blocks", "messages", "timeline", "events"]) {
    const value = record[key];
    if (Array.isArray(value)) return value.length;
  }
  const index = record.block_count ?? record.next_block_index;
  return typeof index === "number" ? index : 0;
}

/**
 * `wait_for_next_update` — the one tool with no `/v1` equivalent.
 *
 * Upstream holds the request open server-side. We poll the task resource instead
 * of inventing a streaming endpoint that `/v1` does not have, and cap the wait
 * twice: by the caller's `max_wait_seconds` and by `maxLongPollSeconds`.
 */
async function waitForNextUpdate(
  args: ToolArgs,
  deps: ToolCallDeps,
  route: NonNullable<ReturnType<typeof ROUTE_BY_NAME.get>>,
): Promise<ToolCallResult> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = deps.now ?? (() => Date.now());
  const since = typeof args.since_block_index === "number" ? args.since_block_index : 0;
  const requested = typeof args.max_wait_seconds === "number" ? args.max_wait_seconds : 15;
  const budgetMs = Math.max(0, Math.min(requested, deps.config.maxLongPollSeconds)) * 1000;
  const deadline = now() + budgetMs;

  let last: Record<string, unknown> = {};
  let polls = 0;
  for (;;) {
    const request = route.request(args, { webBaseUrl: deps.config.webBaseUrl });
    const result = await deps.forwarder.forward(deps.context, request);
    polls += 1;
    if (!result.ok) {
      if (result.code === "upstream_timeout") break;
      return errorEnvelope(result.code, result.detail, { task_id: args.task_id });
    }
    last = asRecord(result.json);
    const status = asString(last.status).toLowerCase();
    const moved = progressCount(last) > since;
    if (moved || TERMINAL.has(status) || now() >= deadline) break;
    const remaining = deadline - now();
    if (remaining <= 0) break;
    await sleep(Math.min(750, remaining));
  }

  const rendered = route.render(last, args, { webBaseUrl: deps.config.webBaseUrl });
  const status = asString(last.status).toLowerCase();
  const moved = progressCount(last) > since;
  return envelope({
    ...rendered,
    status: status || null,
    next_block_index: progressCount(last),
    has_update: moved,
    polls,
    timed_out: !moved && !TERMINAL.has(status),
    note: moved
      ? rendered.note
      : TERMINAL.has(status)
        ? `Task finished with status ${status}.`
        : `No new blocks in ${Math.round(budgetMs / 1000)}s; the task is still running. Tell the user it may take a while and share the url.`,
  });
}

export async function callTool(name: string, input: unknown, deps: ToolCallDeps): Promise<ToolCallResult> {
  const tool = findTool(name);
  if (!tool) return errorEnvelope("unknown_tool", `no tool named ${JSON.stringify(name)}`);
  const route = ROUTE_BY_NAME.get(name);
  if (!route) return errorEnvelope("tool_not_implemented", `${name} is in the contract but has no route`);

  const validated = validateToolInput(tool, input);
  if (!validated.ok) return errorEnvelope("invalid_arguments", validated.errors.join("; "));
  const args = validated.value;

  if (route.longPoll) return waitForNextUpdate(args, deps, route);

  const first = await deps.forwarder.forward(deps.context, route.request(args, { webBaseUrl: deps.config.webBaseUrl }));
  if (!first.ok) return errorEnvelope(first.code, first.detail, { tool: name });

  if (route.followUp) {
    const next = route.followUp(first.json, args, { webBaseUrl: deps.config.webBaseUrl });
    if (next) {
      const second = await deps.forwarder.forward(deps.context, next);
      if (!second.ok) return errorEnvelope(second.code, second.detail, { tool: name, stage: next.path });
      const combined = route.combine
        ? route.combine(first.json, second.json, args, { webBaseUrl: deps.config.webBaseUrl })
        : route.render(second.json, args, { webBaseUrl: deps.config.webBaseUrl });
      return envelope(combined);
    }
    const combined = route.combine
      ? route.combine(first.json, null, args, { webBaseUrl: deps.config.webBaseUrl })
      : route.render(first.json, args, { webBaseUrl: deps.config.webBaseUrl });
    return envelope(combined);
  }

  return envelope(route.render(first.json, args, { webBaseUrl: deps.config.webBaseUrl }));
}
