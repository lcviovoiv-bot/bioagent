---
name: verify-bioagent
description: Typecheck BioAgent and run the four guard tests for public GEO copy, production gates, additive SQLite, and formal-use catalog status. Use before changing those checks.
---

# Verify BioAgent

Install dependencies with `npm ci` when `node_modules` is missing. From the repository root, run:

```bash
npx tsc --noEmit
npx tsx --import ./scripts/test-env.ts --test --test-concurrency=1 --test-skip-pattern "public capability catalog" tests/geo-public.test.ts tests/production-gates.test.ts tests/sqlite-additive.test.ts tests/formal-use.test.ts
```

`npx tsc --noEmit` exits 0 when typecheck passes. The test command exits 0 when every test it runs passes.
The skipped suite locks a false Tianhe label on in-process SKUs until the registry proposal splits place from claim.

Do not deploy.
Do not merge, including draft 140.
Do not SSH to production.
