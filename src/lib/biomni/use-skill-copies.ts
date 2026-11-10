"use client";

import { useMemo, useSyncExternalStore } from "react";

import {
  SKILL_COPIES_EVENT,
  SKILL_COPIES_STORAGE_KEY,
  forkSkill,
  parseSkillCopies,
  type SkillCopy,
  type SkillCopySource,
} from "./skill-copies";

let fallbackRaw = "";
let storageUnavailable = false;

function readSnapshot(): string {
  if (storageUnavailable) return fallbackRaw;
  try {
    return window.localStorage.getItem(SKILL_COPIES_STORAGE_KEY) ?? fallbackRaw;
  } catch {
    return fallbackRaw;
  }
}

function subscribe(onStoreChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === SKILL_COPIES_STORAGE_KEY) onStoreChange();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(SKILL_COPIES_EVENT, onStoreChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(SKILL_COPIES_EVENT, onStoreChange);
  };
}

function getServerSnapshot(): string {
  return "";
}

export function useSkillCopies(): SkillCopy[] {
  const raw = useSyncExternalStore(subscribe, readSnapshot, getServerSnapshot);
  return useMemo(() => parseSkillCopies(raw), [raw]);
}

export function forkCatalogSkill(source: SkillCopySource, markdown: string): SkillCopy | null {
  let storage: Storage | null = null;
  try {
    storage = window.localStorage;
  } catch {
    storage = null;
  }
  const copy = forkSkill(source, markdown, storage);
  if (copy) {
    try {
      fallbackRaw = window.localStorage.getItem(SKILL_COPIES_STORAGE_KEY) ?? fallbackRaw;
      storageUnavailable = false;
    } catch {
      storageUnavailable = true;
    }
  } else {
    storageUnavailable = storage === null;
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(SKILL_COPIES_EVENT));
  }
  return copy;
}
