---
name: office-source-normalizer
description: Normalize raw Office primary sources for LLM-wiki when the input source is a pptx, docx, or xlsx file. Use this skill before wiki ingest so the agent can generate extracted artifacts, especially canonical.md, manifest.json, and structure.json under extracted/<source_id>/, while keeping the original raw file immutable.
---

# Office Source Normalizer

Use this skill when a primary source in `raw/inbox/` or `raw/processed/` is `pptx`, `docx`, or `xlsx`.

## Goals

- Keep the original Office file unchanged in `raw/`.
- Generate normalized extracted artifacts in `extracted/<source_id>/`.
- Make `canonical.md` the default file the LLM reads during ingest.
- Preserve traceability back to slide, paragraph, sheet, row, or cell-level locators.

## Default workflow

1. Run `node scripts/normalize-source.js --source <path>` when you want automatic routing.
2. Or run `node skills/office-source-normalizer/scripts/normalize-office-source.js --source <path>` directly.
3. Read the generated `manifest.json` for warnings.
4. Use `canonical.md` as the main ingest input.
5. Use `structure.json`, `tables/`, and `sheets/` only when the wiki update needs more detail.

## Output contract

Each normalized source should produce:

- `manifest.json`
- `canonical.md`
- `structure.json`

Optional outputs:

- `tables/*.csv`
- `sheets/*.csv`
- `images/` for future renderers

## Rules

- Do not modify the original Office file.
- Do not skip normalization and summarize the raw Office file directly.
- If warnings are present, carry those limitations into the wiki summary.
- Keep locators stable. Prefer `source_id#slide-03`, `source_id#paragraph-014`, or `source_id#sheet-revenue/A12:D28`.

## Implementation

- Primary script: `scripts/normalize-office-source.js`
- Core library: `scripts/lib/office-normalizer.js`
