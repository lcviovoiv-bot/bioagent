/**
 * The shared blackboard: what a member learned, expressed as notes that outlive
 * the member.
 *
 * The reason this exists at all is upstream's rare-disease case: eleven genes
 * joined across organ systems. A free-text summary of ten members cannot answer
 * "which gene did more than one branch touch", because joins need a *name*.
 * `prompt.ts` already asks every member for `entities[].key` in canonical form;
 * this module is the other half of that contract — it turns those keys into rows
 * that can be grouped across nodes and rounds.
 *
 * Two rules are load-bearing:
 *
 * - **The key is normalised before it is stored or compared** (trim, collapse
 *   inner whitespace, case-fold). `COL1A1` and `col1a1` are one gene; treating
 *   them as two would silently split the only evidence the report has for a
 *   cross-branch link. The display spelling is the first one seen, so the report
 *   does not look like it shouted the answer.
 * - **Cross-branch means two distinct *nodes*, not two instances of one node.**
 *   A nine-way fan-out of `screen` mentioning EGFR nine times is one branch with
 *   nine witnesses. Counting instances would manufacture exactly the cross-organ
 *   result the blackboard is supposed to *find*, so `crossBranch` is
 *   `nodes.length >= 2` and nothing else.
 *
 * The `SwarmNote` table (frozen in the baseline) has no `type` column. Entity
 * notes therefore carry `{"type","claim"}` as their text: the type is needed for
 * `[GENE]` in the digest, and inventing a second table for one field would mean
 * a schema change S4 is not allowed to make. `readEntityNote` tolerates plain
 * text so hand-written or older rows still render.
 */
import type { MemberEntity, MemberFinding } from "./prompt";

export type NoteKind = "finding" | "entity" | "claim" | "caveat";

/** One note a member wants written. `key` is empty for everything but entities. */
export interface NoteDraft {
  kind: NoteKind;
  key: string;
  text: string;
}

/** The part of a parsed member answer the blackboard consumes. */
export interface MemberNoteSource {
  entities: MemberEntity[];
  findings: MemberFinding[];
  /** Optional self-reported limitation; stored as a `caveat` note when present. */
  caveat?: string;
}

/** Canonical key: trim, collapse inner whitespace, case-fold. */
export function canonicalEntityKey(raw: string): string {
  return (raw ?? "").trim().replace(/\s+/g, " ").toUpperCase();
}

/**
 * Entity note payload. JSON because the schema has no type column (see header).
 * `display` keeps the member's original spelling: the stored `key` is canonical,
 * and "the first spelling seen" is only recoverable if it is written down.
 */
export function encodeEntityNote(type: string, claim: string, displayKey?: string): string {
  const display = (displayKey ?? "").trim().replace(/\s+/g, " ");
  return JSON.stringify({
    type: (type || "other").trim() || "other",
    claim: (claim ?? "").trim(),
    ...(display ? { display } : {}),
  });
}

/** Read an entity note back. Non-JSON text is treated as a claim with no type. */
export function readEntityNote(text: string): { type: string; claim: string; display: string } {
  try {
    const parsed = JSON.parse(text) as { type?: unknown; claim?: unknown; display?: unknown };
    if (parsed && typeof parsed === "object") {
      const type = typeof parsed.type === "string" && parsed.type.trim() ? parsed.type.trim() : "other";
      const claim = typeof parsed.claim === "string" ? parsed.claim.trim() : "";
      const display = typeof parsed.display === "string" ? parsed.display.trim() : "";
      return { type, claim, display };
    }
  } catch {
    // fall through: plain text
  }
  return { type: "other", claim: (text ?? "").trim(), display: "" };
}

function findingText(finding: MemberFinding): string {
  const evidence = (finding.evidence ?? "").trim();
  return evidence ? `${finding.claim}（依据：${evidence}）` : finding.claim;
}

/**
 * Turn one member's structured answer into notes.
 *
 * Entities are de-duplicated on the canonical key inside the member: a member
 * that lists `COL1A1` and `col1a1` said one thing, and two rows would later look
 * like two independent witnesses on the same node.
 */
export function notesFromMember(member: { id: string; round: number }, parsed: MemberNoteSource): NoteDraft[] {
  void member; // the caller owns round/member attribution; drafts are pure content
  const notes: NoteDraft[] = [];
  const seenEntities = new Set<string>();

  for (const entity of parsed.entities ?? []) {
    const key = canonicalEntityKey(entity.key);
    if (!key || seenEntities.has(key)) continue;
    seenEntities.add(key);
    notes.push({ kind: "entity", key, text: encodeEntityNote(entity.type, entity.claim, entity.key) });
  }

  for (const finding of parsed.findings ?? []) {
    const claim = (finding.claim ?? "").trim();
    if (!claim) continue;
    notes.push({ kind: "finding", key: "", text: findingText({ claim, evidence: finding.evidence })});
  }

  const caveat = (parsed.caveat ?? "").trim();
  if (caveat) notes.push({ kind: "caveat", key: "", text: caveat });

  return notes;
}

/** A stored note plus the node it came from; the node is what makes a branch. */
export interface BlackboardEntry {
  memberId: string | null;
  /** Plan node name; empty when the member is unknown (never guessed). */
  nodeName: string;
  round: number;
  kind: string;
  key: string;
  text: string;
}

export interface EntityLink {
  /** Canonical key; stable across spellings. */
  key: string;
  /** First spelling seen, for display. */
  displayKey: string;
  /** Distinct node names, in first-seen order. */
  nodes: string[];
  memberIds: string[];
  /** Entity claims, in first-seen order. */
  claims: string[];
  /** Entity types seen for this key, in first-seen order (a key can be re-typed). */
  types: string[];
  /** True only when at least two distinct nodes mention this key. */
  crossBranch: boolean;
}

function pushUnique<T>(list: T[], value: T): void {
  if (!list.includes(value)) list.push(value);
}

/**
 * Group entity notes by canonical key. Output order is deterministic: more
 * branches first, then key ascending — so a report built twice from the same
 * rows is byte-identical, and the widest connection is what a reader sees first.
 */
export function linkEntities(entries: BlackboardEntry[]): EntityLink[] {
  const byKey = new Map<string, EntityLink>();

  for (const entry of entries) {
    if (entry.kind !== "entity") continue;
    const key = canonicalEntityKey(entry.key);
    if (!key) continue;
    const decoded = readEntityNote(entry.text);
    let link = byKey.get(key);
    if (!link) {
      link = {
        key,
        // First spelling seen wins, including when the stored key is canonical and
        // the original spelling only survives in the note payload.
        displayKey: decoded.display || (entry.key ?? "").trim().replace(/\s+/g, " "),
        nodes: [],
        memberIds: [],
        claims: [],
        types: [],
        crossBranch: false,
      };
      byKey.set(key, link);
    }
    if (entry.nodeName) pushUnique(link.nodes, entry.nodeName);
    if (entry.memberId) pushUnique(link.memberIds, entry.memberId);
    if (decoded.claim) pushUnique(link.claims, decoded.claim);
    if (decoded.type) pushUnique(link.types, decoded.type);
  }

  const links = [...byKey.values()];
  for (const link of links) link.crossBranch = link.nodes.length >= 2;
  links.sort((a, b) => {
    if (a.nodes.length !== b.nodes.length) return b.nodes.length - a.nodes.length;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  });
  return links;
}

/** Lines a prompt can afford; more than this and `MAX_UPSTREAM_CHARS` clips mid-line. */
export const DEFAULT_DIGEST_LIMIT = 12;
/** Kept under `MAX_UPSTREAM_CHARS` (600) so the digest is not cut in half. */
export const MAX_DIGEST_CHARS = 560;
const MAX_CLAIMS_PER_LINE = 3;
const MAX_CLAIM_CHARS = 120;

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/**
 * The blackboard as a few lines of prompt text.
 *
 * The caller's own notes are excluded: a member must not be handed its own
 * conclusion back as if it were independent evidence. Links are already sorted
 * by branch coverage, so the limit keeps the *widest* connections rather than
 * whichever happened to be written first.
 */
export function digestForPrompt(
  entries: BlackboardEntry[],
  excludeMemberId: string | null,
  limit: number = DEFAULT_DIGEST_LIMIT,
): string {
  const visible = excludeMemberId ? entries.filter((entry) => entry.memberId !== excludeMemberId) : entries;
  const links = linkEntities(visible);
  const lines: string[] = [];
  let used = 0;

  for (const link of links) {
    if (lines.length >= Math.max(0, limit)) break;
    const names = link.claims.slice(0, MAX_CLAIMS_PER_LINE).map((claim) => clip(claim, MAX_CLAIM_CHARS));
    const suffix = link.claims.length > MAX_CLAIMS_PER_LINE ? "；…" : "";
    const type = (link.types[0] ?? "other").toUpperCase();
    const line = `[${type}] ${link.displayKey} — 在 ${link.nodes.length} 个分支被提到：${names.join("；")}${suffix}`;
    if (used + line.length + 1 > MAX_DIGEST_CHARS) break;
    lines.push(line);
    used += line.length + 1;
  }

  return lines.join("\n");
}
