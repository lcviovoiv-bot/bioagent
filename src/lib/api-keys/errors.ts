/**
 * Public API v1 error envelope (WP7-b).
 *
 * The captured OpenAPI document (`docs/biomni-rebuild/biomni-full-audit-20261107/openapi.json`)
 * describes only success responses, so the error contract comes from the capture's
 * `pages/api/errors.md`: every error carries the same machine-readable envelope.
 *
 *   {
 *     "type": "error",
 *     "error": { "type": "invalid_request_error", "code": "not_found", "message": "..." }
 *   }
 *
 * `code` is stable and machine-readable; `message` is not part of the contract, so
 * it defaults to the code and callers may pass a short human sentence. `param` is
 * only present for validation errors that name a field.
 *
 * Pure module: no Next.js, Prisma or filesystem imports, so the contract test can
 * assert the envelope without booting the app.
 */

export const PUBLIC_ERROR_TYPES = [
  "invalid_request_error",
  "authentication_error",
  "permission_error",
  "rate_limit_error",
  "api_error",
] as const;

export type PublicErrorType = (typeof PUBLIC_ERROR_TYPES)[number];

/** Status -> `error.type`, exactly as documented in `pages/api/errors.md`. */
export const ERROR_TYPE_BY_STATUS: Readonly<Record<number, PublicErrorType>> = {
  400: "invalid_request_error",
  401: "authentication_error",
  403: "permission_error",
  404: "invalid_request_error",
  409: "invalid_request_error",
  413: "invalid_request_error",
  422: "invalid_request_error",
  429: "rate_limit_error",
  500: "api_error",
  502: "api_error",
  503: "api_error",
};

export function publicErrorTypeForStatus(status: number): PublicErrorType {
  return ERROR_TYPE_BY_STATUS[status] ?? (status >= 500 ? "api_error" : "invalid_request_error");
}

export type PublicErrorBody = {
  type: "error";
  error: {
    type: PublicErrorType;
    code: string;
    message: string;
    param?: string;
  };
};

const STABLE_CODE = /^[a-z][a-z0-9_]{2,63}$/;

export function isStableErrorCode(code: unknown): code is string {
  return typeof code === "string" && STABLE_CODE.test(code);
}

/**
 * Build the documented error body. Unknown/malformed codes are rejected at the
 * boundary so a route cannot leak an unstable (or attacker-shaped) code.
 */
export function publicErrorBody(
  code: string,
  status: number,
  options: { message?: string; param?: string } = {},
): PublicErrorBody {
  if (!isStableErrorCode(code)) throw new Error(`unstable_public_error_code: ${String(code)}`);
  const error: PublicErrorBody["error"] = {
    type: publicErrorTypeForStatus(status),
    code,
    message: options.message && options.message.trim() ? options.message.trim() : code,
  };
  if (options.param && options.param.trim()) error.param = options.param.trim();
  return { type: "error", error };
}
