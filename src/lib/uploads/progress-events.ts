export type UploadProgressPhase = "start" | "progress" | "done" | "error";

export type UploadProgressEvent = {
  name: string;
  phase: UploadProgressPhase;
  percent?: number;
  error?: string;
};

export const UPLOAD_PROGRESS_EVENT = "bioagent:upload-progress";

export function emitUploadProgress(event: UploadProgressEvent) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<UploadProgressEvent>(UPLOAD_PROGRESS_EVENT, { detail: event }));
  }
}
