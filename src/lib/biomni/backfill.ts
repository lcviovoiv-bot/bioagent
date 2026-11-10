/**
 * Copy existing rows into the Phylo entity tables.
 *
 * Default is a dry run. `--apply` upserts and can be run again: legacy ids are
 * the keys, and wallet / AnalysisPlan / TaskBill rows are counted before and
 * after and must match. This module never deletes a legacy row.
 */

import type { PrismaClient } from "@prisma/client";

import { extractToolCalls, payloadArtifacts, reviewFromPayload } from "@/lib/biomni/entity-map";
import {
  appendReview,
  mirrorAgentArtifact,
  mirrorConversation,
  mirrorDatasetObject,
  mirrorMessage,
  mirrorProject,
  mirrorProjectFile,
  type ConversationSource,
  type ProjectSource,
} from "@/lib/biomni/entity-store";

const PAGE = 200;

export type BackfillCounts = {
  projects: number;
  tasks: number;
  messages: number;
  toolCalls: number;
  files: number;
  results: number;
  reviews: number;
  artifactsWithoutTask: number;
};

export type BackfillReport = {
  dryRun: boolean;
  planned: BackfillCounts;
  tables: BackfillCounts | null;
  preserved: string;
};

export function assertBackfillTarget(databaseUrl: string, allowProductionPath: boolean): void {
  if (databaseUrl.includes("/opt/biogenius") && !allowProductionPath) {
    throw new Error(
      "DATABASE_URL points at /opt/biogenius. Take a backup with deploy/tencent-cloud/backup-db.sh, then re-run with --apply --allow-production-path.",
    );
  }
}

async function preservedFingerprint(db: PrismaClient): Promise<string> {
  const [wallets, ledger, plans, bills] = await Promise.all([
    db.userWallet.findMany({ select: { availableFen: true, frozenFen: true } }),
    db.walletLedger.count(),
    db.analysisPlan.count(),
    db.taskBill.count(),
  ]);
  const available = wallets.reduce((sum, row) => sum + row.availableFen, 0);
  const frozen = wallets.reduce((sum, row) => sum + row.frozenFen, 0);
  return JSON.stringify({ wallets: wallets.length, available, frozen, ledger, plans, bills });
}

async function tableCounts(db: PrismaClient): Promise<BackfillCounts> {
  const [projects, tasks, messages, toolCalls, files, results] = await Promise.all([
    db.biomniProject.count(),
    db.biomniTask.count(),
    db.biomniMessage.count(),
    db.biomniToolCall.count(),
    db.biomniFile.count(),
    db.biomniResultFile.count(),
  ]);
  const tasksWithReviews = await db.biomniTask.findMany({ select: { reviewsJson: true } });
  const reviews = tasksWithReviews.reduce((sum, row) => {
    try {
      const parsed = JSON.parse(row.reviewsJson) as unknown;
      return sum + (Array.isArray(parsed) ? parsed.length : 0);
    } catch {
      return sum;
    }
  }, 0);
  return { projects, tasks, messages, toolCalls, files, results, reviews, artifactsWithoutTask: 0 };
}

type Page<T> = (cursor: string | null) => Promise<T[]>;

async function eachPage<T extends { id: string }>(load: Page<T>, visit: (row: T) => Promise<void>): Promise<number> {
  let cursor: string | null = null;
  let count = 0;
  for (;;) {
    const rows = await load(cursor);
    if (!rows.length) return count;
    for (const row of rows) {
      await visit(row);
      count += 1;
    }
    if (rows.length < PAGE) return count;
    cursor = rows[rows.length - 1].id;
  }
}

function projectOf(row: { id: string; userId: string; name: string; description: string | null; createdAt: Date }): ProjectSource {
  return row;
}

export async function planBackfill(db: PrismaClient): Promise<BackfillCounts> {
  const planned: BackfillCounts = {
    projects: 0,
    tasks: 0,
    messages: 0,
    toolCalls: 0,
    files: 0,
    results: 0,
    reviews: 0,
    artifactsWithoutTask: 0,
  };
  planned.projects = await db.project.count();
  planned.tasks = await db.conversation.count();
  planned.messages = await db.message.count();
  await eachPage(
    (cursor) => db.message.findMany({
      where: cursor ? { id: { gt: cursor } } : {},
      orderBy: { id: "asc" },
      take: PAGE,
      select: { id: true, payload: true },
    }),
    async (message) => {
      planned.toolCalls += extractToolCalls(message.id, message.payload).length;
      planned.results += payloadArtifacts(message.payload).length;
      if (reviewFromPayload(message.id, new Date(0), message.payload)) planned.reviews += 1;
    },
  );
  planned.files += await db.projectFile.count();
  planned.files += await db.datasetObject.count();
  const outputFiles = await db.projectFile.findMany({ select: { uploadMethod: true, relPath: true } });
  for (const file of outputFiles) {
    const output = file.uploadMethod === "kernel" || (file.relPath || "").split("/").includes("out");
    if (output && (file.relPath || "").split("/").includes("out")) planned.results += 1;
  }
  const artifacts = await db.agentArtifact.findMany({ select: { id: true, runId: true } });
  planned.files += artifacts.length;
  if (artifacts.length) {
    const runs = await db.agentRun.findMany({
      where: { id: { in: [...new Set(artifacts.map((row) => row.runId))] } },
      select: { id: true, conversationId: true },
    });
    const withTask = new Set(runs.filter((run) => run.conversationId).map((run) => run.id));
    for (const artifact of artifacts) {
      if (withTask.has(artifact.runId)) planned.results += 1;
      else planned.artifactsWithoutTask += 1;
    }
  }
  return planned;
}

export async function applyBackfill(db: PrismaClient): Promise<void> {
  await eachPage(
    (cursor) => db.project.findMany({
      where: cursor ? { id: { gt: cursor } } : {},
      orderBy: { id: "asc" },
      take: PAGE,
      select: { id: true, userId: true, name: true, description: true, createdAt: true },
    }),
    async (project) => {
      await mirrorProject(db, projectOf(project), false);
    },
  );

  await eachPage(
    (cursor) => db.conversation.findMany({
      where: cursor ? { id: { gt: cursor } } : {},
      orderBy: { id: "asc" },
      take: PAGE,
    }),
    async (conversation) => {
      const project = conversation.projectId
        ? await db.project.findUnique({
            where: { id: conversation.projectId },
            select: { id: true, userId: true, name: true, description: true, createdAt: true },
          })
        : null;
      const source: ConversationSource = conversation;
      await mirrorConversation(db, source, project ? projectOf(project) : null);
    },
  );

  await eachPage(
    (cursor) => db.message.findMany({
      where: cursor ? { id: { gt: cursor } } : {},
      orderBy: { id: "asc" },
      take: PAGE,
    }),
    async (message) => {
      await mirrorMessage(db, {
        id: message.id,
        conversationId: message.conversationId,
        role: message.role,
        content: message.content,
        payload: message.payload,
        aiDisclosure: message.aiDisclosure,
        createdAt: message.createdAt,
      });
      const review = reviewFromPayload(message.id, message.createdAt, message.payload);
      if (!review) return;
      const conversation = await db.conversation.findUnique({ where: { id: message.conversationId } });
      if (!conversation) return;
      const project = conversation.projectId
        ? await db.project.findUnique({
            where: { id: conversation.projectId },
            select: { id: true, userId: true, name: true, description: true, createdAt: true },
          })
        : null;
      await appendReview(db, conversation, review, project ? projectOf(project) : null);
    },
  );

  await eachPage(
    (cursor) => db.projectFile.findMany({
      where: cursor ? { id: { gt: cursor } } : {},
      orderBy: { id: "asc" },
      take: PAGE,
      include: { project: { select: { id: true, userId: true, name: true, description: true, createdAt: true } } },
    }),
    async (file) => {
      await mirrorProjectFile(db, file, { userId: file.project.userId, project: projectOf(file.project) });
    },
  );

  await eachPage(
    (cursor) => db.datasetObject.findMany({
      where: cursor ? { id: { gt: cursor } } : {},
      orderBy: { id: "asc" },
      take: PAGE,
      include: { dataset: { select: { projectId: true, userId: true, project: { select: { id: true, userId: true, name: true, description: true, createdAt: true } } } } },
    }),
    async (object) => {
      await mirrorDatasetObject(
        db,
        {
          id: object.id,
          name: object.name,
          sizeBytes: object.sizeBytes,
          createdAt: object.createdAt,
          projectId: object.dataset.projectId,
          userId: object.dataset.userId,
        },
        projectOf(object.dataset.project),
      );
    },
  );

  await eachPage(
    (cursor) => db.agentArtifact.findMany({
      where: cursor ? { id: { gt: cursor } } : {},
      orderBy: { id: "asc" },
      take: PAGE,
    }),
    async (artifact) => {
      const project = await db.project.findUnique({
        where: { id: artifact.projectId },
        select: { id: true, userId: true, name: true, description: true, createdAt: true },
      });
      if (!project) return;
      await mirrorAgentArtifact(db, artifact, projectOf(project));
    },
  );
}

export async function runBackfill(db: PrismaClient, apply: boolean): Promise<BackfillReport> {
  const before = await preservedFingerprint(db);
  const planned = await planBackfill(db);
  if (apply) {
    try {
      await applyBackfill(db);
    } catch (error) {
      const message = error instanceof Error ? error.message : "backfill failed";
      if (message.includes("Biomni") || message.includes("does not exist") || message.includes("no such table")) {
        throw new Error(`Phylo tables are missing. Apply prisma/sql/20261110_biomni_entities.sql first. ${message}`);
      }
      throw error;
    }
  }
  const after = await preservedFingerprint(db);
  if (before !== after) {
    throw new Error("wallet, ledger, AnalysisPlan, or TaskBill changed during backfill; refusing to report success");
  }
  return { dryRun: !apply, planned, tables: apply ? await tableCounts(db) : null, preserved: after };
}
