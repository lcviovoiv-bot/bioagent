"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authHeaders } from "@/lib/client-auth";

export type ProjectSummary = { id: string; name: string; description?: string };

/** Fired after a project is created so every open project list refreshes. */
export const PROJECTS_CHANGED_EVENT = "projects:changed";

export function notifyProjectsChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(PROJECTS_CHANGED_EVENT));
}

/**
 * Project list shared by the picker and the create view.
 *
 * The list is not polled: `projects:changed` is dispatched by whoever writes a
 * project, so a newly created project shows up in an already-open menu.
 */
export function useProjects() {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [defaultProjectId, setDefaultProjectId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const alive = useRef(true);
  const version = useRef(0);

  const reload = useCallback(() => {
    const current = ++version.current;
    return fetch("/api/projects?scope=picker", { headers: authHeaders(), cache: "no-store" }).then(async response => {
      if (!response.ok) throw new Error(String(response.status));
      const body = (await response.json()) as { projects?: unknown; defaultProjectId?: string };
      if (!alive.current || version.current !== current) return;
      const rows = Array.isArray(body.projects)
        ? body.projects.filter(
            (row): row is ProjectSummary =>
              !!row && typeof row === "object" && typeof (row as { id?: unknown }).id === "string" && typeof (row as { name?: unknown }).name === "string",
          ).map(row => ({
            id: row.id,
            name: row.name,
            // 设置 → Projects 的副标题要项目描述；缺列的旧响应不补空串，交给调用方兜底。
            description: typeof (row as { description?: unknown }).description === "string"
              ? (row as { description: string }).description
              : undefined,
          }))
        : [];
      setProjects(rows);
      setDefaultProjectId(body.defaultProjectId ?? "");
      setError("");
    }).catch((cause: unknown) => {
      if (!alive.current || version.current !== current) return;
      setProjects([]);
      setError(cause instanceof Error ? cause.message : "load failed");
    }).finally(() => {
      if (alive.current && version.current === current) setLoading(false);
    });
  }, []);

  useEffect(() => {
    alive.current = true;
    void reload();
    const onChanged = () => void reload();
    window.addEventListener(PROJECTS_CHANGED_EVENT, onChanged);
    window.addEventListener("focus", onChanged);
    return () => {
      alive.current = false;
      window.removeEventListener(PROJECTS_CHANGED_EVENT, onChanged);
      window.removeEventListener("focus", onChanged);
    };
  }, [reload]);

  return { projects, defaultProjectId, loading, error, reload };
}
