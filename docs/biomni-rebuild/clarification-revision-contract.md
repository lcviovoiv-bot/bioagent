# Clarification, plan revision and approval: proposed contract

This is an integration proposal, not a description of the current approval
path. Today a clarification claim, user message, assistant result, optional
plan binding and final card state are separate durable operations. The current
model has no direct clarification-to-plan-revision relation, and a clarification
answer does not itself invalidate an approval.

The clarification evidence reader proves only that one owner-scoped historical
card is `submitted`, has a valid original card, a complete outcome and canonical
answers matching its stored SHA-256. Its source tuple is conversation ID, card
ID, submission ID, and canonical-answers digest. The digest identifies the
canonical answer array, not question meaning, currentness, a claim generation,
plan, approval or authorization. It is not signed. A legacy incomplete or
ambiguous record has no evidence; it must not be silently repaired or promoted.
The endpoint is point-in-time and must never serve as a bearer approval token.

Before wiring a revision to an answer, the owning product and core lines must
decide which explicit plan/revision is affected and which later changes count as
superseding it. Conversation membership alone is not enough: a conversation can
contain several independent plans and runs. Preserve legacy unbound plans and
historical answers as unbound rather than inferring lineage by timestamp.

For a bound plan, a future atomic state transition needs all of the following:

1. Authenticate the owner and project, select an explicitly identified plan,
   run and revision, and re-read the submitted source and its trusted generation
   from the database. Never trust a client-supplied evidence object as authority.
2. Persist immutable source identity and input/revision digest as part of the
   plan/revision snapshot. Submission IDs provide idempotent replay only for
   identical canonical content; conflicting reuse must fail. A processing or
   recoverable-but-unfinished claim is not a submitted source.
3. Define a linearization point shared by a new relevant claim and approval:
   a transactionally fenced generation or equivalent row lock/CAS must make one
   win. On a newer answer, affected pending approvals become unusable and an old
   hash/revision cannot be approved. Approval must re-check ownership, current
   generation, plan snapshot, revision and budget in its own transaction.
   A post-commit best-effort invalidation leaves a race and is insufficient.
4. Core execution and billing must enforce the same binding at queue/dispatch,
   handle worker lease and cancellation races, and distinguish pre-execution
   invalidation from already dispatched or outcome-unknown work. Do not erase
   historical approval records, release funds or claim cancellation merely
   because new clarification arrived; use the existing reconciliation rules.
5. Recovery must reconcile the persisted user turn, result, plan binding and
   claim generation without re-running effects. Replays, concurrent claims,
   owner revocation, process death and ambiguous outcomes must fail closed.
   Schema changes and migrations require coordinated core review and tests.

Required integration evidence includes real answer-triggered updates (not a
fixture directly editing a plan), concurrent claim versus approve, duplicate
and conflicting submissions, old and new revisions, ownership changes, crash
recovery and execution/billing outcomes. Until those core changes are wired and
verified, the evidence endpoint is only a read-only provenance primitive.
