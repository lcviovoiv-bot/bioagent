import { createHash, createPublicKey, verify } from "node:crypto";
import { performance } from "node:perf_hooks";
import type { KmsSigner } from "./a1-kms-receipt";

const STS = "https://sts.googleapis.com/v1/token";
const KMS = "https://cloudkms.googleapis.com/v1/";
const VERSION = /^projects\/[A-Za-z0-9._-]+\/locations\/[A-Za-z0-9_-]+\/keyRings\/[A-Za-z0-9_-]+\/cryptoKeys\/[A-Za-z0-9_-]+\/cryptoKeyVersions\/[1-9][0-9]*$/;
const AUDIENCE = /^\/\/iam\.googleapis\.com\/projects\/[1-9][0-9]*\/locations\/global\/workloadIdentityPools\/[A-Za-z0-9_-]+\/providers\/[A-Za-z0-9_-]+$/;
const ACCESS_TYPE = "urn:ietf:params:oauth:token-type:access_token";
const LIMIT = 32768;
function fail(code: string): never { throw new Error(`a1_gcp_kms_${code}`); }

export type GoogleRequest = {
  url: string; method: "POST"; headers: Record<string, string>; body: string;
  signal: AbortSignal; redirect: "error"; maxResponseBytes: number;
};
/** Trusted, non-logging transport. No SDK, ADC, metadata or network default. */
export type GoogleTransport = (request: GoogleRequest) => Promise<{ status: number; body: string }>;
export type WifKmsConfig = {
  stsAudience: string; oidcIssuer: string; oidcAudience: string; oidcSubject: string;
  keyVersion: string; publicKeyPem: string; timeoutMs?: number;
};
export type WifKmsDependencies = {
  subjectToken: (signal: AbortSignal) => Promise<string>;
  transport: GoogleTransport;
  now?: () => number;
};

/** Explicit opt-in REST transport: fetch is injected, never selected implicitly. */
export function createGoogleRestTransport(fetcher: typeof fetch): GoogleTransport {
  return async (r) => {
    if (r.url !== STS && !(r.url.startsWith(KMS) && r.url.endsWith(":asymmetricSign")
      && VERSION.test(r.url.slice(KMS.length, -":asymmetricSign".length)))) fail("endpoint_invalid");
    const response = await fetcher(r.url, { method: "POST", headers: r.headers, body: r.body,
      signal: r.signal, redirect: "error", credentials: "omit", cache: "no-store" });
    if (response.redirected || response.status < 200 || response.status >= 300) {
      // Do not include upstream errors (which can echo tokens) or read their bodies.
      if (response.body) void response.body.cancel().catch(() => {});
      return { status: response.redirected ? 302 : response.status, body: "" };
    }
    const reader = response.body?.getReader();
    if (!reader) fail("response_invalid");
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > Math.min(LIMIT, r.maxResponseBytes)) fail("response_invalid");
        chunks.push(Buffer.from(value));
      }
      return { status: response.status, body: Buffer.concat(chunks).toString("utf8") };
    } finally {
      void reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  };
}

/** CRC32C (Castagnoli), used by the Google KMS REST integrity contract. */
export function crc32c(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0x82f63b78 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function objectJson(text: string): Record<string, unknown> {
  if (typeof text !== "string" || Buffer.byteLength(text) > LIMIT) fail("response_invalid");
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("response_invalid");
  return value as Record<string, unknown>;
}

/** Preflight only. Google STS, not decoded JWT claims, authenticates the issuer. */
function checkSubjectToken(token: string, c: Readonly<WifKmsConfig>, now: number): void {
  if (typeof token !== "string" || token.length > 16384) fail("identity_invalid");
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some(p => !/^[A-Za-z0-9_-]+$/.test(p)
    || Buffer.from(p, "base64url").toString("base64url") !== p)) fail("identity_invalid");
  const header = objectJson(Buffer.from(parts[0], "base64url").toString("utf8"));
  const claims = objectJson(Buffer.from(parts[1], "base64url").toString("utf8"));
  if (!["RS256", "ES256"].includes(String(header.alg)) || header.crit !== undefined) fail("identity_invalid");
  if (claims.iss !== c.oidcIssuer || claims.aud !== c.oidcAudience || claims.sub !== c.oidcSubject) fail("identity_invalid");
  const seconds = Math.floor(now / 1000);
  if (!Number.isSafeInteger(claims.iat) || !Number.isSafeInteger(claims.exp)
    || Number(claims.iat) > seconds || Number(claims.exp) <= seconds
    || Number(claims.exp) <= Number(claims.iat) || Number(claims.exp) - Number(claims.iat) > 600
    || (claims.nbf !== undefined && (!Number.isSafeInteger(claims.nbf) || Number(claims.nbf) > seconds))) fail("identity_invalid");
}

/**
 * Offline-testable WIF -> STS -> KMS transport adapter. No service activation.
 * The trusted caller pins a KMS version's public key and supplies a short-lived
 * OIDC token via its protected source. Never log request bodies/Authorization.
 */
export function createWifKmsSigner(config: WifKmsConfig, deps: WifKmsDependencies): KmsSigner {
  const c = Object.freeze({ ...config });
  const { subjectToken, transport, now = Date.now } = deps;
  const timeoutMs = c.timeoutMs ?? 3000;
  let publicKey: ReturnType<typeof createPublicKey>;
  try {
    const issuer = new URL(c.oidcIssuer);
    if (issuer.protocol !== "https:" || issuer.username || issuer.password || issuer.search || issuer.hash
      || c.oidcIssuer.length > 2048 || !c.oidcAudience || c.oidcAudience.length > 2048
      || !c.oidcSubject || c.oidcSubject.length > 512 || !AUDIENCE.test(c.stsAudience)
      || c.stsAudience.length > 2048 || !VERSION.test(c.keyVersion) || c.keyVersion.length > 512
      || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 10000) fail("config_invalid");
    publicKey = createPublicKey(c.publicKeyPem);
    if (publicKey.asymmetricKeyType !== "ec" || publicKey.asymmetricKeyDetails?.namedCurve !== "prime256v1") fail("config_invalid");
  } catch { return fail("config_invalid"); }
  return async (data) => {
    if (!Buffer.isBuffer(data) || data.length === 0 || data.length > 8192) fail("input_invalid");
    const input = Buffer.from(data); // Freeze before any await.
    const controller = new AbortController();
    const deadline = performance.now() + timeoutMs;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const currentTime = () => {
      const time = now();
      if (!Number.isFinite(time) || time < 0) fail("clock_invalid");
      if (controller.signal.aborted || performance.now() >= deadline) fail("timeout");
      return time;
    };
    const post = async (url: string, headers: Record<string, string>, body: string) => {
      currentTime();
      const response = await transport({ url, method: "POST", headers, body,
        signal: controller.signal, redirect: "error", maxResponseBytes: LIMIT });
      currentTime();
      if (response.status < 200 || response.status >= 300 || !Number.isInteger(response.status)) fail("http_failed");
      return objectJson(response.body);
    };
    try {
      const timedOut = new Promise<never>((_, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(new Error("deadline")); }, timeoutMs);
      });
      const operation = async () => {
        currentTime();
        const token = await subjectToken(controller.signal);
        checkSubjectToken(token, c, currentTime());
        const sts = await post(STS, { "Content-Type": "application/x-www-form-urlencoded" },
          new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
            audience: c.stsAudience, scope: "https://www.googleapis.com/auth/cloudkms",
            requested_token_type: ACCESS_TYPE, subject_token_type: "urn:ietf:params:oauth:token-type:jwt",
            subject_token: token }).toString());
        if (sts.token_type !== "Bearer" || sts.issued_token_type !== ACCESS_TYPE
          || !Number.isSafeInteger(sts.expires_in) || Number(sts.expires_in) < 1 || Number(sts.expires_in) > 3600
          || typeof sts.access_token !== "string" || sts.access_token.length > 8192
          || !/^[A-Za-z0-9._~+/-]+=*$/.test(sts.access_token)) fail("sts_invalid");
        const digest = createHash("sha256").update(input).digest();
        const response = await post(`${KMS}${c.keyVersion}:asymmetricSign`,
          { "Content-Type": "application/json", Authorization: `Bearer ${sts.access_token}` },
          JSON.stringify({ digest: { sha256: digest.toString("base64") }, digestCrc32c: String(crc32c(digest)) }));
        if (response.name !== c.keyVersion || response.verifiedDigestCrc32c !== true
          || typeof response.signature !== "string" || response.signature.length > 684) fail("kms_invalid");
        const signature = Buffer.from(response.signature, "base64");
        if (signature.length === 0 || signature.length > 512 || signature.toString("base64") !== response.signature
          || typeof response.signatureCrc32c !== "string" || !/^(0|[1-9][0-9]{0,9})$/.test(response.signatureCrc32c)
          || Number(response.signatureCrc32c) !== crc32c(signature)) fail("kms_invalid");
        if (!verify("sha256", input, { key: publicKey, dsaEncoding: "der" }, signature)) fail("signature_invalid");
        currentTime();
        return signature;
      };
      return await Promise.race([operation(), timedOut]);
    } catch {
      // Suppress token-source, transport, JSON and crypto errors, including causes.
      controller.abort();
      throw new Error("a1_gcp_kms_signing_failed");
    } finally { if (timer !== undefined) clearTimeout(timer); }
  };
}
