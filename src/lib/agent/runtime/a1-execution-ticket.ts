import { createPrivateKey, createPublicKey, sign, verify, type KeyObject } from "node:crypto";

/** Dedicated authorization protocol. A valid ticket STILL requires online grant claim.
 * V2 binds the exact persisted dispatch attempt; V1 is intentionally rejected.
 * Caller is trusted control plane: never sign arbitrary request-body claims. */
export type ExecutionTicket = {
  version: 2; action: "stage" | "execute"; issuer: string; audience: string; kid: string; jti: string; dispatchId: string;
  runId: string; revisionId: string; userId: string; projectId: string;
  approvedContentDigest: string; issuedAt: number; notBefore: number; expiresAt: number;
};
export type TicketExpectation = Pick<ExecutionTicket, "action" | "issuer" | "audience" | "dispatchId" | "runId" | "revisionId" | "userId" | "projectId" | "approvedContentDigest">;
const PREFIX = "BAEG2";
const KEYS = ["version", "action", "issuer", "audience", "kid", "jti", "dispatchId", "runId", "revisionId", "userId", "projectId", "approvedContentDigest", "issuedAt", "notBefore", "expiresAt"];
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,255}$/;
function invalid(): never { throw new Error("execution_ticket_invalid"); }
function id(v: unknown): string { return typeof v === "string" && ID.test(v) ? v : invalid(); }
function time(v: unknown): number { return typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && !Object.is(v, -0) ? v : invalid(); }
function checked(v: unknown): ExecutionTicket {
  if (!v || typeof v !== "object" || Array.isArray(v)) return invalid();
  if (Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null) return invalid();
  const keys = Reflect.ownKeys(v);
  if (keys.length !== KEYS.length || keys.some(k => typeof k !== "string" || !KEYS.includes(k))) return invalid();
  for (const key of KEYS) { const d = Object.getOwnPropertyDescriptor(v, key); if (!d || !("value" in d) || !d.enumerable) return invalid(); }
  const x = v as Record<string, unknown>;
  if (x.version !== 2 || (x.action !== "stage" && x.action !== "execute") || typeof x.approvedContentDigest !== "string" || !/^[0-9a-f]{64}$/.test(x.approvedContentDigest)) return invalid();
  const payload: ExecutionTicket = { version: 2, action: x.action as ExecutionTicket["action"], issuer: id(x.issuer), audience: id(x.audience), kid: id(x.kid), jti: id(x.jti), dispatchId: id(x.dispatchId),
    runId: id(x.runId), revisionId: id(x.revisionId), userId: id(x.userId), projectId: id(x.projectId), approvedContentDigest: x.approvedContentDigest,
    issuedAt: time(x.issuedAt), notBefore: time(x.notBefore), expiresAt: time(x.expiresAt) };
  if (payload.notBefore < payload.issuedAt || payload.expiresAt <= payload.notBefore || payload.expiresAt - payload.issuedAt > 60_000) return invalid();
  return payload;
}
function p256(key: KeyObject, kind: "private" | "public"): void {
  if (key.type !== kind || key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1") invalid();
}
function decode(part: string): Buffer {
  if (!part || !/^[A-Za-z0-9_-]+$/.test(part)) return invalid();
  const bytes = Buffer.from(part, "base64url");
  if (bytes.toString("base64url") !== part) return invalid();
  return bytes;
}

/** No environment/file loading here. Production key custody is a separate integration gate. */
export function signExecutionTicket(payload: ExecutionTicket, privateKeyPem: string): string {
  const body = Buffer.from(JSON.stringify(checked(payload)), "utf8").toString("base64url");
  const key = createPrivateKey(privateKeyPem); p256(key, "private");
  const signed = `${PREFIX}.${body}`;
  const signature = sign("sha256", Buffer.from(signed, "ascii"), { key, dsaEncoding: "ieee-p1363" });
  return `${signed}.${signature.toString("base64url")}`;
}

/** Public keys come only from trusted local configuration, never token URLs or payload keys. */
export function verifyExecutionTicket(token: string, publicKeys: ReadonlyMap<string, string>, expected: TicketExpectation, nowMs: number): ExecutionTicket {
  try {
    time(nowMs);
    if (typeof token !== "string" || token.length > 8192) return invalid();
    const parts = token.split(".");
    if (parts.length !== 3 || parts[0] !== PREFIX) return invalid();
    const bytes = decode(parts[1]);
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    const payload = checked(JSON.parse(text));
    // Reject duplicate keys, whitespace, BOM, escapes and alternate numeric forms,
    // even when a holder of a signing key signed those noncanonical bytes.
    if (!bytes.equals(Buffer.from(JSON.stringify(payload), "utf8"))) return invalid();
    const pem = publicKeys.get(payload.kid); if (!pem) return invalid();
    const key = createPublicKey(pem); p256(key, "public");
    const signature = decode(parts[2]); if (signature.length !== 64) return invalid();
    if (!verify("sha256", Buffer.from(`${PREFIX}.${parts[1]}`, "ascii"), { key, dsaEncoding: "ieee-p1363" }, signature)) return invalid();
    if (nowMs < payload.issuedAt || nowMs < payload.notBefore || nowMs >= payload.expiresAt) return invalid();
    for (const key of ["action", "issuer", "audience", "dispatchId", "runId", "revisionId", "userId", "projectId", "approvedContentDigest"] as const) {
      if (payload[key] !== expected[key]) return invalid();
    }
    return payload;
  } catch { return invalid(); }
}
