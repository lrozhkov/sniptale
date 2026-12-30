# Platform patterns and tradeoffs

Update each exception when its use or assumptions change. Remove it when the shared pattern meets the same requirements.

## Page bootstrap and state

Use [`renderPageShell`](../../apps/extension/src/ui/page-bootstrap/page-bootstrap.tsx) for the page root, theme, locale and fatal errors. Keep routing, storage, transport and feature behavior outside entry points. Keep startup hooks local until another runtime needs the same policy. Give each state, effect and lifetime one owner. Combine separate hooks, stores or controllers only for overlapping ownership, duplicate behavior or measured cost.

The [default transport](../../apps/extension/src/platform/runtime-messaging/default-transport.ts) creates one transport on first use for existing callers such as [Image save](../../apps/extension/src/editor/document/file-actions/save.ts). Inject `RuntimeMessagingTransport` into new callers. Keep retries and runtime state with the caller. Remove the wrappers when the last permitted caller uses injection.

## Security tradeoffs

Without passphrase protection, the same browser profile holds encrypted secrets and their key. This reduces accidental disclosure of plain text. Anyone with the full profile can recover the secrets. Use [data handling](../security/data-handling.md) for protection and retention decisions.

Offscreen commands retain `capabilityToken` for compatibility. Expiry, generation and an unkeyed hash help detect stale, inconsistent or repeated payloads. Only the [browser's background sender identity](../../apps/extension/src/offscreen/runtime/sender-policy.ts) establishes the caller. Keep the sender check even if the payload format changes.

The [content UI](../../apps/extension/src/content/runtime/entrypoint/bootstrap.tsx) uses [open Shadow DOM](../../packages/platform/src/browser/shadow-dom/index.ts) for style isolation and inspection. The host page can inspect the tree. Move sensitive work to an isolated runtime if it requires protection from the page.

## History tradeoff

[`SnapshotHistory`](../../packages/foundation/src/history/snapshot-history.ts) stores strings for the Image editor and objects for [crop drawings](../../apps/extension/src/content/selection/selection-mode/ui/drawing-history.ts). It clones objects on entry and read. Each object can create a separate step. The drawing owner compares serialized documents before adding a step. Define equality and check cloning for each new snapshot type.

## Event history

The [event archive](../../apps/extension/src/composition/persistence/diagnostics/event-history.ts) must work when `sniptale-db` cannot open. Keep `sniptale-event-history` independent of product transactions and scans. The first successful append takes recent events from the bounded browser journals. A cross-runtime lock serializes appends and rotation. Reads do not repair the archive.

Loss of advisory history cannot authorize or block product work. [Local erasure](../../apps/extension/src/composition/persistence/privacy-erasure/participants.ts) must clear and check the history stores. Keep that check if the storage owner changes.
