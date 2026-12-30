# Implementation rules

Use the [source map](../architecture/repository-overview.md) to find the owner. See [code quality](../tooling/code-quality.md) for gates and exceptions and [QA wrappers](../tooling/wrapper-summary.md) for execution.

## Ownership selection

Choose the narrowest owner that can enforce the required behavior. Use [code organization](../architecture/code-organization.md) for placement and [runtime contexts](../architecture/runtime-contexts.md) for coordination. Refactor first only if a change crosses or weakens a boundary. Reconsider the plan if a fix reaches additional owners, contracts or writers.

- Keep production `fabric` value imports in `apps/extension/src/editor/`. Keep the vendor adapter in `apps/extension/src/editor/fabric/vendor/`.
- Keep `dompurify` value imports in the platform HTML and SVG sanitizers. In `apps/extension/src/content/`, load `jszip` dynamically. Use type-only imports for types. See the [dependency rules](../../.dependency-cruiser.cjs).
- Follow the [public-surface rules](../architecture/code-organization.md#public-surfaces). Create mutable services with explicit dependencies. Inject the factory into new callers.
- Keep an existing lazy facade only for a registered compatibility consumer. Keep dependencies, caller policy and lifetime decisions explicit.

## Boundary values

Receive JSON, storage, IPC, ZIP, browser, DOM, process and network input as `unknown`. Parse it at the receiving boundary. Casts, `any`, coercion and suppressions cannot establish input validity. Product code must not use [`as never`](../../tooling/qa/guards/boundaries/boundary-casts/check.mjs). Handle each case and pass the remaining value to a function that accepts `never`. If a new case makes that call fail typechecking, handle the case.

Use `as const` objects with union types for shared contract values. The [contract guard](../../tooling/qa/guards/product-contracts/contracts/contract-enum-guard.mjs) rejects enum declarations in production TypeScript under `apps/extension/src/contracts/` and `packages/runtime-contracts/src/`.

Read `JSON.parse` results as `unknown`. Narrow `event.detail` in the event adapter. For example, check a message's operation, sender and fields before you call a privileged service. On refusal, leave state unchanged.

Use typed messages and the [background authorization rules](../architecture/runtime-contexts.md#background). Follow [data handling](../security/data-handling.md) for credentials, diagnostics and retention. Use `@sniptale/platform/observability/logger` for product logs.

Do not use `eval` or the `Function` constructor. Render text as text. The [React rule](../../.oxlintrc.json) prohibits `dangerouslySetInnerHTML` even for sanitized input. Only the [HTML sanitizer](../../packages/platform/src/security/sanitizers/html.ts) can assign `innerHTML` from `sanitizeHtmlFragment`.

## State, persistence, and async safety

Follow [storage authority](../architecture/storage-state-authority.md). Give one owner responsibility for commit, cancellation and cleanup. For a reachable partial commit, define rollback or compensation. Otherwise return a typed failure or follow the owner's documented fallback.

Handle each promise. Await it, return it to the caller or give the background operation an explicit error handler. Check for stale results when concurrent work can finish in a different order and change the outcome. Use a revision from the state owner for ordering.

## UI, i18n, and design

Follow the [design principles](../design.md) and [localization rules](../architecture/i18n-architecture.md). For each floating surface, use one owner for placement, dismissal, focus, theme, pointer blocking and restoration. Check reachable states, including the first visible render after restoration.

## Code shape

Follow the [source rules](../tooling/code-quality.md#source-rules) for names, formatting, types and lint. Evaluate each owner's responsibilities, dependencies, public contract, state, effects, recovery paths, control flow and cohesion.

- `Split` when current behavior has independent reasons to change or needs a dependency boundary.
- `Consolidate` files that belong to one owner and change for the same reason.
- `Keep` a boundary when it protects an independent contract, adapter or runtime.

Follow forwarding chains to the implementation. File count and a single consumer alone cannot determine placement. Keep an operation that coordinates messages, transports or stores in a named workflow. Avoid distributing a single broad responsibility across adjacent helpers.

After a move, check for cycles, competing authority, new forwarding layers, dead exports and oversized public interfaces. Keep privileged operations outside UI owners. Check required ordering, failure, rollback and cleanup.

Use JSDoc for public contracts. Reserve comments for invariants, platform behavior, protocol boundaries and tradeoffs. Remove obsolete commented code.

## Proof selection

Choose tests from the changed behavior, risk and consumers. Exercise indirect consumers of a shared contract. Follow [parser proof](../architecture/parser-architecture.md#diagnostics-and-proof) for parser changes. Cover applicable refusal, duplicate, replay, stale result, rollback and restore paths.

For new runtime code, identify the test that exercises the public operation before you add a file. Use an adjacent test or the existing [test map](../../tooling/qa/proof/focused-coverage/focused-coverage-owner-map.mjs). Check [test selection and coverage](../tooling/code-quality.md#coverage-and-assurance) in the checkpoint log. A skipped or deferred test gives no local evidence.

The change-risk report routes reviews. Test discovery uses the changed files and their owners. If it misses a required consumer, exercise that consumer and fix the mapping. A cost estimate cannot reduce required coverage.

For a missed defect, reproduce the failure before correction. Explain the gap. Add a general guard only for a repeatable, low-noise signature.

### Video editor parity

Include every editor action in the CLI and MCP contract. Identify the corresponding command and its validation owner. Preserve permission and project version checks. Follow the [editor checklist](../architecture/video-editor-layering.md#agent-access). Update help and the packaged editor skill with the command. Record the observed results for both clients.

### Persistence concurrency

Trace all writers, including opening, recovery and queued work. Check parallel changes, late writes after deletion or restore, reuse of an identity and retries after failure or refusal.

Record the invariant and named test for each applicable case. Explain each exclusion. Control event order directly. Include deletion followed by recreation when the identity or revision can repeat. Check that checkpoint executes the tests through affected-test discovery or the existing owner map.
