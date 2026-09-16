# BioSkills 185 install (BioMaster subset)

BioGenius ships the **185 curated BioMaster bioskills** as a read-only upstream snapshot — not the full FI ~869 skills library.

## Location

```
upstream/biomaster/.opencode/bioskills/<skill-id>/SKILL.md
```

- **185** SKILL.md files (146 shipped + 39 proprietary `openclaw-*` catalog slots)
- Registry: `BIOMASTER_SKILLS` in `src/lib/pipelines/upstream-map.ts`
- **Do not** copy proprietary `openclaw-*` bodies into product runtime IDs; they remain alias→SKU mappings only (`FI_ALIAS_TO_SKU`).

## First-time install / refresh

```bash
# 1. Ensure upstream snapshot is present (vendored tree, not a git submodule in this repo)
ls upstream/biomaster/.opencode/bioskills | wc -l   # expect 185

# 2. Verify registry ↔ filesystem alignment
npm test -- tests/bioskills-install.test.ts

# 3. (Optional) Build JSON search cache for faster cold starts
npm run bioskills:index
# → data/bioskills-index.json
```

To refresh from upstream BioMaster `v2.0-alpha1`:

1. Update `upstream/biomaster/` per `upstream/README.md` (commit SHA in `UPSTREAM-SOURCE.txt`).
2. Re-run alignment tests and regenerate the JSON index if used.

Upstream SQLite equivalent (inside biomaster tree only):

```bash
make -C upstream/biomaster knowledge-seed
# → .opencode/knowledge/biomaster_skills.db (not committed)
```

## Product wiring

| Layer | Path | Role |
| --- | --- | --- |
| Registry | `src/lib/pipelines/upstream-map.ts` | 185 logical ids → Biomni domain + catalog SKU |
| Index | `src/lib/pipelines/bioskills.ts` | Parse SKILL.md frontmatter, search |
| Retrieve | `src/lib/agent/bioskills-retrieve.ts` | Map user query → SKU + top skills |
| API | `GET /api/bioskills?q=…` | Read-only search/list; `?meta=1` for counts |
| Draft plans | `src/lib/agent/engine.ts` | Attaches `upstreamBioskills` to draft params when matched |

## Counts (expected)

| Metric | Count |
| --- | ---: |
| `SKILL.md` on disk | 185 |
| `BIOMASTER_SKILLS` registry | 185 |
| Shipped (searchable) | 146 |
| Proprietary `openclaw-*` (catalog only) | 39 |

## License / honesty

BioMaster has no project LICENSE — bioskills are **reference knowledge** vendored for retrieval and plan drafting. Proprietary OpenClaw skill bodies stay upstream; BioGenius maps aliases to its own SKUs per `docs/openclaw-39-reimplementation.md`.
