/**
 * Read and write the Phylo entity tables.
 *
 * Legacy Project / Conversation / Message / wallet rows stay the source of
 * ownership. These helpers copy into the new tables and never throw into a
 * chat turn: a database that has not applied the SQL file yet keeps working.
 */

import type { Prisma, PrismaClient } from "@prisma/client";

import { prisma } from "@/lib/db";
import {
  asModelTier,
  asPlatform,
  asTaskStatus,
  contentBlocks,
  conversationIdFromOutputPath,
  extractToolCalls,
  fileDownloadPath,
  isOutputFile,
  messageInputJson,
  parseReviews,
  payloadArtifacts,
  reviewFromPayload,
  taskStatusFromContext,
  type ReviewDraft,
  type TaskStatus,
} from "@/lib/biomni/entity-map";

type Db = PrismaClient | Prisma.TransactionClient;

export type ProjectSource = {
  id: string;
  userId: string;
  name: string;
  description?: string | null;
  createdAt: Date;
};

export type ConversationSource = {
  id: string;
  userId: string;
  projectId: string | null;
  title: string | null;
  context?: string | null;
  createdAt: Date;
};

export type MessageSource = {
  id: string;
  conversationId: string;
  role: string;
  content: string;
  payload?: string | null;
  aiDisclosure?: string | null;
  createdAt: Date;
};

const ROLE = new Set(["user", "assistant", "system"]);

function roleOf(role: string): "user" | "assistant" | "system" {
  return ROLE.has(role) ? (role as "user" | "assistant" | "system") : "system";
}

async function writeProject(db: Db, project: ProjectSource, touchUpdated: boolean): Promise<void> {
  const description = project.description?.trim() ? project.description : null;
  await db.biomniProject.upsert({
    where: { legacyProjectId: project.id },
    create: {
      id: project.id,
      legacyProjectId: project.id,
      userId: project.userId,
      title: project.name,
      description,
      createdAt: project.createdAt,
      updatedAt: touchUpdated ? new Date() : null,
    },
    update: {
      title: project.name,
      description,
      ...(touchUpdated ? { updatedAt: new Date() } : {}),
    },
  });
}

async function writeTask(
  db: Db,
  conversation: ConversationSource,
  patch: {
    status?: TaskStatus;
    platform?: string;
    model?: string | null;
    planMode?: boolean;
    autoMode?: boolean;
    disableFallbacks?: boolean;
  } = {},
): Promise<void> {
  const fromContext = taskStatusFromContext(conversation.context);
  const existing = await db.biomniTask.findUnique({
    where: { legacyConversationId: conversation.id },
    select: { status: true, platform: true, model: true, planMode: true, autoMode: true, disableFallbacks: true },
  });
  const requested = patch.status;
  let status: string;
  if (fromContext === "cancelled" || existing?.status === "cancelled" || requested === "cancelled") status = "cancelled";
  else if (requested && requested !== "idle") status = requested;
  else if (existing?.status) status = existing.status;
  else status = requested || "idle";
  status = asTaskStatus(status);
  const platform = existing ? existing.platform : asPlatform(patch.platform, "web");
  const model = patch.model ? asModelTier(patch.model) || existing?.model || "" : existing?.model || "";
  await db.biomniTask.upsert({
    where: { legacyConversationId: conversation.id },
    create: {
      id: conversation.id,
      legacyConversationId: conversation.id,
      userId: conversation.userId,
      projectId: conversation.projectId,
      title: conversation.title,
      status,
      platform,
      model: model || "",
      planMode: patch.planMode ?? false,
      autoMode: patch.autoMode ?? false,
      disableFallbacks: patch.disableFallbacks ?? false,
      createdAt: conversation.createdAt,
    },
    update: {
      projectId: conversation.projectId,
      title: conversation.title,
      status,
      ...(patch.model ? { model: asModelTier(patch.model) || existing?.model || "" } : {}),
      ...(patch.planMode !== undefined ? { planMode: patch.planMode } : {}),
      ...(patch.autoMode !== undefined ? { autoMode: patch.autoMode } : {}),
      ...(patch.disableFallbacks !== undefined ? { disableFallbacks: patch.disableFallbacks } : {}),
    },
  });
}

async function writeMessage(db: Db, message: MessageSource, platform: string): Promise<number> {
  const tools = extractToolCalls(message.id, message.payload);
  const blocks = contentBlocks(message.content, tools);
  const indexRow = await db.biomniMessage.aggregate({ where: { taskId: message.conversationId }, _max: { messageIndex: true } });
  const existing = await db.biomniMessage.findUnique({ where: { legacyMessageId: message.id }, select: { messageIndex: true, createdAt: true } });
  const messageIndex = existing?.messageIndex ?? (indexRow._max.messageIndex ?? -1) + 1;
  const status = message.role === "assistant" ? "completed" : "completed";
  await db.biomniMessage.upsert({
    where: { legacyMessageId: message.id },
    create: {
      id: message.id,
      legacyMessageId: message.id,
      taskId: message.conversationId,
      role: roleOf(message.role),
      content: message.content,
      contentJson: JSON.stringify(blocks),
      status,
      platform: asPlatform(platform),
      inputJson: messageInputJson(message.payload),
      aiDisclosure: message.aiDisclosure || "",
      payloadJson: message.payload || "{}",
      messageIndex,
      createdAt: message.createdAt,
      completedAt: message.createdAt,
    },
    update: {
      role: roleOf(message.role),
      content: message.content,
      contentJson: JSON.stringify(blocks),
      status,
      aiDisclosure: message.aiDisclosure || "",
      payloadJson: message.payload || "{}",
      inputJson: messageInputJson(message.payload),
      completedAt: existing?.createdAt ?? message.createdAt,
    },
  });
  await db.biomniToolCall.deleteMany({ where: { messageId: message.id } });
  if (tools.length) {
    await db.biomniToolCall.createMany({
      data: tools.map((tool) => ({
        id: tool.id,
        taskId: message.conversationId,
        messageId: message.id,
        callId: tool.callId,
        name: tool.name,
        kind: tool.kind,
        status: tool.status,
        inputJson: tool.inputJson,
        outputText: tool.outputText,
        ordinal: tool.ordinal,
      })),
    });
  }
  const task = await db.biomniTask.findUnique({
    where: { id: message.conversationId },
    select: { userId: true, projectId: true },
  });
  const artifacts = payloadArtifacts(message.payload);
  for (let index = 0; index < artifacts.length; index += 1) {
    const artifact = artifacts[index];
    const legacyId = `${message.id}:${index}`;
    await db.biomniResultFile.upsert({
      where: { sourceKind_legacyId: { sourceKind: "message_artifact", legacyId } },
      create: {
        id: `message_artifact:${legacyId}`,
        sourceKind: "message_artifact",
        legacyId,
        publicResultId: legacyId,
        taskId: message.conversationId,
        projectId: task?.projectId || "",
        userId: task?.userId || "",
        messageId: message.id,
        name: artifact.name,
        mimeType: artifact.mime || null,
        sizeBytes: artifact.size === null ? null : BigInt(artifact.size),
        relPath: artifact.relPath,
        downloadPath: artifact.href,
        createdAt: message.createdAt,
      },
      update: {
        name: artifact.name,
        mimeType: artifact.mime || null,
        sizeBytes: artifact.size === null ? null : BigInt(artifact.size),
        relPath: artifact.relPath,
        downloadPath: artifact.href,
        messageId: message.id,
      },
    });
  }
  return tools.length;
}

export async function mirrorProject(db: Db, project: ProjectSource, touchUpdated = false): Promise<void> {
  await writeProject(db, project, touchUpdated);
}

export async function mirrorConversation(
  db: Db,
  conversation: ConversationSource,
  project: ProjectSource | null,
  patch: Parameters<typeof writeTask>[2] = {},
): Promise<void> {
  if (project) await writeProject(db, project, false);
  await writeTask(db, conversation, patch);
}

export async function mirrorMessage(db: Db, message: MessageSource, platform = "web"): Promise<number> {
  return writeMessage(db, message, platform);
}

export async function mirrorProjectFile(
  db: Db,
  file: {
    id: string;
    projectId: string;
    name: string;
    mime?: string | null;
    size: bigint | number;
    sha256?: string | null;
    relPath?: string | null;
    uploadMethod?: string | null;
    createdAt: Date;
  },
  owner: { userId: string; project: ProjectSource },
): Promise<void> {
  await writeProject(db, owner.project, false);
  const output = isOutputFile(file);
  const taskId = output ? conversationIdFromOutputPath(file.relPath) : null;
  if (taskId) {
    const conversation = await db.conversation.findFirst({
      where: { id: taskId, projectId: file.projectId },
      select: { id: true, userId: true, projectId: true, title: true, context: true, createdAt: true },
    });
    if (conversation) await writeTask(db, conversation);
  }
  const linkedTask = taskId
    ? await db.biomniTask.findUnique({ where: { id: taskId }, select: { id: true } })
    : null;
  await db.biomniFile.upsert({
    where: { sourceKind_legacyId: { sourceKind: "project_file", legacyId: file.id } },
    create: {
      id: `project_file:${file.id}`,
      publicId: file.id,
      sourceKind: "project_file",
      legacyId: file.id,
      projectId: file.projectId,
      taskId: linkedTask?.id ?? null,
      userId: owner.userId,
      filename: file.name,
      mimeType: file.mime || null,
      sizeBytes: BigInt(file.size),
      sha256: file.sha256 || "",
      purpose: output ? "output" : "input",
      relPath: file.relPath || "",
      platform: "web",
      createdAt: file.createdAt,
    },
    update: {
      filename: file.name,
      mimeType: file.mime || null,
      sizeBytes: BigInt(file.size),
      sha256: file.sha256 || "",
      purpose: output ? "output" : "input",
      relPath: file.relPath || "",
      taskId: linkedTask?.id ?? null,
    },
  });
  if (!output || !linkedTask) return;
  const path = fileDownloadPath(file.relPath || "");
  await db.biomniResultFile.upsert({
    where: { sourceKind_legacyId: { sourceKind: "project_file", legacyId: file.id } },
    create: {
      id: `result_project_file:${file.id}`,
      sourceKind: "project_file",
      legacyId: file.id,
      publicResultId: file.id,
      taskId: linkedTask.id,
      projectId: file.projectId,
      userId: owner.userId,
      name: file.name,
      mimeType: file.mime || null,
      sizeBytes: BigInt(file.size),
      sha256: file.sha256 || "",
      relPath: file.relPath || "",
      downloadPath: path,
      createdAt: file.createdAt,
    },
    update: {
      name: file.name,
      mimeType: file.mime || null,
      sizeBytes: BigInt(file.size),
      sha256: file.sha256 || "",
      relPath: file.relPath || "",
      downloadPath: path,
    },
  });
}

export async function mirrorDatasetObject(
  db: Db,
  object: {
    id: string;
    name: string;
    sizeBytes: bigint | number;
    createdAt: Date;
    projectId: string;
    userId: string;
  },
  project: ProjectSource,
): Promise<void> {
  await writeProject(db, project, false);
  await db.biomniFile.upsert({
    where: { sourceKind_legacyId: { sourceKind: "dataset_object", legacyId: object.id } },
    create: {
      id: `dataset_object:${object.id}`,
      publicId: object.id,
      sourceKind: "dataset_object",
      legacyId: object.id,
      projectId: object.projectId,
      userId: object.userId,
      filename: object.name,
      sizeBytes: BigInt(object.sizeBytes),
      purpose: "input",
      platform: "web",
      createdAt: object.createdAt,
    },
    update: {
      filename: object.name,
      sizeBytes: BigInt(object.sizeBytes),
    },
  });
}

export async function mirrorAgentArtifact(
  db: Db,
  artifact: {
    id: string;
    runId: string;
    ownerUserId: string;
    projectId: string;
    name: string;
    mediaType?: string | null;
    sizeBytes: bigint | number;
    sha256?: string | null;
    createdAt: Date;
  },
  project: ProjectSource,
): Promise<"file" | "result"> {
  await writeProject(db, project, false);
  const run = await db.agentRun.findFirst({
    where: { id: artifact.runId },
    select: { conversationId: true },
  });
  let taskId: string | null = null;
  if (run?.conversationId) {
    const conversation = await db.conversation.findFirst({
      where: { id: run.conversationId, userId: artifact.ownerUserId },
      select: { id: true, userId: true, projectId: true, title: true, context: true, createdAt: true },
    });
    if (conversation) {
      await writeTask(db, { ...conversation, projectId: conversation.projectId || project.id });
      taskId = conversation.id;
    }
  }
  await db.biomniFile.upsert({
    where: { sourceKind_legacyId: { sourceKind: "agent_artifact", legacyId: artifact.id } },
    create: {
      id: `agent_artifact:${artifact.id}`,
      publicId: artifact.id,
      sourceKind: "agent_artifact",
      legacyId: artifact.id,
      projectId: artifact.projectId,
      taskId,
      userId: artifact.ownerUserId,
      filename: artifact.name,
      mimeType: artifact.mediaType || null,
      sizeBytes: BigInt(artifact.sizeBytes),
      sha256: artifact.sha256 || "",
      purpose: "output",
      platform: "web",
      createdAt: artifact.createdAt,
    },
    update: {
      filename: artifact.name,
      mimeType: artifact.mediaType || null,
      sizeBytes: BigInt(artifact.sizeBytes),
      sha256: artifact.sha256 || "",
      taskId,
    },
  });
  if (!taskId) return "file";
  await db.biomniResultFile.upsert({
    where: { sourceKind_legacyId: { sourceKind: "agent_artifact", legacyId: artifact.id } },
    create: {
      id: `result_agent_artifact:${artifact.id}`,
      sourceKind: "agent_artifact",
      legacyId: artifact.id,
      publicResultId: artifact.id,
      taskId,
      projectId: artifact.projectId,
      userId: artifact.ownerUserId,
      name: artifact.name,
      mimeType: artifact.mediaType || null,
      sizeBytes: BigInt(artifact.sizeBytes),
      sha256: artifact.sha256 || "",
      createdAt: artifact.createdAt,
    },
    update: {
      name: artifact.name,
      mimeType: artifact.mediaType || null,
      sizeBytes: BigInt(artifact.sizeBytes),
      sha256: artifact.sha256 || "",
    },
  });
  return "result";
}

export async function appendReview(db: Db, conversation: ConversationSource, review: ReviewDraft, project: ProjectSource | null): Promise<void> {
  if (project) await writeProject(db, project, false);
  await writeTask(db, conversation);
  const row = await db.biomniTask.findUnique({ where: { id: conversation.id }, select: { reviewsJson: true } });
  const reviews = parseReviews(row?.reviewsJson);
  if (reviews.some((item) => item.message_id === review.message_id)) return;
  reviews.push(review);
  await db.biomniTask.update({ where: { id: conversation.id }, data: { reviewsJson: JSON.stringify(reviews) } });
}

async function safe(work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (error) {
    const message = error instanceof Error ? error.message : "mirror failed";
    if (process.env.NODE_ENV !== "test") console.error(`[biomni-schema] ${message}`);
  }
}

export function mirrorChatTurnSafe(input: {
  project: ProjectSource;
  conversation: ConversationSource;
  message?: MessageSource;
  taskStatus: TaskStatus;
  platform?: string;
  model?: string | null;
  planMode?: boolean;
  autoMode?: boolean;
  disableFallbacks?: boolean;
}): Promise<void> {
  return safe(async () => {
    await mirrorConversation(prisma, input.conversation, input.project, {
      status: input.taskStatus,
      platform: input.platform,
      model: input.model,
      planMode: input.planMode,
      autoMode: input.autoMode,
      disableFallbacks: input.disableFallbacks,
    });
    if (input.message) await mirrorMessage(prisma, input.message, input.platform || "web");
  });
}

export function mirrorProjectFileSafe(
  file: Parameters<typeof mirrorProjectFile>[1],
  owner: { userId: string; project: ProjectSource },
): Promise<void> {
  return safe(() => mirrorProjectFile(prisma, file, owner));
}

export function mirrorAgentArtifactSafe(
  artifact: Parameters<typeof mirrorAgentArtifact>[1],
  project: ProjectSource,
): Promise<void> {
  return safe(async () => {
    await mirrorAgentArtifact(prisma, artifact, project);
  });
}

export function syncTaskFromConversationSafe(conversationId: string, patch: Parameters<typeof writeTask>[2] = {}): Promise<void> {
  return safe(async () => {
    const conversation = await prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { id: true, userId: true, projectId: true, title: true, context: true, createdAt: true },
    });
    if (!conversation) return;
    const project = conversation.projectId
      ? await prisma.project.findUnique({
          where: { id: conversation.projectId },
          select: { id: true, userId: true, name: true, description: true, createdAt: true },
        })
      : null;
    await mirrorConversation(prisma, conversation, project, patch);
  });
}

export function recordScienceReviewSafe(input: { conversationId: string; messageId: string }): Promise<void> {
  return safe(async () => {
    const conversation = await prisma.conversation.findUnique({
      where: { id: input.conversationId },
      select: { id: true, userId: true, projectId: true, title: true, context: true, createdAt: true },
    });
    if (!conversation) return;
    const message = await prisma.message.findFirst({
      where: { id: input.messageId, conversationId: conversation.id },
      select: { id: true, createdAt: true, payload: true },
    });
    if (!message) return;
    const review = reviewFromPayload(message.id, message.createdAt, message.payload) ?? {
      type: "scientific_review" as const,
      status: "done" as const,
      created_at: message.createdAt.toISOString(),
      message_id: message.id,
      error_message: null,
    };
    const project = conversation.projectId
      ? await prisma.project.findUnique({
          where: { id: conversation.projectId },
          select: { id: true, userId: true, name: true, description: true, createdAt: true },
        })
      : null;
    await appendReview(prisma, conversation, review, project);
  });
}

export function forgetTaskSafe(conversationId: string): Promise<void> {
  return safe(async () => {
    await prisma.biomniTask.deleteMany({ where: { legacyConversationId: conversationId } });
  });
}

export function forgetProjectSafe(projectId: string): Promise<void> {
  return safe(async () => {
    await prisma.biomniProject.deleteMany({ where: { legacyProjectId: projectId } });
  });
}

export function mirrorProjectSafe(project: ProjectSource, touchUpdated = false): Promise<void> {
  return safe(() => mirrorProject(prisma, project, touchUpdated));
}

export function mirrorRunArtifactsSafe(runId: string): Promise<void> {
  return safe(async () => {
    const run = await prisma.agentRun.findUnique({
      where: { id: runId },
      select: { id: true, projectId: true },
    });
    if (!run) return;
    const project = await prisma.project.findUnique({
      where: { id: run.projectId },
      select: { id: true, userId: true, name: true, description: true, createdAt: true },
    });
    if (!project) return;
    const artifacts = await prisma.agentArtifact.findMany({ where: { runId } });
    for (const artifact of artifacts) await mirrorAgentArtifact(prisma, artifact, project);
  });
}

/** `biomni` once every dataset object has a mirror row, or there are only new files. */
export async function fileMirrorMode(projectId: string): Promise<"biomni" | "legacy"> {
  try {
    const [datasets, mirroredDatasets, total] = await Promise.all([
      prisma.datasetObject.count({ where: { dataset: { projectId } } }),
      prisma.biomniFile.count({ where: { projectId, sourceKind: "dataset_object" } }),
      prisma.biomniFile.count({ where: { projectId } }),
    ]);
    if (datasets !== mirroredDatasets) return "legacy";
    if (datasets === 0 && total === 0) return "legacy";
    return "biomni";
  } catch {
    return "legacy";
  }
}

export async function findTasks(ids: string[]) {
  if (!ids.length) return new Map<string, Awaited<ReturnType<typeof prisma.biomniTask.findMany>>[number]>();
  try {
    const rows = await prisma.biomniTask.findMany({ where: { id: { in: ids } } });
    return new Map(rows.map((row) => [row.id, row]));
  } catch {
    return new Map();
  }
}

export async function findProjects(ids: string[]) {
  if (!ids.length) return new Map<string, Awaited<ReturnType<typeof prisma.biomniProject.findMany>>[number]>();
  try {
    const rows = await prisma.biomniProject.findMany({ where: { id: { in: ids } } });
    return new Map(rows.map((row) => [row.id, row]));
  } catch {
    return new Map();
  }
}

export async function findMessages(ids: string[]) {
  if (!ids.length) return new Map<string, Awaited<ReturnType<typeof prisma.biomniMessage.findMany>>[number]>();
  try {
    const rows = await prisma.biomniMessage.findMany({ where: { id: { in: ids } } });
    return new Map(rows.map((row) => [row.id, row]));
  } catch {
    return new Map();
  }
}

export type MirroredFileRow = {
  publicId: string;
  filename: string;
  mimeType: string | null;
  sizeBytes: bigint;
  purpose: string;
  createdAt: Date;
  projectId: string;
  taskId: string | null;
  platform: string;
};

/**
 * BiomniFile page, but only once every DatasetObject in the project has a
 * mirror row. Otherwise the caller keeps the legacy dataset list so a partial
 * copy cannot hide files.
 */
export async function coveredProjectFiles(input: {
  projectId: string;
  limit: number;
  before: { id: string; createdAt: Date } | null;
  after: { id: string; createdAt: Date } | null;
}): Promise<{ rows: MirroredFileRow[]; hasMore: boolean } | null> {
  try {
    const [datasets, mirroredDatasets] = await Promise.all([
      prisma.datasetObject.count({ where: { dataset: { projectId: input.projectId } } }),
      prisma.biomniFile.count({ where: { projectId: input.projectId, sourceKind: "dataset_object" } }),
    ]);
    if (datasets !== mirroredDatasets) return null;
    const total = await prisma.biomniFile.count({ where: { projectId: input.projectId } });
    if (datasets === 0 && total === 0) return null;
    const cursor = input.before || input.after;
    const cursorWhere = !cursor
      ? {}
      : input.before
        ? { OR: [{ createdAt: { lt: cursor.createdAt } }, { AND: [{ createdAt: cursor.createdAt }, { publicId: { lt: cursor.id } }] }] }
        : { OR: [{ createdAt: { gt: cursor.createdAt } }, { AND: [{ createdAt: cursor.createdAt }, { publicId: { gt: cursor.id } }] }] };
    const rows = await prisma.biomniFile.findMany({
      where: { projectId: input.projectId, ...cursorWhere },
      orderBy: [{ createdAt: "desc" }, { publicId: "desc" }],
      take: input.limit + 1,
      select: {
        publicId: true,
        filename: true,
        mimeType: true,
        sizeBytes: true,
        purpose: true,
        createdAt: true,
        projectId: true,
        taskId: true,
        platform: true,
      },
    });
    const hasMore = rows.length > input.limit;
    return { rows: hasMore ? rows.slice(0, input.limit) : rows, hasMore };
  } catch {
    return null;
  }
}

export async function findMirroredFileCursor(projectId: string, publicId: string) {
  try {
    return await prisma.biomniFile.findFirst({
      where: { projectId, publicId },
      select: { publicId: true, createdAt: true },
    });
  } catch {
    return null;
  }
}

export async function listResultFiles(taskId: string) {
  try {
    return await prisma.biomniResultFile.findMany({
      where: { taskId },
      orderBy: [{ createdAt: "desc" }, { publicResultId: "desc" }],
    });
  } catch {
    return [];
  }
}

export async function findResultFile(taskId: string, publicResultId: string) {
  try {
    return await prisma.biomniResultFile.findFirst({ where: { taskId, publicResultId } });
  } catch {
    return null;
  }
}
