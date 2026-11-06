/**
 * Persisted skill enable/disable preferences.
 *
 * The captured Skill Hub toggles are per-user, so the app keeps them in
 * localStorage instead of mutating the generated skill catalog. Keeping the
 * parsing helpers pure lets the server render the default state and lets tests
 * exercise malformed or unavailable storage without a browser.
 */

export const SKILL_DISABLED_STORAGE_KEY = "bioagent.skills.disabled";
export const SKILL_PREFERENCE_EVENT = "bioagent-skill-preference-change";

export type SkillPreferenceStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

/** Keep only non-empty string IDs, de-duplicated and deterministically sorted. */
export function normaliseDisabledSkillIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const ids = value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean);
  return Array.from(new Set(ids)).sort();
}

export function parseDisabledSkillIds(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    return normaliseDisabledSkillIds(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function readDisabledSkillIds(storage?: SkillPreferenceStorage | null): string[] {
  if (!storage) return [];
  try {
    return parseDisabledSkillIds(storage.getItem(SKILL_DISABLED_STORAGE_KEY));
  } catch {
    return [];
  }
}

/** Returns false when the browser refuses the write (private mode, quota, ...). */
export function writeDisabledSkillIds(
  ids: readonly string[],
  storage?: SkillPreferenceStorage | null,
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(SKILL_DISABLED_STORAGE_KEY, JSON.stringify(normaliseDisabledSkillIds(ids)));
    return true;
  } catch {
    return false;
  }
}

export function toggleDisabledSkillId(
  disabledIds: readonly string[],
  id: string,
  enabled: boolean,
): string[] {
  const next = new Set(normaliseDisabledSkillIds(disabledIds));
  if (enabled) next.delete(id);
  else next.add(id);
  return Array.from(next).sort();
}

/** The catalog default still wins: a disabled preference cannot enable a disabled skill. */
export function isSkillEnabled(
  id: string,
  defaultEnabled: boolean,
  disabledIds: readonly string[],
): boolean {
  return defaultEnabled && !disabledIds.includes(id);
}
