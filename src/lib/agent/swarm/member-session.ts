/**
 * The member session: a swarm member is an ordinary `Conversation`.
 *
 * Upstream has no member table at all. `/v2/agent/{sid}/child-tree` returns
 * `session_id` as the node key and `parent_session_id` as the edge, so a child
 * task *is* a session; the tree is a `parentSessionId` chain. S2 wrote member
 * output into `SwarmMember.resultText` only because no session existed yet. This
 * module is the other half: when a member is dispatched, a child session is
 * created, and when it finishes, its answer becomes that session's assistant
 * message. After that the ledger row carries *scheduling* state and nothing else.
 *
 * Why the message and not a column: `child-tree` is a read of sessions, and a
 * session with no messages is indistinguishable from a session that was created
 * and never ran. Writing the answer into the session is what makes "open the
 * child and read what it found" true, instead of a second place to look.
 *
 * The payload is the part a column used to hold: the trace (including the member's
 * own `score` entry, which round selection reads) and the failure code. It is
 * keyed by `source: "swarm_member"` so that anything else written into a child
 * session later (a synthesis note, a user follow-up) cannot be mistaken for the
 * member's answer — the reader takes the last message *with that marker*, not the
 * last message.
 */

/** Discriminator on `Message.payload`. Never change without migrating readers. */
export const MEMBER_MESSAGE_SOURCE = "swarm_member";

/** The role a member's answer is stored under. */
export const MEMBER_MESSAGE_ROLE = "assistant";

export type MemberTraceEntry = { kind: string; text: string };

export type MemberMessagePayload = {
  source: typeof MEMBER_MESSAGE_SOURCE;
  memberId: string;
  swarmRunId: string;
  nodeName: string;
  ordinal: number;
  round: number;
  status: "done" | "error" | "skipped";
  errorCode: string;
  trace: MemberTraceEntry[];
};

/** Raised when a run is dispatched without its root session. Pump maps it to 409. */
export class SwarmRootSessionMissing extends Error {
  constructor(conversationId: string) {
    super(`swarm root session ${conversationId || "(none)"} is missing`);
    this.name = "SwarmRootSessionMissing";
  }
}

/**
 * Display name of a member session.
 *
 * `child-tree` renders `session_name`, and the tree is read left to right by a
 * human, so the plan node name comes first and the fan-out discriminator second.
 * The round is part of the name because every round instantiates *new* members
 * (a round-2 member is a different session with a `builds_on` edge, not the same
 * session re-run) — without it the tree shows two identical siblings.
 */
export function memberSessionTitle(member: { nodeName: string; suffix: string; round: number }): string {
  const suffix = member.suffix ? ` · ${member.suffix}` : "";
  const round = member.round > 1 ? ` · R${member.round}` : "";
  return `${member.nodeName}${suffix}${round}`;
}

/** Build the `payload` JSON for the member's answer message. */
export function memberMessagePayload(input: {
  memberId: string;
  swarmRunId: string;
  nodeName: string;
  ordinal: number;
  round: number;
  status: "done" | "error" | "skipped";
  errorCode: string;
  traceJson: string;
}): string {
  let trace: MemberTraceEntry[] = [];
  try {
    const parsed = JSON.parse(input.traceJson || "[]");
    if (Array.isArray(parsed)) {
      trace = parsed.filter(
        (entry): entry is MemberTraceEntry =>
          Boolean(entry) && typeof entry === "object" && typeof (entry as { kind?: unknown }).kind === "string",
      );
    }
  } catch {
    trace = [];
  }
  const payload: MemberMessagePayload = {
    source: MEMBER_MESSAGE_SOURCE,
    memberId: input.memberId,
    swarmRunId: input.swarmRunId,
    nodeName: input.nodeName,
    ordinal: input.ordinal,
    round: input.round,
    status: input.status,
    errorCode: input.errorCode,
    trace,
  };
  return JSON.stringify(payload);
}

export type MemberSessionResult = {
  /** The member's answer (`""` when it failed, which is what the column held too). */
  resultText: string;
  /** Trace as the JSON text `select.ts` reads — same shape the column had. */
  traceJson: string;
  status: "done" | "error" | "skipped" | "";
  errorCode: string;
};

const EMPTY_RESULT: MemberSessionResult = { resultText: "", traceJson: "[]", status: "", errorCode: "" };

/**
 * Read one message back into the shape the scheduler expects.
 *
 * A message that is not marked `swarm_member` yields `null` rather than an empty
 * result: "not the member's answer" and "an answer that happens to be empty" must
 * stay distinguishable, otherwise a later synthesis message could silently become
 * the score source for round selection.
 */
export function readMemberSessionResult(message: { content: string; payload: string }): MemberSessionResult | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(message.payload || "{}");
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const payload = parsed as Partial<MemberMessagePayload>;
  if (payload.source !== MEMBER_MESSAGE_SOURCE) return null;
  const status = payload.status === "done" || payload.status === "error" || payload.status === "skipped" ? payload.status : "";
  const trace = Array.isArray(payload.trace) ? payload.trace : [];
  return {
    resultText: message.content ?? "",
    traceJson: JSON.stringify(trace),
    status,
    errorCode: typeof payload.errorCode === "string" ? payload.errorCode : "",
  };
}

/** The minimal message reader this module needs; keeps tests free of Prisma. */
export type MemberMessageReader = {
  message: {
    findMany(args: {
      where: { conversationId: { in: string[] }; role: string };
      orderBy: { createdAt: "asc" };
      select: { conversationId: true; content: true; payload: true };
    }): Promise<{ conversationId: string; content: string; payload: string }[]>;
  };
};

/**
 * The member answer for each child session, keyed by conversation id.
 *
 * One query for every member of the round, not one per member: a round can hold
 * up to `maxAgents` members and the pump re-reads members on every step.
 * `createdAt` ascending means the last marked message for a conversation wins, so
 * a retried writer cannot make an older answer authoritative.
 */
export async function loadMemberSessionResults(
  db: MemberMessageReader,
  conversationIds: string[],
): Promise<Map<string, MemberSessionResult>> {
  const out = new Map<string, MemberSessionResult>();
  const ids = [...new Set(conversationIds.filter(Boolean))];
  if (ids.length === 0) return out;
  const messages = await db.message.findMany({
    where: { conversationId: { in: ids }, role: MEMBER_MESSAGE_ROLE },
    orderBy: { createdAt: "asc" },
    select: { conversationId: true, content: true, payload: true },
  });
  for (const message of messages) {
    const result = readMemberSessionResult(message);
    if (result) out.set(message.conversationId, result);
  }
  return out;
}

/** Never-undefined accessor: a member without an answer reads as empty, not as null. */
export function resultFor(results: Map<string, MemberSessionResult>, conversationId: string): MemberSessionResult {
  return results.get(conversationId) ?? EMPTY_RESULT;
}

/** The minimal writer this module needs to remove a tree; keeps tests free of Prisma. */
export type MemberSessionRemover = {
  conversation: {
    findMany(args: {
      where: { userId: string; OR: Array<{ parentSessionId: string } | { rootSessionId: string }> };
      select: { id: true };
    }): Promise<{ id: string }[]>;
    deleteMany(args: { where: { id: { in: string[] }; userId: string } }): Promise<{ count: number }>;
  };
  swarmRun: {
    deleteMany(args: { where: { conversationId: string; userId: string } }): Promise<{ count: number }>;
  };
};

/**
 * The other end of the lifecycle: dispatch creates member sessions, deleting the
 * thread must remove them.
 *
 * `parentSessionId` / `rootSessionId` are plain columns with no foreign key, so a
 * cascade never happens on its own. The consequence of forgetting this is worse
 * than dangling rows: both the sidebar and search filter on
 * `parentSessionId: null`, so an orphaned member is *unlistable* — a finished
 * 60-member run would vanish while its messages stayed on disk forever.
 *
 * The ledger goes too (`SwarmMember` / `SwarmRound` cascade from `SwarmRun`):
 * its rows reference those sessions by id and would otherwise read back as
 * members with no answer. Messages cascade from the conversation itself.
 *
 * Callers pass their own transaction client; this must not commit on its own, or
 * a half-deleted tree could survive a failed delete.
 */
export async function deleteMemberSessions(
  tx: MemberSessionRemover,
  rootId: string,
  userId: string,
): Promise<number> {
  const children = await tx.conversation.findMany({
    // Both edges on purpose: `parentSessionId` is the direct edge, `rootSessionId`
    // also catches anything deeper in the same tree if nesting ever appears.
    where: { userId, OR: [{ parentSessionId: rootId }, { rootSessionId: rootId }] },
    select: { id: true },
  });
  const ids = children.map((child) => child.id).filter((id) => id !== rootId);
  if (ids.length > 0) {
    await tx.conversation.deleteMany({ where: { id: { in: ids }, userId } });
  }
  await tx.swarmRun.deleteMany({ where: { conversationId: rootId, userId } });
  return ids.length;
}
