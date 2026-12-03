"use client";

import { useEffect, useState } from "react";
import { authHeaders } from "@/lib/client-auth";
import { flagEnabled, type FlagEvaluation } from "@/lib/flags";

export type ClientRuntimeFlags = {
  /** Tri-state from build features: `true` renders ModelSelector, `null`/`false` hides it. */
  showModelSelector: boolean | null;
  /** Runtime OpenFeature flag `agent-swarm` (`value === true` only). */
  agentSwarm: boolean;
  /** Runtime OpenFeature flag `dictation` (`value === true` only). */
  dictation: boolean;
  /** Build feature #21 `enableKetcherPreviews` (default false). */
  enableKetcherPreviews: boolean;
  /** Build feature `enableAutoMode` (default true). */
  enableAutoMode: boolean;
  loaded: boolean;
};

const DEFAULT_CLIENT_FLAGS: ClientRuntimeFlags = {
  showModelSelector: null,
  agentSwarm: false,
  dictation: false,
  enableKetcherPreviews: false,
  enableAutoMode: true,
  loaded: false,
};

type FlagsApiResponse = {
  flags?: Record<string, FlagEvaluation | undefined>;
  features?: {
    showModelSelector?: boolean | null;
    enableKetcherPreviews?: boolean | null;
    enableAutoMode?: boolean | null;
  };
};

export function parseClientRuntimeFlags(payload: unknown): ClientRuntimeFlags {
  if (!payload || typeof payload !== "object") {
    return { ...DEFAULT_CLIENT_FLAGS, loaded: true };
  }
  const body = payload as FlagsApiResponse;
  const rawShow = body.features?.showModelSelector;
  const showModelSelector: boolean | null = typeof rawShow === "boolean" ? rawShow : null;
  const enableKetcherPreviews = body.features?.enableKetcherPreviews === true;
  const rawAuto = body.features?.enableAutoMode;
  const enableAutoMode = typeof rawAuto === "boolean" ? rawAuto : true;
  return {
    showModelSelector,
    agentSwarm: flagEnabled(body.flags, "agent-swarm"),
    dictation: flagEnabled(body.flags, "dictation"),
    enableKetcherPreviews,
    enableAutoMode,
    loaded: true,
  };
}

/**
 * Fetches `/api/flags` once on the client when server props did not already supply
 * runtime/build flags. Safe in SSR and jsdom tests with minimal fetch mocks.
 */
export function useClientRuntimeFlags(initial?: {
  showModelSelector?: boolean | null;
  agentSwarm?: boolean;
  enableKetcherPreviews?: boolean;
  enableAutoMode?: boolean;
}): ClientRuntimeFlags {
  const hasAllInitial =
    initial !== undefined &&
    initial.showModelSelector !== undefined &&
    initial.agentSwarm !== undefined &&
    initial.enableKetcherPreviews !== undefined &&
    initial.enableAutoMode !== undefined;

  const [state, setState] = useState<ClientRuntimeFlags>(() => ({
    showModelSelector: initial?.showModelSelector ?? null,
    agentSwarm: initial?.agentSwarm ?? false,
    dictation: false,
    enableKetcherPreviews: initial?.enableKetcherPreviews ?? false,
    enableAutoMode: initial?.enableAutoMode ?? true,
    loaded: hasAllInitial,
  }));

  useEffect(() => {
    if (hasAllInitial) return;
    if (typeof fetch !== "function") return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/flags", {
          headers: authHeaders(),
          cache: "no-store",
        });
        if (!res.ok || cancelled) return;
        const body: unknown = await res.json().catch(() => null);
        if (cancelled) return;
        const parsed = parseClientRuntimeFlags(body);
        setState({
          showModelSelector:
            initial?.showModelSelector !== undefined
              ? initial.showModelSelector
              : parsed.showModelSelector,
          agentSwarm:
            initial?.agentSwarm !== undefined ? initial.agentSwarm : parsed.agentSwarm,
          dictation: parsed.dictation,
          enableKetcherPreviews:
            initial?.enableKetcherPreviews !== undefined
              ? initial.enableKetcherPreviews
              : parsed.enableKetcherPreviews,
          enableAutoMode:
            initial?.enableAutoMode !== undefined
              ? initial.enableAutoMode
              : parsed.enableAutoMode,
          loaded: true,
        });
      } catch {
        if (!cancelled) setState((prev) => ({ ...prev, loaded: true }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    hasAllInitial,
    initial?.agentSwarm,
    initial?.enableAutoMode,
    initial?.enableKetcherPreviews,
    initial?.showModelSelector,
  ]);

  return state;
}

export const useRuntimeFlags = useClientRuntimeFlags;
