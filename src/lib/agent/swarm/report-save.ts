/**
 * Production implementation of `SwarmReportSaver`.
 *
 * The report is a normal produced file, so it goes through the same publication
 * path as every other generated artifact (`registerPublishedFile`): the results
 * dock lists it, the download route serves it, and republishing the same run
 * updates one row instead of piling up duplicates. Inventing a second store for
 * one markdown file would mean a second set of access rules — exactly the kind of
 * drift `files-publish.ts` was written to stop.
 *
 * The filename is derived from the run id and therefore stable. That is the
 * idempotency key: a retried synthesis overwrites the same `ProjectFile` row
 * rather than leaving an orphan behind.
 */
import { publishedRelPath, registerPublishedFile } from "@/lib/files-publish";
import type { SwarmReportSaver } from "./pump";

export function publishSwarmReport(): SwarmReportSaver {
  return async ({ run, text }) => {
    const name = `swarm-report-${run.id}.md`;
    // A swarm belongs to a task; when the parent has no conversation (API-driven
    // run) the swarm id is its own scope, so two swarms never share a folder.
    const conversationId = run.conversationId || `swarm_${run.id}`;
    const relPath = publishedRelPath({
      userId: run.userId,
      projectId: run.projectId,
      conversationId,
      name,
    });
    const file = await registerPublishedFile({
      userId: run.userId,
      projectId: run.projectId,
      relPath,
      name,
      mime: "text/markdown; charset=utf-8",
      bytes: Buffer.from(text, "utf8"),
      sourceRef: `swarm-report:${run.id}`,
      uploadMethod: "agent",
    });
    return file.fileId;
  };
}
