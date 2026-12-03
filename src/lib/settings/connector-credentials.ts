/**
 * Sealed credential storage for user connectors.
 *
 * A connector's token is the only thing that makes it a *connection* rather
 * than a row in a list, so it is kept apart from `ConnectorState` (which is
 * just UI flags) and never stored in plaintext: `sealSecret`/`openSecret` are
 * the same AES-256-GCM helpers the integration API keys use, keyed by
 * `BIOMNI_SETTINGS_SECRET`.
 *
 * Two behaviours matter to callers:
 *
 *   - `readConnectorCredential` returns `null` when the blob cannot be opened
 *     (secret rotated) instead of throwing. A connector whose token we can no
 *     longer read is *disconnected*, and the settings UI must be able to say so.
 *   - `connectorAccessToken` reports `expired` rather than silently returning a
 *     token the server will reject, so the probe path can distinguish
 *     "needs re-auth" from "unreachable".
 */

import { prisma } from "@/lib/db";
import { openSecret, sealSecret, settingsSecretConfigured } from "./secrets";

export type ConnectorCredentialBundle = {
  accessToken: string;
  tokenType?: string;
  refreshToken?: string;
  /** ISO-8601. Absent means the authorization server did not state one. */
  expiresAt?: string;
  scope?: string;
  /** Dynamic client registration output, kept with the token it was issued for. */
  clientId?: string;
  clientSecret?: string;
  tokenEndpoint?: string;
  authorizationEndpoint?: string;
  registrationEndpoint?: string;
  resource?: string;
};

export type ConnectorCredentialView = {
  bundle: ConnectorCredentialBundle;
  expiresAt: Date | null;
  updatedAt: Date;
};

const MAX_SEALED = 8_000;

function normalize(bundle: ConnectorCredentialBundle): ConnectorCredentialBundle {
  const accessToken = typeof bundle.accessToken === "string" ? bundle.accessToken.trim() : "";
  if (!accessToken) throw new Error("connector_access_token_required");
  const cleaned: ConnectorCredentialBundle = { accessToken };
  const optional = [
    "tokenType",
    "refreshToken",
    "expiresAt",
    "scope",
    "clientId",
    "clientSecret",
    "tokenEndpoint",
    "authorizationEndpoint",
    "registrationEndpoint",
    "resource",
  ] as const;
  for (const key of optional) {
    const value = bundle[key];
    if (typeof value === "string" && value.trim()) cleaned[key] = value.trim();
  }
  return cleaned;
}

function expiryOf(bundle: ConnectorCredentialBundle): Date | null {
  if (!bundle.expiresAt) return null;
  const at = new Date(bundle.expiresAt);
  return Number.isNaN(at.getTime()) ? null : at;
}

/** Persist (or replace) one connector's credential. Idempotent per (user, key). */
export async function saveConnectorCredential(
  userId: string,
  connectorKey: string,
  bundle: ConnectorCredentialBundle,
): Promise<{ expiresAt: Date | null }> {
  const cleaned = normalize(bundle);
  const sealed = sealSecret(JSON.stringify(cleaned));
  if (sealed.length > MAX_SEALED) throw new Error("connector_credential_too_large");
  const expiresAt = expiryOf(cleaned);
  await prisma.connectorCredential.upsert({
    where: { userId_connectorKey: { userId, connectorKey } },
    create: { userId, connectorKey, sealedJson: sealed, expiresAt },
    update: { sealedJson: sealed, expiresAt },
  });
  return { expiresAt };
}

export async function readConnectorCredential(
  userId: string,
  connectorKey: string,
): Promise<ConnectorCredentialView | null> {
  if (!settingsSecretConfigured()) return null;
  const row = await prisma.connectorCredential.findUnique({
    where: { userId_connectorKey: { userId, connectorKey } },
  });
  if (!row) return null;
  const plaintext = openSecret(row.sealedJson);
  if (!plaintext) return null;
  let parsed: ConnectorCredentialBundle;
  try {
    parsed = JSON.parse(plaintext) as ConnectorCredentialBundle;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed.accessToken !== "string" || !parsed.accessToken) return null;
  return { bundle: parsed, expiresAt: row.expiresAt, updatedAt: row.updatedAt };
}

export async function deleteConnectorCredential(userId: string, connectorKey: string): Promise<void> {
  await prisma.connectorCredential.deleteMany({ where: { userId, connectorKey } });
}

/**
 * The token to send, plus whether it is past its recorded expiry. Ten seconds
 * of slack absorbs clock skew between us and the authorization server.
 */
export async function connectorAccessToken(
  userId: string,
  connectorKey: string,
): Promise<{ token: string; expired: boolean; bundle: ConnectorCredentialBundle } | null> {
  const stored = await readConnectorCredential(userId, connectorKey);
  if (!stored) return null;
  const expired = stored.expiresAt ? stored.expiresAt.getTime() <= Date.now() + 10_000 : false;
  return { token: stored.bundle.accessToken, expired, bundle: stored.bundle };
}
