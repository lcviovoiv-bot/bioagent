# Agent task queue (2026-11-05)

Limit: 8 active children. Inactive agents are resumed with send_message as
slots free, so no completed worker stays idle.

| Agent (last task) | Next task |
|---|---|
| 825c7204 (tool boundary) | Offline tools batch 2: sequence/primer/digest functions not covered by batch 1; tests + boundary update |
| 6533de9c (UI tests) | UI dark/mobile screenshot pass; fix only visual bugs; no new palette |
| 432fd78f (main merge) | Verify b719 integration merge; full tsc + A1/worker tests; main ref not pushed |
| 01132a4f (worker hardening) | Real GCP timeout/recovery acceptance: timeout -> next execute 200; no leaked cgroup |
| 370d61ff (A1 e2e) | Extend harness for security/streaming edges; no duplicated tests |
| 4b967a8a (capture audit) | Compare remaining captured pages; report missing only |
| 054e825c (production verify) | Production split UI/SSE smoke after next build |
| 1a6966ac (tool catalog) | Verify catalog deployment + prompt size; no duplicate boundary |
| ae614ab9 (GCP R) | Audit dedicated R 4.5 env/package gaps; do not touch Tianhe production |

Active now: UI visual, main integration, a1.py kernel, Tianhe R chat, offline
tools batch 1, streaming robustness, security audit, R 4.5 validation.
