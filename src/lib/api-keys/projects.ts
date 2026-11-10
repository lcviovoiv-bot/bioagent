/**
 * Public API project views and input validation (WP7-b).
 *
 * Projects are the top-level container in this product (conversations, datasets
 * and plans hang off them). The captured contract calls them `Project` with
 * `title`/`description`; the database column is `name`, plus the additively added
 * `description`. `updated_at` is reported as null because Project has no
 * updatedAt column - the contract allows null and inventing one would be a lie.
 */

export type PublicProject = {
  id: string;
  type: "project";
  title: string;
  description: string | null;
  created_at: string;
  updated_at: string | null;
};

export type PublicProjectList = {
  type: "list";
  data: PublicProject[];
  has_more: boolean;
  first_id: string | null;
  last_id: string | null;
};

export const MAX_PROJECT_TITLE_CHARS = 128;
export const MAX_PROJECT_DESCRIPTION_CHARS = 1024;
export const MAX_PUBLIC_PROJECTS_LIMIT = 100;
export const DEFAULT_PUBLIC_PROJECTS_LIMIT = 20;

const CONTROL = /[\u0000-\u001f\u007f]/;

export function projectView(project: {
  id: string;
  name: string;
  description?: string | null;
  createdAt: Date;
}): PublicProject {
  const description = typeof project.description === "string" ? project.description : "";
  return {
    id: project.id,
    type: "project",
    title: project.name,
    description: description ? description : null,
    created_at: project.createdAt.toISOString(),
    updated_at: null,
  };
}

/** Project row from BiomniProject. `updated_at` is null until a write sets it. */
export function projectRecordView(project: {
  id: string;
  title: string;
  description: string | null;
  createdAt: Date;
  updatedAt: Date | null;
}): PublicProject {
  return {
    id: project.id,
    type: "project",
    title: project.title,
    description: project.description ? project.description : null,
    created_at: project.createdAt.toISOString(),
    updated_at: project.updatedAt ? project.updatedAt.toISOString() : null,
  };
}

export function projectList(rows: PublicProject[], hasMore: boolean): PublicProjectList {
  return {
    type: "list",
    data: rows,
    has_more: hasMore,
    first_id: rows[0]?.id ?? null,
    last_id: rows[rows.length - 1]?.id ?? null,
  };
}

export function parseProjectsLimit(raw: string | null): number | null {
  if (raw === null) return DEFAULT_PUBLIC_PROJECTS_LIMIT;
  if (!/^\d{1,3}$/.test(raw)) return null;
  const value = Number(raw);
  return value >= 1 && value <= MAX_PUBLIC_PROJECTS_LIMIT ? value : null;
}

export type ProjectInputError = "invalid_title" | "invalid_description" | "unknown_field";

function cleanTitle(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const title = value.trim();
  if (!title || title.length > MAX_PROJECT_TITLE_CHARS || CONTROL.test(title)) return null;
  return title;
}

function cleanDescription(value: unknown): string | null {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") return null;
  const description = value.trim();
  if (description.length > MAX_PROJECT_DESCRIPTION_CHARS || CONTROL.test(description)) return null;
  return description;
}

export type CreateProjectValidation =
  | { ok: true; value: { title: string; description: string } }
  | { ok: false; error: ProjectInputError };

export function validateCreateProjectInput(input: unknown): CreateProjectValidation {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "invalid_title" };
  const body = input as Record<string, unknown>;
  if (Object.keys(body).some((key) => key !== "title" && key !== "description")) {
    return { ok: false, error: "unknown_field" };
  }
  const title = cleanTitle(body.title);
  if (title === null) return { ok: false, error: "invalid_title" };
  const description = cleanDescription(body.description);
  if (description === null) return { ok: false, error: "invalid_description" };
  return { ok: true, value: { title, description } };
}

export type UpdateProjectValidation =
  | { ok: true; value: { title?: string; description?: string } }
  | { ok: false; error: ProjectInputError };

/** Both fields are optional; at least one must be present. */
export function validateUpdateProjectInput(input: unknown): UpdateProjectValidation {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "invalid_title" };
  const body = input as Record<string, unknown>;
  if (Object.keys(body).length === 0) return { ok: false, error: "invalid_title" };
  if (Object.keys(body).some((key) => key !== "title" && key !== "description")) {
    return { ok: false, error: "unknown_field" };
  }
  const value: { title?: string; description?: string } = {};
  if (body.title !== undefined) {
    const title = cleanTitle(body.title);
    if (title === null) return { ok: false, error: "invalid_title" };
    value.title = title;
  }
  if (body.description !== undefined) {
    const description = cleanDescription(body.description);
    if (description === null) return { ok: false, error: "invalid_description" };
    value.description = description;
  }
  return { ok: true, value };
}
