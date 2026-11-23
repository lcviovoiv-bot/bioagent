"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authHeaders } from "@/lib/client-auth";

export type ProjectSummary = { id: string; name: string };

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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const alive = useRef(true);

  const reload = useCallback(async () => {
    try {
      const response = await fetch("/api/projects", { headers: authHeaders(), cache: "no-store" });
      if (!response.ok) throw new Error(String(response.status));
      const body = (await response.json()) as { projects?: unknown };
      if (!alive.current) return;
      const rows = Array.isArray(body.projects)
        ? body.projects.filter(
            (row): row is ProjectSummary =>
              !!row && typeof row === "object" && typeof (row as { id?: unknown }).id === "string" && typeof (row as { name?: unknown }).name === "string",
          )
        : [];
      setProjects(rows);
      setError("");
    } catch (cause) {
      if (alive.current) setError(cause instanceof Error ? cause.message : "load failed");
    } finally {
      if (alive.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void reload();
    const onChanged = () => void reload();
    window.addEventListener(PROJECTS_CHANGED_EVENT, onChanged);
    return () => {
      alive.current = false;
      window.removeEventListener(PROJECTS_CHANGED_EVENT, onChanged);
    };
  }, [reload]);

  return { projects, loading, error, reload };
}
