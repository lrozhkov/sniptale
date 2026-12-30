# Storage state authority

## State classes

Use the first class that matches the required lifetime.

| Class | Decision |
| --- | --- |
| Advisory | Loss or reconstruction cannot affect correctness. Keep this state optional. |
| Disposable | One page or runtime instance needs the state only until that instance ends. |
| Session | Several instances need the state during one browser or extension session. Define expiry, stale entries and behavior when storage fails. |
| Authoritative | The domain depends on the accepted value beyond the shorter lifetimes. Define the mutation API, ordering, failure and recovery. Persist it only across the required boundaries. |

Give each class one writer and explicit failure behavior. Visibility and privilege do not determine the class. For a fallback cache, specify which backend wins, how to reconcile copies and what a restart loses.

## Owners

The [browser storage adapter](../../apps/extension/src/composition/persistence/infrastructure/browser-storage/index.ts) registers state domains. [Composition persistence](../../apps/extension/src/composition/persistence/) owns state across runtimes, durable schemas, migration fixtures and upgrades. Keep runtime-specific adapters in their runtime. Keep background records and codecs with their [background storage owners](../../apps/extension/src/background/storage/). Storage owners must not import feature implementations.

Use `StateManager` only for registered adapters that require key revisions and durable rejection of stale writes. Remove the previous authority in the same change. Keep secrets, short-lived capabilities, advisory logs and page state with their respective owners.

## Interface palettes

Store the mode in `sniptale-theme-preference`. The [palette owner](../../apps/extension/src/composition/persistence/interface-palette.ts) owns the local record `sniptale-interface-palettes`. The record contains a generation, a revision and the [versioned light and dark profiles](../../apps/extension/src/contracts/settings/interface-palette.ts). Each profile selects a preset and keeps separate edits for each preset. Derive the remaining colors with the [palette model](../../apps/extension/src/contracts/settings/palette-colors.ts).

Read palette versions 1 and 2. Convert version 1 in memory. For each Nature or Warm preset with edits in version 1, keep its original base with the `legacy: true` marker. This rule includes inactive presets. Reject this marker in version 1, in an empty set of edits or in other presets. When the user resets the last edit, remove the marker and use the current base.

Write and export version 2. Keep the existing settings transfer format. A read does not change the stored record. Use a build that supports both versions to restore a version 2 backup or read a version 2 record.

Require strict contrast for version 1. Version 2 can contain text with a contrast ratio from 3∶1 up to but excluding 4.5∶1. Check inactive edits too. Keep readers that support these values and the standard color controls after a rollback.

A read of a missing record returns the defaults. Preparation for editing can create the initial record. If one profile is invalid, the interface can show the valid profile and the default for the other mode. Do not write or export a repaired pair.

When the editor opens, it can wait up to three seconds for an unrelated write. It first reserves the shared transition to prevent a write after erasure. If erasure already holds or requests the transition, refuse the request immediately. Cancel a pending lock request when the wait expires. Do not queue a save or wait for a competing palette writer.

Check the generation, revision and applicable access rights before a change. A change to one profile increments the revision. A full palette reset creates a new generation. Reject a stale draft without overwriting the current profiles.

Apply edits to one preset. Use the current record for all other edits. Keep one previous profile in memory after the owner reports a successful change. Undo can restore the edits of the current preset and the previous selection in that mode. Require a separate approval if either result has a warning. Bind approval to the action, version, mode, presets and their exact edits. Check it again before the write. Never persist approval or the undo history.

Settings transfer treats both profiles as one optional field. Older backups can omit this field. Transfer the mode separately. Exclude local versions, session markers and [paint hints](runtime-contexts.md#interface-colors). If the record is absent, use a session marker to bind the import preview to the current state. Recheck the state at confirmation. A successful import of the pair creates a new generation.

Require approval for an actual replacement with a contrast warning. Bind it to the incoming pair, strategy, effective selection, conflict decisions and the current state. Check the digest again under the write permit before the first change. A file cannot supply approval.

Keep the mode, palette record and paint hint if the user keeps preferences during erasure. Otherwise, remove all three. Remove the import marker even when preferences remain.

## Admission and migration

The physical IndexedDB version of `sniptale-db` selects the upgrade path. See [generated project facts](../engineering/project-facts.md) for the current version. The [schema registry](../../apps/extension/src/composition/persistence/infrastructure/indexed-db/schema-contracts.ts) identifies each domain's logical contract and store class. Preserve durable stores through each supported migration. Only rebuildable data permits discard and reconstruction. Define restart or recovery for operational stores.

[Database opening](../../apps/extension/src/composition/persistence/infrastructure/indexed-db/core.ts) can write before an editor session exists. Complete cold admission under the exclusive erasure barrier before taking a mutation permit or starting a staged write. Never wait for cold admission while holding a transition permit. Release it and retry through the normal entry point. Connected Gallery cannot open the extension database.

1. [Check](../../apps/extension/src/composition/persistence/infrastructure/indexed-db/admission.ts) the database inventory, source version, stores, indexes and domain contracts. Refuse admission if enumeration fails. Reject missing migration paths, malformed contracts and future versions before opening the target.
2. Keep a [browser fixture](../../apps/extension/src/composition/persistence/infrastructure/indexed-db/fixtures/index.ts) and a continuous migration path for each released beta source. Each [migration step](../../apps/extension/src/composition/persistence/infrastructure/indexed-db/database-migrations.ts) specifies its versions, affected domains and stores, risk, backup coverage and space estimate.
3. Refuse an invalid estimate or insufficient space. If a step needs space, require a known available quota. Destructive plans return `backup-required`. Never enable destructive migration without complete backup coverage for the source version.
4. Run the [upgrade](../../apps/extension/src/composition/persistence/infrastructure/indexed-db/upgrade/core.ts) in one `versionchange` transaction. Enqueue migration and validation synchronously. Both callbacks must return `undefined`. Publish domain versions last. Abort on failure.
5. Check the opened database before admitting writers. For version changes, update the registry, descriptor and source and target fixtures. Check [opening](../../apps/extension/src/composition/persistence/infrastructure/indexed-db/core.lock.test.ts), [refusal](../../apps/extension/src/composition/persistence/infrastructure/indexed-db/admission.test.ts), deterministic results, [interruption and retry](../../apps/extension/src/composition/persistence/infrastructure/indexed-db/upgrade/core.test.ts), quota, backup and affected interfaces.

## Reset and recovery

[Gallery recovery](../../apps/extension/src/composition/library-admission.tsx) offers retry after refusal. Only corruption or an unsupported version permits a database reset with user approval. Never downgrade a future database. A reset removes the owned databases, asset files and preview cache. It preserves browser preferences.

Use `sniptale-video-db` only for alpha reset and erasure. Do not migrate or export alpha data. Record reset intent before removal. Check removal before clearing the journal. [Resume an interrupted reset](../../apps/extension/src/composition/persistence/infrastructure/indexed-db/core.recovery.test.ts) through recovery.

## Mutation rules

Keep `get`, `list`, `load` and `read` free of writes. Use explicit commands for repair, migration, reconciliation, expiry and backfill. Serialize each complete read, change and write through the domain owner. Keep the [writer inventory](../../apps/extension/src/composition/persistence/infrastructure/indexed-db/mutation-inventory.test.ts) current. Reload the authoritative value before each change. Check capabilities, leases, source identity, lifecycle and expected revisions before side effects.

Reject delayed writes after deletion, replacement or restore, even when an identifier returns. Preserve the [highest revision across deletion](../../apps/extension/src/composition/persistence/scenario/revisions.ts) or issue a fresh writer generation. Never accept a portable revision as local authority. A save cannot recreate a removed root. Require explicit creation or restoration.

Report authoritative write failures to the recovery owner. Restore the previous visible state after an optimistic update fails. Only advisory state may tolerate loss under an explicit policy. Check parallel writers, delayed writes, identity reuse and retries with controlled ordering.

## Identity and ownership

Distinguish a Library entry, its folder placement, the immutable bytes and their owners. Keep file and project trees separate. Several projects can use one source. Check each new binding against the source in the consuming transaction. Retain primary sources, recording mirrors and accepted external materials in that transaction. A failed attachment cannot promote a temporary source.

Include inactive variants, Undo, Redo, recovery drafts and private or shared resources in [retention checks](../../apps/extension/src/composition/persistence/assets/retention-index.ts). Derive reference keys from the stored document on write. Imported keys and usage lists cannot authorize deletion. An index proves absence only with complete coverage of the admitted writers.

## Compatibility

Keep physical rows, logical documents and archive layouts independently versioned. Read older formats through their declared codecs. Preserve missing optional fields and legacy replay behavior. Reject unsupported fields and incomplete history without rewriting the source.

- [Image](../../apps/extension/src/composition/persistence/image-workspaces/history-codec.ts) retains the history cursor and resource references across older and packed history formats.
- [Review](../../apps/extension/src/composition/persistence/review-workspaces/parser.ts) reads the baseline, current document and retained operations together. Use [narrow writes](../../apps/extension/src/composition/persistence/review-workspaces/delta-publication.ts) only if the head and affected rows prove all required references and revisions. Otherwise check the full workspace in the same transaction.
- [Montage](../../apps/extension/src/composition/persistence/projects/history-codec.ts) readers retain file and inline history. Video Review cannot open a Montage project. Release obsolete history files only after successful replacement.
- [Scenario](../../apps/extension/src/composition/persistence/scenario/editing-history.ts) keeps editing checkpoints separate from saved versions. Preserve the difference between absent and explicitly empty history.

## Publication and retry

Prepare immutable files before publishing their references. Keep a [ready journal](../../apps/extension/src/composition/persistence/assets/publication.ts) with the physical and logical claims. Commit related records, revisions, owners, references and checkpoints together. Recording publication also commits media and the completion outbox in the same database. On a logical failure, abort the transaction and wait for it to finish.

Acknowledge only committed work. For retry, check the operation identity, request data and the owner's current conditions. Return the recorded result for an exact admitted replay. Reject conflicting reuse. Preserve later metadata, Trash and consumed completion events. Keep original files until a durable record permits recovery.

## Deletion

[Trash](../../apps/extension/src/composition/persistence/library-lifecycle/trash.ts) retains the root, folder placement, references and bytes. When restoring temporary material, start a new retention period. Recover published work and repair retention before expiry. Stop destructive maintenance if repair fails. Expiry moves only eligible unused temporary entries to Trash. Automatic Trash cleanup requires separate consent.

For purge, lock affected projects in the same order. Recheck the revision that the user approved, lifecycle and [dependencies](../../apps/extension/src/composition/persistence/media-library/dependencies.ts) in the removal transaction. Remove only the uses that the confirmation covers. Refuse removal for busy owners, protected primary uses or uncertain evidence. Preserve independent outputs and externally used private resources. Commit logical removal and the intent to remove files together.

Before physical deletion, [recheck ownership](../../apps/extension/src/composition/persistence/assets/operations.ts) under the lifecycle lock. Include ready claims, shared references and pending rollback receipts. Keep the bytes and intent if evidence is incomplete. Retry failed cleanup without reversing committed work.

## Archive restoration

[Inspect the archive](../../apps/extension/src/workflows/media-hub-backup/v6/inspect.ts) before mutation. Check the layout, inventory, bounds, hashes, shared objects and references. Keep transport metadata separate from staged assets. Restore dependencies first and remap references through committed identities. Equal bytes alone cannot identify a source.

Duplicate creates independent roots. Skip requires usable dependencies. For replacement, check the existing root and protect external consumers. Commit each root with its [restore checkpoint](../../apps/extension/src/workflows/media-hub-backup/v6/restore-session.ts). After failure, retain completed roots and resume at the next incomplete root.

## Synchronization

For enrolled work, commit the local change and its [capture](../../apps/extension/src/composition/persistence/sync-capture/capture.ts) or deferred checkpoint together. Local writes need no network. Retain pending operations and retry schedules across restarts. Reuse the accepted encoding on retry. After an uncertain transfer, keep the logical operation and use a new physical attempt.

A [cached catalog](../../apps/extension/src/composition/persistence/sync-catalog/catalog-cache.ts) cannot authorize publication or deletion. Check the current remote inventory, dependencies and competing versions. Recheck content before restore or source release. A matching size cannot prove byte identity. Commit an incoming change with its receipt. Replay must preserve newer work.

Before changing a [wire format](../../apps/extension/src/workflows/sync-transfer/wire-record.ts), pause synchronization across the workspace. Update all readers before any writer publishes the new format. Check nested documents even when the outer version stays unchanged. Keep local data, pending work and remote history.

Resume with compatible clients. Refresh each catalog. Compare competing versions and their exports before resolving conflicts. See [runtime contexts](runtime-contexts.md) for coordination and [data handling](../security/data-handling.md) for access and retention.

## Recording recovery

After waiting for a recording lock, [check the original epoch](../../apps/extension/src/composition/persistence/recordings/recovery/storage.ts) before writing. Reject a late append from an earlier session. Acknowledge a block only after the [strict transaction](../../apps/extension/src/composition/persistence/recordings/recovery/transaction.ts) commits it with the session boundary. Publication retains the safety copy. Expiry and ordinary cleanup cannot discard it. Require explicit discard, authorized recording deletion or complete local erasure.

Recover playable content into a separate target. Keep the original blocks in order, including incomplete trailing data, for retry or raw download. Ordinary media backup excludes pending recordings and safety copies.

[Private voice history](../../apps/extension/src/composition/persistence/voice-input-history/index.ts) has its own recovery and erasure. Preserve retained audio after recognition failure and the raw transcript after correction failure. Voice history supplies neither project media nor provider authorization.

## Cursor trajectory blocks

Original [cursor blocks](../../apps/extension/src/composition/persistence/recordings/cursor-trajectory/store.ts) and [event blocks](../../apps/extension/src/composition/persistence/recordings/recording-events/store.ts) supply the recording facts. Keep derived interval indexes and authored cursor keys separate. Commit each block with its updated head. Accept identical retries and reject conflicting duplicates. Check continuity, hashes, counts and the head revision before finalization. Preserve the accepted prefix after failure.

Retirement blocks delayed starts and appends. Explicit restoration retains original bytes and issues a new writer generation.

Before preparing a history file, journal the source generations and expected metadata hash. [Publication recovery](../../apps/extension/src/composition/persistence/recordings/telemetry.ts) rechecks both. Keep the video and original blocks if preparation fails. Never let an old intent replace newer history.

## AI settings graph and alpha reset

[Graph commands](../../apps/extension/src/composition/persistence/ai-settings/graph-mutations.ts) own saved providers, model configuration and scenario selections. Voice preferences stay with their settings owner. Preserve manual properties, enabled state and explicit permission to try a retired model. Catalog facts constrain eligibility without granting access to sources, credentials or destinations. An operation failure cannot establish retirement.

Capture provider identity, configuration and credential revisions, scope and generation before a refresh. Keep network work outside the mutation permit. Reject stale results after a change, removal, recreation or newer refresh. [Reconciliation](../../apps/extension/src/composition/persistence/ai-settings/catalog-reconciliation.ts) preserves referenced and manually configured models. Only complete observations in the same scope establish absence. Before removing an unreferenced catalog model, require 30 days of absence and two observations at least 24 hours apart.

[Alpha reset](../../apps/extension/src/composition/persistence/ai-settings/alpha-reset.ts) records its own marker before clearing incompatible configuration and secrets. Clear dependent voice references and disable affected operations without changing the recognition backend. Preserve independent prompts, media, projects and unrelated settings. If reset fails, block only AI initialization until retry completes. Remove the marker last.

[Portable metadata](../../apps/extension/src/contracts/settings-transfer/model-metadata.ts) keeps blocked models disabled and omits local observations and catalog facts. Persist revisions and generations across worker restarts. A mounted choice and request approval expire with the interface. Another window cannot replace that choice. A remembered name grants no permission.

## Page recovery

The [background service](../../apps/extension/src/background/page-recovery/service.ts) keeps one opaque editing set per tab in `sniptale_page_recovery`. The session record `sniptale_page_recovery_claims` binds browser tab and document identities to private nonces and producer leases. Content cannot select these identities or read another tab's set.

Serialize complete operations. A replacement document or a user-approved discard invalidates the previous lease. Remove the private set before local Reset or Close. A failed write preserves the last acknowledged set. A failed deletion preserves current edits for an explicit retry.

Session proof survives a worker restart. A browser restart removes it and makes all previous sets unavailable. Never infer ownership from a URL, tab position or claim order. Keep the original expiry for unclaimed bytes.
