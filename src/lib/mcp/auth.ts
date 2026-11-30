/**
 * Session resolution for `/api/mcp/*`, with a test seam.
 *
 * The default authenticator is the same one the settings API uses
 * (`requireLinkedUser`), so an MCP connector session and a settings session are
 * the same session — no second login, no second cookie. Tests swap in a fixed
 * user id instead of standing up the auth stack.
 */
export type McpAuthenticator = (req: Request) => Promise<string | Response>;

let override: McpAuthenticator | null = null;

/** Test seam. Pass `null` to restore the session-based authenticator. */
export function setMcpAuthenticator(authenticator: McpAuthenticator | null): void {
  override = authenticator;
}

export async function authenticateMcpRequest(req: Request): Promise<string | Response> {
  if (override) return override(req);
  const { requireSettingsUser } = await import("@/lib/settings/http");
  const userId = await requireSettingsUser(req);
  // `requireSettingsUser` returns a NextResponse (a Response) on failure.
  return typeof userId === "string" ? userId : userId;
}
