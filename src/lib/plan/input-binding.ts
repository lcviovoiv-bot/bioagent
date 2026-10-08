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

const MUTABLE_PLAN_STATUSES = new Set(["draft", "locked"]);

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

function readRefs(params: Record<string, unknown>): BindingRef[] {
  const refs: BindingRef[] = [];
  const seen = new Set<string>();
  if (Array.isArray(params.inputBindings)) {
    for (const item of params.inputBindings) {
      if (!item || typeof item !== "object") continue;
      const id = String((item as { id?: unknown }).id || "");
      if (!id || seen.has(`id:${id}`)) continue;
      seen.add(`id:${id}`);
      const relPath = (item as { relPath?: unknown }).relPath;
      const name = (item as { name?: unknown }).name;
      refs.push({
        id,
        relPath: typeof relPath === "string" && relPath ? relPath : undefined,
        name: typeof name === "string" ? name : undefined,
      });
    }
  }
  if (Array.isArray(params.inputFileIds)) {
    for (const raw of params.inputFileIds) {
      const id = String(raw || "");
      if (!id || seen.has(`id:${id}`)) continue;
      seen.add(`id:${id}`);
      refs.push({ id });
    }
  }
  return refs;
}

function buildNotice(input: {
  dropped: number;
  rebound: number;
  removed: BindingFile[];
  pipelineId: string;
}): string {
  const parts: string[] = [];
  if (input.dropped > 0) {
    parts.push(`已移除 ${input.dropped} 个失效或属于其他项目的输入文件`);
  }
  if (input.rebound > 0) {
    parts.push(`已按作业路径重新绑定 ${input.rebound} 个文件`);
  }
  if (input.removed.length) {
    const names = input.removed.map((file) => file.name).join("、");
    const keptHint =
      input.pipelineId === "plot-agent-v1"
        ? `科研画图只保留一个表格，已去掉与之冲突的 ${names}`
        : `已去掉会写到同一文件名的输入：${names}`;
    parts.push(keptHint);
  }
  if (!parts.length) return "";
  return `${parts.join("；")}。可直接重新批准；若要改用内置数据，勾选「内置演示数据」。无需重新起草计划。`;
}

type PlanRow = {
  id: string;
  userId: string;
  projectId: string;
  pipelineId: string;
  status: string;
  paramsJson: string;
};

/**
 * Drop input ids that are missing or belong to another project, re-resolve
 * output files by `relPath` (job id + relative path), and collapse files that
 * would stage to the same name. Draft and locked plans are persisted unless
 * `dryRun` is set. Confirmed plans are left as a historical record.
 */
export async function healAnalysisPlan<T extends PlanRow>(
  plan: T,
  opts?: { dryRun?: boolean },
): Promise<InputBindingHeal & { plan: T }> {
  let params: Record<string, unknown> = {};
  try {
    params = JSON.parse(plan.paramsJson || "{}") as Record<string, unknown>;
  } catch {
    params = {};
  }
  const empty: InputBindingHeal & { plan: T } = {
    plan,
    changed: false,
    notice: "",
    dropped: 0,
    rebound: 0,
    collapsed: 0,
    params,
  };
  const refs = readRefs(params);
  const objectIds = Array.isArray(params.datasetObjectIds)
    ? params.datasetObjectIds.map(String).filter(Boolean)
    : [];
  if (!refs.length && !objectIds.length) return empty;
  if (!MUTABLE_PLAN_STATUSES.has(plan.status)) return empty;

  const ids = refs.map((ref) => ref.id);
  const paths = [...new Set(refs.map((ref) => ref.relPath).filter((path): path is string => Boolean(path)))];
  const [byIdRows, byPathRows, objects] = await Promise.all([
    ids.length
      ? prisma.projectFile.findMany({ where: { id: { in: ids }, projectId: plan.projectId } })
      : Promise.resolve([] as BindingFile[]),
    paths.length
      ? prisma.projectFile.findMany({ where: { projectId: plan.projectId, relPath: { in: paths } } })
      : Promise.resolve([] as BindingFile[]),
    objectIds.length
      ? prisma.datasetObject.findMany({
          where: {
            id: { in: objectIds },
            dataset: { projectId: plan.projectId, userId: plan.userId },
            status: { in: ["registered", "uploaded"] },
          },
        })
      : Promise.resolve([]),
  ]);
  const byId = new Map(byIdRows.map((file) => [file.id, file]));
  const byPath = new Map(byPathRows.map((file) => [file.relPath, file]));

  const resolved: BindingFile[] = [];
  const resolvedIds = new Set<string>();
  let dropped = 0;
  let rebound = 0;
  for (const ref of refs) {
    const direct = byId.get(ref.id);
    if (direct && direct.projectId === plan.projectId) {
      if (!resolvedIds.has(direct.id)) {
        resolved.push(direct);
        resolvedIds.add(direct.id);
      }
      continue;
    }
    const viaPath = ref.relPath ? byPath.get(ref.relPath) : undefined;
    if (viaPath && viaPath.projectId === plan.projectId) {
      if (!resolvedIds.has(viaPath.id)) {
        resolved.push(viaPath);
        resolvedIds.add(viaPath.id);
        rebound += 1;
      }
      continue;
    }
    dropped += 1;
  }

  const { kept, removed } = collapseByStageName(resolved, plan.pipelineId);
  const nextObjectIds = objects.map((object) => object.id);
  const objectDrop = objectIds.filter((id) => !nextObjectIds.includes(id)).length;
  dropped += objectDrop;

  const prevIds = Array.isArray(params.inputFileIds) ? params.inputFileIds.map(String) : [];
  const nextIds = kept.map((file) => file.id);
  const prevBindings = JSON.stringify(params.inputBindings ?? null);
  writeBindingParams(params, kept);
  if (nextObjectIds.length) params.datasetObjectIds = nextObjectIds;
  else delete params.datasetObjectIds;
  const nextBindings = JSON.stringify(params.inputBindings ?? null);
  const sameIds = prevIds.length === nextIds.length && prevIds.every((id, index) => id === nextIds[index]);
  const sameObjects =
    objectIds.length === nextObjectIds.length && objectIds.every((id) => nextObjectIds.includes(id));
  const changed = !sameIds || !sameObjects || prevBindings !== nextBindings;
  if (!changed) return empty;

  const notice = buildNotice({ dropped, rebound, removed, pipelineId: plan.pipelineId });
  const heal: InputBindingHeal = {
    changed: true,
    notice,
    dropped,
    rebound,
    collapsed: removed.length,
    params,
  };
  if (opts?.dryRun) {
    return { ...heal, plan: { ...plan, paramsJson: JSON.stringify(params) } };
  }
  const updated = await prisma.analysisPlan.update({
    where: { id: plan.id },
    data: { paramsJson: JSON.stringify(params) },
  });
  return { ...heal, plan: updated as unknown as T };
}

export type RepairRow = {
  id: string;
  pipelineId: string;
  status: string;
  action: "skip" | "unchanged" | "update";
  notice: string;
  dropped: number;
  rebound: number;
  collapsed: number;
};

/** Scan every plan. Idempotent: a second apply reports no further updates. */
export async function repairStalePlanInputs(opts: { apply: boolean }): Promise<RepairRow[]> {
  const plans = await prisma.analysisPlan.findMany({ orderBy: { createdAt: "asc" } });
  const rows: RepairRow[] = [];
  for (const plan of plans) {
    if (!MUTABLE_PLAN_STATUSES.has(plan.status)) {
      rows.push({
        id: plan.id,
        pipelineId: plan.pipelineId,
        status: plan.status,
        action: "skip",
        notice: "",
        dropped: 0,
        rebound: 0,
        collapsed: 0,
      });
      continue;
    }
    const healed = await healAnalysisPlan(plan, { dryRun: !opts.apply });
    rows.push({
      id: plan.id,
      pipelineId: plan.pipelineId,
      status: plan.status,
      action: healed.changed ? "update" : "unchanged",
      notice: healed.notice,
      dropped: healed.dropped,
      rebound: healed.rebound,
      collapsed: healed.collapsed,
    });
  }
  return rows;
}
