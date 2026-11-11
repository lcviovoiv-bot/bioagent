/**
 * Active organization selection (WP7-j).
 *
 * Biomni exposes an org switcher (`ORG_SWITCHER`) in the shell. BioAgent already
 * lists a user's organizations and team roles; what it lacked was the notion of
 * a *current* organization that the rest of the app can read.
 *
 * The choice lives in an httpOnly cookie so server routes can read it later
 * without trusting a client header. This module only owns the contract:
 * validation, selection fallback and cookie options. It never touches the DB.
 */

export const ACTIVE_ORGANIZATION_COOKIE = "bioagent_active_organization";

/** 30 days: long enough to survive a working month, short enough to expire. */
export const ACTIVE_ORGANIZATION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

export type OrganizationChoice = {
  id: string;
  name: string;
  role: "org-admin" | "member";
};

const ORGANIZATION_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Cookie values are attacker-controlled; only ids we would accept get through. */
export function normalizeOrganizationId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const id = value.trim();
  return ORGANIZATION_ID.test(id) ? id : null;
}

/**
 * Pick the active organization for rendering: the cookie only counts when the
 * user is actually a member, otherwise the first available org wins. Returns
 * null when the user has none.
 */
export function chooseActiveOrganization(
  options: readonly OrganizationChoice[],
  cookieValue: unknown,
): OrganizationChoice | null {
  if (!options.length) return null;
  const wanted = normalizeOrganizationId(cookieValue);
  if (wanted) {
    const match = options.find((option) => option.id === wanted);
    if (match) return match;
  }
  return options[0];
}

/** httpOnly so a client script can never forge the active organization. */
export function activeOrganizationCookieOptions(env: NodeJS.ProcessEnv = process.env) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: env.NODE_ENV === "production",
    maxAge: ACTIVE_ORGANIZATION_MAX_AGE_SECONDS,
  };
}
