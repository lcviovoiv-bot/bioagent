import { prisma } from "@/lib/db";
import { stageFileName } from "@/lib/files";
import { isDegLikeName } from "@/lib/uploads/file-identity";

/**
 * Plans store ProjectFile ids. Job output rows used to be deleted and
 * recreated on every re-index, so those ids went stale and confirm returned
 * 400. `relPath` is the stable key (it already contains `{jobId}/out/{name}`).
 */
export type StoredInputBinding = {
  id: string;
  name: string;
  relPath: string;
};

export const STALE_INPUT_BINDING_CODE = "stale_input_binding";

/** Shown when every bound file is gone and the user did not ask for demo data. */
export const STALE_INPUT_CLEARED_MESSAGE =
  "绑定的输入文件已失效或属于其他项目，已从计划中清除。请重新选择本项目中的文件，或勾选「内置演示数据」后重新批准。无需重新起草计划。";

const MUTABLE_DRAFT_STATUSES = new Set(["draft", "locked"]);

type BindingFile = {
  id: string;
  name: string;
  kind: string;
  relPath: string;
  createdAt: Date;
  projectId: string;
};

type BindingRef = { id: string; relPath?: string; name?: string };

export type InputBindingHeal = {
  changed: boolean;
  notice: string;
  dropped: number;
  rebound: number;
  collapsed: number;
  params: Record<string, unknown>;
};

/**
 * One file per staged destination. Plot Agent volcano plots read `table.tsv`,
 * so counts and DEG tables must not both be bound — prefer a DEG/volcano table.
 */
export function collapseByStageName<T extends { id: string; name: string; kind: string; createdAt: Date }>(
  files: T[],
  pipelineId: string,
): { kept: T[]; removed: T[] } {
  const groups = new Map<string, T[]>();
  const unstageable: T[] = [];
  for (const file of files) {
    const dest = stageFileName(file.kind, file.name, pipelineId);
    if (!dest) {
      unstageable.push(file);
      continue;
    }
    const list = groups.get(dest);
    if (list) list.push(file);
    else groups.set(dest, [file]);
  }
  const kept: T[] = [];
  const removed: T[] = [];
  for (const [dest, list] of groups) {
    const winner = pickPreferred(list, pipelineId, dest);
    kept.push(winner);
    for (const file of list) {
      if (file.id !== winner.id) removed.push(file);
    }
  }
  return { kept: [...kept, ...unstageable], removed };
}

function pickPreferred<T extends { id: string; name: string; createdAt: Date }>(
  list: T[],
  pipelineId: string,
  dest: string,
): T {
  return [...list].sort((a, b) => score(b, pipelineId, dest) - score(a, pipelineId, dest) || a.id.localeCompare(b.id))[0];
}

function score(file: { name: string; createdAt: Date }, pipelineId: string, dest: string): number {
  let value = file.createdAt.getTime();
  if (
    pipelineId === "plot-agent-v1" &&
    dest === "table.tsv" &&
    (isDegLikeName(file.name) || /padj|log2/i.test(file.name))
  ) {
    value += 1e15;
  }
  return value;
}

export function writeBindingParams(
  params: Record<string, unknown>,
  files: Array<{ id: string; name: string; relPath: string }>,
) {
  if (!files.length) {
    delete params.inputFileIds;
    delete params.inputBindings;
    return;
  }
  params.inputFileIds = files.map((file) => file.id);
  params.inputBindings = files.map(
    (file): StoredInputBinding => ({ id: file.id, name: file.name, relPath: file.relPath }),
  );
}

