# Persistence contracts

The Montage sections describe the stored project format and how the former editor used it. Video Review does not open Montage projects.

Explicit media backup v6 writes `library-folders-v4` when the admitted inventory includes quick-edit project metadata. Readers retain layouts `library-folders-v1`, `library-folders-v2` and `library-folders-v3`. V4 uses the V3 shared-object profile and resource limits. Legacy layouts cannot carry project metadata.

Payload envelopes reference one declared JSON payload and bounded PNG objects for authored video-review and montage window-header favicons. Review history, including redo, and opaque legacy recovery keep their logical formats. Check JSON and favicon transport objects directly from ZIP.

Exclude them from OPFS staging, ready journals, retained asset IDs and Library publication.

Canonical root publishers retain their existing mutation and resource authority. This archive transport does not change database stores. Envelope/manifest/catalog JSON has a 4 MiB bound. Each expanded root has a 128 MiB bound, including repeated favicon hydration and JSON sidecars. Expanded archive metadata has a 512 MiB bound.

Depth remains 64 and the existing ZIP entry/byte profiles remain authoritative. Domain text bounds and the Scenario history owner bound remain independent. Out-of-profile exports refuse without truncating local history. Old clients refuse an unsupported layout at the manifest discriminator before restore.

V3 and V4 have an explicit bounded `sharedObjects` table with physical path, SHA256, size and MIME. Each shared reference preserves its root-local object ID and filename and names only a table row. A row must have one admitted direct root reference as its physical anchor and at least one shared consumer. Inspection admits each typed domain resource role, the exact physical inventory, and each shared reference separately. It hashes each shared entry once before staging.

Undeclared or unused rows, alias chains, missing anchors and conflicting size/MIME/digests refuse before mutation. Export hashes actual immutable bytes through one operation-local registry after payload encoding. Selected readable files remain even when equal, while internal copies may reuse their declared entry. JSON payloads and sidecars use ZIP compression. Expanded limits remain unchanged.

Restore retains root-local OPFS staging and existing per-root claims. Thus, failure of a later root cannot discard an already committed root's objects. This archive layout requires no database migration.

`sniptale-db` is the shared product database. Its physical IndexedDB version selects the migration path. Each `schema_contracts` row identifies the logical format required by one domain owner. The current physical version is in [generated project facts](../engineering/project-facts.md). Sniptale does not support `sniptale-video-db` versions 1–30.

`apps/extension/src/composition/persistence/infrastructure/indexed-db/schema-contracts.ts` owns store ownership and data classes. Durable stores survive every supported beta migration. Rebuildable stores may be discarded. Operational stores define restart or recovery behavior.

Keep one database because recording publication commits recording metadata, media, assets, and the completion outbox atomically.

## Review projects with multiple video tracks

Database version 101 sets the `mediaLibrary` contract to version 73. The upgrade preserves all existing records and files. Earlier database writers cannot open version 101.

Review workspace format 5 requires project metadata and a complete baseline with a video sequence. The sequence owns clip times. The source edit list stays empty. Each sequence operation records the changes for one action. Replay applies the recorded changes without generating new identities.

Physical format 8 keeps the current document at ordinal −1 and the baseline at ordinal 0. Positive ordinals contain history operations. Ordinal −2 contains the optional effect snapshots. The reader checks the current document against the result at the history cursor.

Gallery lists active placements from the current document. Resource retention includes the baseline and both sides of each history operation. This includes operations after the cursor. An undo can restore a video that has no active placement.

## Retained raster documents

Logical editor version 3 and stored version 4 admit retained raster metadata. Legacy logical version 2 and stored version 3 remain readable without these fields. Readers refuse retained raster metadata under a legacy version. Reading does not rewrite legacy documents.

Physical database version 54 advances mediaLibrary from 34 to 35 and scenarioProjects from 10 to 11. The additive 53→54 migration changes admission metadata only. It preserves every existing row, workspace, sidecar, history entry, immutable object, store and index. All other domain contracts remain unchanged, including assetGraph version 6. Earlier applications refuse the newer physical database before ordinary mutation.

The document asset owner retains the original image, accepted color image, visibility mask and key image through its existing resource closure. Managed backgrounds keep these fields on the serialized background object. The change adds no Frame binary property, store, journal or archive layout. Portable readers refuse unsupported document versions before restore staging or publication.

## Montage history publication

Physical database version 65 advances the videoProjects contract to version 14. The additive migration preserves every existing record, store and immutable file. Earlier writers refuse the newer database before mutation.

The native workspace factory uses the existing asset journal and project writer. Preparation captures the canonical predecessor and retained revision before file IO. Preparation stores each distinct inverse value in one immutable JSON object. Retained changes reuse their admitted native references. One transaction publishes the current document, history references, ownership, source retention and revision. The history budget permits 1000 transitions and 32 MiB, including unfinished gesture recovery.

A retry retains its prepared attempt and journal identity. An exact acknowledgement does not create another revision. The live attempt retains its own sync receipt across acknowledgement failure. Deleted or recreated identities refuse delayed publication through the retained revision counter. Cold recovery validates unknown metadata, actual file hashes, both history directions and source closure before publication. Superseded journals settle before obsolete file reads and preserve published resources.

This protocol does not activate an editor producer or startup recovery. Archive and sync history codecs must preserve the complete graph before producer activation. Raw native history fields remain invalid at portable receiving boundaries.

## Inline Montage history

Database version 66 advances videoProjects to version 15. The migration preserves existing rows, stores and immutable files. Earlier writers refuse the newer database.

The version 2 history envelope stores inverse JSON values in project metadata. The version 1 file envelope remains readable. Reading does not rewrite either format. The logical byte budget counts each transition, including repeated values and unfinished gesture recovery.

Native publication retains revision, source and identity admission. Inline values grant no publication authority. Cold readers validate both history directions and retained sources. Archive and sync preserve the typed history outside raw native project fields. Accepted replacement releases obsolete inverse files through the existing resource owner.

## Recording recovery

The recordings domain owns `recording_recovery_sessions` and `recording_recovery_blocks` in the canonical database. Both stores contain authoritative user data. Database version 33 adds these stores and changes the recordings contract from 2 to 3. The migration preserves all earlier rows and immutable media.

Each session has an identity and an incarnation. Ordered immutable blocks contain the encoded media bytes. A strict-durability transaction commits each block and its acknowledged session boundary together. Acknowledgement follows transaction completion.

IndexedDB strict durability requests a disk flush before completion. This guarantee assumes that the operating system and hardware honor durability requests. Frames in the encoder and pending blocks in memory remain vulnerable to termination or power loss.

A random epoch header in the sessions store fences delayed opening operations across local-data erasure. Only initialization creates this header. Opening captures the epoch before waiting for an identity lock and checks it again before writing. An absent or changed epoch refuses the old operation. An absent or changed incarnation refuses a delayed append.

Database admission completes before an identity lock. Code must not hold a mutation permit while waiting for this lock. A live cross-context lock distinguishes an active writer from an interrupted writer.

Failure stops affected producers and retains committed blocks. Finalization, publication, recovery, and download failures do not delete these blocks. Successful publication also retains the original safety copy. The original session receives its `published` flag inside the same transaction as canonical publication. Encoded output completion alone does not establish a saved Library recording.

Saved blocks are internal protection for the canonical recording. Gallery displays no separate safety-copy row or cleanup action when either published target has a readable canonical file. If both targets become unavailable, Gallery exposes the retained source for recovery. Discovery does not write or delete data.

Automatic expiry, Trash cleanup, and orphan cleanup cannot delete an unreferenced safety copy. Explicit discard, admitted canonical deletion, and complete local-data erasure can delete recovery data. Canonical deletion must first admit all source dependencies. Refused deletion retains the safety copy.

Recovery uses a stable separate target identity and refuses replacement of an existing target. Playable-prefix recovery preserves every original block, including an incomplete suffix. Raw download retains the original bytes and order. A failed recovery leaves the source available for retry or raw download. Readers do not substitute original bytes into an unrelated canonical asset.

Explicit media backup v6 excludes pending recordings and retained safety copies. Recovery UI exports interrupted sources. Ordinary Library download exports successfully saved videos. Do not classify these stores as temporary staging or rebuildable caches. Do not admit a destructive migration of recovery data until the backup contract covers the complete recovery inventory. Verified local-data erasure deletes both stores, including the epoch header. This feature requires no extension permission changes.

## Admission and migration

Gallery advanced schema 46 admits authored camera point and interval anchors. The workspace parser checks the preservation flag in active and redo history. Operations without the flag keep their legacy replay behavior.

Montage schema 58 retains the camera transition phase after transfer. It preserves the predecessor pose when Cut covers that point. The camera and the main video pane use the same phase in preview and export.

Database version 89 advances mediaLibrary from 60 to 61 and videoProjects from 18 to 19. The additive migration preserves existing workspace rows, history, drafts, stores, indexes, and immutable objects. Earlier writers refuse the newer database.

Gallery advanced schema 47 and Montage schema 59 admit camera split framing. The optional setting stores the ratio and source pan for a camera pose. An absent setting keeps the default half split and centered source. Earlier schemas refuse the setting.

Database version 90 advances mediaLibrary from 61 to 62 and videoProjects from 19 to 20. The migration keeps existing rows and files. Earlier writers refuse the new database.

Quick-edit projects can share one source video. The original workspace can use the source media ID. Other projects have their own workspace ID and an explicit `sourceMediaId`. Source lookup, usage, retention, authorization, and transfer resolve that reference. History and draft writes use the workspace ID.

One transaction creates the new project and increases the revision of the previous project. The previous project keeps its ID, content, history, and recovery draft. A retry with the same command ID returns the project that the command created. After permanent deletion of that project, the previous revision cannot authorize its creation again. If the transaction fails, the previous project and its revision remain available for retry.

New and restored quick-edit projects receive a local generation. Project creation checks the generation of the previous project. If the previous project has the same ID and revision after recreation, its new generation prevents the delayed command. Backup and sync exclude the local generation from portable project content.

Database version 70 advances the mediaLibrary contract to version 44. The transition keeps the existing rows and files. Older writers refuse the new contract before they write a workspace.

Database version 36 changes the mediaLibrary contract to 28. The migration preserves existing rows, history, recovery, stores, and indexes. Earlier writers cannot admit this database. Portable backup gives each archived project an independent media root. Restore binds that project to its restored source.

Quick-edit logical formats 3 and 4 require project names and permanent lifecycles, including independent Trash admission times. Format 3 uses the legacy advanced baseline. Format 4 retains the complete document baseline. Physical formats 4, 5, 6, and 7 store these logical formats.

Formats 1 and 2 remain readable without project metadata. Their physical formats remain 2 and 3. Reading does not materialize project metadata.

Project metadata stays outside content Undo/Redo history. Content saves preserve metadata from the currently admitted workspace, including buffered saves. Canonical workspace writers and portable restore preserve it. Admission rejects missing or invalid metadata and mixed logical/physical envelopes. Additive admission preserves existing heads, operations, recovery and source bytes. The [generated project facts](../engineering/project-facts.md) identify the current database version. Earlier writers cannot admit this database. The archive layout provides a separate admission fence.

Document autosave adapters in Review, Scenario and standalone Image consume the data-only `features/autosave/policy.ts`: 1000 ms idle delay and 5000 ms maximum pending age. These are request deadlines while the page runtime is available. An acquired write, suspension, conflict or browser termination can delay or prevent completion. Timer publication does not seal an Undo action. Existing document owners retain serialized writes, latest-version acknowledgements, CAS and explicit save/discard authority.

Hidden/pagehide requests are advisory. Beforeunload guards dirty state and never disposes the writer. Pageshow and visibility restoration recheck the live generation.

Image automatic capture and presentation remain closed during document hydration. Only the current opening lease can perform the initial explicit save. Ordinary rename/promotion saves refuse while loading. A page-local hydration epoch also refuses queued explicit captures from a previous load of the same aggregate.

Embedded Image retains Scenario as the sole durable Apply owner.

Full-read Gallery append reads and admits the complete native head, baseline, current and redo history, source identity and resource closure in its existing transaction. Physical format3, format5, format6, and full-read format7 appends reuse unchanged canonical values only from that fresh private read. They check the new operation and changed fields. They encode only rows actually written. Legacy conversion and explicit replacements keep full candidate admission.

After transaction completion, the default session adapter receives an explicit transient document projection from the same successful mutation. Thus, its ACK does not replay retained history again. Plain read/commit snapshots keep their existing shape. Injected adapters without that capability retain strict replay. The implementation uses no cross-read trusted cache or stored validation flag.

### Gallery workspace format 6

The database version in [generated project facts](../engineering/project-facts.md) advances `mediaLibrary` from 69 to 70 through a contract-only additive migration. The migration preserves existing rows, stores, indexes, and immutable objects. Earlier writers refuse the newer database.

Physical format 6 stores logical format 4 in `video_workspaces` and `video_workspace_history`. Ordinal `-1` stores the materialized current `ReviewDocument`. Ordinal `0` stores the complete `baseline`, optional `recoveryV1`, and optional `effectSnapshots`; ordinal `0` does not store `ui`. Positive ordinals (`historyStart + 1` through `historyStart + historyLength`) store immutable operations. The compact head stores `ui`, `historyStart`, `historyLength`, `historyBytes`, ordered unique `historyOperationIds`, sorted `effectSchemas`, `baselineSchemaVersion`, `currentDocumentDigest` (canonical SHA-256 of ordinal `-1`), per-row `referenceCounts`, optional per-row `effectSnapshotReferenceCounts`, `usageReferenceKeys`, optional `typing`, and optional `lastDelta`.

Cold reads, full opens, explicit replacements, and fallback paths perform full admission in one transaction. They read the head and all `historyLength + 2` history rows. They check `head.ui`, the absence of `ui` on ordinal `0`, `typing` (when present, at `cursor === historyLength` matching the tail of `historyOperationIds`, or `null` when empty), and `lastDelta` (when present, matching head `revision`, `cursor`, `historyLength`, `historyStart`, and `updatedAt`). They replay retained history and check that ordinal `-1` equals the replayed document, `currentDocumentDigest` matches both raw ordinal `-1` and the replayed document, and `historyBytes`, `historyOperationIds`, `effectSchemas`, `baselineSchemaVersion`, `referenceCounts`, and optional `effectSnapshotReferenceCounts` match the replayed workspace.

Ordinary format 6 delta publication (`publishVideoWorkspaceDelta`) point-reads only the head and affected rows in one strict-durability transaction. It checks each read row, validates ordinal `-1` against `currentDocumentDigest`, checks operation IDs against `historyOperationIds`, checks operation compatibility against `baselineSchemaVersion`, checks ordinal `0` `effectSnapshots` against `effectSchemas`, and checks effect instances against `effectSchemas`. It writes only the updated head and changed or deleted rows. UI-only steps update `head.ui` without rewriting ordinal `0` or ordinal `-1`. Per-step narrow prefix compaction folds up to 16 oldest operations when `cursor === historyLength` and every entry in `effectSchemas` remains proven by the folded baseline, the current document, or positive `effectSnapshotReferenceCounts`. Large redo truncation, large compaction, compaction with a redo suffix, unproven or unreferenced `effectSnapshots`, redo truncation with effect snapshots, `effectSnapshots` edits, non-invertible cursor moves, and any new resource reference or binding fall back to full admission inside the transaction.

Delta admission checks `expectedRevision`, `expectedSourceAssetId` (against the head and live source row), optional `expectedGeneration`, `expectedDraftRevision`, and active non-Trash lifecycle state. The head stores `lastDelta` (`requestToken`, SHA-256 `requestDigest`, and compact `ack`) atomically with the mutation. A retry with the same `requestToken` returns the stored `ack` without re-applying the delta only when `requestDigest`, `ack.revision`, `ack.draftRevision` (against the live draft row), `expectedSourceAssetId`, optional `expectedGeneration`, and active non-Trash state match. A mismatched replay refuses with `conflict`.

Each `video_workspace_history` row projects its own retention reference keys for ordinal `-1`, ordinal `0`, and positive operation rows. The head `referenceCounts` map tracks per-row `project-asset` counts across ordinal `0` and positive operation rows, updating `usageReferenceKeys` and row retention atomically. Raw non-admitted writes, deletes, or clears on `video_workspace_history` (or unadmitted head writes) mark affected rows with `UNKNOWN_HISTORY_REFERENCES` and strip format 6 head metadata (`historyBytes`, `historyOperationIds`, `effectSchemas`, `baselineSchemaVersion`, `currentDocumentDigest`, `referenceCounts`, `effectSnapshotReferenceCounts`, `lastDelta`). Point reads and point delta commits refuse invalidated or unadmitted heads and rows.

Physical formats 2 through 5 remain readable without rewriting on read. Admitted reads and full writer ACKs attach a transient, non-enumerable `storageFormatVersion` marker to `VideoWorkspaceSnapshot`. The session strips this marker from exposed snapshots and uses it only to route format 6 writes to `publishVideoWorkspaceDelta`; the marker grants no transaction authority. The first full admitted logical format 4 mutation writes physical format 6 atomically. `publishVideoWorkspaceDelta` refuses stale legacy heads with `conflict` and other non-format-6 heads with `invalid`.

Ordinary delta publication checks only the head and the rows that it reads; it does not scan untouched historical rows. The next full admission (cold open, full read, backup, or full fallback) detects and refuses corruption or divergence in untouched rows. Readers never repair stored evidence.

Resource, backup, and sync boundaries remain explicit:
- Resource: Deltas that add a new resource reference, add a content resource binding, or include `effectSnapshots` acquire `runWithDurableAssetLifecycleLock`, prepare ready sources, and fall back to full admission to verify and promote new sources inside the transaction. Narrow deltas that remove resources acquire `runWithDurableAssetLifecycleLock`, promote temporary primary sources when needed, and record private-source retirement in `ASSET_OPERATIONS_STORE` before post-commit physical deletion.
- Backup: Portable backup exports physical format 6 as logical format 4 and strips transient `storageFormatVersion` plus format 6 physical head fields (`historyBytes`, `historyOperationIds`, `effectSchemas`, `baselineSchemaVersion`, `currentDocumentDigest`, `referenceCounts`, `effectSnapshotReferenceCounts`, `lastDelta`). It refuses corrupted format 6 workspaces (such as missing ordinal `-1`) before export, and restore admits logical format 4 into physical format 6 without leaking transient metadata.
- Sync: When deferred sync checkpoints are enabled (`checkpointIntervalMs` set), narrow delta publication defers the checkpoint without a full graph freeze (`deferEnrolledVideoReviewCheckpointInTransaction`) only when no references changed, the review root is actively enrolled (non-deleted) or has an active pending checkpoint, and live primary source ownership (`media`, backing record, `AssetRef`, and `body` `AssetOwner`) is verified. In that path, `checkpointReceipt` commits inside `lastDelta.ack` before writing the head. Otherwise, full `captureVideoReviewInTransaction` runs in the same transaction after writing rows and head and updates `lastDelta.ack` when a receipt exists.

### Gallery timeline insertions

The [current database version](../engineering/project-facts.md) admits `timelineInsertBatch` through a change to the media library contract. The migration preserves all project rows and media files. Earlier writers refuse the new database. One history entry applies source edits in order before it applies the optional change to advanced content. The editor checks the content against the result of the source edits. A failure rejects the complete entry.

### Gallery workspace format 7

The format 7 migration changes only the `mediaLibrary` contract. The migration preserves existing rows, stores, indexes, and immutable objects. Earlier writers refuse the newer database.

Physical format 7 extends physical format 6 by splitting immutable `effectSnapshots` out of ordinal `0` into an optional ordinal `-2` row in `video_workspace_history`. Ordinal `-2` stores `{ aggregateId, ordinal: -2, effectSnapshots }` when and only when `workspace.effectSnapshots !== undefined` (including an empty array `[]` after pruning). Ordinal `0` stores only `baseline` and optional `recoveryV1` and forbids `ui` and `effectSnapshots`. The compact head adds required boolean `hasEffectSnapshotsRow` (required to be `true` whenever `effectSchemas.length > 0`). Physical history row count is `historyLength + 2 + (hasEffectSnapshotsRow ? 1 : 0)`.

Per-row retention keys project `project-asset` references independently for ordinal `-2` and ordinal `0`, and `head.referenceCounts` counts ordinal `-2`, ordinal `0`, and positive operation rows separately. Ordinary format 7 delta publication (`publishVideoWorkspaceDelta`) and narrow prefix compaction read and write only affected rows and never read, write, or delete ordinal `-2`. Raw proxy mutations on ordinal `-2` invalidate the format 7 head (stripping `hasEffectSnapshotsRow` and all format 6/7 metadata and marking `UNKNOWN_HISTORY_REFERENCES`). Raw injection of `effectSnapshots` onto ordinal `0` refuses immediately on both narrow compaction and full admission; unproxied corruption or removal of ordinal `-2` is detected and refused on the next full admission (cold open, full read, backup, sync freeze, full fallback) and in `readWorkspaceEffectSnapshots`.

Physical formats 2 through 6 remain readable without rewriting on read. The session routes writes to `publishVideoWorkspaceDelta` only when `storageFormatVersion === 7`. The first full admitted logical format 4 write on a format 6 head atomically upgrades storage to physical format 7. Direct calls to `publishVideoWorkspaceDelta` on legacy physical heads (formats 2 through 6) refuse with `conflict`. Portable backup exports physical format 7 as logical format 4 (stripping `hasEffectSnapshotsRow` and other physical head fields) and restore writes physical format 7 directly.

Gallery's public dirty projection includes uncaptured authored content and note recovery until the matching producer ACK. Registration identity survives cancellation/reload boundaries. An older ACK or an ACK that stages the next group cannot clear its replacement. Failed reload retains the warning until a successful confirmed discard. UI-only preferences remain outside this additional authored warning.

Internal document-buffer dirty state continues to select existing persistence paths.

Run readiness under the exclusive persistent-data transition barrier before admitting ordinary mutations. Readiness checks the database version, stores, indexes, and domain contracts. Return a typed recovery result when admission fails. Gallery owns interactive recovery. Cold admission does not scan existing media or workspace provenance.

Parsers sanitize provenance URLs on read. The database applies the same filter when it writes media and image workspace records.

Gallery starts a cancellable repair of older records after rendering. Each batch reads and repairs current rows under one mutation permit. One transaction commits the row changes and any update to the progress record. Gallery uses the last recorded position after an interruption. Only opaque record identifiers can mark a saved position. After completion, Gallery reads only the progress records for this repair.

Retain a browser fixture and a contiguous migration descriptor for every released beta source version. Each descriptor identifies source and target versions, changed domains and stores, risk, backup coverage, and required free-space estimation. Refuse missing paths, future versions, malformed contracts, unknown required space, or insufficient quota before opening the target version.

Run lossless IndexedDB changes in one versionchange transaction. Publish domain versions only after validation. Migration descriptors must enqueue work synchronously and return `undefined`. Use transaction abort for interruption recovery. Keep OPFS source objects until a restartable journal records the new graph as durable.

Refuse destructive durable-data migration without complete source-version backup coverage.

Gallery voiceover transcripts and accepted generated-phrase references require physical version 5 and the mediaLibrary logical contract 4. The additive 4→5 migration retains existing workspace rows, history, recovery drafts, asset references and OPFS objects without rewriting them. Speech admission introduced advanced version 4 while retaining legacy versions 2 and 3. Generated references participate in the review owner's history, backup and deletion graph. Earlier application versions refuse the newer database before ordinary mutations, preventing legacy parsers from discarding speech references.

Gallery scene watermarks require physical version 6 and the mediaLibrary logical contract 5. The additive 5→6 admission step preserves workspace rows, history, recovery drafts, asset references and immutable objects without rewriting them or enabling watermarks in existing projects. Advanced content parsers retain legacy versions 2–4 and emit version 5. Remembered logo references participate in the same review history, backup and deletion graph as active logos. Earlier applications refuse the newer database before ordinary mutations, preventing older parsers from silently discarding the new content and asset references.

Gallery presentation join settings require physical version 10 and mediaLibrary contract 9. The additive 9→10 step retains every workspace, history, recovery draft, asset and native usage index. Advanced version 8 admits versions 2–7 without injecting join defaults into legacy settings or replay operations. Earlier applications refuse the newer database before ordinary mutations.

Gallery window zoom modes require physical version 13 and mediaLibrary contract 12. Advanced version 11 adds explicit whole-window and fixed-frame zoom over a stationary background. The header always transforms with the video. Existing fixed/follow-video and absent settings retain their legacy rendering. The additive 12→13 admission step leaves workspace rows, history, recovery drafts and immutable media untouched.

Only newly created workspaces start in whole-window mode. Explicit author edits select either new mode through ordinary history.

Gallery incremental history uses physical database version 18 and mediaLibrary contract 17. The additive admission step creates only the empty durable `video_workspace_history` store and its aggregate index. Existing workspace, media and OPFS objects remain unchanged. Private physical format 2 stores a compact source/revision/cursor/reference head, advanced baseline at ordinal zero and immutable operation rows. Session and portable review format 1 remain unchanged.

Readers materialize full retained history within the caller's head/history transaction before canonical logical admission. Refuse missing, future or incomplete physical evidence without fixes on read or deletion.

After admission, ordinary append writes one head and one operation. Cursor movement writes only the head, and branching removes only the retained redo suffix. Complete before/candidate/redo admission, CAS, recovery draft consumption, source promotion and derived reference keys remain atomic under the original mutation owner. Explicit restore, detach, baseline replacement, paused-buffer replacement and the first fully admitted legacy mutation may replace all owned history rows. Indexed usage materializes only matching heads and their rows in one readonly snapshot.

Index maintenance preserves the physical representation. Parent deletion and local-data erasure include baseline, operation and orphan evidence. Earlier builds refuse the newer database rather than downgrading it.

Scenario content uses physical database version 20 and scenarioProjects contract 6. The additive 18→19 step creates the empty durable `scenario_project_history` store with `[projectId, revision]` keys. 19→20 adds only the empty `scenario_project_units` store with `[projectId, unitId, revision]` keys. Both have a project index. Released roots, history and immutable objects remain unchanged on admission.

Private head format 2 retains current root settings and ordered Guide item/Tour slide references. Historical rows retain their original project settings, owner revision and saved time with the same unit representation. Versions share unchanged content units. Unit row revisions are private scoped identities, never aggregate CAS revisions. Logical ScenarioProjectEntry, editor snapshots and portable backup v6 remain unchanged.

The original fifty-version and 64 MiB logical metadata limits still apply.

All readers materialize head/history/units from one caller-owned native snapshot before canonical admission. Reads never convert, fix or discard evidence. Missing, extra, future, malformed, unreferenced and orphan rows refuse mutation. Orphan child cleanup checks scoped history and units even when the head is absent. An ordinary metadata save writes compact current/historical projections without content-unit writes.

Changing one Guide item or Tour slide writes only that unit. Retained rows remain byte-identical. Explicit history cleanup, replacement and confirmed parent deletion use their original transaction. They remove only admitted owned rows and units with no references from current or retained versions. A first admitted legacy or format1 mutation may baseline all valid retained versions atomically.

CAS, child ownership, publication journals, abort/drain and commit before physical deletion stay with the existing aggregate owner. Original logical-store callers retain opaque root metadata they explicitly preserve. Privacy erasure includes historical and unit orphan rows. Full canonical history preparation remains separate optimization work.

Logical history byte measurement retains the exact UTF8 size of the complete canonical saved-version JSON. It measures the version/root/settings wrapper with empty body arrays, then adds Guide item and Tour slide JSON bytes and array commas. Identical canonical JSON strings reuse their encoded length only within that synchronous admission or append call. Admission serializes every changed value again. Each value receives its own measurement.

The operation persists no size metadata. No mutable object identity substitutes for validation. The temporary map does not survive the operation. Canonical parsing, the 64 MiB and fifty-version limits, and detached history snapshots remain unchanged.

Private aggregate entry preparation may retain history values from its own freshly canonicalized storage snapshot instead of cloning that detached graph again. Both ordinary transaction and publication-target preparation privately admit the snapshot before opting into exclusive history ownership. Neither exposes or mutates those prior projects. The returned current project comes from a separately canonicalized candidate. Native storage clones committed values.

General append/entry callers keep borrowed ownership and full history detachment by default. This copy choice does not change canonical admission, retention, revision or transaction authority.

Gallery Effect V1 annotations require physical database version 21, mediaLibrary contract 18 and advanced schema 15. The metadata-only20→21 admission preserves workspace heads, baseline/operation rows, drafts, project assets and immutable media without rewriting them. Optional annotation instances retain source-time placements, controls, canonical geometry and snapshot identities. Legacy omission remains absent. The workspace owns the immutable source/resource registry outside history payloads, physically alongside the advanced baseline at ordinal zero.

Cursor writes remain head-only. Adding a snapshot updates that baseline and the new operation in the original transaction. Earlier writers refuse the newer database before dropping annotation content or resource references. Check source digests and resource bytes outside IndexedDB transactions. Structural descriptors alone do not authorize publication or adoption.

Gallery PCM speech profiles require physical database version 22, mediaLibrary contract 19 and advanced schema 16. The additive 21→22 admission changes only the domain contract: current workspace heads, baseline/operation rows, recovery drafts, accepted MP3/WAV assets and immutable objects remain unchanged. Legacy advanced schemas through 15 remain admitted, including Effect V1 annotations. The selected wire format `pcm` remains in authored profiles and request signatures. The receiving background adapter accepts only S16LE/24 kHz/mono and stages ordinary WAV with unchanged samples.

Earlier writers refuse the newer database before dropping unsupported profiles or asset references.

Gallery bundled action sounds require physical database version 23, mediaLibrary contract 20 and advanced schema 17. The additive22→23 admission publishes only the domain contract, retaining released workspace heads, baseline/history/recovery, private assets and immutable bytes. Optional typed action/signal settings remain absent in legacy projects and own no Library or OPFS bytes. The installed application provides versioned bundled sample IDs and generator policy as resources. Accepted voiceover and music references retain their existing authority.

Earlier writers refuse the newer database before dropping the authored settings.

Bounded editor history requires physical database version24, mediaLibrary contract21 and scenarioProjects contract7. The additive23→24 admission publishes contracts only, preserving every released head, row, draft and immutable object. Ordinary admitted mutations retain at most1000 combined Undo/Redo transitions and32MiB canonical UTF8 operation metadata. Current content remains outside that budget. Gallery logical format2 retains a complete document baseline, including Cuts, Speed, notes, canvas comments and authored advanced content.

Physical format3 keeps that baseline at ordinal zero and a stable positive ordinal range in the head. Reads check the full retained graph and redo without mutation. The first admitted legacy mutation may replace its representation. Warm rollover removes only expired rows and updates baseline/head and the new tail, including ordinary paused-buffer Save.

Gallery field typing uses an explicit owner API with a page-issued action identity, exact field target and immutable write identity under fresh source/CAS admission. Only that active group may replace its own tail, retaining its first identity, time and before value. A bounded head marker acknowledges only the latest capture. Other authored commands and cursor changes close it. An oversized whole group folds into current baseline and remains baseline-only until a new field intent, even if later text is smaller.

Missing or superseded write evidence is unknown and cannot authorize another append. UI-only acknowledgement, idle and maxWait do not close the field group. Portable review carries authored history and the complete baseline, omits this private write marker and rejects marker-bearing input before restore publication.

Scenario saved versions retain at most20 previous roots and16MiB canonical UTF8 metadata, separately from current content and the1000/32MiB page Undo policy. Existing valid50/64MiB roots remain read-admitted until an explicit mutation. The existing editor/autosave queue publishes final closed action captures in order before a later action. Repeated publication of one action retains its earliest previous saved root. Generate action IDs outside the pure reducer.

These IDs require an exact owner revision for metadata-only publication.

Other accepted content writers and explicit restore close the marker. Earlier application versions refuse physical24 before writing any new baseline or group fields.

Known-source Montage acquisitions require physical database version 26 and assetGraph contract 3. The additive25→26 admission retains released rows and immutable objects. A private child references an existing recording or project-export object through an exact ready source claim. Decoding stays outside the native transaction. Fresh publication checks the selected Library locator, source metadata and complete immutable ref in the destination transaction.

Before origin lifecycle admission, exact accepted replay checks the private row, body owner and ref. Thus, lost acknowledgement followed by origin Trash does not cancel an accepted child. Ambiguous evidence retains the receipt without fixes or overwrites to storage. Older writers refuse the newer database before ignoring this claim.

## Alpha reset and recovery

Use `sniptale-video-db` only in alpha-reset and privacy-erasure inventories. Under the persistent-data barrier, Gallery records a browser-storage journal, removes alpha IndexedDB and OPFS data plus preview cache, checks absence, and clears the journal. Resume an interrupted reset from that journal. Do not migrate or export alpha data.

Do not fix or reset on read. Gallery may offer retry for blocked or insufficient-space states and confirmed reset for corrupt or unsupported data. Never downgrade a future-version database. Reset preserves browser-storage preferences and removes IndexedDB, OPFS, and transition metadata.

### AI settings graph and alpha reset

AI browser storage uses AI_STORAGE_VERSION 4, independently of the physical IndexedDB version. [Alpha reset](../../apps/extension/src/composition/persistence/ai-settings/alpha-reset.ts) writes a durable reset marker before cleanup and removes it only after completion. Retry resumes an interrupted reset. AI initialization remains unavailable after failure. Unrelated product data stays usable.

Reset removes incompatible AI providers, models, secrets, cached observations and scenario selections. It clears the legacy global default and dependent voice model references. It preserves valid independent prompts, projects, media and unrelated settings.

Affected model voice input and correction become disabled. The recognition backend remains unchanged. Reset does not select Chrome as a fallback. The command replaces incompatible configuration without migrating old records.

[Graph commands](../../apps/extension/src/composition/persistence/ai-settings/graph-mutations.ts) serialize configuration mutations under existing persistence permits. A catalog refresh captures provider incarnation, configuration revision, credential revision, destination scope and generation before network access. Commit reloads current state and rejects stale receipts after mutation, deletion, recreation, restore or a newer refresh. Advisory network work stays outside the graph mutation permit.

[Reconciliation](../../apps/extension/src/composition/persistence/ai-settings/catalog-reconciliation.ts) computes a semantic diff by provider and exact model code. Equal records and stable configured identities remain. Manual properties and referenced unavailable models survive refresh. Failure, incomplete results and a changed scope cannot establish absence in the previous scope. Unreferenced catalog-owned records permit cleanup after 30 days of absence and at least two observations separated by 24 hours.

Known retirement evidence and deadlines constrain eligibility. An explicit manual retirement override permits an attempt without guaranteeing availability.

Provider and model-operation observations contain fixed reasons and timestamps. Their current-generation checks remain separate. Late or refused publication cannot resurrect state after deletion or overwrite a newer result. Explicit retry uses the current owner admission. Observations do not change model eligibility or establish retirement from an HTTP error.

[Portable model metadata](../../apps/extension/src/contracts/settings-transfer/model-metadata.ts) excludes cached catalog facts and observations. It preserves blocked models as disabled without that evidence. Imported configuration supplies no local credential or source approval.

## Change proof

For a database or domain version change, update the registry, retained source fixture, target fixture, and contiguous descriptor. Prove deterministic output, interruption and rerun, quota handling, backup or refusal, and affected runtime and UI behavior.

Accepted Image commits create or promote permanent Library roots in the workspace transaction. Category settings apply to incidental captures, not accepted Image projects. Quick-edit mutations retain the primary Library source and recording mirror in their original transaction. Failed admission, CAS or publication rolls back promotion.

Explicit quick-edit create or reopen materializes project metadata through the existing workspace owner. Read-only recovery does not materialize it. Existing project names and independent Trash markers survive content mutations. A new project on a trashed source requires explicit source restoration.

Archive publication retains accepted Image and quick-edit sources before temporary lifecycle rebasing. It preserves their source Trash markers. Accepted review resources also retain remapped Library origins, including resources outside the montage placement graph. Reused published sidecars retain their existing admission authority.

## Gallery trash

Trash is authoritative lifecycle metadata on the Library or project root. Moving or restoring a root retains its source class, aggregate, workspaces and immutable bytes. Browsing, counts, tags and facets exclude Trash. Raw enumeration and dependency resolution retain it. Restore clears the marker and restarts temporary retention timing.

Metadata edits and publication replay preserve the marker.

The lifecycle owner serializes move, restore and purge across runtimes. Confirmed purge rechecks the observed revision and active/Trash state under that lock. Active roots need no intermediate Trash mutation. A concurrent move or restore invalidates the confirmation. Empty Trash removes confirmed project roots before selected source media and revalidates outside dependencies.

By default, expiry is off. Storage settings select 1, 3, 7, 14, 30, 60, 90, 180 or 365 days after moving to Trash (initial choice 30). Gallery opening/refresh performs the enabled check. This does not imply a wakeup schedule. Referenced or ambiguous materials remain, and failures show retry feedback.

Temporary-draft cleanup excludes Trash at selection and mutation time.

Independent video exports keep their own lifecycle after parent removal. Scenario HTML catalogue records own optional `trashState`. Legacy records start active. Destination class may come from the source project, but its Trash marker does not. Catalogue purge removes only that record and thumbnail.

Parent removal retains its documented catalogue cascade. A confirmed batch parent deletion subsumes selected catalogue children. Privacy erasure removes all local data through its exclusive reset owner.

## Material identity and ownership

| Entity | Authority | Meaning |
| --- | --- | --- |
| Immutable object | `AssetRef.assetId`, `asset_refs`, object adapter | Byte identity.  OPFS location is storage metadata. |
| Byte owner | `asset_owners[ownerKind, ownerId, role]` | Explicit retention. Several owners may share one object. |
| Library material | `MediaLibraryEntry.id`, `media_library` | Visible identity, source locator and lifecycle. |
| Project resource | Scenario child ID or montage asset/source | Placement or frozen representation, distinct from a card. |
| Editing workspace | Media aggregate or scenario document ID | Current content, retained history and document-byte bindings. |
| Independent copy/export | Its own published identity | Separate lifecycle. Origin and filename are provenance. |

Project insertion preserves the source Library identity. Private `project_assets.originMediaId` records it before placement. Montage locators repeat it. Scenario imports use `borrowedMediaId` for shared original bytes or `galleryAssetId` for a private frozen representation. Canonical `scenario-asset:<childId>` membership is logical identity, independent of a replaced root's byte version.

Insertion/backfill does not publish another card. Explicit imports, copies and outputs may publish independent identities. Filenames, hashes and equal bytes never merge them. Existing independently published identities are not consolidated by content.

### Library sources

| `source.kind` | Durable source | Root byte owner |
| --- | --- | --- |
| `screenshot` | Inline Library blob, including imported image roots | Root row. Editable documents own additional objects. |
| `stored-asset` | `asset_refs[source.assetId]` | `media-library/rootId/source` |
| `recording` | Recording row and telemetry | `recording/recordingId/body` |
| `project-asset` | Project asset row | `project-asset/projectAssetId/body` |
| `project-export` | Independent export row | `project-export/exportId/body` |
| `web-snapshot` | Page Package and screenshot | `web-snapshot/snapshotId/package` and `/screenshot` |

Scenario HTML is a separate export catalogue, not a Library source kind. Its immutable output is not reconstructed from current project content. Thumbnails, presentations, review drafts and a root's own image/quick-edit workspace are aggregate sidecars.

### Reference-bearing containers

| Container | Current and retained references | Content removal owner |
| --- | --- | --- |
| Scenario guide | Resource membership, step image/document IDs, saved project history | Scenario child/content/history mutation |
| Scenario tour | Images, navigation backgrounds, audio resources and slide/object narration, saved history | Same scenario owner |
| Montage | Every asset source, primary origin/base recording, including assets without clips | Montage source remover: placements, transitions, effects and anchors |
| Quick video edit | Voiceover/music/background/webcam assets in current, undo/redo, advanced and recovery state | Review reference collector/remover |
| Image/scenario document | Immutable document bindings | Document byte-ownership owner |

Guides/tours admit image and audio resources, not direct video, Web or HTML sources. Quick edit admits video roots and auxiliary audio/image assets plus an explicitly enabled webcam from the same recording group. Image editing admits image objects. Conversions yielding an image are separate image acquisitions with explicit provenance. Unsupported combinations remain unsupported.

## Dependencies and deletion

Explicit maintenance recovers accepted publication journals before project retention repair and expiry. Repair retains primary Image and quick-edit sources and recording mirrors. It materializes missing quick-edit project metadata through the existing workspace storage adapter. This admission advances the workspace revision once and preserves source identity, content history, recovery and Trash. Repeated repair preserves the admitted workspace. Missing source roots remain missing. The repair admits each root page in a separate transaction. It reads only the Scenario and quick-edit history in that page range. A failed page rolls back its writes and leaves committed pages intact. Expiry starts after successful repair.

Expiry moves an unused temporary Library root to Trash at the actual admission time. It preserves source rows, sidecars, owners, references and bytes. It creates no physical-delete intent. The existing Trash and durable lifecycle locks serialize admission with restore and source mutation. The transaction checks fresh lifecycle values and authoritative project dependencies. Unknown review evidence and any retained primary workspace prevent expiry.

Disabled expiry still permits retention repair. It leaves active temporary materials unchanged. Restoring a temporary root starts a complete new retention window. Trash cleanup has its own opt-in policy and retention period. Gallery defers later destructive maintenance if retention maintenance fails. Background startup uses the same recovery, repair and expiry sequence.

Gallery’s informational project usage reads native IndexedDB indexes. These include `usageReferenceKeys` (multiEntry) on video projects and review workspaces, and `originMediaId` on private project assets. They also include `borrowedMediaId`/`galleryAssetId` on scenario children.

Derived document keys include current and retained history/recovery references and update in the same transaction as their owner document, including restore and detach. Imported keys are never authoritative. Lifecycle-only raw rewrites preserve them. Parsed rewrites recompute them.

Native indexes remove entries atomically on removal.

Version 9 adds the indexes without rewriting project documents during versionchange. Gallery cooperatively backfills legacy document keys after rendering in bounded key batches, acquiring a mutation permit only for each current-row rewrite. The marker `indexed:v2` and indexed counts identify incomplete coverage. The inspector reports unavailable until completion, never a false empty list. Selected-material queries read only matching identity aliases and documents.

These advisory usage indexes never authorize deletion, retention or source release.

An accepted external source cannot remain temporary. Montage, scenario and quick-edit commits promote referenced Library origins and recording mirrors in the consuming transaction. This includes retained history/recovery references and admitted ready sources. Preparing or rejecting an attachment does not promote it. Opening a standalone editor sidecar alone does not constitute an external use.

Project documents and resource children own links. `media-library/dependencies.ts` derives the same identity projection for warnings, confirmed purge, automatic retention and private-source release. No cached counter or independent relationship table authorizes deletion. Native row indexes select source records within the destructive transaction. Admit newly added locators against their source rows in the consuming transaction. This includes frozen scenario origins and quick-edit current, history and recovery references.

Physical version 48 adds `retentionReferenceKeys` to each store that can retain an asset or a media identity. Each source row stores these private keys in `__sniptaleRetentionIndexV1`. The admitted database adapter derives these keys on every native source write. It removes imported key values before derivation. The read adapter removes only that reserved field from portable documents.

Versionchange populates every existing row before it publishes the new schema. Unknown reference envelopes receive explicit keys that prevent affected destructive operations. Selected-source queries use exact identity keys and include unknown evidence. Scenario locators include parent origins and child identities. Parent removal selects both. Child replacement selects only the affected children. They do not enumerate unrelated source documents or count complete stores. Explicit migration, inventory and recovery can enumerate stores. Recording recovery removal uses the native `recoveryId` index for related session headers.

Database version 85 rebuilds the reference keys for video projects and detached export inputs. It keeps project contents and replaces derived keys in the versionchange transaction. The projection uses the supported Montage metadata contract and includes recording observations. It keeps the unknown marker for unreadable reference envelopes. Draft expiry checks current keys in the Trash admission transaction. It also checks older project asset mirrors whose Library key identifies the source. A draft with a pending Web Snapshot publication stays active while unrelated drafts can move.

Database version 86 indexes the existing lifecycle fields of Montage projects, recordings, and Library media. Montage repair uses the temporary range, including sources in Trash. It finds consumers by current reference keys, private origins, Scenario origins, and recording aliases. Source promotion reads the current graph in the same transaction. Opaque dependencies retain their conservative repair path. A source that appears later enters selection on the next pass if it is temporary.

Database version 87 adds the lifecycle index to Scenario heads. Scenario repair selects temporary heads and looks up surviving parents of children linked to temporary sources. It reads history and units by exact project ID. Image repair selects implicit origins by workspace ID and explicit origins by reference key. Both repairs check the current source and parent inside the write transaction. Source discovery includes permanent Library aliases of temporary recordings.

Database version 88 indexes the stored Quick Edit format. Repair selects old formats that lack project metadata, including workspaces with permanent sources. It also selects current and retained source matches by reference key. It includes unknown head and history evidence when temporary sources exist. Discovery keeps only workspace IDs. Each write transaction reads current heads and history for its selected IDs in primary key order.

A native index can prove absence only with the admitted schema and complete coverage of canonical writers. The destructive owner admits source hits and immutable bindings in its own transaction. A failed migration preserves the previous schema and source rows. A failed source write cannot commit a separate index update.

The workspace owner admits heads with their own history in the same transaction. A direct history write remains unknown until a head write admits its complete snapshot. An orphan history row retains its unknown marker. Valid head admission clears markers from its retained history, including rows from earlier transactions. History removal invalidates its head until the next admitted head write. The adapter preserves native request order, transaction completion and rollback.

Quick-edit attachment before publication may use a matching standalone ready journal sampled under the existing lifecycle lock before the transaction.

That lock remains held through commit. Frozen origin admission does not require byte equality. Unchanged legacy missing locators do not block unrelated edits.

Confirmed purge locks and revalidates the graph, removes admitted non-primary uses and saved history, then removes source/sidecars/owners and records physical intent in one transaction. Primary recording uses block purge. A root's own workspace is part of that root, not an external consumer. Busy scenario sessions/readers refuse before writes. Acquire the resource gate once.

Order project locks deterministically. Fixed domain codes provide feedback without logging source content or record identifiers.

Unattended expiry and cancellation never detach adopted project state. Parent removal preserves independent outputs and externally used private resources. Scenario child replacement/prune/removal rehomes representations still used by montages before unlinking them. Manual purge and parent/archive cleanup recursively release private auxiliaries against the final graph, including nested review history. Published or external consumers remain.

Related invalid documents, missing sources and ambiguous locators retain data. Unrelated invalid presentation metadata may be skipped only when checked dependency locators prove disjointness. The version-2 montage envelope checks origin, base recording and every source independently of rendering metadata. Unsupported versions, legacy template markers and unknown/missing source slots do not prove disjointness.

## Publication and physical recovery

Publication intent is explicit. Source writers own ready journals, expected-source/revision admission and replay. Exact replay preserves user metadata, Trash and consumed completion events. Existing-root editor saves cannot recreate a purged root, including revision zero. New drafts create roots explicitly.

Ordinary immutable-source replacement protects external consumers.

Ready claims use `ready-claims-v1` under the existing OPFS asset root. Asset aliases retain outer refs and nested shared document refs. Logical aliases select media identities, source identities and export owners. A manifest retains the union of all physical and logical claims made by its journal. Capability `3` covers both claim types and owner selection. Earlier capability values cannot prove absence. Publication removes `complete` before it writes manifests, aliases and the ready journal. Publication restores `complete` only after those writes finish.

If prior coverage is unknown, explicit startup recovery must establish completeness. The first publication can establish completeness when both the ready directory and prior claim index were absent. Only `NotFoundError` establishes that absence. Candidate lookup refuses incomplete coverage without a global rebuild. The caller holds the existing lifecycle permit through admission and byte removal.

Explicit preparation refuses malformed nonempty journals, manifests and identity bindings. Zero-byte handles retain the existing uncommitted-file meaning. Preparation includes orphan manifests and publishes `complete` last. An alias without a ready journal still retains its asset and logical identity. Preparation gives legacy orphan manifests an unknown logical claim. Cleanup removes the journal first and the manifest after all aliases. Failed cleanup preserves remaining aliases and the manifest for retry.

Source deletion replays only selected journals. Parent deletion selects related export owners and current private sources. It refreshes the selection after replay and revalidates private identities in the deletion transaction. Missing Library rows still require media-ID admission. Mutation transition and lifecycle permits cover replay, logical removal and physical completion. Deferred, unresolved and workflow-owned journals retain their claims.

Compound parent/child writes, byte ownership, sidecars, revisions and journal checkpoints commit together. A logical exception after a successful IndexedDB request must abort and drain the transaction. Physical I/O follows commit and cannot roll it back. Failed deletion retains durable intent for retry.

`assets/retention-index-projection.ts` defines ownership claims for source documents. `assets/retention-index.ts` reads claims for selected asset IDs. `assets/retention-authority.ts` enumerates claims for explicit audits.

Before I/O, the physical owner rechecks actual/projected owners, ready document/resource claims and unresolved rollback receipts under the lifecycle lock with an explicit reusable permit. Missing refs/owners do not remove retained metadata claims. Inconsistent or invalid authority preserves bytes and intent. Known adopted objects remain.

Pre-ready discard and quiescent writing cleanup stay in the object adapter. Post-ready cancellation uses durable intent.

Legacy compensation readmits current source, consumers and receipt-scoped owners before rollback. Ambiguity retains the receipt. Maintenance may refresh explicit recording/export or existing project-asset mirrors, but never infer private publication or use flat deletion for stale sources. Read paths perform no fix.

Private Scenario aggregate mutation reads admit historical Guide units once in a synchronous batch. The freshly materialized storage graph stays private and stable during that call. Each root, document-wide bounds, identifier rules, revision order and exact fifty-version/64 MiB retention budget remains checked. Canonical historical items and their byte lengths may be reused within that owned call, with no cache across reads, persisted validation marker or schema change. Current editable projects and general borrowed read/archive/retention callers retain detached parsing.

Tour admission keeps its canonical document and navigation checks. Mutation owners never expose or change the shared historical graph.

## Archive restoration

Restore is resumable per root, not globally atomic. Parse portable metadata before domain use. Root publication and its archive checkpoint share one transaction. Before mutation, admit existing replaced rows and external private-source consumers. Abort/drain on failure.

Published dependencies restore in order. Explicit `libraryMediaId`, borrowed bindings and private origins remap through committed root identities. Compare shared bytes in bounded chunks. Readmit them in the consuming transaction. Equal content alone never establishes identity.

Duplicate creates independent roots.

Skip preserves existing roots and requires usable dependencies. Legacy private/public defaults remain explicit.

Explicit replacement of a published root version preserves logical identity and frozen owners. Refuse changes to source kind or a domain source locator. A `stored-asset` root may replace its immutable `source.assetId` under the same Library ID. Scenario resources freeze with `galleryAssetId` before replacement, retaining their old bytes and logical origin. Legacy canonical export also records that frozen relation.

Scenario restore distinguishes those snapshots from canonical publication collision checks. Explicitly borrowed sharing retains strict source-byte admission. Project-private replacement separately protects external consumers.

Storage backends remain below this graph. A future WebDAV adapter needs remote identity, credential/account boundaries, conflict/availability policy and durable deletion/retry receipts. It must not own project links or issue removal requests from UI/domain consumers. Current `AssetRef.location` supports OPFS only.

## Operation owners

The active scenario editor keeps a `ScenarioProjectSnapshot`: the committed project and owner-issued `workspaceRevision` returned together. Loading, creation, copying, autosave and Guide/Tour resource application propagate that pair. Ordinary autosave and resource commands use the captured revision for admission. A late result cannot update another document generation. Manual latest readiness still returns the committed logical project after checking the versioned saved authority.

Metadata and project-step compatibility callers retain their timestamp predicate and unwrap the committed project explicitly. No caller infers a durable revision from timestamps or a local increment.

Publishing an ordinary scenario autosave into its current disposable buffer retains unchanged Guide item references when their serialized contents match the canonical result. Canonical metadata, changed items and item ordering still win. A newer local edit keeps the existing late-acknowledgement policy. Manual Save and unload protection compare logical content when the buffer and canonical snapshot have different references. This projection does not change the canonical saved snapshot, revision admission, persisted history or resource authority.

| Supported path | Commit/policy owner |
| --- | --- |
| Image capture/import/editor save/copy | `index.screenshots`, `image-aggregates/mutations` |
| Private acquisition / independent output | `projects/asset-publication` |
| Recorder batch and completion outbox | `recordings/asset-publication` |
| Page Package publication | `web-snapshots/publication` |
| Scenario save/child replacement/history prune | `scenario/aggregate-mutations`, `retention` |
| Montage save/detach | `projects/index`, `asset-references` |
| Quick-edit current/history/recovery | `review-workspaces/store` |
| Editable document bindings | `document-assets/ownership`, inside parent transaction |
| Rename/tags/promote | Library/scenario/video metadata owners |
| Trash/restore | `library-lifecycle/trash` |
| Confirmed material purge | `media-library/delete-cascade`, `delete-cascade.sources` |
| Montage/scenario parent removal | `projects/index.delete`, `scenario/aggregate-cleanup` |
| Expiry/temporary cleanup | `library-lifecycle/cleanup`, Trash admission without byte release |
| Lower recording/export/Web deletion | Source compatibility APIs, exact source and zero-consumer policy |
| Scenario HTML catalogue | `scenario/projects/exports`, `export-artifacts` |
| Archive material/project roots | v6 `root-publication`, domain backup participants |
| Archive skip/duplicate/shared restore | v6 orchestration/codecs/binding admission |
| Publication retry/cancellation | `assets/publication`, `recovery` |
| Physical replay | `assets/operations`, shared retention/claim admission |
| Orphan audit/legacy compensation | `asset-publication-recovery` |
| Legacy Library synchronization | `index.legacy-sync`, scenario backfill |

Configuration, derived caches, native transfer chunks and bootstrap/export-input handles have separate authorities. Full privacy reset intentionally bypasses selective preservation under its exclusive owner. Proof follows affected operations and real participants: success/refusal, late rollback, replay/stale admission, old/shared/frozen data, nested resources and physical retry where reachable. A mocked successful participant proves preparation only.

Quick-review presentation settings retain each intro/outro image and video variant independently, including when the selected mode is None. Current content, history and recovery own those project-asset references. Portable backup remaps both variants. New workspaces author the initial fade defaults once, while legacy omission remains neutral. Scene publication claims bind the aggregate, exact slot, remembered media kind and acquisition kind.

Watermark and audio claims retain their existing restrictions. Library scene bindings revalidate the selected immutable source under the durable lifecycle owner and share its object reference without publishing another catalogue item. Admission accepts advanced schema6 with mediaLibrary6 and database7. Released database fixtures remain immutable.

Quick-review original speech requires physical database8 and mediaLibrary7. The additive7→8 admission preserves all released rows and immutable media without rewriting them. Advanced schema7 stores optional `audio.originalSpeech`. Legacy omission remains absent. Accepted replacements own generated assets and native intervals independently from editable draft phrases.

Derived Revoice clips and automatic original attenuation are never stored as another collection. Current content, history and recovery retain disabled or wholly cut replacements. Portable restore remaps them, and confirmed asset purge strips them together.

Automatic Gallery orphan cleanup starts from object IDs without reference keys, excluding writing and ready-journal claims. Candidate IDs confer no deletion authority. The physical-deletion owner holds the lifecycle lock continuously and the candidate object locks. Under those locks, it checks the complete current retention graph once per batch. It then records durable intent before touching bytes.

Recovery batches pending intents for physical deletion from its initial enumeration. It uses one lifecycle hold and one fresh snapshot, before restore compensation or publication changes the graph. ID-only OPFS enumeration first settles already-absent targets without scanning documents. Enumeration failure retains the intents. Remove each remaining intent only after its own physical work succeeds.

A failure preserves that intent and unprocessed intents for replay. Single-intent callers use the same deletion owner. Do not reuse a snapshot across compensation or publication mutations. Invalid metadata, rollback claims and newly adopted resources remain protected. Validation yields between groups of eight domain rows and retains only ownership projections, releasing parsed canvases/manifests instead of accumulating all documents.

Cancellation before intent prevents publication. Committed intent survives cancellation or IO failure for replay.

Gallery's user-visible maintenance journal observes phase outcomes and physical retention decisions through the existing owners. It is an advisory bounded browser-storage history, independent of `asset_operations` recovery authority. Opening/filtering it never enumerates Library documents or OPFS objects. The dialog subscribes only while open, uses storage events instead of polling and offers explicit filtered JSONL download. Logging failure does not change mutation outcomes.

Fixed reasons distinguish adopted/projected ownership, invalid authority, inconsistent refs/owners, rollback, pending publication, busy locks, already-absent targets and I/O failures. Recorded deletion counts follow completed physical calls.

Quick-review independent beginning/ending controls use advanced schema9, mediaLibrary10 and physical database11. Optional introControl/outroControl own mode and remembered plain/media fades. Legacy shared color/audio and fade fields are fallback only when the corresponding control is absent. Runtime projection does not rewrite persisted history. Asset references remain in the existing retained image/video slots, including when a control disables the side.

The additive 10→11 admission changes no source rows or media bytes.

## Advisory event history

`composition/persistence/diagnostics/event-history.ts` owns the independent diagnostic history described in [platform tradeoffs](platform-patterns-and-tradeoffs.md#event-history). Under one cross-context lock, append stores only the new sanitized JSONL chunk plus small active metadata. It reads the active payload and archive catalog only for size/day rotation or explicit export. The active segment is at most 1 MiB. Compression precedes one atomic transaction publishing the ZIP and replacing active chunks.

A failed transaction leaves the previous segment intact. The runtime or maintenance journal acquires a nonqueued mutation permit before queueing. It holds the permit through archive publication and recent-view updates. There is no idle maintenance timer or product database admission. Recent views may lag or lose events on advisory failure.

Archive export uses its own committed snapshot and never fixes storage on read.

Quick-review scene appearance uses advanced schema10, mediaLibrary11 and physical database12. Optional background rememberedPaint/rememberedLayout preserve the chosen fill and geometry while disabled or using an image. Assets remain in the existing image reference slots. Optional watermark text strike preserves legacy omission. The additive11→12 admission publishes only the domain contract: workspace rows, history, recovery, immutable bytes and ownership remain unchanged.

Older versions refuse the newer database before writing settings they cannot preserve.

Quick-review independent text uses advanced schema12, mediaLibrary13 and physical database14. Optional text, scene captions and ordinary voiceover text snapshots survive current content, history and recovery. Fragments own no audio bytes. The additive13→14 admission changes only the domain contract and preserves existing rows and immutable media. Existing projects without these fields open without a text document.

Earlier writers refuse the newer database before silently dropping authored text or clip snapshots.

Quick-review source attenuation uses advanced schema13, mediaLibrary14 and physical database15. Optional original.mutes contains take identities or detached source intervals. Derive linked coverage from ordinary voiceover geometry. Manual source gain and immutable media remain unchanged. The additive14→15 admission writes only the domain contract, retaining workspace rows, history, recovery and asset references.

Earlier writers refuse the newer database before dropping source mute bindings.

Quick-review AI text proposals use advanced schema14, mediaLibrary15 and physical database16. Optional fragment.origins records bounded descriptive provenance for explicitly restructured text from multiple sources. It owns no asset bytes or lease. Single-origin records remain admitted. All origin words count toward the existing document40000-word limit.

The additive15→16 admission changes only the domain contract, preserving workspace rows, history, recovery and immutable media. Replace and hidden-variant Apply use one existing advanced-content history operation, retaining ordinary voice takes, immutable text snapshots and source-mute bindings. Receipt acknowledgement reads canonical history before joining or saving newer buffers.

Quick-review source master gain edits use the compact `sourceAudio` history operation with only muted/volume before and after. Manual gain ranges, source mute bindings and other content remain in the replayed document. Compound edits retain full advanced-content operations. Existing histories are not rewritten on read. MediaLibrary16 and physical database17 admit this operation through a metadata-only16→17 step without scanning or rewriting workspaces or immutable media.

Earlier applications refuse the newer database before mutation. Alpha data migration is not required. Supported existing projects open through ordinary read-only admission, and invalid or future storage receives the existing recovery refusal without deletion.

After complete previous and candidate history admission, successful review-owner writes also re-encode legacy gain-only advanced-content steps as `sourceAudio`. Each step retains its identity, timestamp, order and cursor/redo meaning. Compound content snapshots remain full. Baseline, retained history and recovery keep the same reference graph. Reads do not change stored rows, and a failed transaction leaves the original legacy history intact.

This uses the existing database17 contract without mandatory migration or a second storage authority.

Private source retirement requires physical database25 and assetGraph contract2. The additive24→25 step changes only the journal contract, preserving existing authority and immutable objects. Quick-review history compaction and ordinary Montage placement removal atomically enqueue exact old-minus-new `{projectAssetId, expectedAssetId}` candidates in the existing outbox for physical deletion. They do not scan Library or remove source rows during autosave.

The existing lifecycle deletion owner acquires the available exclusive resource-reader gate before fresh source admission. Before logical release, the lifecycle deletion owner checks the complete authority. This includes exact source binding, private body ownership, immutable reference metadata, independent Library cards and own image/review sidecars. It also includes complete video/scenario/review dependencies, pending export inputs, publication and rollback claims. Source row, exact owner/reference release and the updated physical intent commit together.

Other byte owners survive. Physical authority is then reread before object deletion. IO failure preserves the intent. Busy readers and ambiguous authority retain logical candidates, including logical-only intents with no physical objects, for existing advisory startup replay. A changed binding ends only that old causal candidate and never removes its replacement.

Privacy erasure retains its separate cancellation/drain authority.

Recorded interaction authoring uses the current database and logical domain versions in [generated project facts](../engineering/project-facts.md). Its additive admission in [the migration registry](../../apps/extension/src/composition/persistence/infrastructure/indexed-db/database-migrations.ts) changes domain contracts only and preserves source telemetry, media, document/history/recovery rows and immutable bytes. Optional bounded anonymous keyboard rhythm, pointer observation/gesture metadata, authored focus paths and action feedback settings roundtrip through their existing owners. Quick review admits these fields through its [advanced schema owner](../../apps/extension/src/features/video/review/advanced/validation.ts). Earlier applications refuse the newer database before silently dropping these fields.

Reading older supported documents does not write or invent missing captured events.

Standalone interaction authoring uses project JSON version3 only when cursorFocusPath or actionFeedback is present. Supported version2 projects remain admitted without a read-time rewrite. The portable project discriminator makes older duplicate-import writers refuse these authored branches before publication, independently of their database version. Duplicate restore remaps both focus-path binding and action-feedback recording IDs through the existing exact reference owner, preserving instance identity, source times and immutable source facts. Ordinary source-timing mutations retain version3 even after removal of optional authoring fields.


Quick-review source cropping uses optional `canvas.crop` in the advanced content schema. The rectangle uses original source coordinates, normalized to the unit square. The additive database admission changes domain contracts only. It preserves existing workspace heads, history, recovery drafts, telemetry, and immutable media. Earlier applications refuse the newer database before writes. See [generated project facts](../engineering/project-facts.md) and the [migration registry](../../apps/extension/src/composition/persistence/infrastructure/indexed-db/database-migrations.ts) for current versions.

Crop edits use the existing content operation and workspace queue. Revision and source identity checks also apply to these edits. A failed save retains the local draft and the last saved document. Reading an older project does not create a crop or write a normalized document.

Gallery workspace colors belong to project UI settings, outside content history and export. Optional `ui.workspaceColors` stores independent light and dark values. Missing values use the resolved theme token without a default write. Advanced schema22, mediaLibrary26 and database31 prevent older writers from dropping the map. The additive migration preserves existing rows and immutable media. The existing UI autosave queue owns changes and retry.

Gallery track controls use advanced schema23, mediaLibrary27 and database32. The additive migration preserves existing rows and immutable media. Optional UI gates separate original audio, voiceover, music and text. Legacy voiceover and music gates use the grouped audio value. Legacy lock flags remain admitted and retained, but no longer restrict Gallery editing. The editor exposes no lock command. The review session orders master control changes after accepted field captures. Notes, history commands and accepted receipt recovery retain their existing behavior. Master changes preserve instance settings and update legacy enable flags atomically. Undo, Redo and return to history start restore these gates with the history cursor in one candidate. Local and durable history use the same cursor transition. Legacy lock data remains outside history. Reload discards failed control requests and invalidates queued continuations.

## Tour image-window appearance

Tour Appearance owns the optional global `stage.windowHeader`. Every image slide uses this header. Optional `imagePlacement` retains the bitmap center and scale independently from timed cameras. Original source dimensions and normalized targets remain unchanged.

Database34 and scenarioProjects8 admit these fields through a metadata-only upgrade. The upgrade preserves current projects, saved history, media and editor documents. Earlier writers refuse the newer contract before mutation. Ordinary reads do not write missing defaults. The existing Scenario aggregate writer owns saves, revision refusal and recovery. Portable Scenario JSON retains header PNG data and source placement through the existing codec.

## Montage original audio

Montage stores original-audio attenuation in project JSON version 6. Each attenuation override belongs to one audio take. The take records a volume from 0 to 1 and exact project-local asset and source-instance targets. These targets do not acquire resource ownership or storage access. Unresolved targets remain inert.

Preview and export multiply this attenuation separately from the manual gain envelope. Overlapping overrides use their minimum volume. Each override follows the current result interval of its audio take. Hiding the owning audio track temporarily excludes its override. Showing the track restores the same binding. Individual take volume and mute settings do not remove the binding.

Splitting a target preserves its source-instance identity. Duplicating a linked group remaps targets in its copied takes. Duplicating only a take retains its explicit targets. Removing one override leaves other overrides and manual gains unchanged.

Content mutations promote the project to version 6 when an override is present. Later mutations retain version 6 after removal of the last override. Versions 2–5 remain readable when this field is absent. Older project readers refuse version 6 before publication. This change does not require a physical database migration.


## Montage audio track masters

Project JSON version 7 admits optional `audioVolume` from 0 to 2 on AUDIO tracks. Omission means 1. Versions 2–6 remain readable without this field. Older readers refuse version 7. Content mutations promote the project to version 7 when a track has this field. Later mutations retain version 7 after field or track removal.

Preview and export multiply the track master separately from clip gain, fades, transitions, and original attenuation. Master edits preserve authored clip fields. A zero master does not remove original attenuation bindings. Track visibility remains a separate gate. Independent EffectV1 audio retains its own gain.

The existing project mutation, history, and save owners control these edits. Opening a project does not write a default master. This change does not require a physical database migration.


## Audio fade authoring and export phase

Gallery and Montage share the audio fade limit and linear envelope geometry. Audio fields accept up to 60 seconds, bounded by clip duration. Visual fade commands retain their five-second limit. An AUDIO fade command changes only its selected clip. Visual commands retain their existing linked operation.

Gallery adapters preserve source-time phases. Montage adapters preserve result-time phases. Overlapping fades use the minimum of both ramps. Independent gain stages multiply manual envelopes, fades, original attenuation, and transitions.

The offscreen collector derives `audioFadePhase` for each renderable media clip. It replaces imported properties with canonical phase data. Partial exports retain authored fade durations and advance the phase offset. This field belongs only to the export plan. It adds no durable field or persistence writer.


## Montage media gain interpretation

Preview and export use the existing `getClipGainRange` rule for media clips. Each explicit absolute endpoint takes priority over legacy multiplier fields. An absent endpoint uses the legacy volume and envelope. The existing rule bounds each legacy factor and final endpoint from 0 to 2.

Export derives canonical endpoints in a temporary media plan before range cropping. The plan multiplies track volume once, separately from fades, original attenuation and transitions. Opening and direct export interpret admitted legacy projects consistently. Rendering does not rewrite the supplied project or its durable gain fields. EffectV1 audio plans retain their independent gain semantics.


## Camera reflection in Montage

Project JSON version 8 admits optional `cameraMirrored` on VIDEO clips. The value must be a boolean. Omission means false. Versions 2–7 remain readable without this field. Older readers refuse version 8. Mutations retain version 8 after removal of the field or clip. Opening does not write a default.

Only clips on CAMERA tracks apply reflection. Other VIDEO clips retain the setting without applying it. Reflection changes camera pixels inside the cropped window. It preserves source clocks, placement, masks, shadows and window decoration. Source-bound action positions follow reflected pixels. Their glyphs remain upright.

The existing camera command, project mutation, history and save owners control these edits. This change adds no resource writer or physical database migration.


### Media window shadow colors

Video-project schema 9 admits `shadowColor` on VIDEO and IMAGE clips. The field contains a bounded color that the foundation parser supports. Versions 2–8 refuse this field. Readers refuse future versions. Mutations retain schema 9 after removal. Opening does not write default colors.

Color belongs to each media window. It does not change source bytes, placement, source time, or EffectV1 settings. Zero intensity retains the color. Mode changes retain authored colors. A missing color uses the existing mode default. Track application copies the source color and removes a target color when the source uses the default. Existing mutation, history, save, and export owners retain authority.


### Camera circle windows

Video-project schema 10 admits the circle shape on VIDEO camera appearances. Versions 2–9 refuse this shape. Readers refuse future versions. Mutations retain schema 10 after removal. Opening does not write default appearances. Non-camera VIDEO clips retain dormant settings.

The visible circle fits inside the authored pixel frame. The original frame and source clock remain unchanged. Gallery and Montage use the same frame and shape parser. Camera drawing, shadows, crops, and action editing use this geometry. Action editing evaluates the current camera position before source projection. Crop and mirror apply before rotation and transition scaling. Existing history, save, resource, and export owners retain authority.


### Camera position crops

Video-project schema 11 admits an optional crop on VIDEO camera positions. Versions 2–10 refuse this field. Readers refuse future versions. Mutations retain schema 11 after removal. An absent crop inherits the clip crop. Opening does not write defaults.

Crop values follow source time and the existing position transition. Cuts and rates do not rewrite these anchors. Shape, roundness, reflection, and shadow remain clip settings. Position reset removes its crop override. Existing commands, history, save, and resource owners retain authority. Gallery and Montage share crop validation and interpolation arithmetic. Each editor retains its transition scheduling.


### Camera hidden intervals

Video-project schema 12 admits optional `cameraHiddenRanges` on VIDEO clips. Versions 2–11 refuse this field, including an empty list. Readers refuse future versions. Mutations retain schema 12 after removal. Opening does not write defaults.

Schema 12 permits up to 512 ordered intervals with unique IDs on each clip. Source times are finite seconds from 0 to 86400. The start is less than the end. Intervals can touch but cannot overlap. Visibility includes the start and excludes the end.

Schema 58 allows up to 1024 intervals on a result-clock clip after conversion. Lists above 512 share a project budget of 262144 entries with camera phases. Split and Duplicate check this budget before they change the project, selection, or history.

Only CAMERA tracks apply these intervals. Other VIDEO clips retain dormant intervals. Montage uses camera source time. Gallery uses main source time before its camera offset. Both editors share interval validation and membership. Conversion must adapt these clocks.

Hidden intervals preserve camera trajectories, crops, source bytes, and audio. The inspector continues to edit hidden cameras. Cuts, rates, movement, and duplication retain source anchors. Existing commands, history, save, resource, and export owners retain authority. This change adds no writer or physical database migration.


### Montage source crop

Video-project schema 13 admits optional `sourceCrop` on VIDEO and IMAGE clips. Versions 2–12 refuse this field. Readers refuse future versions. Mutations retain schema 13 after removal. Opening does not write defaults.

The crop uses normalized coordinates in the original source. Both editors share crop validation and inverse rectangle geometry. Each clip retains its own crop. Crop edits preserve clip placement, scene dimensions, source clocks, audio, and immutable media. Explicit fitting uses the cropped source dimensions. Applying visual settings to a track preserves each target crop.

Drawing and source-point projection use the same fitted geometry. Headers join the cropped media plane. Source points outside the crop do not project into the scene. Manual scene points remain independent. Recorded separate cursors retain their source points and easing. Camera containment uses the original source binding and exact eased interval bounds.

The existing command, history, save, and resource owners retain authority. Preview seeks do not reload the source. A preview failure preserves editable metadata. This change adds no persistence writer or physical database migration.

## Montage scene background variants

Montage project schema 14 admits optional `sceneBackground.remembered` and `imageFit` on an image background. Earlier schemas refuse these fields. Readers retain schemas 2–19 without these fields and refuse future versions.

The remembered object contains at most one solid, gradient and image variant. Variants cannot contain another remembered object. Gradient variants retain authored animation. Image variants retain their asset identity and optional fit mode. Missing `imageFit` retains legacy cover rendering without a write.

Background changes retain the outgoing variant through the existing project updater, history and save authority. The current project supplies remembered values when another edit uses stale UI data. Undo and redo restore complete snapshots. Later mutations retain schema 14 after field removal.

Dormant image assets remain in the project asset graph. Existing save, backup and deletion owners retain their bytes. Export admission checks active and dormant image references. Preview loads only the active image. Failed decoding retains the authored settings and existing fallback paint.

These settings apply to the project canvas. They do not resize clips, change source clocks or define source window layout. No database store, resource authority or asynchronous writer changes.

Source deletion with user approval removes matching active and remembered image references. It preserves other variants. Active image removal restores the remembered solid variant or uses the legacy fallback.

## Montage rounded media windows

Project schema 15 admits `windowCornerRadius` on VIDEO and IMAGE clips. The value is a finite number from zero through 4096 in logical project pixels. An absent value keeps the rectangular window. Older schemas refuse this field. Reset retains schema 15. Reading does not add defaults or change source data.

The radius applies to the visible decorated window, including its header. Rendering limits the radius to half the smaller window dimension. Source crop precedes fitting. Preview and export use the same mask. Source-point admission and continuous cursor containment use shared rounded-window geometry. Gallery retains its coordinate adapter and uses the same clearance calculation.

Camera tracks retain this field without applying it. Their camera appearance remains authoritative. Ordinary track style application copies or removes the radius while retaining each target source crop. Existing project mutation, history, save, revision and resource owners retain authority. This field adds no writer, queued operation, database store or physical migration.


## Montage scene background blur

Project schema 16 admits optional `sceneBackground.blur`. The value is finite and ranges from zero through 25 logical project pixels. Older schemas refuse the field. Readers accept schemas 2–19 without the field and refuse future versions. Reading adds no defaults. Reset and removal retain schema 16.

Blur applies to the complete gradient or image background after fitting and animation. Solid backgrounds retain the value without applying it. Kind changes, image replacement and source deletion preserve this common value. Remembered paint variants cannot contain blur. Clips, headers, shadows, actions and transitions retain their own rendering semantics.

The existing project updater applies scalar blur edits to the current background. Undo, redo and save use existing snapshots and revision authority. Invalid edits and repeated equal edits preserve project identity and history. This field adds no writer, queued operation, store or physical database migration.

Both editors use the same edge-padded Canvas filter. Montage converts project pixels to output pixels once. Its temporary raster limits each side to 2048 pixels and the filter radius to 128 pixels. Three exclusive surfaces require less than 64 MiB. The existing pool owns allocation and release. Failed filtering releases surfaces and fails only the affected rendering operation. Export publishes static cache entries only after successful drawing.

Static background rasters retain one exclusive pool lease for at most one second. Cache identity includes paint, output dimensions, blur scale and decoded image identity and size. Changes release the previous lease before allocation. Animated gradients bypass this cache. Expiry clears the image reference. Failed drawing does not publish a cache entry.

## Montage media padding and decorated fitting

Padding is an explicit framing command for one ordinary VIDEO or IMAGE clip. The existing transform owns its placement. The command adds no persisted padding field or schema version. It preserves source crop, header, opacity, timing, effects and other clips. Explicit fitting centers the window and resets rotation. Later placement remains free.

The inspector measures the decorated window after rotation. Its editable inset leaves at least one available canvas pixel. Impossible values fail without changing history. Unchanged rounded input preserves exact placement. Invalid, locked, missing-source and CAMERA edits retain the current project. Repeated equal commands add no history entry.

Ordinary fitting uses the cropped source and its header as one plane. Camera fitting keeps its existing adapter and dormant header behavior. Ordinary scale controls accept 1–300 percent. Camera scale controls retain 10–300 percent. Existing readers already admit these values. Fit percentage remains a preset hint beside freely editable transforms.

Gallery and Montage share the inset calculation. Gallery retains its enabled-background policy and extra-header output size. This command uses existing mutation, history and save owners. It adds no writer, resource owner or database migration.


## Montage motion blur phases

Project schema 17 admits optional `motionBlur` on a `MotionRegion`. The shared Gallery parser validates the `enter`, `exit` and `link` settings. Each setting contains a boolean `enabled` and a finite `strength` from zero through one. Unknown phase keys do not enter the admitted model. Earlier schemas refuse the field. Readers accept schemas 2–19 and refuse future versions.

Reading adds no defaults. Absent phase settings retain the legacy `motionBlurAmount` behavior. An explicit phase map overrides that scalar. A missing phase in an explicit map stays disabled. Disabled settings retain their strength. The first phase edit preserves the other legacy strengths.

Entrance and exit use the retained animation clock. An outgoing source region owns link blur, including edits through the selected connection. Connected entrance and exit phases do not blur. Explicit phases do not blur during a hold or an instantaneous transition. Exposure cannot sample a different camera across a hard boundary. Continuous source-bound split parts retain their shared exposure when their clocks and camera geometry agree.

The existing project updater merges scalar phase edits into its current region. Invalid, repeated, missing-target and locked edits preserve project identity and history. Undo, redo, save and portable restore retain authored settings. Clip duplication copies bound motion regions with independent identities and maps connections between copied regions. It removes connections to sources outside the copied selection. Unbound scene regions remain unchanged.

Mutation and clearing retain schema 17. This field adds no writer, queued operation, store or physical database migration. The existing save revision owner remains authoritative.


## Montage camera phase transitions

Project schema 18 admits optional `phaseTransitions` on a `MotionRegion`. The partial map contains `enter` and `exit` types. Valid types are `none`, `linear`, `ease-in-out`, `ease-out` and `instant`. Earlier schemas refuse the map. Readers accept schemas 2–19 and refuse future versions. Unknown map keys do not enter the model.

The existing `zoomInDuration` and `zoomOutDuration` fields remain authoritative. Reading adds no defaults. An absent phase retains its scalar easing curve and endpoint behavior. Explicit `ease-in-out` uses the Gallery smoothstep curve. Legacy scalar `EASE_IN_OUT` retains its two-piece cubic curve.

An explicit `none` consumes no transition time. An exit with this type holds the camera target until the region ends. `instant` remains a separate mode. Editing one phase reserves the other active duration. Two explicit phases fit their active durations proportionally into the retained animation interval. An explicit duration is finite and ranges from zero through 60 seconds.

New manual and automatic camera regions use explicit Gallery smooth defaults. The existing project mutation owner promotes these projects to schema 18. Factory calls without phase settings retain their legacy contract. Mutation and clearing retain schema 18.

The existing updater merges each scalar command into the current region. Invalid, equal, missing-target and locked edits preserve identity and history. Undo, redo, save and portable restore retain the settings. Source-bound split parts retain their animation clock. Clip duplication copies bound settings into independent region identities.

Connected regions retain their phase settings. Existing connection topology suppresses connected entrance and exit phases. Connection easing retains its existing owner. The shared transition math adds no writer, store, resource or physical database migration.


## Montage spatial camera settings

Project schema 19 admits optional `perspective`, `depthOfField` and `spatialReference` fields on a `MotionRegion`. Earlier schemas refuse these fields. Readers accept schemas 2–19 and refuse future versions. Reading adds no defaults. Mutations retain schema 19 after removal.

Both editors use the same perspective and depth parsers. Perspective angles X and Y range from −60 through 60 degrees. Angle Z ranges from −180 through 180 degrees. Perspective strength ranges from zero through one. Depth mode is `area` or `depth`. Depth position, width and strength range from zero through one. Softness ranges from 0.01 through one. Disabling a setting retains its values.

The reference rectangle uses normalized project-canvas coordinates. Omission means the whole canvas. Coordinates range from zero through one. Dimensions are positive and do not exceed one. Each far edge must not exceed one by more than 1e-9. This tolerance covers floating-point addition. Source binding retains its timing and lifecycle meaning. Clip placement does not move the reference.

The existing project updater merges spatial scalar commands into the current settings. Invalid, equal, missing-target and locked commands preserve project identity and history. Reset removes only the reference rectangle. Undo, redo, save, hydration and portable restore retain authored settings. Source split, rate changes and duplication retain the settings. Duplicate regions have independent identities.

Evaluated poses and GPU resources do not enter these fields. The change adds no store, writer or physical database migration.


## Montage bookend presets

Project schema 25 admits optional `bookendPresets`. Each intro and outro slot retains image and video variants independently of its active mode. Earlier schemas refuse this field. Readers refuse future schemas. Reading adds no defaults. Mutation and removal retain schema 25 or a later version.

Each variant references a project material by its exact `assetId`. The reference does not contain a private resource identity. Inactive variants retain their references. Material use counts protect all retained variants from unused cleanup. Confirmed source removal clears only matching variants. Copy and portable restore preserve settings and material identities. The existing restore owner remaps private source identities separately.

Both editors share media framing, image duration, video trim and audio settings. Each editor retains its source admission limits. Native trim uses source seconds and cannot exceed the accepted material duration. Explicit insertion refuses a range shorter than one project frame.

A preset edit changes the recipe for future insertions. It never rebuilds existing clips. Insertion creates ordinary media clips and an editable opaque shape behind them. The linked shape follows splitting, trimming and movement. A speed edit from a source clip also retimes linked shapes with identical bounds. All affected tracks retain their lock and neighbor constraints.

Recipe edits require the exact accepted project snapshot and an idle history owner. Invalid references, stale snapshots and history failures preserve the project and history. The existing mutation, history, save and revision owners retain authority. This field adds no writer, queue, store or physical database migration.

## Montage composition joins

Project schema 26 admits optional `compositionJoins` and transition settings in `bookendPresets`. Earlier schemas refuse these fields. Reading adds no defaults. Mutation never reduces the schema version.

A join descriptor references the start or end of one ordinary image or video clip. The project accepts at most 128 descriptors. Descriptor identities and clip-edge pairs must be unique. Hydration retains valid descriptor shapes with missing clips. Export admission refuses missing anchors.

Insertion records a boundary even when its transition is None. These boundaries limit adjacent composition regions. An intro boundary follows the trailing descendant after a split. An outro boundary follows the original leading clip. Movement, trim and rate changes follow the referenced edge. Deletion removes the exact anchor descriptor. Clip duplication does not copy its boundary. Project duplication preserves clip and descriptor identities.

The anchor edge selects the boundary time. Adjacent explicit boundaries, including None, and the project limits define each complete composition region. Splitting a clip preserves the region and transition window. The anchor clip length does not limit them.

A preset transition configures future insertions. Editing a preset never changes existing instances. Instance edits require the exact accepted project and an idle history owner. Invalid proposals, stale projects and history failures preserve the project and history. Accepted edits create one history step.

Dissolve samples two complete compositions around the boundary. Samples include all tracks, camera settings, effects, captions and watermark. Samples exclude recursive joins and outer fades. The renderer applies outer fades once after the mix. Color transitions cover the current complete frame. Joins never change montage duration or crossfade audio.

Native preview uses the project frame rate or the selected lower cap. Export and size estimation use the selected output frame rate. Fractional rates remain fractional. The Native cadence normalizes rates below one to one. Gallery retains its rational microsecond clock. An unavailable dissolve endpoint fails the affected render request without partial publication. Other timestamps remain available.

The [live preview owners](video-editor-layering.md#live-preview) retain immutable endpoint samples and independent source positions. Source adapters borrow media URLs. The job or preview session owns cancellation and disposal. Cleanup releases samplers before it revokes borrowed URLs. Composition joins add no durable writer, store or physical database migration.

Caption admission checks each held sample at its exact time, including samples outside the selected export range.

Selected-clip export removes whole-composition joins from a temporary subset. A complete selection retains the original project. Project and selected-range exports retain joins. None of these projections changes the accepted root. Hybrid MP4 uses complete composition rendering inside active join windows. Existing fast paths remain available outside those windows.

Both editors share controlled fields and transition settings. Each editor retains timing, resource admission, preview and history ownership. The removed on-video notes interface remains absent.


## Montage camera media clocks

Montage schema 32 admits optional `cameraTiming` on VIDEO clips. A camera placement retains this field after a move to another compatible video track. Earlier schemas refuse this field. Readers retain legacy camera behavior when the field is absent.

`offsetSeconds` ranges from -86400 through 86400. Camera pixels use the clip media clock. Media decoders subtract `offsetSeconds` from that clock. They skip timestamps outside `[0, mediaDuration)`. Missing coverage does not repeat an endpoint frame. An absent `timeDomain` retains source-clock positions, hidden intervals, and edits.

The `bounded` transition policy caps effective position transitions at the next position. Interpolation starts at the previous authored destination and crop. Stored transition durations remain unchanged. Legacy cameras retain continuous interruption.

Gallery conversion creates a linked camera placement for each retained source slice. It retains camera settings when no camera pixels overlap that slice. Disabled tracks retain their placements and immutable media references. Camera offsets do not change montage duration.

Preview, export, thumbnails, and crop previews use the media clock. Source text and camera controls use the authored clock. Unmuted camera audio uses only the covered media interval. Project audio scopes retain authored intervals. Recognition maps those intervals to media time for decoding. Recognized text retains authored time. Existing gain and fade phases retain their authored times.

The existing project mutation owner promotes edits that contain `cameraTiming` to schema 32. Existing history, resource admission, retention, and guarded publication owners retain authority. This field adds no writer, store, or physical database migration.

Montage schema 56 admits `cameraTiming.timeDomain: 'result'` with a required `layoutClock`. Earlier schemas refuse this result clock. Readers refuse future schemas. Legacy cameras retain their source clocks.

Layout time ranges from -86400 through 86400 seconds. Source time ranges from zero through 86400 seconds. Playback rate ranges from 0.0625 through 16. Only result cameras admit `layoutClock`.

The `layoutClock` retains the original layout time, media source time, and playback rate. Conversion records this origin for each camera placement. Timeline placement, source trims, playback offsets, and rate changes map to the retained origin. Camera positions, transition durations, and hidden intervals retain their stored values. This mapping preserves animation through moves, duplication, intro insertion, trimming, splitting, and rate changes. Camera pixels retain their separate media clock.

The existing project mutation owner retains schema 56 after edits. The clock adds no writer, store, resource claim, or physical database migration.

Montage schema 56 also admits `sourceInteractionTiming` on video placements. Its time, source time, and rate use the same bounds as `layoutClock`. Unknown origin fields refuse admission. Earlier schemas refuse retained result-domain interaction documents, including documents with no current placement.

Gallery conversion records this origin when cursor motions, presses, or overrides use result time. Each live bound placement requires the origin. Movement, duplication, intro insertion, trim, split, and rate changes preserve authored phase. Result-time cursor motion and input feedback continue through held video frames. Captured source facts retain their source clocks.

The retained document determines the clock of its derived cursor segments and action occurrences. Native editing maps timeline coordinates through that declared clock. Clip duplication copies the bound document and gives cursor segments and keys independent identities. Aggregate admission failure refuses the complete copy. No new writer, store, or resource authority exists.

## Montage cursor source observations

Montage schema 33 admits optional `cursorTrack.sourceObservations`. Earlier schemas refuse this field. Each group names one recording and one live video source instance. Its samples retain native source time, normalized recording points, capture segments, observation clocks, and observation gaps.

Raw recording observations follow the existing recording admission policy. The group collection and manual timeline samples retain the existing project item limits. Complete source observations can exceed the manual sample limit. Admission bounds projected samples by the retained source count and the number of owning clips. Missing instances, conflicting assets, invalid source times, duplicate identities, and malformed observation fields refuse admission.

The existing cursor owner materializes ordinary project-time samples for each retained clip. It interpolates cut boundaries from the full source observations. Trim, rate, move, split, and hydration repeat this projection without deleting source facts. Stable sample identities retain explicit Native appearance and interpolation edits. Duplication gives the copied group a new source instance. Removal of the last owning clip removes only that instance. History retains the previous snapshot for Undo.

Both editors use the same captured focus derivation. Full-source movement, click, release, and dwell facts determine the preferred trajectory before montage projection. Sparse manual geometry and Bezier controls remain separate authored state. Trusted observations use their complete source coverage and linear captured geometry. A cursor skin or focus edit cannot create an observation inside a capture gap.

Gallery conversion retains every observation, including observations inside cuts. It maps authored focus identities to the destination source instance. Gallery paints no independent cursor. The destination retains captured appearance controls with a hidden skin until the user changes them.

Recording observations can extend beyond the encoded media duration. Source groups retain these observations with their original times within the existing finite 0–86400 second limit. Projection limits timeline samples and source anchors to the owning clip. It can use a later observation to interpolate the final visible position. This corrects schema 33 admission without changing its stored fields or the original recording.

The existing immutable project revision owns derived focus caches. Camera preparation signatures include retained source observations and archived source descriptors. A source fact outside the visible clip can affect its inferred trajectory. This field adds no storage writer, resource store, or deletion authority. Existing guarded publication and source retention contracts remain authoritative.

## Gallery transfer preservation

Montage schema 45 admits optional `resultEndLimits` on project-bound text documents. Each entry identifies an existing fragment and its visible result-time end. Earlier schemas refuse this field. Mutation retains schema 45 after field removal.

Gallery transfer records limits for result fragments that extend beyond the retained main composition. Caption projection applies these limits before bookends can extend visibility. Original fragments, words, and authored times remain stored. Intro insertion shifts limits with their fragments.

Text and style edits retain the limits. An explicit timing edit releases only the affected fragment limit. Deletion removes its limit. New fragments have no inherited limit. Existing rewrite admission refuses excluded or partially excluded fragments before disclosure.

Recording-source actions and signals retain all admitted source facts. Their counts do not use the authored-event limit. Authored events retain that limit. Shape, identity, and reference checks remain mandatory.

Transfer preparation keeps new private Library bindings in memory. The destination transaction rechecks source authority and publishes the binding, byte ownership, and project together. Refusal or transaction failure publishes none of them. Retry creates a new candidate. No compensating deletion can remove another accepted destination or shared source bytes.

Audio acquisition reconciles an insufficient metadata duration through the existing bounded Gallery decoder. It uses the retained take and replacement endpoints. It never extends duration to an unsupported requested endpoint. Source bytes and authored edits remain unchanged.

## Private voice input history

Database version 35 adds the durable `voice_input_history` store and its version 1 domain contract. The additive migration preserves every earlier row and media object. Earlier applications refuse the newer database before ordinary writes.

The store contains one bounded catalog. It owns an epoch, capture sequence, pending capture admissions, twenty retained entries, and physical deletion intents. Immutable audio lives under `sniptale-voice-input`, outside project assets and Library. Ordinary media and project backups exclude this history. Destructive migration requires separate policy and complete recovery coverage.

The history owner serializes catalog and audio transitions through one native cross-context lock and the existing persistent mutation barrier. Opening captures the epoch before waiting for the lock. Publication consumes one admitted capture token and refuses a changed epoch. Mutations compare entry identity, incarnation, revision, and audio digest. Retry advances the revision without changing the original capture order.

Publication writes immutable bytes before committing metadata and eviction intent. Failed publication preserves admitted entries. Recovery deletes orphan bytes and drains physical deletion intents.

Capture admission completes recovery before it creates a new token. Cleanup failure refuses admission and preserves accepted entries. Incomplete deletion prevents further retained publication until cleanup succeeds. Recovery does not change a live processing status. Reads never initialize, repair, evict, or rewrite data.

Raw transcript publication precedes optional correction. Correction failure retains that raw text. A ready entry with failed correction can retain its bounded stage failure in `failureCode`. This field does not determine whether the transcript is usable. Successful or disabled correction clears the field. Explicit retry clears the previous failure before processing. Unsupported failure metadata never replaces accepted text. Deletion, eviction, erasure, and identity recreation invalidate old results. Complete local-data erasure deletes metadata and the private OPFS root even when preferences remain preserved. Its required participant verifies deletion without reopening the deleted database under the exclusive erasure barrier.

Browser termination before a completed audio Blob has no crash recovery guarantee. Retained audio remains available after recognition failure. Voice history never becomes a project source or an AI provider authorization record.


## Camera screen behavior

Gallery advanced schema 24 admits optional `screenBehavior` on cameras and their positions. Montage schema 46 admits the corresponding `cameraScreenBehavior` fields. Valid values are `shrink`, `shift` and `overlay`. Earlier schemas refuse these fields. Readers refuse future schemas. Mutation retains the required schema after field removal.

An absent field retains the previous split rendering. New split choices use `shrink`. New docked cameras retain their overlay layout. Shrink fits the complete main scene inside the free panel and preserves its aspect ratio. Shift preserves the scene scale, centers it in the free panel and clips outside that panel. Overlay leaves the main scene in place. The camera retains the selected panel in each mode. Existing source-time positions control transitions and retain the saved dock geometry and crop. Hidden or unavailable camera content does not reserve a main-scene panel.

Database version 37 changes the mediaLibrary contract to 29 and the videoProjects contract to 6. This additive migration preserves all rows, history, stores, indexes and immutable media. Earlier writers cannot admit this database. Existing project mutation, history, CAS, save and resource owners retain authority. The change adds no writer, queue, store or resource reference.

## Camera shadow direction

Gallery advanced schema 25 admits optional `shadowDirection` on a camera. Montage schema 47 admits `cameraShadowDirection`. Each field contains a mode and an angle. Modes are `classic`, `angle`, `center` and `nearest-edge`. Angles are finite degrees from zero inclusive to 360 exclusive. Earlier schemas refuse these fields. Readers refuse future schemas. Mutation retains the required schema after field removal.

An absent field retains the classic shadow. Angle mode uses clockwise degrees from the positive horizontal axis. The camera retains the angle across mode changes. Automatic modes use the current visible camera window in scene coordinates. Center mode points toward the scene center and reduces the offset to zero near that center. Nearest-edge mode blends outward directions near equal edge distances. Opposite directions can cancel. Both modes use a band equal to five percent of the shorter scene dimension. Evaluation uses no previous frame state.

Explicit directions retain shadow intensity, color and blur. They use the existing camera shadow offset length, including for the glow style. Classic glow remains centered. Split layouts and crop previews retain their existing shadow suppression. Conversion retains the authored settings. Rendering evaluates automatic directions after camera position animation. A directional shadow retains its scene angle when the camera rotates or scales.

Database version 38 changes the mediaLibrary contract to 30 and the videoProjects contract to 7. This additive migration preserves all rows, history, stores, indexes and immutable media. Earlier writers cannot admit this database. Existing mutation, history, CAS, save and resource owners retain authority.

## Border origins and two-sided phases

Gallery advanced schema 26 admits optional border `origin`, entrance `draw-both` and exit `erase-both`. Montage schema 48 admits the same values. Earlier declared schemas refuse these additions. Existing border values remain supported. Mutation retains the required schema after field removal.

Origin values are `top-center`, `top-left`, `top-right`, `bottom-right` and `bottom-left`. An absent origin retains the previous top-center behavior. A corner origin lies halfway along that corner's rounded arc. A square corner uses the corner itself. Distances follow the actual contour rather than quadrant fractions. The path retains its previous starting point and dash phase. Patterned paths retain their existing chord approximation.

Two-sided entrance reveals equal contour lengths in both directions from the origin. Two-sided exit contracts the current visible interval equally from both ends. A rotating partial segment therefore retains its interval when exit starts. Existing entrance, hold and exit clocks remain authoritative. Fade, clockwise and counterclockwise reveal, hold rotation, pulse, ripple, speed and segment settings remain available. The painter retains its rules for closed strokes and empty intervals.

Both editors retain the origin across phase changes and preserve it through conversion, history, save and reopen. Sampling remains independent of previous frames. Existing source cuts, rates and retained phase clocks keep their semantics.

Database version 39 changes the mediaLibrary contract to 31 and the videoProjects contract to 8. This additive migration preserves all rows, history, stores, indexes and immutable media. Earlier writers cannot admit this database. Existing mutation, history, CAS, save and resource owners retain authority.

## Local Montage admission revisions

`workspaceRevision` is a local admission token. An archived revision does not authorize a local write. The `videoProjects` contract version 9 owns `video_project_revisions` in physical database version 40. Each record retains one project identity and its highest allocated or retired revision.

Creation, save and restore allocate a fresh safe integer in the native domain transaction. Allocation uses the highest current native revision and retained revision. Ordinary deletion retains the current revision before it removes the project. In-place cascade writers can advance the live revision without rewriting this record. The next allocation or deletion includes that live revision. Refuse malformed records and safe-integer exhaustion instead of resetting the counter.

Restore preserves authored project content and timestamps. It allocates local admission metadata and rebinds `presentationRevision` to that local revision. Retain revision records after ordinary deletion. Remove them during whole-local-data erasure. Exclude these local counters from portable media backup and synchronization. Editors must submit their loaded numeric admission token to obtain lifetime fencing. A timestamp-only caller does not obtain that guarantee.

## Experimental immutable sync capture

The additive sync stores preserve released domain rows and immutable objects. An explicit profile enables the bounded capture path. The profile remains disabled by default.

The domain transaction saves its accepted change and one native sync operation together. The operation header retains enrollment lifetime, causal identity, source fingerprint and display metadata. Root state independently retains generation and predecessors after deletion and recreation. Capture generation does not allocate native project admission revisions.

One operation key spans native, prepared and published phases. Preparation replaces the native snapshot with exact portable bytes. Publication replaces portable bytes with compact publication facts and immutable file descriptors. Publication replay uses stable identity in every phase. Queue controls and history do not require an old full snapshot.

The bounded capture path accepts at most 32 rows in each collection and 1 MiB of metadata per native snapshot. No fixed operation-count limit blocks saving. Actual storage failure aborts the native transaction. Missing dependencies or unsupported sidecars refuse the enabled mutation. An absent or disabled profile does not read the graph or append an operation.

Native and prepared phases retain file claims. Published operations retain explicit compact pins until checked release. Unknown prototype records remain unchanged and refuse sync and destructive cleanup. Native media bytes remain in OPFS. Sync records contain metadata and references without media Blobs. Existing backup codecs supply the portable representation.

## Prepared Montage revision publication

The project owner publishes accepted native revisions through two transaction phases. The first phase writes the project and prepared project assets. The second phase writes project sidecars with the assigned local revision. Callers retain admission, revision allocation, transaction completion and resource cleanup.

Archive restoration retains its strategy, conflict checks and complete replacement policy. It publishes independent exports between the two project phases. Synchronization does not use archive replacement to apply a project revision. Saved exports remain independent unless the project uses them as editing sources.

The bounded sync command requires an enabled experimental profile and the prepared native predecessor. It checks accepted dependency generations and causal predecessors inside the project transaction. It also checks current Library identities, child records and immutable physical references. Metadata and file preparation occur before this command under the existing resource protection.

A dependency that lacks local bytes requires hydration before application. A tombstone, conflicting revision or different incarnation requires explicit resolution. Matching bytes alone do not authorize a different logical dependency. The command preserves Library relationships and refuses hidden source substitution.

Incoming project admission also compares the receiver's space, enrollment creation time and exact expected basis. Matching generation and workspace revision alone do not authorize replacement.

Project publication, detached private-resource release and the application receipt commit together. Failure preserves current roots and the prepared candidate. A repeated accepted operation returns its receipt before checking later dependency changes. Pending local project changes refuse incoming replacement. This bounded command adds no product network route or automatic historical binding.


### Experimental media replica admission

The enabled experimental profile captures a published project-asset Library source in its native publication transaction. The capture has an independent operation identity. Pending media captures retain their physical files through the existing asset retention authority.

Project capture records the causal heads of its editing dependencies in the same transaction. It compares the current normalized source snapshot with the digest of the accepted media head. A metadata change without a matching media revision causes refusal. Unknown prototype records remain unchanged and prevent destructive cleanup. They do not supply admitted dependency evidence.

The media replica command accepts a verified original-only project-asset source under the receiver's exact space and enrollment lifetime. First import requires an absent native identity. An update requires the expected generation, basis and native digest. Pending local changes cause refusal. Source publication, causal state, receipt and any durable delete intent commit together.

Canonical source admission refuses byte replacement when a retained dependent uses that identity. The existing asset deletion owner preserves other claims and completes physical cleanup after commit. An exact receipt replay returns a duplicate without reverting later accepted state. The caller must verify bytes and retain durable staging protection until publication commits.

Each accepted local or incoming tombstone marks its causal root state as deleted. Accepted live capture or application clears that fact. Restoration of an absent nonzero predecessor requires the exact graveyard. A missing root or missing digest alone cannot authorize restoration. The parser rejects a deleted state that also claims a live native digest.

Incoming deletion verifies the same enrollment, generation and basis as revision application. It refuses active resource readers, pending publications and independent dependencies. Domain transaction participants delete the logical root without an outgoing capture. The graveyard, receipt and physical-delete intent commit together. No prepared publication journal is necessary because deletion stages no object bytes before commit.

The existing transition and lifecycle holds protect native deletion through physical cleanup. Cancellation before commit preserves the source and provenance. Cancellation after commit preserves the applied result and durable cleanup intent. Exact receipt replay cannot delete a later restored root.

The media source publication participant also serves backup restoration. Backup retains conflict policy, transaction completion, sidecars and cleanup. Its publication order remains Library source, thumbnail, project child, then other sidecars. The participant does not start transactions or transfer files.

This bounded integration does not implement all media writers, existing-data bootstrap, remote catalog admission or network transfer. The experimental profile remains disabled by default.


## Durable outgoing preparation

The existing sync_capture and sync_outbox stores retain the operation and a compact operation locator. The locator contains no portable payload. This first release format does not convert unsupported prototype records or change released native storage.

Preparation detaches inputs before database admission. The owner checks the exact normalized native source, its immutable fingerprint and enrollment lifetime. One transaction replaces the native phase with accepted portable text and immutable object bindings. It does not require the latest root generation. Earlier operations remain valid after later editing, deletion or recreation.

The first accepted encoding wins. Every caller uses the returned accepted value. Portable text has a 4 MiB UTF8 bound and at most 64 object bindings. The workflow owns portable and wire parsing. Physical attempt keys do not belong to preparation.

A refused preparation preserves the native snapshot and claims. Repeated preparation returns accepted bytes without reading a newer live source. Reads perform no writes. Preparation does not authorize source release.

After durable preparation commits, its claims protect accepted transport files. The workflow releases only its own new writer leases. It then removes obsolete writing markers under available object locks. Repeated preparation can settle markers without releasing leases on borrowed native files. A failed marker removal preserves accepted files and claims for retry.

Portable object descriptors use base MIME types. Native metadata can retain codec or charset parameters. A verified receiving boundary restores those parameters from typed metadata when it creates native references. Borrowed references retain their exact admitted identity.

Descriptor comparisons use the base type. Native row and reference comparisons retain their exact type. A different base type, size or digest still refuses admission.

Startup recovery removes obsolete writing markers when valid durable claims retain their files. Unresolved or inconsistent retention evidence preserves both markers and bytes. An active writer retains its marker. This maintenance preserves retained files.

## Durable physical dispatch attempts

The sync persistence owner stores immutable attempt identities, digests, remote manifest keys and object mappings in sync_outbox. Attempts contain no portable or manifest text. The dispatcher reconstructs exact manifest text in memory from the accepted preparation and canonical wire encoder.

Admission detaches inputs before waits. The native transaction checks current enrollment, exact preparation and physical bindings. Exact attempt replay returns accepted metadata. Contradictory identity reuse refuses without replacement. Later dispatches reserve independent physical paths for unfinished files.

The wire format still carries unchanged logical operation text and ordinary remote file mappings. Native file locations and credentials do not enter remote records. Existing transfer adapters send the files. New files require acknowledged PUT and streamed size/SHA readback before completion evidence. Manifest publication follows file preparation.

Unknown outcomes preserve the single prepared payload and physical attempt identities for recovery. Verified publication compacts the operation without granting source-release authority.

## Metadata catalog and selected replica preparation

The catalog scanner lists only the selected space manifest prefix. It checks bounded streamed metadata, exact physical keys, digests, canonical wire records and space identity. Discovery reads no original or export files and writes no native state. The current scanner admits at most 10000 manifest keys, 1024 pages and 64 MiB of decoded keys and manifest bytes. Each manifest has a 4 MiB bound. These limits bound the current implementation. They do not qualify full R1 capacity. A budget failure, cursor cycle or unavailable metadata fails the scan instead of publishing partial authoritative state. Invalid immutable entries retain fixed diagnostics.

The pure graph groups exact logical bytes and retains physical alternatives. Contradictory logical variants quarantine the whole operation identity independently of listing order. Missing, cyclic, quarantined or foreign-root ancestry cannot authorize a root. Known affected roots remain blocked while other roots retain their state. Concurrent heads remain explicit. Deletion remains active until an explicit restore covers the unresolved deletion ancestry. Project dependency availability compares exact current media heads with causal operation IDs. Native generation counters do not become remote ordering authority.

Before staging, selected preparation verifies that each expected local head belongs to the selected remote ancestry. At commit, native publication verifies the same expected basis, generation and enrollment lifetime. A stale catalog observation cannot authorize a different local branch.

Selected preparation refuses deleted, blocked, conflicting or unavailable roots. Unreadable manifest ownership also prevents native admission. The workflow detaches selected metadata and target-local admission before asynchronous work. It checks actual borrowed Library files against their independently selected media revision. It stages only editing files through the existing streamed backup staging owner and creates the existing native ready journal under durable-operation protection. The native receipt uses the logical record digest across physical attempts. Missing physical copies can use another retained attempt. Failure before journal admission cleans new staged files through the existing owner. After admission, the caller publishes through the existing ready-journal retry and recovery owner. Saved exports remain discoverable metadata and ordinary remote files without forced download to open a project. The profile remains disabled until runtime, queue, catalog persistence, capacity and retention acceptance are complete.


## Checked remote file reuse

The outgoing-attempt owner records compact completed-file facts after acknowledged PUT and complete size/SHA readback. Each fact retains enrollment, immutable source binding, digest, ordinary filename and remote path. It does not require a retained snapshot, portable text or physical manifest text.

Unknown-outcome PUT does not supply completion evidence. A server write can remain pending after a lost response. Reuse never assigns new references to that uncertain path.

Completion admission checks the current enrollment, exact preparation and immutable attempt in one transaction. Exact retry returns accepted evidence. Failure preserves prior successful evidence and source claims. Read-only discovery checks compact descriptors. The current bounded lookup remains a capacity gate for the full release.

The workflow checks digest, size, MIME type and filename against the selected source. The wire owner confines retained mappings to the same space Files namespace. Normal reuse checks current existence and size. Explicit content recheck verifies bytes. Missing or corrupt candidates receive independent replacement paths. Temporary failures, authorization failures and cancellation stop the affected dispatch.

Independent revisions retain independent manifests even when they reference the same completed file. Historical completion and provider stat grant no release authority. Local file retirement requires its own current integrity check.

## Metadata-cost reference publication

Provider stat observes one ordinary file and its safe integer size through bounded provider metadata. It supplies no content digest, durability or release proof. WebDAV uses the existing guarded SDK PROPFIND with depth zero. The common contract does not use ETag, locks, rename or folder semantics for this observation.

Outgoing reference selection accepts native acknowledged completion evidence and caller-owned checked catalog mappings from causally ready operations. It detaches relevant strings, mappings and exclusion state before asynchronous work. The wire owner checks canonical logical bytes, physical keys and space identity. Pending, quarantined, invalid and malformed alternatives cannot supply references. Dispatch does not scan the remote namespace itself.

Normal metadata publication uses stat instead of downloading unchanged files. A missing file or changed size causes a fresh upload path. Unavailable or malformed metadata, authentication failure and cancellation stop dispatch. New uploads still require acknowledged PUT and streamed size and SHA readback before native completion admission. Reused catalog paths do not create native completion evidence.

A same-size external change can pass stat. Successful reference publication does not attest current file bytes. Actual hydration still checks streamed size and SHA before staging finalization or native publication. Explicit content recheck remains available for outgoing integrity checks. Reference publication does not release source claims or permit unload. Any later operation that can reclaim local files must independently establish its exact release conditions and current remote integrity.

This bounded flow supports another browser through a fresh checked metadata scan, including after restart. It does not persist the catalog or qualify incremental lookup capacity. Preparation still requires local originals and hashes their bytes. It does not enable metadata editing while originals are absent locally. The experimental profile remains disabled until the remaining R1 gates pass.

## Advisory sync manifest cache

The sync-catalog owner stores one bounded raw-manifest snapshot in sync_catalog_cache. Physical database version 42 adds that empty store under syncCapture contract version 3. Store classification: derived-rebuildable. Migration preserves existing source rows, claims, outbox evidence and immutable files. The cache has no publication, completion, settlement, retention or unload authority.

A snapshot contains exact manifest keys, declared sizes and raw text for one enabled native profile. Space, connection generation and profile creation identity bind its scope. The cache owner detaches and checks structural inputs before mutation. One transaction checks the current profile and atomically replaces the bounded snapshot under the existing mutation barrier. A missing, changed or recreated profile refuses a delayed replacement. Read operations never repair or rewrite storage. Cache IO refusal remains advisory and permits network fallback.

The transfer workflow performs a complete remote listing on every refresh. Only currently listed keys participate. Cached bytes must match the listed size, key digest, exact wire identity and selected space. The existing wire and domain parsers remain authoritative for admission. The workflow rebuilds causal heads, dependencies, conflicts and quarantine decisions from those checked manifests. A failed or cancelled scan returns no partial catalog and does not replace the previous cache. Cancellation during subsequent cache admission prevents graph return but can leave a complete advisory snapshot. Concurrent completed refreshes can replace this advisory snapshot in either order without changing domain state.

Normal cache hits assume immutable manifest keys. They do not detect a same-key, same-size external rewrite. An explicit cache bypass reads and checks current remote manifest bytes. No ETag or CAS property grants integrity. Media hydration still checks streamed size and SHA before native publication. This cache removes repeated metadata GET within existing pilot limits. It does not optimize parsing or remote listing. Production connection lifecycle, offline admission and full capacity remain separate release gates.

## Durable outgoing queue and verified publication

Physical database version 43 advances syncCapture to contract version 4. The migration checks the three existing sync stores without rewriting rows. It adds no store. Older clients refuse the newer database.

The sync-capture owner stores queue controls in sync_outbox. Compact publication facts belong to the operation in sync_capture. Connection controls bind space, namespace generation and profile creation timestamp. Operation controls bind the immutable native-source fingerprint across every phase. Owner revisions reject stale commands. Each execution receives a fresh run ID. Stage events preserve that command revision.

The native queue offers bounded pages and an exact operation reader. Each read checks the current profile and stable operation header. A page contains at most 128 operations and an explicit continuation cursor. The reader checks one additional row to determine continuation. The cursor binds the enrollment lifetime and last operation key. It grants no mutation authority.

Each page uses one readonly transaction. Multiple pages do not share a snapshot. Refresh from the beginning to discover later insertions before the cursor. Changed enrollment refuses an old cursor. Selected execution and recovery read only the requested operation. Unrelated invalid rows cannot prevent that selection. The legacy pilot projection retains its explicit 128-entry refusal.

Queue pause does not disable capture enrollment. Accepted local edits and tombstones still enter native capture while transfer is paused. Operation pause and cancellation fence late callbacks. Unpublished operations preserve their payload, attempts, checked files and claims. Late acknowledged publication can compact payload while preserving paused or cancelled controls. An issued write can retain an unknown outcome. Cancellation promises no remote rollback.

The transfer workflow holds one native exclusive lock per operation. Independent operations can execute concurrently. Recovery requires an available lock and the exact interrupted run. A timer cannot prove that a server writer stopped. Lock identities encode scope primitives in a fixed order.

Acknowledged manifest PUT and full size/SHA readback precede compact verified publication. Native admission checks the exact prepared operation and physical attempt. One transaction replaces prepared payload with publication facts and immutable file pins. The first accepted valid publication remains authoritative across alternative attempts. Restart can consume this fact without another transfer. Historical publication grants no source release or unload authority.

A checked ready catalog can establish observed publication of the exact prepared logical bytes. The workflow excludes pending, quarantined, invalid, foreign and contradictory records. Native completion checks the exact prepared operation and observed physical binding before compacting payload. Observed publication does not create acknowledged dispatch evidence or checked-file receipts.

Every queue mutation retains bounded diagnostic transition markers in the same transaction. Markers contain fixed codes, stages, sequence numbers, hashed operation references and safe attempt IDs. Overflow retains an explicit history-gap count. Later delivery must use the existing event-history owner. These markers do not create another archive.

Queue history delivery stores one monotonic cursor per native source under a disjoint sync_outbox key. Existing queue rows and retained markers keep their formats. The cursor binds the source key digest and enrollment lifetime. Reads create no cursor. Acknowledgement joins the current profile, retained source and selected markers in one write transaction. It uses the caller's active mutation permit.

The delivery workflow opens the database before it requests that permit. Native history reads and acknowledgement reuse the same active permit. They do not enter shared admission again while exclusive admission can wait. It publishes fixed runtime rows through the existing event-history archive and recent runtime-log tail. Both writes must succeed before acknowledgement. The archive keeps its existing retention policy. A failed archive, tail or acknowledgement leaves native delivery eligible for retry. Logging failure cannot change transfer success or release source bytes.

Delivery is at least once. A restart after archive publication can repeat a row with the same source digest and sequence. The journal timestamp identifies delivery observation because native markers contain no original event timestamp. Explicit gap rows report markers outside bounded retention. The workflow preserves every retained native marker after acknowledgement.

Selected offscreen execution sends source hints through the existing diagnostic Port after request containment. The background receiver admits exact offscreen provenance and reloads native transitions. It coalesces duplicate hints and admits at most four pending deliveries. A hint is not a delivery receipt. Cancellation does not start another submission. The workflow and its admitted writes finish before privacy erasure can pass its mutation barrier. The queue command interface remains a separate release requirement.

Background diagnostic registration starts one local history pass and listens to its dedicated browser alarm. Each pass checks or recreates the one-minute alarm before enrollment reads. Missing enrollment clears only that alarm. Browser scheduling provides no exact deadline. Overlapping automatic passes share one promise.

Disposal prevents new sources and progress writes. Already admitted publication drains through the existing mutation barrier.

Native history discovery reads at most two pages of 64 operation rows per pass. Each page uses bounded readonly metadata queries and skips acknowledged sources without capture or file reads. A separate enrollment-bound cursor stores the last scanned native key and revision under sync_outbox. Reads create no cursor. Position writes require current enrollment, mutation admission and revision CAS.

The pass attempts each selected source before saving its page position. Failed delivery preserves the source acknowledgement for another cycle. The final page resets the position to the beginning. New rows before a saved position appear on the next cycle. Malformed rows and delivery cursors remain intact.

Discovery counts them and advances past their native keys. A backend failure or stale scan state refuses the page or progress write. Restart resumes the last committed position. These bounds require capacity qualification before production activation. Enrollment commands must schedule discovery when activation becomes available.

This experimental runner requires an explicitly admitted provider client. Production credentials, request authorization, offscreen lifecycle, Settings controls and event-history delivery remain separate release requirements. Capture enrollment is not network authorization. Future lifecycle admission must check its own revision at every actual HTTP request. The profile remains disabled by default.


## Published source pin release

Published operations retain explicit immutable file pins after payload compaction. A pin is a local retention claim. A publication digest or queue status alone cannot remove it.

The workflow checks current remote size and SHA before native release admission. The existing asset lifecycle owner then checks exact operation identity, current connection authority and native retention evidence. Active readers, native owners, projected dependencies, rollback claims and staged publications prevent affected pin release. Cancellation before commit preserves pins. The native owner holds the existing transition lease through pin mutation and physical cleanup. Remote verification precedes that lease.

Eligible pin removal and the intent for physical removal commit in one transaction. Another sync operation can continue to retain the same file. Releasing one checked pin does not promise physical eviction. Releasing the final pin lets the existing deletion owner complete its intent after fresh retention checks.

Physical failure retains the durable intent for existing recovery. Concurrent edits, replacement enrollment or changed immutable bindings refuse delayed release. Unknown prototype records make destructive retention authority invalid and preserve bytes.

This command releases only native bytes without local owners. Remote-only residency for an active media or project owner requires the later hydration contract. This stage does not remove current project files or add remote garbage collection.

Automatic sync retries retirement through its existing connection and request lifetime before catalog refresh. Each pass scans at most 64 native keys and selects at most two published operations with potentially ownerless pinned files. Canonical native references exclude operations with no eligible transport candidates. Discovery grants no deletion authority. Existing release admission checks current retention again.

The advisory cursor advances past failed or protected candidates and wraps at the end. A replacement connection resets the cursor. Runtime restart begins traversal again. The cursor does not promise progress across repeated runtime restarts. No new queue, store, index or network command owns this maintenance.

## Native sync connection authorization

Physical database version 44 adds the empty sync_connection store under syncCapture contract version 5. The migration preserves existing captures, claims, queue rows, receipts and immutable files. The store contains durable authorization state. It is not a derived cache.

The connection owner separates metadata from credentials. Metadata binds one provider root and account to the native space, namespace generation and profile creation timestamp. A random incarnation and increasing revision reject stale commands and results after recreation. Pause and same-binding authentication changes preserve capture enrollment and namespace generation. An implicit root, account or space change is refused.

An authentication update first reserves the updating-auth phase with a fresh nonce. WebCrypto runs outside the native transaction. One final transaction joins the exact reservation and current profile before it publishes encrypted credentials and the active revision. Missing or replaced state refuses a delayed result. Reads do not repair storage. A failed update remains closed until an explicit update succeeds.

Credentials use the platform AES-GCM owner and version 2 context-bound envelopes. The store retains a non-exportable random CryptoKey and its encrypted envelope. The additional authenticated data binds the provider, root, account, native scope, incarnation and credential identity. A decrypt rechecks the current durable identity before returning credentials. Backups, Settings transfer, remote sync, diagnostics and logs exclude all connection rows. Core local-data erasure removes the store even when preferences remain.

Every actual HTTP request requires the exact active connection identity and current origin permission. The native admission lock covers the final checks and fetch invocation only. Headers and response bodies complete outside that lock, so independent transfers can overlap. The request executor tracks issued requests and bodies separately. After durable revocation, its caller must abort and drain the executor before reporting closure. Failed containment cannot report successful closure. A timeout supplies no containment proof.

Queue begin, effect admission and completion check connection identity inside the same transaction as their queue mutation. Missing authorization remains valid only for legacy pilot runs before any connection exists. Obsolete runs can retain failure uncertainty and historical verification evidence. They cannot complete under a replacement connection.

This foundation enables no production network ingress. Offscreen lifecycle, background permission IPC, privacy producer containment and Settings controls remain required release gates. The experimental profile remains disabled by default.


## Settings sync queue management

The native paged queue reader returns display metadata from each operation's admitted retained capture. It preserves the complete source label and performs no file read. Display sources follow the operation order and exclude the lookahead row. Failed capture admission refuses the complete page.

The sync-transfer management workflow applies selected commands through existing native revision CAS. It attempts confirmed history delivery after a successful command. A history failure retains the applied command result and leaves native events eligible for automatic discovery. Commands grant no transport, settlement or source-release authority.

Settings owns page selection, pending interaction and recovery feedback. Refresh starts a new live traversal. A stale command refuses without automatic mutation retry. The interface reloads native revisions before another command and restores keyboard focus. Queue pause controls future admissions. Cancellation retains local sources and promises no server rollback.

## Native workspace allocation

The remote-connection owner stores one workspace-allocation journal in sync_connection. The journal contains the selected parent, account, generated child root and workspace identities. It contains no credentials. Existing backup, transfer and erasure policies apply to the entire store.

Journal operations refuse an installed capture profile or connection. Initial commands require a prepared native database. One native transaction checks these records and changes the journal. The existing connection admission lock serializes commands. A random incarnation and increasing revision reject stale commands after abandonment, erasure or recreation. Reads refuse malformed records. They do not change storage.

Before waiting for connection admission, the journal owner captures the prepared database handle synchronously. This read does not initialize storage. The canonical mutation permit orders the transaction after other maintenance. Erasure closes the captured handle. A delayed command cannot reopen the database or write into its replacement. Cold database admission refuses the command. The connection page loads native state before it enables creation.

The native owner generates the workspace and bootstrap UUIDs. The child name is Sniptale- followed by the bootstrap UUID. The immutable plan precedes any remote write. The allocating phase precedes the root MKCOL request. Only a positive HTTP 201 response permits the `confirm` command to record allocated state.

An error leaves allocating state unchanged. Restart and folder existence cannot grant ownership. Explicit abandonment changes local evidence only. A replacement requires the exact abandoned identity and receives new identities. A delayed result cannot advance that replacement.

The provider primitive issues one MKCOL for the final child root. It refuses an occupied path and does not create parents or retry. The generic object store requires no collection allocation operation. Callers retain responsibility for current request authorization, cancellation and drain. The test harness checks the exact allocating identity before dispatch and records allocated state under that revision after success.

Allocated state records root allocation only. Production enrollment and request admission remain separate release requirements. Production ingress remains disabled.

## Workspace marker publication

The pure sync-workspace contract owns the fixed marker key, canonical bytes and exact workspace identity. Both the native writer and remote reader use that contract. Stream limits, cancellation and catalog inspection remain in the transfer workflow.

Journal version 2 adds a frozen marker and the preparing-marker, publishing-marker and ready phases. A readonly load accepts version 1 and returns normalized state without changing storage. The next accepted command writes version 2. Older readers refuse version 2 without deleting it.

Only allocated state permits marker preparation. The native owner freezes canonical text and its SHA before metadata directory creation or publication. A publication command reserves a fresh revision and preserves those exact bytes. Completion requires publishing-marker state and matching checked workspace, bootstrap and fingerprint values. Each command retains the native transaction, prepared-handle fence, revision check and mutation permit.

The WebDAV workflow refuses unexpected files or child prefixes before initial publication. It can reuse only an empty expected metadata directory inside a positively allocated root. It never adopts an uncertain root. The provider uses the existing guarded tsdav adapter for metadata MKCOL and conditional marker PUT. Only HTTP 201 acknowledges creation. A collision permits no unconditional overwrite, cleanup or automatic retry.

Recovery first reads the exact marker, scans the catalog and reads the marker again. Matching evidence permits native ready state without another PUT. Missing marker evidence in publishing-marker state permits an explicit fresh publication revision with the same frozen bytes. A collision or temporary transport failure permits one checked readback. Failed verification preserves uncertainty. Ready state permits inspection only. A missing ready marker never starts initialization.

The explicit test harness binds every HTTP dispatch to its current native journal revision. This proof does not activate production enrollment or establish production credential containment. Browser replay can issue more than one HTTP request for one library invocation. All such requests must retain the same key and frozen body.


## Workspace creation request lifetime

The transfer request owner shares its issued-request and response-body tracker between active connections and workspace creation. Each public adapter retains its own admission rules. The common private tracker owns cancellation and drain. It adds no durable authority or transport implementation.

Workspace requests bind the native allocation lifetime, including its parent, child root, account and random identities. Each phase client supplies the exact current revision and phase. Under the existing connection admission lock, the adapter reads native state, checks current origin permission and reads native state again. The lock ends after fetch invocation, before response headers or body completion. Installed enrollment, changed state or missing state refuses dispatch.

The named creation execution owns one run promise, one controller and one request tracker across all phase clients. It can allocate a planned root and finish the existing marker protocol. It refuses uncertain allocating state. Closing refuses new dispatch synchronously, aborts issued requests and waits for their actual completion. It also waits for the creation promise. Failed body cancellation prevents a successful containment result. A timeout grants no containment evidence.

Creation credentials stay in memory and use a callback that reads the execution's current credential reference. The execution clears its own reference after drain. This does not promise physical erasure of JavaScript strings or copies that another caller owns. Successful run results contain checked workspace evidence only.

This owner enables no production ingress or enrollment. Its production caller must close and drain it before reporting privacy or permission closure. The shared runtime integrates background and offscreen lifecycle ownership and worker recovery. Atomic native enrollment remains a separate release gate. Closing one execution does not revoke a different execution's authority.


### Allocation lifetime revocation

Workspace creation can advance its native journal revision while an offscreen execution remains active. Privacy revocation selects the exact current allocation incarnation. It abandons that lifetime at its current revision under the existing admission lock, mutation permit and transaction. Repeated revocation of the same abandoned lifetime performs no write.

A missing, replaced or malformed allocation refuses revocation. An installed profile or connection also refuses this pre-enrollment operation. The command captures its prepared database handle before its first wait. Erasure closes that handle and prevents delayed recreation. Ordinary allocation commands retain exact revision checks.

Runtime workspace snapshots are disposable projections. They do not replace native journal evidence or grant enrollment authority. No new store or persistent credential record supports this execution boundary.


### Explicit workspace allocation refusal

An explicit MKCOL 423 response grants no ownership. The creation owner records that refusal against the exact allocating revision. The native transaction restores planned with the same root, lifetime and workspace identifiers. It advances the revision and creates no new allocation. A later attempt still requires its own positive 201 response. A 405 collision never authorizes adoption or cleanup.

Only numeric status 423 admits this refusal transition. Missing responses, transport failures and other statuses cannot invoke it. A lost acknowledgement therefore retains allocating uncertainty. Native replacement, abandonment, enrollment and erasure refuse delayed refusal callbacks.


## Durable queue retry schedule

DB45 adds the nonunique syncQueueDue index to sync_outbox. Its keys contain enrollment scope, connection incarnation, deadline and native primary key. The synchronous upgrade preserves existing rows and bytes. It advances the syncCapture contract to6.

The native queue owns deadlines, automatic retry counts and bounded schedule progress. Legacy readers supply schedule defaults without writes. Explicit maintenance initializes old rows under current native admission. Discovery advances a durable cursor through bounded index pages. Native index keys preserve progress past malformed rows and order equal deadlines. Discovery wraps to revisit earlier insertions. It preserves malformed evidence.

Native time and the existing operation lock control run admission. An alarm grants no authority. Temporary failures retain source evidence and store a delayed retry atomically. Retry delays start at30seconds, increase exponentially and stop after five automatic retries. A manual retry resets this budget. Permanent failures require explicit action.

Running rows retain their exact run authorization and a future recovery-check time. Metadata deferral cannot change their command revision. Recovery requires the existing exclusive operation lock. Pause, cancel, replacement and erasure refuse stale claims. Published operations have no retry deadline.


## Checked workspace enrollment

The remote-connection owner installs checked workspace enrollment in one native transaction. The first source is an exact ready allocation. Callers select its native identity, not a root, account or purported checked marker. The owner derives the connection binding and workspace identity from retained native evidence.

The transaction installs the capture profile, connection metadata, protected credential and narrow enrollment receipt together. It refuses existing capture, outbox, connection or orphan credential state. A failed transaction preserves ready evidence and installs nothing. The command captures its prepared database handle before crypto or admission waits. Erasure closes that handle and prevents delayed recreation.

The receipt identifies a repeated successful source without replacing credentials or rotating identity. The connection retains the checked workspace spaceId, bootstrapId and marker fingerprint. Legacy experimental metadata lacks this identity and retains its previous decoding behavior. Legacy decoding does not establish checked enrollment.

JOIN must produce a native ready source through its selected-root verification workflow before it uses this activation boundary. A read-only catalog snapshot or structurally valid identity cannot activate a connection. Production ingress and remaining release gates remain closed.


## Existing workspace JOIN readiness

The remote-connection owner records one selected JOIN root and account under workspace-join in sync_connection. Its planned, checking and ready phases use native incarnation and revision checks. The row contains no credentials or catalog payload. CREATE refuses a present JOIN intent. JOIN permits only absent or valid abandoned CREATE evidence.

Only exact checking evidence can become ready after the existing marker, catalog, marker verification. A repeated check retains the previously checked workspace identity as its expectation. Explicit abandonment or lifetime revocation erases this read-only intent without remote cleanup. Source absence, replacement and erased database handles refuse delayed completion.

Ready JOIN uses the existing atomic connection installer and receipt. It derives endpoint, account and workspace identity from native evidence. Retained abandoned allocation evidence cannot select the joined root or adopt old outbox data. Receipt replay checks source kind as well as identity and binding.

The read-only workflow drains issued requests before it records readiness. Active close revokes the intent, aborts and drains IO. A settled, contained failure retains checking for explicit retry. Production producer registration and activation handoff remain separate required release gates.


## Unified workspace source selection

SyncWorkspaceSource identifies allocation or JOIN with an exact native identity. The strict parser reconstructs this value at storage and IPC boundaries. The native selection reader parses both rows in one readonly transaction. Conflicting live intents or malformed evidence refuse selection without repair. An abandoned allocation can coexist with JOIN but cannot choose its endpoint.

The selection projection contains no credential or catalog payload. Its bindingKey encodes immutable parsed selection fields. Phase and revision changes do not change that token. It preserves permission consistency checks and grants no mutation authority. Retained native ready evidence remains readable after enrollment for receipt replay.

Coordinator containment precedes the existing atomic enrollment installer. Native source checks, prepared database capture, credential protection and transaction rollback remain with that installer. No runtime snapshot replaces native readiness or the enrollment receipt.

The queue accepts invalid-workspace as a bounded failure code. Marker verification occurs after claim and before the first remote effect. Temporary refusal retains the existing retry budget and deadlines. Invalid identity requires explicit action and preserves local source evidence.


## Project dependencies created before sync enrollment

A supported native project save can reference a Library original from before sync enrollment. If its causal state is absent, the sync-capture owner records that original in the same project transaction. The project references the actual media operation and generation from that transaction. Later saves reuse the accepted head only while its native metadata digest matches. Malformed, empty or mismatched existing evidence still refuses the complete transaction.

The native transaction commits the dependency and project together. A later capture write failure rolls back both captures and the project mutation. Parallel saves share the initial media head through native transaction serialization. Local-only saving creates no capture rows. Enrollment does not scan or upload the existing Library.

This change freezes native metadata and immutable file references, not file bytes inside IndexedDB. The existing capture claims retain those files. Outgoing preparation checks their bytes through the existing codecs. Production activation still requires a producer that enqueues dependency operations before dependent publication.


## Retained capture queue reconciliation

The native queue owner reconciles retained capture keys into its existing operations. Each capture uses the same admission writer as explicit enqueue. Discovery reads at most 64 primary keys and one continuation lookahead. It handles one metadata body at a time. The budget counts all physical entries, including noncapture and refused rows.

The command captures the prepared database handle before mutation admission. Each operation checks the exact profile lifetime, enabled capture and active connection authorization. Erasure closes that handle. Delayed work cannot reopen a replacement database. Each transaction commits or aborts independently. A refused capture retains its evidence and does not suppress other valid captures.

Repeated reconciliation preserves operation controls, history, retry budgets and deadlines. Queue refusal leaves committed native content and capture rows unchanged. The existing wakeup reconciles before due discovery and recovers missed notifications after restart. A reconciliation failure does not suppress independently admitted queued retries. Native project saving does not wait for enqueue, hashing or network IO.

The security qualification composition uses the existing coordinator and wakeup. Automatic capture discovery requires checked CREATE or JOIN workspace identity. Legacy experimental connections retain explicit enqueue and existing due retries. Production activation remains a separate gate. Immutable records can arrive out of order because catalog and incoming admission reject incomplete dependency closure. Publication of one operation does not establish complete project readiness or current remote file integrity.


## Offline capture capacity and continuation

Native saves do not depend on the number of retained captures or remote availability. Per-snapshot graph and metadata checks remain authoritative. The native transaction preserves its source mutation, capture and causal root state together. A genuine storage failure aborts that complete transaction.

Capture discovery retains its own authorization, revision and native-key position on the existing queue connection. It does not replace scheduling or due-discovery positions. Each pass attempts one bounded page. At the end, the position resets so a later pass can find earlier insertions and revisit refused items. The existing startup and periodic wakeup drive continuation. They add no new alarm or service.

Progress commits after the item attempts and rechecks current admission. A concurrent pass cannot overwrite a newer position. A failed progress commit preserves earlier admissions and the previous committed position. Replaying that page preserves existing operation controls, history and retry deadlines. Erasure closes the captured database handle and prevents delayed reopening.

Capture discovery grants no settlement or byte-release authority. The phased operation replaces native snapshots with prepared payloads and then compact publication facts. Existing claims retain required files through these phases. Safe unload remains a release gate. The legacy whole-queue pilot projection keeps its explicit limit. Production queue consumers use bounded pages or exact operation reads.


## Saved screenshot sync

An enrolled screenshot save records one native image snapshot in the existing sync operation. The snapshot contains the media row, workspace, presentation and document asset references. Local-only writes retain their existing format and create no sync records. Temporary drafts enter sync only after promotion.

The backup inventory and document codec encode the retained rows through a bounded database view. Outgoing preparation reloads the authoritative native snapshot before it reads binary slots. A metadata fingerprint does not attest Blob bytes. The existing streaming digest checks the actual bytes. Preparation replaces the native snapshot with portable metadata and file bindings. Publication retains compact facts through the existing operation lifecycle.

The existing asset writer creates transport copies for inline images. Prepared claims retain those copies. A competing preparation removes only its own unused copies. Incoming journals retain native JSON metadata and staged references. The native publisher detaches original and presentation Blobs before its database transaction. The transaction commits native rows, document ownership, causal state and the receipt together. After commit, existing publication cleanup removes unowned transport copies. Document ownership retains required files. Receipt replay precedes binary reads because completed cleanup can remove staging.

The existing root state retains an image revision high-water mark. Local deletion and incoming deletion preserve that mark. Incoming restore and local recreation allocate a later revision. Native revisions remain separate from causal generations. An original-only image can have a nonzero native revision. Editor activation and copy admission use that revision. A stale presentation never becomes current on the receiver.

This boundary covers screenshot sources with inline originals. Other image source families and native residency remain release gates. Production activation remains closed.


## Sync lifecycle metadata and unchanged originals

Soft Trash and restore remain edits to retained roots. They do not publish permanent deletion records or release children and files. Supported Library media and manual video projects capture these edits in the native lifecycle transaction. A mixed selection captures media before projects to bind the final dependency heads. Duplicate commands create no new capture. Local-only writes create no sync records. Temporary roots skip graph capture before validation.

Original metadata edits use the existing capture and portable backup codecs. Incoming preparation can retain an original reference after native predecessor admission and a streaming SHA-256 comparison. Size, MIME type and a stored digest alone do not prove equality. The existing resource reader holds the file until journal protection takes over. Failure cleanup removes only newly staged files. Native publication repeats profile, generation, basis and metadata checks before commit.

Screenshot publication compares the incoming original with the retained inline Blob outside its database transaction. Byte equality binds to the exact predecessor metadata digest. Unchanged original bytes permit metadata and workspace changes while projects retain that source. Different bytes still require source replacement admission. Native revision and causal checks remain authoritative after Trash, restore, deletion and recreation.

A project replica can retain an exact known source in Trash after dependency state admission. Its native rows and file binding must still match. Default prepared source admission and new local project selection retain their active-source requirements. This change adds no operation kind, database store, journal format or release authority. Unsupported source families and safe unload remain separate release gates.


## Manual project graph in experimental sync

Manual project capture uses the existing backup inventory over frozen native rows. The snapshot includes private source reviews, their referenced assets, saved exports, thumbnails and presentation files. It preserves native effect snapshots and authored project metadata. Recording and scenario sources still require their own capture owners.

The complete portable inventory differs from the resources required for editing. Editing dependencies start with project materials and follow their source review references. Export-only reviews and saved export bodies do not become editing dependencies. Incoming preparation selects the required objects before staging and preserves borrowed native file references.

The ready journal contains JSON metadata and exact immutable file references. Effect references identify each snapshot and asset slot. Thumbnail and presentation references identify their native aggregate. No ready payload contains a Blob. Native apply hydrates detached binary values before its write transaction and verifies effect integrity with the existing project verifier.

The transaction repeats profile, causal, dependency and native revision checks. It publishes project rows, private sources, sidecars and the receipt atomically. A failed transaction preserves the predecessor and permits an exact retry. A matching completed receipt permits replay without staging files or another native revision.

Outgoing preparation reuses existing file references for originals and saved exports. It stages only portable objects without a native file binding. Prepared claims retain those temporary files until publication or recovery permits release. This change adds no store, queue, journal domain or transfer platform. Production activation and safe unload remain separate release gates.

## Cursor trajectory blocks

Physical database version 52 adds `recording_cursor_trajectories` and `recording_cursor_blocks`. The recordings domain uses contract version 5. The additive 51→52 migration preserves existing history stores or creates empty stores. It preserves released rows, media files and immutable objects.

The recordings owner appends canonical `cursor-trajectory-v1` blocks. Each block contains at most 512 records and 65536 bytes. Manifest pages contain at most 32 entries. The owner does not retain the complete trajectory in memory.

One transaction publishes each block and its updated head. An identical retry preserves the original block. A conflicting duplicate fails without replacement. A failed transaction preserves the committed prefix.

The owner issues a private writer generation. Retirement retains a tombstone and deletes the owned blocks in one transaction. Retirement can precede the first writer. A delayed begin or append cannot recreate the retired trajectory.

Explicit restore requires retirement and issues a new writer generation. Restore can retain the original recording and trajectory identifiers. Previous writer generations cannot append after restore. Global erasure includes both stores through the database registry.

The local recording key can change during restore. Canonical blocks retain their source recording identifier and original bytes.

Finalization reads the contiguous prefix through a bounded cursor. It checks block hashes, prefix hashes, canonical bytes, geometry and complete stream counts. It then compares the head revision before commit. Concurrent changes require a retry. Finalization failure preserves the blocks.

A finalized head cannot accept another block. Identical append and finalization retries remain idempotent. Read operations do not repair or change data. Media receipt and trajectory receipt remain separate contracts.

Montage schema 49 admits a finalized trajectory descriptor in a source observation group. The group retains its recording and source instance identifiers. Its inline samples array must be empty. Earlier declared schemas refuse the descriptor. A mutation retains schema 49 after descriptor removal.

Legacy groups continue to materialize their inline source observations. Descriptor groups retain source facts in the recordings stores. Hydration and source edits do not expand the complete trajectory or replace source-bound authored cursor keys. Authored keys keep the existing manual item budget.

## Recording event blocks

Physical database version 53 adds `recording_events`. The recordings domain uses contract version 6. The additive 52→53 migration preserves an existing history store or creates an empty store. It preserves previous rows and immutable files.

Earlier native-app branch databases used physical versions 47 and 48 for cursor and event history. Integration preserves these stores and their rows. The 51→52 migration supplies missing deletion-reference indexes. It advances the logical contracts of their registered owners without changing stored row formats. Both history head stores receive a `snapshotAssetId` index for selected physical-retention checks.

The compound key contains `recordingId`, `eventStreamId`, `kind` and `entryId`. Row kinds separate stream heads, original blocks and derived event facts. The `kind` index permits compact head reads without loading historical blocks. The `timeBuckets` index uses multiple entries for event intervals.

Event intervals can overlap or arrive after newer timestamps. The interval index uses exact dyadic ranges in nonnegative safe integer microseconds. One interval requires at most 106 ranges. One time query requires at most 54 index ranges. The first matching range identifies one result without an accumulated set of event identifiers.

Original block bytes remain the source authority. The interval index does not replace, sort or reduce recorded history. Runtime publication and capability activation require the event writer and its consumer proof.

Source-wide retirement also writes a compact `root-fence` row. The row prevents a delayed begin with an unknown stream identifier from recreating deleted history. Default begin never adopts an existing writer generation. Explicit restore remains the admitted operation for identity reuse.

## Recovery of history publication

Before immutable history file preparation, the recordings owner writes a prepare intent in the existing `recording-cursor-snapshot` journal domain. The intent contains compact telemetry, source generations and the expected metadata hash. It contains no file claims. The transition gate covers intent creation, preparation and publication. Cold database admission precedes that gate.

Preparation failure preserves the intent, original blocks and video. Cleanup deletes only copies from the failed preparation attempt. Recovery checks source generations and the metadata hash before another attempt. Deletion or replacement makes the old intent superseded.

Successful preparation creates the existing ready journal with verified file references. The existing transaction publishes metadata, file owners, source links and the frozen capture together. The owner deletes the prepare intent after publication. A crash can leave both journals. Metadata and generation checks prevent duplicate publication or replacement of newer facts.

Recovery passes its active transition and lifecycle permits to the preparation owner. The OPFS writer reuses that transition permit. A queued erasure cannot cause preparation to wait behind its own outer transition gate.

## Review text placement during video edits

New Cut and Speed operations record `preserveTextAnchors`. Historical operations without this flag retain their recorded behavior.

Advanced schema27 admits optional `sourceAnchor` on result-domain text fragments. Native duration, complete source spans, and native word offsets use the existing voiceover timing rules. Video edits derive current result intervals without changing text revisions or accepted voice snapshots. Cuts retain hidden intervals for later recovery. Explicit text moves, trims, splits, and merges establish new placement from the current intervals.

The text document owns these anchors. Descriptive provenance owns no timing authority or audio lease. Malformed anchors reject the operation without partial publication. Preview, captions, and subtitle export use the same projection. Gallery-to-Montage conversion retains current slices as ordinary Native text and retains fully excluded text with a zero result limit.

Physical database47 and mediaLibrary32 admit this contract through a metadata-only46→47 migration. The migration preserves existing workspaces, history, recovery, and immutable objects. Earlier applications refuse the newer database before writing. Reading older supported projects does not create anchors or write a migration.


## Audio processing admission

Physical database version 57 admits Gallery advanced schema 31 and Native project schema 53. The mediaLibrary contract uses version 35. The videoProjects contract uses version 12.

The additive 56→57 migration changes contracts only. It preserves project heads, history, recovery drafts, source references and immutable media bytes. Older writers refuse the newer database before they can discard audio settings.

DSP settings contain fixed processor identities and parameters. They contain no executable code. Reads of older supported projects do not add processing settings or write project migrations. User audio presets retain their separate browser storage authority.

## Durable Image history

Physical database version 67 advances the mediaLibrary contract to version 41. The additive 66→67 migration preserves existing rows and files. Earlier writers refuse the newer database.

New native history envelopes use version 2. One immutable JSON file contains all snapshots and pooled drawing values. Logical slots reference this shared file. Raster payloads retain their existing immutable asset references. Version 1 envelopes remain readable. A later save replaces individual JSON files through the existing atomic publisher. Existing cleanup removes obsolete files after publication.

Portable history version 2 uses the same shared JSON file. Privacy projection still checks every snapshot and removes unused resources before archive creation. Archive and sync receivers check the complete bundle against its declared slots. Cursor changes reuse the bundle. A content change creates one replacement bundle through coalesced autosave.

Physical database version 62 adds `image_workspace_identities` and advances the mediaLibrary contract to version 40. The additive 61→62 migration preserves existing documents, history, assets and presentations. Earlier writers refuse the newer database before mutation.

Image history retains a cursor, actions and references to immutable snapshot and object versions. Unchanged raster bytes and drawing payloads share retained resources. History keeps up to 1000 transitions and 32 MiB of additional snapshot metadata and pooled drawing data. Current content remains available when history retention removes transitions.

Image retention has a separate 64 MiB limit for encoded raster values that the newest retained state does not use. The editor counts each shared raster value once. The limit also includes a newest-state favicon if removing source metadata would leave the bytes in an earlier state only. Undo and Redo move the cursor without changing which state sets the raster allowance. Native storage keeps raster bytes in immutable assets.

Database version 69 advances the mediaLibrary contract to version 43. The additive migration preserves existing rows and files. Earlier writers refuse the newer database before they apply their combined history budget.

Native admission limits history JSON to 512 MiB and 100,000 values before file reads. These admission limits do not replace the smaller runtime retention budget. Canvas SVG sources remain in bounded object JSON. Raster resources retain their existing validators.

History capture and autosave have separate responsibilities. An accepted edit prepares a revision guard without serializing the retained graph. The existing autosave coordinator captures the graph for a coalesced save. Full checkpoint capture still depends on retained metadata. This contract does not promise constant execution time for the complete save.

The existing Image writer prepares immutable resources and publishes the document, history cursor, ownership and sync capture through its existing journal and CAS. Warm saves reuse known resources without encoding or writing their bytes again. The writer retains one prepared publication after a retryable failure. A retry resumes that publication before a newer buffered save. Disabling autosave pauses new background saves and retains completed work.

The identity ledger distinguishes replacement lifetimes that reuse an aggregate ID and revision. Deletion retires the lifetime. Restore creates a new generation. Delayed saves, presentations, promotions and resets must match their observed generation before publication. An acknowledgement cannot replace a newer durable revision or rebind another editor context.

Working copies retain their captured history. The native publication result supplies their revision, generation and owned resource maps. A newer live edit prevents automatic rebinding to a completed copy. Library copies retain the existing current-image baseline behavior.

Archive layout `library-folders-v6` and Image sync operation version 3 admit portable history references. Portable records contain object IDs and omit native publication receipts. Privacy projection applies to every retained snapshot. Existing archive inventory, asset ownership, deletion and recovery remain authoritative for historical resources. Missing remote history JSON requires bounded, verified recovery before publication locks. Large bitmap resources can remain deferred.


## Scenario identity reuse

Physical database version 63 adds `scenario_project_revisions` and advances the scenarioProjects contract to version 13. The additive migration preserves existing records and files. Earlier writers refuse the newer database before mutation.

Native deletion retains the highest local revision in the same transaction that removes the root. The record contains only a project identifier and counter. It survives ordinary deletion and requires no sync profile. Global erasure includes this store through the database registry.

Recreation and archive replacement use a revision above the retained counter. Ready publication prepares that target revision and checks it again before commit. An intervening creation and deletion invalidates the old publication. Exact committed replay retains the accepted revision.

Native reads do not change the counter. Invalid or exhausted counters refuse the affected write and preserve the last committed content. This identity fence does not store editing history or replace the autosave coordinator.


## Scenario editing checkpoint storage

Physical database version 64 advances the scenarioProjects contract to version 14. The migration preserves existing records, stores and files. Earlier writers refuse the newer database before mutation.

Optional `editingHistory` retains separate `past` and `future` branches. Their order determines the navigation cursor. Saved revisions retain their separate chronology and budget. An explicit empty checkpoint differs from an absent legacy checkpoint.

Native unit format 3 shares unchanged Guide items and Tour slides across current content, saved revisions and both editing branches. The checkpoint permits 1000 transitions and 32 MiB of pooled payload. Empty history retains current content independently of this budget. Admission checks project identities, complete unit references and UTF-8 byte sizes. Reads do not repair or prune physical evidence.

Resource admission, reachability and source promotion share one collector over current content, saved revisions and both editing branches. It reads references without serializing snapshot payloads.

V6 Scenario archives with an editing checkpoint use a version 1 `scenario-unit-history` body in the existing history object. The body reuses native units for current content, saved revisions and both editing branches. Logical child references use `scenarioAssetId`. Readers bind the body to current metadata and validate its complete graph before staging. Restore remaps project, child and editor-document identities in all retained states. The existing source privacy policy applies to all states. Legacy history arrays remain readable. Older readers refuse the new body before staging. Existing archive byte and depth bounds remain unchanged.

Native sync uses a version 1 `native-scenario-unit-history` body in the existing history Blob and claimed metadata reference. The body retains native identities and shares units across saved revisions and both editing branches. Preparation verifies its hash, complete graph, exact current binding and resource closure before native publication. Legacy arrays remain readable. The existing transaction, revision fences and resource claims remain authoritative.

The CAS save API accepts an explicit editing checkpoint with current content and returns both in its committed snapshot. It validates and detaches the supplied branches before asynchronous preparation. Cursor changes require an exact owner revision even when current content matches storage. These changes preserve saved-revision chronology. The existing transaction validates resource references and publishes current content with both branches atomically. Checkpoint saves cannot carry child publication mutations.

Generic content commands append the previous current project to an existing editing checkpoint and clear its future branch. The existing constructor applies this rule without tool registration. An exact CAS continuation with the same action identity updates its existing action. A timestamp-only change preserves navigation. It retains the nearest past under the same pooled byte and transition limits as strict admission. It measures shared immutable units once. Metadata-only maintenance preserves editing branches and keeps its saved-version policy.

The editing snapshot reader obtains current content, revision and navigation from one admitted native entry. An explicit empty checkpoint overrides the saved archive. Only legacy entries without a checkpoint derive bounded past from saved revisions. The saved-version query retains its separate archive meaning.

The Scenario page loads the editing snapshot and restores both navigation branches without creating an action. Runtime retention shares the native pooled budget across both branches. Each reducer caches encodings of its immutable projects and units through weak references.

Autosave captures current content and the complete editing checkpoint together through the existing ordered coordinator and CAS writer. One latest checkpoint preserves finished actions without draining them into saved revisions. Content equality alone cannot acknowledge a different checkpoint. A late acknowledgement preserves newer pending navigation.

Automatic saves preserve the active edit group. A transient group origin retains its original navigation by reference until the field group ends. Returning to the original content restores that navigation without an empty action. Branches with the same captured nodes and order reuse their native acknowledgement without another write. Generic command acknowledgements supply their canonical navigation checkpoint.


Explicit Library removal clears selected resource references from current content, saved revisions and both editing branches. It preserves branch order and historical timestamps. The operation retains existing image slots, captions and layout. It does not append an editing action. The native transaction publishes the sanitized graph and removes child ownership together. Revision exhaustion refuses the transaction and preserves its predecessor.

Database version 68 publishes mediaLibrary contract 42, videoProjects contract 16 and scenarioProjects contract 15. This admission prevents older writers from truncating the larger history. The additive migration preserves existing rows and files.
