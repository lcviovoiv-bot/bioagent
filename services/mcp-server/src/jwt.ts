/**
 * RS256 signing and verification with `node:crypto` only.
 *
 * The upstream adapter signs its own access tokens and publishes a JWKS; MCP
 * clients (Claude Desktop, Cursor, MCP Inspector) verify the token *and* the
 * issuer/audience pair. Reproducing that here means a token minted by this
 * service is indistinguishable, to a client, from one minted by mcp.phylo.bio —
 * except for the issuer and audience values, which are ours.
 *
 * Deliberately dependency-free: `jose`/`jsonwebtoken` would add a transitive
 * tree to a service that only needs sign/verify, and Node 22 already exposes
 * everything required through `KeyObject`.
 */
import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign as signBytes,
  verify as verifyBytes,
  type KeyObject,
} from "node:crypto";

export type Jwk = { kty: string; n: string; e: string; kid: string; alg: string; use: string };

export type SigningMaterial = {
  privateKey: KeyObject;
  publicJwk: Jwk;
  kid: string;
};

export type AccessTokenClaims = {
  iss: string;
  aud: string;
  sub: string;
  exp: number;
  iat: number;
  nbf?: number;
  /** Tenant context the tools must forward. */
  org_id?: string;
  workspace_id?: string;
  client_id?: string;
  scope?: string;
  typ: "access" | "refresh";
  jti: string;
};

export type JwtFailure =
  | "malformed"
  | "unsupported_alg"
  | "unknown_kid"
  | "bad_signature"
  | "expired"
  | "not_yet_valid"
  | "bad_issuer"
  | "bad_audience"
  | "bad_type";

export type JwtResult = { ok: true; claims: AccessTokenClaims } | { ok: false; error: JwtFailure; detail?: string };

/** base64url without padding, per RFC 7515 §2. */
export function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function fromB64url(value: string): Buffer {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) throw new Error("b64url_charset");
  return Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

/**
 * Generate a fresh RSA-2048 key pair. 2048 is the smallest size every MCP
 * client accepts; 4096 roughly triples token size with no security benefit
 * here because the key is rotated per deployment.
 */
export function generateSigningMaterial(kid = "bioagent-mcp-1"): SigningMaterial {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = publicKey.export({ format: "jwk" }) as { kty: string; n?: string; e?: string };
  if (jwk.kty !== "RSA" || !jwk.n || !jwk.e) throw new Error("mcp_signing_key_export_failed");
  return {
    privateKey,
    kid,
    publicJwk: { kty: "RSA", n: jwk.n, e: jwk.e, kid, alg: "RS256", use: "sig" },
  };
}

/** Load a PEM private key (with optional kid override). */
export function signingMaterialFromPem(pem: string, kid = "bioagent-mcp-1"): SigningMaterial {
  const privateKey = createPrivateKey(pem);
  if (privateKey.asymmetricKeyType !== "rsa") throw new Error("mcp_signing_key_must_be_rsa");
  const jwk = createPublicKey(privateKey).export({ format: "jwk" }) as { kty: string; n?: string; e?: string };
  if (jwk.kty !== "RSA" || !jwk.n || !jwk.e) throw new Error("mcp_signing_key_export_failed");
  return { privateKey, kid, publicJwk: { kty: "RSA", n: jwk.n, e: jwk.e, kid, alg: "RS256", use: "sig" } };
}

export function signJwt(claims: AccessTokenClaims, material: SigningMaterial): string {
  const header = { alg: "RS256", typ: "JWT", kid: material.kid };
  const body = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
  const signature = signBytes("RSA-SHA256", Buffer.from(body, "ascii"), material.privateKey);
  return `${body}.${b64url(signature)}`;
}

export function verifyJwt(
  token: string,
  material: SigningMaterial,
  expected: { issuer: string; audience: string; now?: number; type?: "access" | "refresh" },
): JwtResult {
  const parts = token.split(".");
  if (parts.length !== 3) return { ok: false, error: "malformed" };

  let header: { alg?: unknown; kid?: unknown };
  let payload: Record<string, unknown>;
  try {
    header = JSON.parse(fromB64url(parts[0]).toString("utf8")) as { alg?: unknown; kid?: unknown };
    payload = JSON.parse(fromB64url(parts[1]).toString("utf8")) as Record<string, unknown>;
  } catch {
    return { ok: false, error: "malformed" };
  }

  if (header.alg !== "RS256") return { ok: false, error: "unsupported_alg", detail: String(header.alg) };
  if (header.kid !== material.kid) return { ok: false, error: "unknown_kid", detail: String(header.kid) };

  let signature: Buffer;
  try {
    signature = fromB64url(parts[2]);
  } catch {
    return { ok: false, error: "malformed" };
  }
  const publicKey = createPublicKey(material.privateKey);
  if (!verifyBytes("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`, "ascii"), publicKey, signature)) {
    return { ok: false, error: "bad_signature" };
  }

  const now = expected.now ?? Math.floor(Date.now() / 1000);
  const claims = payload as unknown as AccessTokenClaims;
  if (typeof claims.exp !== "number" || claims.exp <= now) return { ok: false, error: "expired" };
  if (typeof claims.nbf === "number" && claims.nbf > now + 60) return { ok: false, error: "not_yet_valid" };
  if (claims.iss !== expected.issuer) return { ok: false, error: "bad_issuer", detail: String(claims.iss) };
  if (claims.aud !== expected.audience) return { ok: false, error: "bad_audience" };
  if (expected.type && claims.typ !== expected.type) return { ok: false, error: "bad_type" };
  if (typeof claims.sub !== "string" || !claims.sub) return { ok: false, error: "malformed" };
  return { ok: true, claims };
}

/**
 * Sign an arbitrary payload. Used for the consent carrier: the authorization
 * request's redirect_uri and code_challenge must be tamper-proof while they sit
 * in an HTML form, and a signed payload does that without server-side state.
 */
export function signPayload(payload: Record<string, unknown>, material: SigningMaterial): string {
  const header = { alg: "RS256", typ: "JWT", kid: material.kid };
  const body = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const signature = signBytes("RSA-SHA256", Buffer.from(body, "ascii"), material.privateKey);
  return `${body}.${b64url(signature)}`;
}

/** Verify signature, `iss`, `aud` and `exp` of a {@link signPayload} token. */
export function verifyPayload(
  token: string,
  material: SigningMaterial,
  expected: { issuer: string; audience: string; now?: number },
): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  let header: { alg?: unknown; kid?: unknown };
  let payload: Record<string, unknown>;
  try {
    header = JSON.parse(fromB64url(parts[0]).toString("utf8")) as { alg?: unknown; kid?: unknown };
    payload = JSON.parse(fromB64url(parts[1]).toString("utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (header.alg !== "RS256" || header.kid !== material.kid) return null;
  let signature: Buffer;
  try {
    signature = fromB64url(parts[2]);
  } catch {
    return null;
  }
  const publicKey = createPublicKey(material.privateKey);
  if (!verifyBytes("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`, "ascii"), publicKey, signature)) return null;

  const now = expected.now ?? Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || payload.exp <= now) return null;
  if (payload.iss !== expected.issuer) return null;
  if (payload.aud !== expected.audience) return null;
  return payload;
}

/** `WWW-Authenticate` value that points a 401 back at the resource metadata (RFC 9728 §5.1). */
export function bearerChallenge(resourceMetadataUrl: string, error?: string): string {
  const parts = [`Bearer resource_metadata="${resourceMetadataUrl}"`];
  if (error) parts.push(`error="${error}"`);
  return parts.join(", ");
}
