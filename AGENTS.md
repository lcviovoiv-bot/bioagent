<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## UI style

Any new UI must follow `docs/ui-style-guide.md`: use the semantic tokens in
`src/app/globals.css`, keep green as the only action/status accent, reuse
`src/components/ui` primitives, and verify both light and dark themes. Do not
introduce a new palette, purple/blue AI gradients, or glass panels.
