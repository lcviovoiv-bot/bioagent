/**
 * Custom model profiles (WP7-a).
 *
 * Biomni lets a workspace pin its own provider/model (`ENABLE_CUSTOM_MODEL_PROFILES`,
 * `SHOW_MODEL_SELECTOR`). BioAgent already carries the provider capability matrix
 * in `model-route.ts`; this module turns a stored profile into a validated route.
 *
 * Design rules:
 * - a profile may only name one of the eight upstream sources;
 * - `Custom` requires an https (or loopback-http) base URL without credentials,
 *   because the URL is stored and must never carry a secret;
 * - `maxTokens` only passes when the provider actually accepts it (the capability
 *   matrix decides — no optimistic flags);
 * - resolution is deterministic: requested id, then the default, then the first
 *   profile; no profile means "use the deployment default".
 *
 * Pure helpers only; DB access lives in the route.
 */

import {
  BIOMNI_PROVIDER_CAPABILITIES,
  BIOMNI_SOURCES,
  checkCapabilities,
  type BiomniSource,
  type CapabilityCheck,
} from "./model-route";

export const MAX_PROFILES_PER_USER = 10;
export const MAX_NAME_CHARS = 60;
export const MAX_MODEL_CHARS = 120;
export const MAX_TOKENS_CEILING = 200_000;
export const MIN_TEMPERATURE = 0;
export const MAX_TEMPERATURE = 2;

export type ModelProfileValues = {
  name: string;
  source: BiomniSource;
  model: string;
  baseUrl: string;
  temperature: number | null;
  maxTokens: number;
};

export type ModelProfileError =
  | "invalid_name"
  | "invalid_source"
  | "invalid_model"
  | "invalid_base_url"
  | "invalid_temperature"
  | "invalid_max_tokens"
  | "custom_requires_base_url"
  | "capability_unsupported";

export type ModelProfileValidation = { ok: true; value: ModelProfileValues } | { ok: false; error: ModelProfileError };

const CONTROL = /[\u0000-\u001f\u007f]/;
const HOSTNAME_LOOPBACK = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

function validBaseUrl(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === "") return "";
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!value || value.length > 500 || CONTROL.test(value)) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  if (url.protocol === "http:" && !HOSTNAME_LOOPBACK.has(url.hostname)) return null;
  return url.toString();
}

export function validateModelProfile(input: unknown): ModelProfileValidation {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "invalid_name" };
  const body = input as Record<string, unknown>;

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > MAX_NAME_CHARS || CONTROL.test(name)) return { ok: false, error: "invalid_name" };

  const source = typeof body.source === "string" ? body.source.trim() : "";
  if (!(BIOMNI_SOURCES as readonly string[]).includes(source)) return { ok: false, error: "invalid_source" };
  const typedSource = source as BiomniSource;

  const model = typeof body.model === "string" ? body.model.trim() : "";
  if (!model || model.length > MAX_MODEL_CHARS || CONTROL.test(model)) return { ok: false, error: "invalid_model" };

  const baseUrl = validBaseUrl(body.baseUrl);
  if (baseUrl === null) return { ok: false, error: "invalid_base_url" };
  if (typedSource === "Custom" && !baseUrl) return { ok: false, error: "custom_requires_base_url" };

  let temperature: number | null = null;
  if (body.temperature !== undefined && body.temperature !== null) {
    const value = typeof body.temperature === "number" ? body.temperature : Number.NaN;
    if (!Number.isFinite(value) || value < MIN_TEMPERATURE || value > MAX_TEMPERATURE) {
      return { ok: false, error: "invalid_temperature" };
    }
    temperature = value;
  }

  const rawMaxTokens = body.maxTokens === undefined ? 0 : body.maxTokens;
  const maxTokens = typeof rawMaxTokens === "number" && Number.isSafeInteger(rawMaxTokens) ? rawMaxTokens : null;
  if (maxTokens === null || maxTokens < 0 || maxTokens > MAX_TOKENS_CEILING) {
    return { ok: false, error: "invalid_max_tokens" };
  }
  if (maxTokens > 0 && !BIOMNI_PROVIDER_CAPABILITIES[typedSource].supportsMaxTokens) {
    return { ok: false, error: "capability_unsupported" };
  }

  return { ok: true, value: { name, source: typedSource, model, baseUrl, temperature, maxTokens } };
}

export type ProfileLike = { id: string; isDefault: boolean };

/**
 * Pick the profile a turn should use. Requested id only wins when it is one of
 * the caller's profiles; otherwise the default, then the first one.
 */
export function resolveModelProfile<T extends ProfileLike>(profiles: readonly T[], requestedId?: string | null): T | null {
  if (!profiles.length) return null;
  if (requestedId) {
    const requested = profiles.find((profile) => profile.id === requestedId);
    if (requested) return requested;
  }
  return profiles.find((profile) => profile.isDefault) ?? profiles[0];
}

/** What the stored profile will actually ask of its provider. */
export function profileCapabilityCheck(profile: Pick<ModelProfileValues, "source" | "maxTokens">): CapabilityCheck {
  return checkCapabilities(profile.source, { maxTokens: profile.maxTokens > 0 });
}
