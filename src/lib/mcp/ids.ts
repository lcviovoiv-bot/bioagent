/**
 * `server_id` is a *handle*, not a database id.
 *
 * Upstream stores one row per (user, connector) instance and hands out an opaque
 * `server_id`; we derive it from `registry_key` instead. Two consequences, both
 * intentional:
 *
 *  - it is stable across restarts and across replicas, so a link that a client
 *    cached in a popup still resolves;
 *  - it is not a secret. Authorization is still `(session user, registry_key)`,
 *    so a forged id can only address the caller's own catalog entries.
 *
 * `null` is reserved for "listed but not enabled" and is never produced here:
 * callers decide that from the `enabled` flag.
 */
const PREFIX = "srv_";
const KEY_LIMIT = 96;

export function serverIdFor(registryKey: string): string {
  return `${PREFIX}${Buffer.from(registryKey, "utf8").toString("base64url")}`;
}

/** Inverse of {@link serverIdFor}; `null` for anything that is not one of ours. */
export function registryKeyFromServerId(serverId: string): string | null {
  if (!serverId.startsWith(PREFIX)) return null;
  const encoded = serverId.slice(PREFIX.length);
  if (!encoded || encoded.length > 256 || !/^[A-Za-z0-9_-]+$/.test(encoded)) return null;
  let decoded: string;
  try {
    decoded = Buffer.from(encoded, "base64url").toString("utf8");
  } catch {
    return null;
  }
  if (!decoded || decoded.length > KEY_LIMIT || !/^[A-Za-z0-9][A-Za-z0-9:._-]*$/.test(decoded)) return null;
  // Round-trip so a hand-made id (e.g. `srv_AAAA`) cannot smuggle a different key.
  if (Buffer.from(decoded, "utf8").toString("base64url") !== encoded) return null;
  return decoded;
}
