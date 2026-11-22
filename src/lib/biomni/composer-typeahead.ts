import { BIOAGENT_SKILLS } from "@/lib/biomni/skills-index";
import { skillDescZh, skillDisplayName } from "@/lib/biomni/skills-i18n";
import {
  COMPOSER_RESOURCES,
  type ComposerResource,
  type ComposerResourceSection,
} from "@/lib/biomni/composer-resources";

export type ComposerTriggerKind = "resource" | "skill";
export type ComposerTriggerChar = "@" | "#" | "+" | "*";

export type ComposerTrigger = {
  kind: ComposerTriggerKind;
  trigger: ComposerTriggerChar;
  /** Index of the trigger character in `value`. */
  start: number;
  /** Caret index (exclusive end of the active token). */
  end: number;
  query: string;
};

export type ComposerTypeaheadItem = {
  id: string;
  /** Display label (may be localized). */
  label: string;
  /** Canonical name for chips / attach callbacks (skills). */
  name: string;
  description: string;
  badge?: string;
  kind: ComposerTriggerKind;
};

const RESOURCE_TRIGGERS = new Set<ComposerTriggerChar>(["@", "#"]);
const SKILL_TRIGGERS = new Set<ComposerTriggerChar>(["+", "*"]);

/** Detect a trailing `@`/`#` (resource) or `+`/`*` (skill) token at the caret. */
export function detectComposerTrigger(value: string, caret: number): ComposerTrigger | null {
  if (caret < 0 || caret > value.length) return null;
  const before = value.slice(0, caret);
  const match = before.match(/(?:^|[\s\n])([@#+*])([^\s@#+*]*)$/);
  if (!match) return null;
  const trigger = match[1] as ComposerTriggerChar;
  const query = match[2] ?? "";
  const start = before.length - query.length - 1;
  const kind: ComposerTriggerKind = RESOURCE_TRIGGERS.has(trigger) ? "resource" : "skill";
  if (!RESOURCE_TRIGGERS.has(trigger) && !SKILL_TRIGGERS.has(trigger)) return null;
  return { kind, trigger, start, end: caret, query };
}

function matchesQuery(haystack: string, query: string): boolean {
  if (!query) return true;
  return haystack.toLowerCase().includes(query.toLowerCase());
}

export function filterComposerResources(
  query: string,
  english: boolean,
  limit = 10,
  section: ComposerResourceSection = "all",
): ComposerTypeaheadItem[] {
  const q = query.trim();
  return COMPOSER_RESOURCES.filter((resource) => {
    if (section !== "all" && resource.kind !== section) return false;
    return matchesQuery(`${resource.name} ${resource.id} ${resource.description} ${resource.descriptionZh}`, q);
  })
    .slice(0, limit)
    .map((resource) => toResourceItem(resource, english));
}

export function filterComposerSkills(query: string, english: boolean, limit = 8): ComposerTypeaheadItem[] {
  const q = query.trim().toLowerCase();
  return BIOAGENT_SKILLS.filter((skill) => {
    if (!skill.enabled) return false;
    if (!q) return true;
    return [
      skill.id,
      skill.name,
      skill.description,
      skill.category,
      skillDisplayName(skill.id, skill.name),
      skillDescZh(skill.id, skill.description),
    ].some((value) => value.toLowerCase().includes(q));
  })
    .slice(0, limit)
    .map((skill) => ({
      id: skill.id,
      label: english ? skill.name : skillDisplayName(skill.id, skill.name),
      name: skill.name,
      description: english ? skill.description : skillDescZh(skill.id, skill.description),
      badge: skill.category,
      kind: "skill" as const,
    }));
}

export function filterComposerTypeahead(
  trigger: ComposerTrigger,
  english: boolean,
  limit = 10,
  resourceSection: ComposerResourceSection = "all",
): ComposerTypeaheadItem[] {
  return trigger.kind === "resource"
    ? filterComposerResources(trigger.query, english, limit, resourceSection)
    : filterComposerSkills(trigger.query, english, limit);
}

/** Append a typeahead trigger at the textarea caret (used by the "+" Resources row). */
export function insertComposerTrigger(
  value: string,
  caret: number,
  trigger: ComposerTriggerChar,
): { value: string; caret: number } {
  const safeCaret = Math.max(0, Math.min(caret, value.length));
  const needsSpace = safeCaret > 0 && !/[\s\n]/.test(value[safeCaret - 1]!);
  const token = `${needsSpace ? " " : ""}${trigger}`;
  const next = `${value.slice(0, safeCaret)}${token}${value.slice(safeCaret)}`;
  return { value: next, caret: safeCaret + token.length };
}

/**
 * A selected mention is one unit to the user, so one Backspace removes all of
 * `@UniProt `. Byte-wise deletion turned it into `@UniPro` — a token that no
 * longer resolves to anything, but still looks like a live mention.
 *
 * Returns the range to delete, or null when the caret is not right after a
 * mention that points at a known resource. `labels` are the canonical names the
 * menu can produce; a bare `@word` the user typed by hand is deliberately not
 * treated as atomic, because there is nothing to keep intact.
 */
export function atomicMentionDeletion(
  value: string,
  caret: number,
  labels: ReadonlyArray<string>,
): { from: number; to: number } | null {
  if (caret <= 0 || caret > value.length) return null;
  const before = value.slice(0, caret);
  // Optional single trailing space: `selectItem` appends one so the user can
  // keep typing, and that space belongs to the mention.
  const match = before.match(/([@#])([^\s@#+*]*)(\s?)$/);
  if (!match) return null;
  const label = match[2] ?? "";
  if (!label || !labels.includes(label)) return null;
  const start = caret - label.length - 1 - (match[3] ?? "").length;
  if (start < 0) return null;
  // Same boundary `detectComposerTrigger` uses: a mention starts a word, so
  // `me@UniProt` is an email address, not something the menu inserted.
  const lead = value.slice(0, start);
  if (lead && !/[\s\n]$/.test(lead)) return null;
  return { from: start, to: caret };
}

/** Replace the active trigger token with mention text (resources) or remove it (skills). */
export function applyComposerTypeaheadSelection(
  value: string,
  trigger: ComposerTrigger,
  item: ComposerTypeaheadItem,
): { value: string; caret: number } {
  if (trigger.kind === "resource") {
    // Keep whichever trigger the user actually typed. Hard-coding `@` meant the
    // `#` row in the menu inserted `@`, so the text the user saw never matched
    // the character that ended up in the prompt.
    const mention = `${trigger.trigger}${item.label} `;
    const next = `${value.slice(0, trigger.start)}${mention}${value.slice(trigger.end)}`;
    return { value: next, caret: trigger.start + mention.length };
  }
  const next = `${value.slice(0, trigger.start)}${value.slice(trigger.end)}`.replace(/[ \t]{2,}/g, " ");
  return { value: next, caret: Math.min(trigger.start, next.length) };
}

function toResourceItem(resource: ComposerResource, english: boolean): ComposerTypeaheadItem {
  return {
    id: resource.id,
    label: resource.name,
    name: resource.name,
    description: english ? resource.description : resource.descriptionZh,
    badge: resource.kind,
    kind: "resource",
  };
}
