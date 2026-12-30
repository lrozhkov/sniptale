# Parser architecture

The [snapshot entry point](../../apps/extension/src/content/parser/dom-tree-parser/snapshot/index.ts) waits for accessible frames before synchronous parsing. The shared types belong to `@sniptale/runtime-contracts/dom-tree`.

1. `buildPageSnapshot` calls `resolvePageProfile`. It captures the page context, candidate roots and traces in a `CapturedPageSnapshot`.
2. [`parseCapturedPage`](../../apps/extension/src/content/parser/pipelines/parse-page/index.ts) selects a pipeline from the profile. It scores normalized documents from candidate roots. If no candidate supplies a document, it uses the snapshot's virtual root.
3. Projectors use the same `ParsedDocument` for AI selection, JSON, Markdown and edits to the source page.

Keep detection in `page-profile` and shared extraction in pipelines and extractors. Use the conservative fallback for unknown pages. Prefer direct extractors for stable vendor markup. Keep TreeWalker behind the backend contract. Do not add implicit `canParse()` routing. Use the [live DOM adapter](../../apps/extension/src/content/parser/pipelines/compatibility/live-dom.ts) for legacy callers. Pass the captured page context to normalization. Do not read `window.location` there.

## Edits to the source page

Allow export only for content with low confidence. Before a provider request, [bind each selected field or cell](../../apps/extension/src/content/overlay/ai/pick/controller/submit/review-targets.ts) to one editable target. Check the parser marker and the selected value. For a field without a matching marker, use a selector from `TargetRef` or a stable legacy selector. Require one connected match with the exact normalized text.

Before review and again at confirmation, check the original element, its connection, markup and value. Skip missing or stale targets. Never apply a reviewed change to a replacement element. Apply valid selections through the [history owner](../../apps/extension/src/content/overlay/ai/pick/controller/submit/history.ts). Keep the review open if no change applies.

## Diagnostics and proof

[Diagnostic export](../../apps/extension/src/content/parser/export-manager/diagnostics/core.ts) retains `page-profile.json`, `detector-trace.json`, `root-selection.json`, `payload-trace.json`, `pipeline-trace.json` and `parser-tree.json`.

- For routing changes, check profile selection, pipeline selection, a miss and a downgrade.
- For contract changes, check [projector parity](../../apps/extension/src/content/parser/pipelines/projector-semantic-parity.test.ts) and each affected consumer, including indirect consumers.
- For edits, check [target binding](../../apps/extension/src/content/overlay/ai/pick/controller/submit/review-targets.test.ts) and [application](../../apps/extension/src/content/overlay/ai/pick/controller/submit/apply.test.ts). Include valid, missing, changed and replaced targets.
