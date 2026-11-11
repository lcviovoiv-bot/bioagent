import type { UploadedFile } from "./client";

/** Sidebar uploads belong to the conversation visible when the upload began. */
export const COMPOSER_ATTACH_FILES = "bioagent:composer-attach-files";
export const COMPOSER_UPLOAD_STATE = "bioagent:composer-upload-state";
export type ComposerUploadStateEvent = CustomEvent<{ conversationId: string; uploadId: string; pending: boolean }>;
export type ComposerAttachmentEvent = CustomEvent<{ conversationId: string; files: UploadedFile[] }>;

export function attachUploadedFilesToConversation(conversationId: string, files: UploadedFile[]) {
  if (!conversationId || !files.length) return;
  window.dispatchEvent(new CustomEvent(COMPOSER_ATTACH_FILES, { detail: { conversationId, files } }));
}

export function setConversationUploadPending(conversationId: string, uploadId: string, pending: boolean) {
  if (conversationId) window.dispatchEvent(new CustomEvent(COMPOSER_UPLOAD_STATE, { detail: { conversationId, uploadId, pending } }));
}
