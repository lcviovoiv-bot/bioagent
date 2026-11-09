/**
 * Per-message AI disclosure (WP7-h).
 *
 * Biomni marks generated content with `Message.ai_disclosure` and shows a
 * disclaimer; EU AI Act controls are the same flag. BioAgent persists a marker
 * on assistant turns and renders a small badge, so a reader can always tell what
 * a model wrote from what a person wrote.
 *
 * The value is a short slug stored on the row (`""` for legacy/ non-AI rows),
 * which keeps this tenant-agnostic and lets new markers be added without a
 * migration. Old rows read as empty and therefore show nothing.
 */

export const AI_DISCLOSURE_AI_GENERATED = "ai-generated";

/** Rendered label for a marker; unknown markers are shown verbatim. */
export const AI_DISCLOSURE_LABELS: Record<string, { zh: string; en: string }> = {
  [AI_DISCLOSURE_AI_GENERATED]: { zh: "AI 生成", en: "AI-generated" },
};

const MARKER = /^[a-z][a-z0-9-]{0,39}$/;

/** `""` for anything that is not a simple slug; the column is free text. */
export function normalizeAiDisclosure(value: unknown): string {
  if (typeof value !== "string") return "";
  const marker = value.trim().toLowerCase();
  return MARKER.test(marker) ? marker : "";
}

/** Only assistant turns can carry the badge, and only for a real marker. */
export function shouldShowAiDisclosure(role: string, value: unknown): boolean {
  return role === "assistant" && normalizeAiDisclosure(value) !== "";
}

export function aiDisclosureLabel(value: unknown, locale: "zh" | "en"): string {
  const marker = normalizeAiDisclosure(value);
  if (!marker) return "";
  return AI_DISCLOSURE_LABELS[marker]?.[locale] ?? marker;
}
