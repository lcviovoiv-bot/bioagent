# Biomni task workflow integration — 2026-11-03

## User decision and frozen acceptance criteria
The user explicitly superseded the afternoon fixed draft/lock/approve flow and requested Biomni's workflow in the product. Default: one authenticated conversation/task, actual file inspection, dynamic contextual clarification, internal planning, tool/compute execution and real progress/artifacts. Plan mode is optional. It is not an extra approval obligation for every task. Specific warnings, resource admission and financial/credential/execution authorization remain enforced; blocked execution must be shown honestly rather than replaced by another pretend draft.

Acceptance: saved research answers reused; no fixed six-question requirement; task/plan creation claims need server evidence; default successful proposal attempts actual runtime admission without user lock; planMode=true performs no funding/execution; original authentication/request survives normal and clarification/SSE paths; replay remains side-effect-free; real run/job IDs and blocked reasons surfaced; no invented child tasks or progress; existing owner/file/input/budget checks remain in force; source and runtime configurations are not conflated. All new runtime tests use local DI or mock model providers, no actual paid model/compute calls. Deployment only after validation.

## Evidence
Official Quickstart describes task creation, files/skills, progress/tool activities, optional Plan, Results and Compute, followed by refinement in the same task. Official start-task schema supports initial_messages (starts immediately), plan_mode=false default; saved captures expose swarm_plan/child-tree separately from markdown swarm cards. Evidence source: ../phylo-lab-docs/api-reference/pages/start-task.md and ../evidence/swarm-plan-graph-20261103. These observations do not establish that arbitrary high-risk actions need no permission.

Production read-only incident: the airway assistant message cmw0pivyw000fgts7wpwf82rw had cards=[] and its conversation had no AnalysisPlan. Model prose claimed a draft but the server had no proposal. PR453 only changed model-policy ops/config, not task flow. Docs Help link fix is deployed at88d14521; broader flow changes are separate work in this ledger.

## Implementation and validation ledger
- Scientific dialogue bounded repair only for unsupported task-creation claims, preserving ordinary answers and genuine follow-up questions.
- Conversation-task starter binds owner/project/conversation, server marker and stable turn scope; internally pins then invokes existing A1 admission, with missing gates represented as blocked.
- Engine, authenticated request propagation, product ChatView, actual runtime event/result presentation and tests: in progress. Do not claim workflow integrated until these acceptance items pass.
