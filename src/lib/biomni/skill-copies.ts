/**
 * Persisted user-owned skill copies (Biomni "Copy this skill" / fork).
 *
 * Upstream Biomni forks via POST /v2/know-how/skills/{source}/fork and
 * returns a private user-owned skill named "{name}-copy" with
 * can_edit=true and can_fork=false. This deployment has no know-how
 * backend, so copies live in localStorage the same way enable/disable
 * preferences do. Helpers stay pure so tests can exercise storage
 * without a browser.
 */

export const SKILL_COPIES_STORAGE_KEY = "bioagent.skills.copies";
export const SKILL_COPIES_EVENT = "bioagent-skill-copies-change";

export type SkillCopyStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

export type SkillCopySource = {
  id: string;
  name: string;
  category: string;
  description: string;
  updated?: string;
  enabled?: boolean;
  beta?: boolean;
  detailId?: string;
};

export type SkillCopy = SkillCopySource & {
  id: string;
  name: string;
  category: string;
  description: string;
  updated: string;
  enabled: boolean;
  markdown: string;
  owner_type: "user";
  visibility: "private";
  forked_from_skill_id: string;
  can_edit: true;
  can_fork: false;
  createdAt: string;
};

function randomSkillId(): string {
  const bytes = new Uint8Array(16);
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
  return `skill_${hex}`;
}

function isSkillCopy(value: unknown): value is SkillCopy {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.id === "string" &&
    item.id.startsWith("skill_") &&
    typeof item.name === "string" &&
    typeof item.category === "string" &&
    typeof item.description === "string" &&
    typeof item.markdown === "string" &&
    typeof item.forked_from_skill_id === "string" &&
    item.owner_type === "user"
  );
}

export function parseSkillCopies(raw: string | null | undefined): SkillCopy[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const copies: SkillCopy[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (!isSkillCopy(item) || seen.has(item.id)) continue;
      seen.add(item.id);
      copies.push({
        id: item.id,
        name: item.name,
        category: item.category,
        description: item.description,
        updated: typeof item.updated === "string" ? item.updated : "Last updated",
        enabled: item.enabled !== false,
        beta: item.beta === true,
        detailId: typeof item.detailId === "string" ? item.detailId : undefined,
        markdown: item.markdown,
        owner_type: "user",
        visibility: "private",
        forked_from_skill_id: item.forked_from_skill_id,
        can_edit: true,
        can_fork: false,
        createdAt: typeof item.createdAt === "string" ? item.createdAt : new Date(0).toISOString(),
      });
    }
    return copies;
  } catch {
    return [];
  }
}

export function readSkillCopies(storage?: SkillCopyStorage | null): SkillCopy[] {
  if (!storage) return [];
  try {
    return parseSkillCopies(storage.getItem(SKILL_COPIES_STORAGE_KEY));
  } catch {
    return [];
  }
}

export function writeSkillCopies(
  copies: readonly SkillCopy[],
  storage?: SkillCopyStorage | null,
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(SKILL_COPIES_STORAGE_KEY, JSON.stringify(copies));
    return true;
  } catch {
    return false;
  }
}

export function nextCopyName(sourceName: string, existingNames: readonly string[]): string {
  const base = sourceName.endsWith("-copy") || /-copy-\d+$/.test(sourceName)
    ? sourceName
    : `${sourceName}-copy`;
  const taken = new Set(existingNames);
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

export function forkSkill(
  source: SkillCopySource,
  markdown: string,
  storage?: SkillCopyStorage | null,
  now: Date = new Date(),
): SkillCopy | null {
  if (!source.id.trim() || !source.name.trim()) return null;
  const existing = readSkillCopies(storage);
  const copy: SkillCopy = {
    id: randomSkillId(),
    name: nextCopyName(source.name, existing.map((item) => item.name)),
    category: source.category,
    description: source.description,
    updated: `Last updated ${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日`,
    enabled: source.enabled !== false,
    beta: source.beta,
    detailId: source.detailId,
    markdown,
    owner_type: "user",
    visibility: "private",
    forked_from_skill_id: source.id,
    can_edit: true,
    can_fork: false,
    createdAt: now.toISOString(),
  };
  if (!writeSkillCopies([copy, ...existing], storage)) return null;
  return copy;
}

export function getSkillCopy(id: string, storage?: SkillCopyStorage | null): SkillCopy | undefined {
  return readSkillCopies(storage).find((item) => item.id === id);
}

export function skillCopyToMeta(copy: SkillCopy) {
  return {
    id: copy.id,
    name: copy.name,
    category: copy.category,
    description: copy.description,
    updated: copy.updated,
    enabled: copy.enabled,
    beta: copy.beta,
    detailId: copy.detailId,
  };
}
