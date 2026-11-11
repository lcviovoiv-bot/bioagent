/**
 * MCP connector security policy (WP7-c).
 *
 * Upstream `A1.add_mcp(config_path)` reads a YAML file and starts stdio servers
 * as local subprocesses. Letting a tenant name an arbitrary command is remote
 * code execution, so BioAgent deliberately diverges:
 *
 * - transports: remote HTTP(S) only. `stdio` is not exposed to users.
 * - URL: https anywhere; http only on loopback (local development). Embedded
 *   credentials are rejected so a secret can never be stored in a URL column.
 * - stdio, if ever enabled by an operator, is limited to an explicit allowlist
 *   read from `MCP_STDIO_ALLOWLIST` (JSON array of command names). Nothing in
 *   this module spawns a process; it only decides what policy allows.
 *
 * The helpers are pure and unit-tested; PRs that change them are
 * security-relevant and must say so.
 */

/** What the product promises, quoted in the audit doc and PR bodies. */
export const MCP_SECURITY_POLICY = {
  transports: ["http"] as const,
  stdio: "allowlist-only",
  credentials: "rejected-in-url",
  note: "divergent-security vs upstream add_mcp (local subprocess)",
};

const MAX_URL_LENGTH = 500;
const CONTROL = /[\u0000-\u001f\u007f]/;
const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const STDIO_COMMAND = /^[A-Za-z0-9][A-Za-z0-9._@/-]{0,63}$/;
const MAX_STDIO_ALLOWLIST = 20;

export type McpUrlCheck =
  | { ok: true; url: string }
  | { ok: false; reason: "invalid" | "scheme" | "credentials" | "local_http_only" };

export function checkMcpServerUrl(raw: unknown): McpUrlCheck {
  if (typeof raw !== "string") return { ok: false, reason: "invalid" };
  const value = raw.trim();
  if (!value || value.length > MAX_URL_LENGTH || CONTROL.test(value)) return { ok: false, reason: "invalid" };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, reason: "invalid" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { ok: false, reason: "scheme" };
  if (url.username || url.password) return { ok: false, reason: "credentials" };
  if (url.protocol === "http:" && !LOOPBACK.has(url.hostname)) return { ok: false, reason: "local_http_only" };
  return { ok: true, url: url.toString() };
}

/** Convenience boolean for call sites that only need the decision. */
export function isAllowedMcpServerUrl(raw: unknown): boolean {
  return checkMcpServerUrl(raw).ok;
}

/**
 * Operator-controlled stdio allowlist. Unset/blank means "no stdio server may
 * ever run", which is the default posture. Malformed JSON also yields an empty
 * list instead of throwing, because a broken env must not widen access.
 */
export function parseStdioAllowlist(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = (env.MCP_STDIO_ALLOWLIST ?? "").trim();
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: string[] = [];
  for (const entry of parsed) {
    if (typeof entry !== "string") continue;
    const command = entry.trim();
    if (!STDIO_COMMAND.test(command)) continue;
    if (!out.includes(command)) out.push(command);
    if (out.length >= MAX_STDIO_ALLOWLIST) break;
  }
  return out;
}

export function isStdioServerAllowed(command: string, allowlist: readonly string[]): boolean {
  return allowlist.includes(command);
}
