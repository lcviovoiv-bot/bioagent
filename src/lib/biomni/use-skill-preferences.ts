"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";

import {
  SKILL_DISABLED_STORAGE_KEY,
  SKILL_PREFERENCE_EVENT,
  isSkillEnabled,
  parseDisabledSkillIds,
  toggleDisabledSkillId,
} from "./skill-preferences";

/*
 * localStorage is the external store. The server snapshot is empty so the
 * catalog default renders during hydration; same-tab writes and cross-tab
 * storage events both re-read the persisted disabled set.
 */
let fallbackRaw = "";
let storageUnavailable = false;

function readSnapshot(): string {
  if (storageUnavailable) return fallbackRaw;
  try {
    return window.localStorage.getItem(SKILL_DISABLED_STORAGE_KEY) ?? fallbackRaw;
  } catch {
    return fallbackRaw;
  }
}

function subscribe(onStoreChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === SKILL_DISABLED_STORAGE_KEY) onStoreChange();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(SKILL_PREFERENCE_EVENT, onStoreChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(SKILL_PREFERENCE_EVENT, onStoreChange);
  };
}

function getServerSnapshot(): string {
  return "";
}

export function useDisabledSkillIds(): string[] {
  const raw = useSyncExternalStore(subscribe, readSnapshot, getServerSnapshot);
  return useMemo(() => parseDisabledSkillIds(raw), [raw]);
}

export function setSkillEnabled(id: string, enabled: boolean): void {
  const next = toggleDisabledSkillId(parseDisabledSkillIds(readSnapshot()), id, enabled);
  fallbackRaw = JSON.stringify(next);
  try {
    window.localStorage.setItem(SKILL_DISABLED_STORAGE_KEY, fallbackRaw);
    storageUnavailable = false;
  } catch {
    storageUnavailable = true;
  }
  window.dispatchEvent(new Event(SKILL_PREFERENCE_EVENT));
}

/** Returns the effective state (catalog default minus persisted opt-out) and a setter. */
export function useSkillEnabled(
  id: string,
  defaultEnabled: boolean,
): [enabled: boolean, setEnabled: (next: boolean) => void] {
  const disabled = useDisabledSkillIds();
  const enabled = isSkillEnabled(id, defaultEnabled, disabled);
  const setEnabled = useCallback((next: boolean) => setSkillEnabled(id, next), [id]);
  return [enabled, setEnabled];
}
