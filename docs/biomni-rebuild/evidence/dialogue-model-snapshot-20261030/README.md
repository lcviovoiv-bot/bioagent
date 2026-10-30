# Ordinary scientific dialogue model snapshot

This change is based on PR #396 head `6cb9d0a1b342f1b11049bb4d1f0affc8c90fc5e8` and requires its merge first. The ordinary scientific-dialogue turn resolves one model config, writes an allowlisted snapshot to the initiating user message before dispatch, and passes that same config to every model round. A failed snapshot write prevents that model dispatch. This is not the A1 run policy, a billing record, or proof a provider received a request. It does not bind an individual AgentRun to the precise turn.

The SHA-256 hash identifies only the serialized safe snapshot fields. Endpoint, provider-side model revision, credentials, environment and headers are intentionally excluded; the hash is not a complete deployment identity. Provider defaults unknown to the application are represented by null. A snapshot can remain when cancellation or a later failure prevents a model request or response. Existing messages have no retroactive snapshot. A model identifier that contains the configured API key is rejected before dispatch.

Local light verification: `node --import <tsx loader> --test --test-concurrency=1 tests/dialogue-model-snapshot.test.ts`: 2/2. No real provider or production data was used.

Tianhe handoff: checkout this PR head on an isolated checkout with the repository lockfile dependencies and its generated Prisma client. Use a fresh isolated SQLite test database; never use production data, real keys, or network provider calls. Run:

```
node --import tsx --test --test-concurrency=1 tests/dialogue-model-snapshot.test.ts tests/scientific-dialogue.test.ts tests/chat-memory.test.ts
npx tsc --noEmit
```

Record exact checked-out SHA, dependency and Prisma versions, test outcomes, and any existing test failures. The chat-memory suite creates and removes its own `prisma/chat-memory.db`; run only in an isolated checkout. The full suite and typecheck were not run locally. Keep A1 disabled and do not change production configuration.
