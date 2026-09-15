import { mkdir, readFile, writeFile } from "fs/promises";
import { dirname } from "path";
import { blobPath } from "@/lib/files";
import type { AdapterStatus, SubmitRequest } from "@/lib/hpc/types";

export type StoredAdapterRec = {
  externalId: string;
  req: SubmitRequest;
  started: number;
  cancelled: boolean;
  status: AdapterStatus["status"];
  log: string;
  elapsedSec: number;
  doneAt?: number;
};

/** Process-local cache; disk is the source of truth across restarts. */
export const liveAdapterRecs = new Map<string, StoredAdapterRec>();

export function adapterStatePath(externalId: string) {
  const safe = externalId.replace(/[^a-zA-Z0-9._-]/g, "_");
  return blobPath(["_adapter", `${safe}.json`]);
}

export async function saveAdapterRec(rec: StoredAdapterRec) {
  liveAdapterRecs.set(rec.externalId, rec);
  const p = adapterStatePath(rec.externalId);
  await mkdir(dirname(p), { recursive: true });
  await writeFile(p, JSON.stringify(rec), "utf8");
}

export async function loadAdapterRec(externalId: string): Promise<StoredAdapterRec | null> {
  try {
    return JSON.parse(await readFile(adapterStatePath(externalId), "utf8")) as StoredAdapterRec;
  } catch {
    return null;
  }
}
