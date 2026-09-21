import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { lexicalScore, normalizeQuery } from "@/lib/agent/text";

/**
 * L1/L2 self-improvement store.
 *
 * Every failed job is sedimented into a lesson file (postmortem: symptom,
 * evidence, root cause, suggested param patch). Lessons are knowledge, not
 * behavior — they are written immediately (fail-closed diagnosis, no LLM on
 * the finalize path) and become retrievable by the plan/debug roles right
 * away. Promotion or curation of knowledge goes through the ops change-request
 * queue (L4) with human approval.
 */

/** Tests may redirect the store; production/dev default to <cwd>/data/lessons. */
export const LESSONS_ROOT = process.env.BIOGENIUS_LESSONS_ROOT
  ? join(process.env.BIOGENIUS_LESSONS_ROOT)
  : join(process.cwd(), "data/lessons");

export type LessonMeta = {
  jobId: string;
  pipelineId: string;
  signature: string;
  source: "rule" | "llm";
  createdAt: string;
};

export type Lesson = LessonMeta & {
  file: string;
  title: string;
  markdown: string;
};

/** Deterministic per-job filename — the idempotency key for L1. */
export function lessonFileForJob(root: string, jobId: string): string {
  return join(root, `${jobId}.lesson.md`);
}

export function lessonExistsForJob(root: string, jobId: string): boolean {
  return existsSync(lessonFileForJob(root, jobId));
}

/** Metadata is embedded as a single HTML comment — grep-able, human-readable. */
export function metaComment(meta: LessonMeta): string {
  return `<!-- biogenius-lesson ${JSON.stringify(meta)} -->`;
}

export function parseLessonMeta(content: string): LessonMeta | null {
  const m = content.match(/<!-- biogenius-lesson (\{.*?\}) -->/);
  if (!m) return null;
  try {
    const meta = JSON.parse(m[1]) as LessonMeta;
    if (!meta.jobId || !meta.signature) return null;
    return meta;
  } catch {
    return null;
  }
}

export function writeLesson(
  root: string,
  input: { jobId: string; pipelineId: string; signature: string; title: string; markdown: string; source: "rule" | "llm" },
): string {
  mkdirSync(root, { recursive: true });
  const file = lessonFileForJob(root, input.jobId);
  const meta: LessonMeta = {
    jobId: input.jobId,
    pipelineId: input.pipelineId,
    signature: input.signature,
    source: input.source,
    createdAt: new Date().toISOString(),
  };
  const body = `${metaComment(meta)}\n# ${input.title}\n\n${input.markdown.trim()}\n`;
  writeFileSync(file, body, "utf8");
  return file;
}

function readLessonFile(root: string, file: string): Lesson | null {
  const full = join(root, file);
  try {
    const raw = readFileSync(full, "utf8");
    const meta = parseLessonMeta(raw);
    if (!meta) return null;
    const withoutMeta = raw.replace(/<!-- biogenius-lesson \{.*?\} -->\n?/, "");
    const title = withoutMeta.match(/^# (.+)$/m)?.[1] ?? meta.jobId;
    return { ...meta, file: full, title, markdown: withoutMeta };
  } catch {
    return null;
  }
}

/** All sedimented lessons, newest first. */
export function readLessons(root: string = LESSONS_ROOT): Lesson[] {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isFile() && d.name.endsWith(".lesson.md"))
    .map((d) => readLessonFile(root, d.name))
    .filter((l): l is Lesson => l !== null)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

/** L2 retrieval: lexical search over the lesson store (no vector index needed at this size). */
export function searchLessons(
  query: string,
  opts: { limit?: number; pipelineId?: string; root?: string } = {},
): (Lesson & { score: number })[] {
  const { limit = 5, pipelineId, root = LESSONS_ROOT } = opts;
  const q = normalizeQuery(query);
  if (!q) return [];
  return readLessons(root)
    .map((lesson) => {
      let score = lexicalScore(q, [lesson.title, lesson.jobId, lesson.signature], [
        lesson.markdown,
        lesson.pipelineId,
      ]);
      if (pipelineId && lesson.pipelineId === pipelineId) score += 15;
      return { ...lesson, score };
    })
    .filter((l) => l.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
