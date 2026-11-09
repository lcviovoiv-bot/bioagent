/**
 * A5-a / Q1: validate the attachment IDs a chat send carries.
 *
 * The composer uploads a file first (POST /api/files) and then sends its
 * project-file id with the message so the kernel stages exactly what the user
 * attached, instead of re-guessing from filenames or the newest uploads. The
 * server must not trust the browser: only a bounded list of opaque cuid-shaped
 * IDs is accepted, and ownership is still enforced by the projectId filter in
 * stageKernelProjectFiles.
 */

export const MAX_ATTACHMENTS_PER_TURN = 20;
export const ATTACHMENT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * `undefined` means "carry none" (legacy clients). Returns `null` for a
 * malformed list so the route can answer 400 instead of ignoring a bad body.
 */
export function parseAttachmentIds(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return null;
  if (value.length > MAX_ATTACHMENTS_PER_TURN) return null;
  const ids: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return null;
    const id = item.trim();
    if (!ATTACHMENT_ID_PATTERN.test(id)) return null;
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}
