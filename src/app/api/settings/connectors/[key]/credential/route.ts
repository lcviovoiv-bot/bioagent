import { NextResponse } from "next/server";
import {
  assertSameOrigin,
  readJsonObject,
  requireSettingsUser,
  settingsError,
  settingsJson,
  SettingsHttpError,
} from "@/lib/settings/http";
import { clearConnectorCredential, saveConnectorToken } from "@/lib/settings/connectors";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ key: string }> };

const MIN_TOKEN = 8;
const MAX_TOKEN = 4096;

/**
 * Save a static token for a custom connector and probe immediately.
 *
 * The token is write-only: it goes into the sealed credential row and is never
 * echoed, logged, or included in `connected`/`probe`. A saved token that the
 * server rejects still returns 200 with `connected:false` — the save happened,
 * the connection did not.
 */
export async function PUT(req: Request, ctx: Context) {
  try {
    const userId = await requireSettingsUser(req);
    if (userId instanceof NextResponse) return userId;
    assertSameOrigin(req);
    const { key } = await ctx.params;
    const body = await readJsonObject(req);
    const keys = Object.keys(body);
    if (keys.length !== 1 || keys[0] !== "token") throw new SettingsHttpError(400, "invalid_credential");
    const raw = body.token;
    const token = typeof raw === "string" ? raw.trim() : "";
    if (token.length < MIN_TOKEN || token.length > MAX_TOKEN) {
      throw new SettingsHttpError(400, "invalid_credential");
    }
    const result = await saveConnectorToken(userId, key, token);
    return settingsJson(result);
  } catch (error) {
    return settingsError(error);
  }
}

/** Forget the credential. The connector is disconnected; `enabled` is untouched. */
export async function DELETE(req: Request, ctx: Context) {
  try {
    const userId = await requireSettingsUser(req);
    if (userId instanceof NextResponse) return userId;
    assertSameOrigin(req);
    const { key } = await ctx.params;
    return settingsJson(await clearConnectorCredential(userId, key));
  } catch (error) {
    return settingsError(error);
  }
}
