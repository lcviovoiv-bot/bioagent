import type { UploadedFile } from "./client";

/** Sidebar uploads belong to the conversation visible when the upload began. */
export const COMPOSER_ATTACH_FILES = "bioagent:composer-attach-files";
export type ComposerAttachmentEvent = CustomEvent<{ conversationId: string; files: UploadedFile[] }>;

export function attachUploadedFilesToConversation(conversationId: string, files: UploadedFile[]) {
  if (!conversationId || !files.length) return;
  window.dispatchEvent(new CustomEvent(COMPOSER_ATTACH_FILES, { detail: { conversationId, files } }));
}
