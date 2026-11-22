"use client";

import { useCallback, useSyncExternalStore } from "react";
import { isQuotaErrorCode } from "@/lib/agent/error-registry";

/**
 * Quota gate (W3).
 *
 * When the server refuses a turn because the wallet / provider balance / daily
 * allowance is gone, every send path must stop *before* the request — otherwise
 * the user keeps retrying a request that cannot succeed and learns nothing.
 *
 * This is a module-level singleton (not React state) for one reason: the gate is
 * written from wherever a 402 arrives (run approval, a chat turn, a job row) and
 * read from the composer, the dock and the banner. A React context would need a
 * provider above all of them; a singleton + `useSyncExternalStore` does not, and
 * `storage` events make a top-up in another tab unblock this one for free.
 */

export const QUOTA_STORAGE_KEY = "bioagent.quota.gate";

export type QuotaGateState = {
  /** True while sending must be disabled. */
  blocked: boolean;
  /** The error code that closed the gate (kept for copy lookup / diagnostics). */
  reason: string | null;
  /** Epoch ms when the allowance is expected back, when the server said so. */
  resetAt: number | null;
  /** Units left, when the server said so (0 on a 402). */
  remaining: number | null;
};

const CLOSED: QuotaGateState = { blocked: false, reason: null, resetAt: null, remaining: null };

function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function sanitize(raw: unknown): QuotaGateState {
  if (!raw || typeof raw !== "object") return CLOSED;
  const row = raw as Record<string, unknown>;
  if (row.blocked !== true) return CLOSED;
  const resetAt = finiteOrNull(row.resetAt);
  // An expired gate is not a gate: a stale localStorage entry must never lock
  // the composer forever after the allowance came back.
  if (resetAt !== null && Date.now() >= resetAt) return CLOSED;
  return {
    blocked: true,
    reason: typeof row.reason === "string" && row.reason.trim() ? row.reason.trim() : null,
    resetAt,
    remaining: finiteOrNull(row.remaining),
  };
}

let current: QuotaGateState = CLOSED;
let hydrated = false;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function persist(): void {
  if (typeof window === "undefined") return;
  try {
    if (current.blocked) window.localStorage.setItem(QUOTA_STORAGE_KEY, JSON.stringify(current));
    else window.localStorage.removeItem(QUOTA_STORAGE_KEY);
  } catch {
    /* private mode / quota exceeded: the in-memory gate still works */
  }
}

function hydrate(): void {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  try {
    const raw = window.localStorage.getItem(QUOTA_STORAGE_KEY);
    if (raw) current = sanitize(JSON.parse(raw));
  } catch {
    current = CLOSED;
  }
}

/** Current gate, without subscribing. Safe on the server (returns the closed gate). */
export function readQuotaGate(): QuotaGateState {
  hydrate();
  if (current.blocked && current.resetAt !== null && Date.now() >= current.resetAt) {
    // Expire silently: getSnapshot must never notify listeners mid-render.
    current = CLOSED;
    persist();
  }
  return current;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (typeof window === "undefined") return () => listeners.delete(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== QUOTA_STORAGE_KEY) return;
    // Another tab topped up (or hit a 402): adopt its value, don't merge.
    try {
      const raw = window.localStorage.getItem(QUOTA_STORAGE_KEY);
      current = raw ? sanitize(JSON.parse(raw)) : CLOSED;
    } catch {
      current = CLOSED;
    }
    hydrated = true;
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * Close the gate. Returns false (and does nothing) for a non-quota code — a
 * failed plan validation must not disable sending.
 */
export function reportQuotaBlock(input: {
  code: string | null | undefined;
  resetAt?: number | null;
  remaining?: number | null;
}): boolean {
  const code = typeof input.code === "string" ? input.code.trim() : "";
  if (!isQuotaErrorCode(code)) return false;
  hydrate();
  current = {
    blocked: true,
    reason: code,
    resetAt: finiteOrNull(input.resetAt),
    remaining: finiteOrNull(input.remaining),
  };
  persist();
  notify();
  return true;
}

/** Re-open the gate (top-up confirmed, or the reset time passed). */
export function clearQuotaGate(): void {
  hydrate();
  if (!current.blocked) return;
  current = CLOSED;
  persist();
  notify();
}

/** Force a re-read from storage; used by the banner after a top-up redirect. */
export function reloadQuotaGate(): void {
  hydrated = false;
  current = CLOSED;
  hydrate();
  notify();
}

export type UseQuotaGateResult = QuotaGateState & { reload: () => void };

export function useQuotaGate(): UseQuotaGateResult {
  const state = useSyncExternalStore(subscribe, readQuotaGate, () => CLOSED);
  const reload = useCallback(() => reloadQuotaGate(), []);
  return { ...state, reload };
}
