/**
 * Public API file views (WP7-b).
 *
 * BioAgent has no separate "uploaded file" table for project inputs: project data
 * lives in `Dataset` (project-scoped) and its `DatasetObject` rows (each with
 * name/uri/kind/sizeBytes). That is the closest real object for the contract's
 * `File`, so the public API projects DatasetObjects:
 *
 * - `id`        = DatasetObject.id
 * - `filename`  = DatasetObject.name
 * - `size_bytes`= sizeBytes (BigInt -> number)
 * - `purpose`   = "input" (registered project data; outputs are result files)
 * - `project_id`= owning Dataset.projectId
 * - `task_id`   = null (an input is not tied to one task)
 *
 * `POST /files` upload intents and `/files/{id}/content` downloads are not
 * exposed yet: those need real object-storage URLs, which this deployment does
 * not mint, so the endpoints are absent rather than fake.
 */

export type PublicFile = {
  id: string;
  type: "file";
  created_at: string;
  filename: string;
  size_bytes: number;
  purpose: "input" | "output";
  mime_type: string | null;
  task_id: string | null;
  project_id: string | null;
  platform: "api" | "mcp" | "web" | "desktop" | "mobile";
};

export type PublicFileList = {
  type: "list";
  data: PublicFile[];
  has_more: boolean;
  first_id: string | null;
  last_id: string | null;
};

/** BigInt columns cannot be JSON-serialized; clamp to a safe number. */
export function safeSize(size: bigint | number | null | undefined): number {
  const value = typeof size === "bigint" ? Number(size) : typeof size === "number" ? size : 0;
  return Number.isFinite(value) && value >= 0 ? Math.min(Math.trunc(value), Number.MAX_SAFE_INTEGER) : 0;
}

export function fileView(object: {
  id: string;
  name: string;
  sizeBytes: bigint | number;
  createdAt: Date;
  dataset: { projectId: string | null };
}): PublicFile {
  return {
    id: object.id,
    type: "file",
    created_at: object.createdAt.toISOString(),
    filename: object.name,
    size_bytes: safeSize(object.sizeBytes),
    purpose: "input",
    mime_type: null,
    task_id: null,
    project_id: object.dataset.projectId,
    platform: "api",
  };
}

/**
 * A public-API upload lands in `ProjectFile` (that is what the agent consumes),
 * so the same `File` shape is projected from it. Unlike a registered
 * DatasetObject it carries a real MIME type and never a task binding.
 */
export function projectFileView(file: {
  id: string;
  name: string;
  mime: string;
  size: bigint | number;
  createdAt: Date;
  project: { id: string };
}): PublicFile {
  return {
    id: file.id,
    type: "file",
    created_at: file.createdAt.toISOString(),
    filename: file.name,
    size_bytes: safeSize(file.size),
    purpose: "input",
    mime_type: file.mime || null,
    task_id: null,
    project_id: file.project.id,
    platform: "api",
  };
}

const FILE_PLATFORM = new Set(["api", "mcp", "web", "desktop", "mobile"]);

/** File row from BiomniFile. `id` stays the legacy public id. */
export function biomniFileView(file: {
  publicId: string;
  filename: string;
  mimeType: string | null;
  sizeBytes: bigint | number;
  purpose: string;
  createdAt: Date;
  projectId: string;
  taskId: string | null;
  platform: string;
}): PublicFile {
  const platform = FILE_PLATFORM.has(file.platform) ? (file.platform as PublicFile["platform"]) : "web";
  return {
    id: file.publicId,
    type: "file",
    created_at: file.createdAt.toISOString(),
    filename: file.filename,
    size_bytes: safeSize(file.sizeBytes),
    purpose: file.purpose === "output" ? "output" : "input",
    mime_type: file.mimeType,
    task_id: file.taskId,
    project_id: file.projectId,
    platform,
  };
}

export function fileList(rows: PublicFile[], hasMore: boolean): PublicFileList {
  return {
    type: "list",
    data: rows,
    has_more: hasMore,
    first_id: rows[0]?.id ?? null,
    last_id: rows[rows.length - 1]?.id ?? null,
  };
}

export const MAX_PUBLIC_FILES_LIMIT = 100;
export const DEFAULT_PUBLIC_FILES_LIMIT = 20;

export function parseFilesLimit(raw: string | null): number | null {
  if (raw === null) return DEFAULT_PUBLIC_FILES_LIMIT;
  if (!/^\d{1,3}$/.test(raw)) return null;
  const value = Number(raw);
  return value >= 1 && value <= MAX_PUBLIC_FILES_LIMIT ? value : null;
}
