# Security data handling

For each operation, identify the source, approving user or service, recipient, retention period and cleanup owner. Use the [storage inventory](../../tooling/configs/qa/security-storage-ownership.data.json) for permitted writers, retention and diagnostic exceptions. Use the [network inventory](../../tooling/configs/qa/security-network-ownership.data.json) for requests and credential headers. Apply the cleanup policy in `sensitiveRetentionOwners`. Update the inventory and this policy together when a decision changes.

The `verify-secret-storage`, `verify-sensitive-retention`, `verify-fetch-ownership` and `verify-diagnostic-sanitization` controls check these boundaries.

## Secrets

Keep provider and connection metadata separate from credentials. Only `secretStorageOwners` can write encrypted secrets. Only `secretHeaderOwners` can construct credential headers. Never include plain credentials, passphrases, derived keys or authorization headers in storage, UI responses, logs, traces or exports.

[Local secret protection](../../packages/platform/src/security/local-secret-crypto.ts) uses AES-GCM with a unique IV for each secret. Bind each encrypted record to its domain. For WebDAV and S3, use version 2 envelopes. Bind the endpoint, account, profile, connection lifetime and checked workspace. For S3, include the bucket, region, addressing mode and prefix. Preserve the existing context for legacy records.

Without passphrase protection, the profile holds the local key and ciphertext. See the [limits of transparent protection](../architecture/platform-patterns-and-tradeoffs.md#security-tradeoffs). Transparent sync uses a non-exportable random key. Protected sync records contain no local decryption key. Keep only the mode, version, derivation parameters, salt and encrypted verifier in the passphrase profile.

### Shared secret session and recovery

The [background service](../../apps/extension/src/composition/persistence/secret-protection/service.ts) keeps the unlocked key in memory. Unlock through Settings. Never prompt in page content. Session requests retain only identity, owner, purpose, status, times and a predefined failure reason. A sync request also binds one selection and a single use.

Issue temporary credential access only to the current offscreen executor. Check worker, document startup, executor, protection epoch and connection before and after asynchronous permission and decryption checks. Lock closes admission and drains active requests and response bodies. A worker restart changes the epoch and drains surviving execution before replacement. Report failure if that work cannot stop.

`secrets-locked` requires an explicit unlock. Preserve user pauses and checkpoint intervals. Only a matching unused sync request can bypass an interval once.

AI and sync enroll independently. Changing the phrase updates every enrolled participant. Before changing protection or resetting secrets, [journal the exact targets](../../apps/extension/src/composition/persistence/secret-protection/transition.store.ts) under a non-exportable recovery key. Exclude source keys, derived keys and passphrases from the journal.

Recover an undecided transition by aborting it. Finish a committed transition exactly. Block access on invalid evidence.

An [AI reset](../architecture/storage-state-authority.md#ai-settings-graph-and-alpha-reset) affects only AI participation. A forgotten phrase requires removal of the shared profile and all enrolled credentials. Preserve unenrolled credentials, projects and remote files. Require new credentials for affected connections.

## Retention

Retain page content and media only for a registered feature. IndexedDB records identities, owners, publication and lifecycle. The origin private file system (OPFS) holds immutable published files. Follow [publication and recovery](../architecture/storage-state-authority.md#publication-and-retry) to commit references and recover incomplete work.

Accepted project writes retain primary sources, recording mirrors and resources in active, historical and recovery records. A failed attachment cannot extend retention. Temporary expiry moves eligible materials to Trash after retention repair. Source and project Trash states remain independent. Keep Trash indefinitely unless the user enables age-based cleanup. Require confirmation for manual purge and preserve materials with uncertain dependencies.

| Local data | Limit and removal |
| --- | --- |
| [Timeline thumbnails](../../apps/extension/src/composition/persistence/video-preview-cache/thumbnail-model.ts) | Keep up to 2,048 WebP frames, 32 MiB and 14 days. Reading does not renew retention. |
| [Video preview cache](../../apps/extension/src/composition/persistence/video-preview-cache/constants.ts) | Keep up to 12 records, 512 MiB and 14 days. Include checked AVC segments and video-only MP4 or WebM export checkpoints. |
| [Effect posters](../../apps/extension/src/composition/persistence/video-preview-cache/effect-posters.ts) | Keep up to 128 WebP entries for 30 days. Limit each to 512 KiB and all entries to 8 MiB. |
| [Export timing](../../apps/extension/src/composition/persistence/export-time-history/index.ts) | Keep 100 successful observations, at most 10 per profile, for 30 days. Retain only error ratios, timestamps and codec or profile groups. |
| [Quick preview preferences](../../apps/extension/src/composition/persistence/quick-preview-preferences/storage.ts) | Keep resolution, frame rate, paused quality and visibility of the FPS counter locally. On write failure, keep the session editable. Preserving preferences keeps these choices. |

Exclude these records from sync, project history, backup, automatic export, diagnostics and traces. Gallery maintenance removes expired video previews. Bind export checkpoints to opaque media identities. Project deletion and permanent media removal block pending cache writes and remove dependent entries. Erasure removes the preview database and timing history even when preferences remain.

### Temporary page recovery

The [background recovery owner](../architecture/storage-state-authority.md#page-recovery) keeps private editing data outside host storage. A set contains at most 16 MiB of drawings, annotations, text, styles and notes. Access expires 45 minutes after the last user change. Reads, restores and retries cannot extend it. Reject expired data before disclosure. The alarm and startup remove expired bytes.

Require native session proof and check the complete set before applying sanitized edits. A browser restart prevents restoration. New edits without Restore replace the old set. Reset, Clear and panel Close remove it. Keep recovery data out of sync, diagnostics and automatic exports.

### Local Design Review feedback

[Design Review](../../apps/extension/src/background/storage/design-review-session/index.ts) stores feedback, page evidence and bounded PNG previews locally. Session bindings, document leases and revisions prevent stale writes. Acknowledge saves only after storage accepts them. Preserve the last accepted data on failure or when an element disappears. Only trusted user actions through the controls or private mouse bridge can remove feedback.

Keep previews in closed shadow roots that prevent cloning and serialization. Expose no raster URL in the host DOM. Allow explicit text or PDF export. Exclude these records from Library, sync and backup. Clear selected feedback on request. Erasure drains writes and removes records, leases and session bindings.

### Recording timing observations

Keep [cursor and event blocks](../architecture/storage-state-authority.md#cursor-trajectory-blocks), clock information and pointer phases with the project and its explicit backup. Never collect selected text, field values, clipboard data, file contents or printable key sequences for telemetry. Keep this data out of logs and traces.

[Keyboard observations](../../apps/extension/src/content/overlay/video-telemetry/keyboard.ts) can retain safe commands and anonymous onset and repeat times outside protected contexts. For passwords, payment, one-time codes, private markers and opaque targets, keep only coarse intervals and safe phase identity. Check visible ancestors and the composed event path. Never inspect fields inside closed roots. End held keys at the last public observation without retaining the private transition time.

Optional calibration borrows one frame from the current tab track in the offscreen document. Release the reader and frame on success, failure or timeout. Keep the source running. Timing confidence grants no capture authority. Do not send the sample outside offscreen.

Before final handoff, check the extension, tab, top frame, active or outgoing document, recording identity, observation domain and payload. Merge repeated observations by identity. Release observers on pause or stop, including failure.

### Recording recovery retention

[Recording recovery](../architecture/storage-state-authority.md#recording-recovery) stores ordered encoded blocks and session boundaries in IndexedDB. Acknowledge only after a strict transaction commits. Durability depends on the system honoring the flush. Pending frames and blocks in memory can be lost.

Set the published flag only with the canonical commit. Keep the safety copy after publication or failure. Show recovery for interrupted sources and unavailable saved files. Preserve original bytes, including incomplete trailing blocks, for raw download or retry. Exclude pending recordings and safety copies from sync, media backup v6, automatic export, traces and diagnostics.

Only explicit discard, authorized recording deletion or full local erasure can remove recovery bytes. Trash and orphan cleanup cannot remove them. Never migrate them destructively without complete backup coverage.

## Network egress

Only a registered request owner can use `credentials: 'include'` after a same-origin URL check. Check the current host grant, destination and operation before sending private data. Enforce the redirect policy, cancellation, byte limits and deadline for each transport.

### Page data

An explicit Web Snapshot can retain sanitized HTML and CSS, non-credential form state and a raster. Remove scripts, handlers, unsafe URLs, storage, cookies, API bodies and live JavaScript state. Strip recognized passwords, payment data and sign-in codes. Mask reachable controls in the raster. Warn that images, canvas, video and closed roots can still expose private pixels.

Mark partial captures as `page-viewport-preview.png`. Reserve `page-screenshot.png` for full captures.

[Cross-origin assets](../../apps/extension/src/background/capture/routing/web-snapshot/fetch.ts) require user enablement and `credentials: 'omit'`. Before enabling redirects, install the Declarative Net Request session guard. Refuse on guard failure, HTTP, local or private address syntax, or an unverified public HTTPS destination. Neither browser API exposes the resolved IP address. DNS rebinding remains possible.

Keep embedded links inert until the user enables links and clicks a checked HTTP(S) target. Standalone HTML permits same-file fragments and checked HTTP(S) links in a new tab with `noopener noreferrer`. Prohibit external asset loads and page scripts.

Fetch a favicon only on explicit request or during configured capture. Opening Settings causes no request. Prefer an exact tab match. Accept other same-origin hints only when they agree.

Send only the bounded hint to offscreen after guard installation. Use anonymous public HTTPS, an optional guarded `HEAD` and a `GET` without redirects. Sanitize remote SVG before rasterization.

### AI SDK and catalog boundaries

Disclose the provider, model, prompts, data classes and history policy before dispatch. Only the registered background transport can resolve secrets and build headers. Supply explicit provider objects and guarded fetch to SDK adapters. Plain model names can select an implicit gateway. Prohibit implicit gateways, automatic provider replacement and hidden paid retries.

Catalog requests read metadata only. Automatic updates require an existing grant and available secret. A successful lookup proves only that request. Cached facts and retirement overrides cannot authorize source access or dispatch. An access error cannot establish retirement.

Only recognized quota codes or types can refine HTTP 429. Keep the status reason for other responses.

Limit LLM history to time, model ID, operation, result count, status and predefined error code. Remove legacy prompts before returning records. Keep provider messages, bodies, causes, headers and credentials out of product errors, history and diagnostics.

### Image editor requests

Bind each [image request](../../apps/extension/src/background/ai/image/request.ts) to the editor document, prompt, inline rasters, parameters and approved destination. Check admission for every variant. Request each variant once. Refuse remote result URLs and excessive encoded sizes or dimensions before bitmap allocation.

Retain prompts and previews only in the session. Preserve completed variants after a failure. Discard late results after cancellation. Recheck the document before explicit Apply.

### Voice input

Off hides dictation and blocks recognition and retry. Chrome adds no audio or transcript to [private voice history](../../apps/extension/src/composition/persistence/voice-input-history/index.ts). Initialization queues old Chrome entries for deletion. Model recognition sends completed microphone audio to the configured provider. The model language can permit automatic detection. Optional correction sends recognized text and the dedicated prompt to the text provider.

Exclude page content, project context and recording identifiers.

Only Settings exposes the last 20 completed model recordings, including failed attempts. Store audio under `sniptale-voice-input` and metadata and transcripts in `voice_input_history`. Exclude them from Library, backup, projects, sync, diagnostics, traces and AI history. Explicit retry uses current models without changing retention order. Preserve admitted audio after recognition failure and raw text after correction failure.

Stop permits the pending result. Cancel, field invalidation and disposal prevent late insertion. Discard interim events.

Annotation text needs explicit commit. Scenario uses normal editing, Undo and autosave. Gallery keeps a local comment draft until Save, discard or media deletion. Explicit media backup includes this draft and accepted review history. Reports include only committed comments. Exclude review comments and recognition events from sync and logs.

### Explicit speech editing

The [audio transport](../../apps/extension/src/background/ai/audio/request.ts) sends only approved audio or text and disclosed parameters. Omit ambient credentials and referrers. Reject redirects. Bothub uses the explicitly selected proxy format. The model configuration selects the attachment protocol. Never probe a paid model to select it.

| Input | Conditions for disclosure and use |
| --- | --- |
| Gallery | Match the current Library source, identity, MIME, size, bytes and native coverage. Check again before POST, after response and inside the write. Transcribe the full native source. Synthesis and voice clips require retained spans. |
| Multimodal recognition | Disclose the selected native interval, including original-source Cuts, model instructions, local instructions and optional operation prompt. Limit `sniptale_ai_audio_transcription_prompt` to 10,000 UTF-16 code units. Check JSON, text and timing. Require explicit publication because timing and meaning can be wrong. |
| Video clip | Match the top-level editor, saved revision, timestamp, clip and native interval. Read only through canonical source owners. Recheck before staging and POST. This approval covers transcription only. It excludes the montage mix. |
| [Saved video text](../../apps/extension/src/composition/persistence/projects/text-audio-scope.ts) | Bind SHA-256 to project creation, document, fragment, binding, text, revisions, clock, intervals and every placement. Include dormant, repeated and partially excluded content. Require the exact approved text after asynchronous checks, before POST and after response. This scope needs no clip and grants no source byte access or publication target. |
| Direct voiceover | Send approved lines and voice settings. Keep only the scope digest in temporary metadata. Apply saves text and voice profile with the clip. Add an editable cue per clip only on request. |
| [Scenario speech](../../apps/extension/src/composition/persistence/scenario/speech-scope.ts) | Bind committed revision, action and exact hotspot or annotation text hash. Send that text and selected voice settings only. Approval ends at provider change or form closure. Preserve ready previews across batch failure or cancellation. Apply checks frozen text and current narration. Advance the revision after each import and release previews on close. |

Reject missing, changed or trashed projects. Read fresh metadata after integrity checks, including after restore with unchanged revision numbers. Check current provider approval before POST. Accepted text and audio follow project history, publication and backup rules. Exclude jobs, secrets and temporary previews.

[Audio staging](../../apps/extension/src/composition/persistence/assets/audio-staging.ts) uses random handles under `sniptale-assets/audio-jobs`. Limit inputs to 24 MiB for transcription and each object to 32 MiB.

Bind each handle to its exact source, clip, text or action. Check scope inside the write barrier and across asynchronous reads and writes. Discard input on success and previews on release. Exact ticket cleanup survives source deletion. Late work cannot recreate removed data.

Access expires after ten minutes. Later writes inspect at most 256 metadata entries for expired objects. Bytes can remain until cleanup or checked erasure. Exclude staging from backup, sync and diagnostics.

### Text editing

The single-use `review-text` session uses the `sniptale-gallery-review-text` Port. Bind the top-level Gallery document to a committed workspace or the editor document to one saved text document. Check context hash, current revision, timestamp, text and placements. Compare the opaque provider binding, destination and model before permission or secret access and again before POST.

Send the disclosed prompt, text, language, numeric result intervals and predefined output instructions. Exclude identities of workspaces, projects, assets, lanes and clips. Read no media.

Preserve each fragment once with all ranges, including gaps, overlaps and repeats. Refuse partly or fully excluded fragments. Never silently omit or split content.

Apply the [text limits](../../apps/extension/src/contracts/ai/review-text.ts) of 16 KiB for context, 2,500 output tokens and 48 KiB for proposal JSON. Check selected IDs and explicit timing and structure permissions. Keep jobs in memory. Register cancellation before authorization.

## Import and export

Treat all imported files as unknown input. Check version, schema, identities, paths, exact inventory, MIME, size, resources and quota before mutation. Repeat validation after preview confirmation. Publish each complete aggregate or roll it back. Include data in backup only through its explicit contract.

### Library backup and saved HTML

Use the [layout rules](../../apps/extension/src/workflows/media-hub-backup/v6/layout.ts) before staging. Quick-edit project metadata requires `library-folders-v4` or a supported successor. Check UTF-8, expanded JSON, decoded artwork and PNG inventories inside the ZIP. Interpret authored strings as text. Require declared objects for Canvas sources, backgrounds and blur inputs. Admit only normalized PNG window icons up to 64 pixels per side.

For shared layouts from v3, require explicit table rows and a direct physical anchor. Reject unused entries, alias chains and unknown layouts. Check roles, MIME, size and SHA-256 over streamed bytes. Deduplicate inside one backup only. Preserve logical identities and scope staging and rollback to each root.

After native export commits, the [catalog](../../apps/extension/src/composition/persistence/scenario/export-artifacts.ts) can retain the exact immutable Guide or Tour file in OPFS. Report retention failure separately. Preserve names and Trash state on replay. Never reconstruct a missing historical file from the current project. Journal release on deletion or archive replacement.

An explicit backup includes the filename, mode and UTF-8 `text/html` body. Library sync includes saved HTML. Metadata filtering leaves authored content and resources intact. Exclude these files from automatic exports, diagnostics and traces.

Use [isolated preview](../architecture/scenario-library-viewing.md#isolation). Before mounting, check the exact mode-specific CSP and executable digest against bundled or pinned values. Archive hashes grant no trust. Keep Guide and Tour pins separate. Deny same-origin access and privileged APIs.

### Page Package

Use bounded sequential chunks and temporary OPFS files. Never assemble the archive in worker memory. Before download or Library publication, check intent, manifest, inventory, paths, MIME, sizes and entry SHA-256 through an abortable stream. Discard staging on success, failure, cancellation, erasure or release.

Extended evidence requires explicit selection. Store the DOM projection as plain text. Sanitize each scalar. Exclude forms, cookies, storage, authorization, bodies, scripts, stylesheets, `srcdoc`, file values and live JavaScript state. Disclose that visible text, ordinary attributes and safe query values can remain.

### Settings transfer

Enforce [Settings transfer limits](../../apps/extension/src/contracts/settings-transfer/limits.ts). Exclude credentials, presence flags, keys, protection state, devices, grants, approvals, connection records, projects, media, caches, observations and runtime state. Require disclosure and selection for prompts and private base URLs. Preserve disabled status for known model lifecycle blocks. Imported configuration grants no request authority. Block completion if rollback cannot be verified.

Transfer Chrome language and mode. Preserve the local microphone, enabled state, backend, model approvals and correction switch. Transfer voice correction instructions through AI prompts. Permit explicit selection and rollback of additional recognition instructions.

Selected video effects can include checked catalog documents and their assets. Keep built-in definitions immutable and outside the backup. Retain unavailable references. The [preference owner](../../apps/extension/src/composition/persistence/effect-bundles/preferences.ts) bounds each list to 256 items and serialized JSON to 1,048,576 UTF-16 code units. Store source-qualified preferences in IndexedDB under `video_visual_preferences`.

### Audio effect presets

Store at most 100 named processor presets in `sniptale_audio_presets`. Limit the catalog to 2 MiB and each source to 16 KiB of JSON. Exclude recordings, samples, identities, paths and executable code. Check selected sources and preferences before import. Unknown implementations stay unavailable. Existing projects and their backups retain accepted settings independently.

Preserve the catalog only when the user keeps preferences. Exclude preset data from diagnostics and traces.

### Artwork and appearance

Background preset metadata is local-only under `sniptale_background_presets`. It retains at most 20 immutable bundled entries and 200 custom entries. Each entry stores a bounded name, Library identity, enabled state and position. It stores no image bytes or network URLs. Exclude it from sync, settings transfer, diagnostics and traces.

Remove this metadata even when preferences remain. Removing an entry leaves its Library image intact. Reject missing or trashed materials. Insertion retains frozen bytes and provenance without another Library card.

Vector catalog settings, collections, presets, and cached artwork remain local in `editor_vector_library`. Settings transfer does not serialize these records.

Check all SVG sources, including Iconify, catalog content and restored definitions, before Fabric projection. Bound size before parsing and check geometry. Refuse scripts, handlers, HTML, CSS, resource references and unsupported features. Apply isolated DOMPurify with explicit tags, attributes and namespaces. Preserve admitted whitespace without restoring stripped content. Normalize again and refuse changes to canonical artwork, geometry, palette slots or capabilities.

Neither `DOMPurify.removed` nor a matching stored digest proves safety.

[Quick actions](../../apps/extension/src/contracts/quick-action-appearance.ts) can retain configured text, URLs, raster backgrounds and icons. Limit backgrounds to 2 MiB and normalized PNG icons to 64 pixels per side. Exclude automatic page metadata and captured pixels. Reset or deletion removes appearance. Keeping preferences preserves it.

Transfer removes and disables embedded artwork. Reject embedded artwork on import. Exclude presets from sync, automatic exports and diagnostics. Check dimensions and combined raster size before allocation. Desktop decoration reads no page data.

## Diagnostics

Use the [diagnostic sanitizer](../../packages/platform/src/observability/diagnostics/sanitizer.ts) for logs, traces, retention and export. Repeat sanitization at each final sink. Limit exceptions to `diagnosticSanitizerOwners`. Keep predefined codes, safe summaries and bounded metrics. Exclude raw errors, user content, identifiers, URLs, attachments, transcripts and media. Backup failures expose only phase, reason and byte metrics.

| Local record | Retention and use |
| --- | --- |
| [Maintenance](../../apps/extension/src/composition/persistence/library-lifecycle/maintenance-log.ts) | Keep predefined operations, reasons, UTC times and metrics. Reconstruct messages locally. Merge consecutive identical blocked, failed or skipped outcomes within one minute. Retain first and last times and counts. History cannot authorize repair or deletion. |
| [Runtime log](../../apps/extension/src/composition/persistence/diagnostics/runtime-log.ts) | Keep UTC times, level, context, namespace, sanitized summaries and repeat or drop counts. Admit up to 64 events per one-second batch. Bound the next batch during slow writes. Count overflow. |
| [Event history](../../apps/extension/src/composition/persistence/diagnostics/event-history.ts) | Limit ZIP archives to 50 MiB plus 1 MiB of active JSONL. Rotate on append after a UTC day or size boundary. Remove the oldest archives first. |

Limit each recent view to 512 rows and 256 KiB. Exclude entries older than 14 days from views and exports. Trim on writes. Idle storage can retain expired data. Read without repairs. Never poll for cleanup.

Accept offscreen submissions only from the exact document. Reconstruct inputs in background. Acquire erasure admission before each batch and reload under a cross-context lock. Drop failed writes without retries, recursive logging or interruption of product work.

Explicit filtered JSONL and full ZIP exports must sanitize again. Bound inflation and process one numbered segment at a time. Exclude logs from sync and backup. Remove them even when preferences remain.

## Library synchronization

Before connection, disclose that WebDAV and S3 receive the entire Library. This includes existing and new originals, projects, saved history, exports, both folder trees, empty folders and placements. Server readers can see files, folder names and former locations. Local credential protection adds no remote encryption.

The device can retain a catalog and fetch files on demand. Check [local availability](../../apps/extension/src/workflows/sync-transfer/local-only.ts) before the switch to local-only mode. Disconnecting leaves server copies intact.

### Connection and workspace

Show the HTTPS destination before requesting permission. Bind it to one provider. An address change requires another connection. Keep credentials, connection records and journals out of backup, settings transfer, remote data and diagnostics.

Keep authentication only in memory until checked enrollment. Send bounded input through the authenticated background channel to the exact offscreen document. Clear references after command settlement and request drainage. JavaScript can retain copies.

| Operation | Required evidence |
| --- | --- |
| [CREATE](../../apps/extension/src/workflows/sync-transfer/workspace-create.ts) | Save the parent, account, generated child, workspace identity and applicable S3 address before dispatch. Bind each step to the same lifetime and revision. Before conditional creation, freeze a marker with only protocol fields and random identifiers. Never overwrite or adopt an existing folder on uncertainty. Only an explicit HTTP 423 response permits another exclusive MKCOL on the same plan. Preserve collisions and unknown outcomes. |
| [JOIN](../../apps/extension/src/workflows/sync-transfer/workspace-join.ts) | Check the selected endpoint, account and workspace through read-only requests. After drainage, recheck permission before recording readiness. Preserve evidence after failure. Cancellation cannot authorize enrollment. |
| [Enrollment](../../apps/extension/src/composition/persistence/remote-connection/store.ts) | Require explicit Settings approval, the exact ready selection, current permission and verified executor absence or stop. Install protected credentials and a metadata receipt atomically. Preserve evidence on failure. Replay cannot replace installed credentials. |
| [Queue execution](../../apps/extension/src/workflows/sync-transfer/queue.ts) | Recheck the retained marker at every run. A mismatch or missing marker prevents initialization, overwrite, cleanup and original writes. Remote contents can change after verification. |

CREATE and JOIN share one executor. Keep only source kind, identity, revision and predefined status in progress messages. Reject late commands after revocation or erasure. Test routes confer no production authority.

[Check each request](../../apps/extension/src/workflows/sync-transfer/connection-requests.ts) against the current lifetime, root, account, protection epoch and origin permission. Repeat checks across permission waits. Remote metadata cannot choose a destination. Omit cookies and reject redirects. Add authorization only after admission.

On closure, revoke authority and drain requests and response bodies even if revocation fails. Report any failure. A local stop cannot undo remote writes.

### Provider limits

| Transport | Request and response policy |
| --- | --- |
| [WebDAV](../../apps/extension/src/workflows/sync-transfer/webdav.ts) | Allow explicitly selected private HTTPS roots. Require valid TLS certificates in production. Use tsdav and native `GET` streams. Limit metadata to 8 MiB per response before XML parsing. Allow 64 MiB per catalog listing and 8 MiB between response boundaries. |
| [S3](../../apps/extension/src/workflows/sync-transfer/s3-transport.ts) | Use the selected existing bucket, region, canonical prefix and slash delimiter. Sign headers with `AwsV4Signer`. Keep the secret in memory and keys out of URLs. Limit each XML page to 4 MiB, 32,000 elements and 12 levels. Treat continuation tokens as opaque. |

Check the complete listing or S3 page before returning entries. A refusal or incomplete result cannot prove an empty workspace. Disable independent transport retries. Abort only multipart uploads from the current attempt. Loss of access blocks cleanup. Incomplete uploads can remain until a bucket policy removes them.

### Folders and file selection

Use `.sniptale/<spaceHash>/folders-v1/<digest>.json` for folder records. Moving a card changes metadata only. Older clients can miss folder changes. Keep view and cache choices local. Exclude folder details from support copies, settings transfer, diagnostics and traces. Check identity, size, membership, parents, depth and duplicates before accepting incoming trees.

The recorder keeps the tree and project list in a closed shadow root. Reject simulated clicks. The page can see the current project name in the sidebar header.

Bind each request to the document, allowed operation, selection and random channel. Review can preview an active video. Reject auxiliary recordings and Trash in this flow. Completion cannot transfer authority to another document.

Backup can include names and placements. Check the same selection and folder requirement at completion. ZIP paths require explicit selection and checked relative names.

For each ZIP, share a [budget](../../apps/extension/src/composition/archive-transfer/contracts.ts) of 25,000 original reads and 64 GiB of declared sizes. Check both cumulative counters before each request, including missing or damaged files. Stop on missing receipts or decreasing counts. Preserve received originals on failure.

### Publication and recovery

Follow [synchronization rules](../architecture/storage-state-authority.md#synchronization). A native capture can retain immutable screenshot bytes and project resources. Prepared operations retain portable metadata and checked file references. Published operations retain compact facts and pins. Exclude credentials and headers throughout.

Keep unpublished claims on cancellation. Require current remote integrity and native retention checks before releasing pins. Invalid evidence blocks cleanup.

Check actual bytes and digests before preparation and settlement. Match the predecessor and revision before reusing a protected original. Size, MIME and stored hashes alone cannot prove identity.

Trash preserves dependencies. A replica can use an exact retained dependency. New local selection needs restoration. Restore alone cannot replace a file.

Download only project resources necessary for editing. Defer export-only files until needed. Journal exact references and bounded metadata without inline media. Check binary contents before publication.

Commit native ownership, causal state and receipt together. Retry refused records without blocking unrelated recovery. Replay a committed receipt without temporary files or duplicate publication. A receipt cannot authorize source deletion.

### Retry and queue history

Require current enrollment, active connection and the operation lock for recovery. Preserve uncertain remote outcomes. Retry temporary refusal after a bounded delay. Require explicit action for authentication, access, storage, source or internal failures. An alarm, deadline or cursor grants no network access. Keep only identities, deadlines, counters and positions in retry metadata.

Show plain source labels, timestamps and predefined states in Settings. Exclude labels from diagnostics. Deliver only predefined stages, codes, source digests, sequences, attempt UUIDs and bounded gap counts to local history. Accept only hints from offscreen. The [background receiver](../../apps/extension/src/background/application/diagnostics/ports.ts) merges duplicates, permits four pending streams and reads native events.

Hold one mutation permit through archive and recent log writes and acknowledgement. Recheck enrollment and retained evidence before advancing the cursor. Preserve evidence on failure. Keep discovery state local. It cannot authorize settlement or deletion.

## Local erasure

Use the [erasure inventory](../../apps/extension/src/composition/persistence/privacy-erasure/inventory.ts) and [participants](../../apps/extension/src/composition/persistence/privacy-erasure/participants.ts). Reserve exclusion before queuing writes, including prompt changes and diagnostic batches. Block new producers. Cancel and drain capture, AI jobs, sync, active writers and temporary transfers before exclusive cleanup. If sync containment fails, preserve files and credentials and report failure.

Clear unlocked keys and leases. Remove native credentials, transition journals and recovery keys even when preferences remain. Keep the shared profile only for explicitly preserved enrolled AI secrets.

Remove registered browser data, IndexedDB stores, OPFS objects, Trash, caches, staging, recovery and legacy records. Apply the selected preservation options. Check absence before reporting success. Delayed writes cannot recreate removed data.

## Local Desktop export

Only top-level Gallery can submit `NATIVE_APP_RENDER`. Require a trusted Windows controller, optional `nativeMessaging`, a separate Gallery grant for `http://127.0.0.1/*` and explicit job consent. The result verification token expires after 60 seconds or loss of the live session.

Send only the complete video, sound and supported background recipe. Limit total input and output separately to 16 MiB. Only the [background transport](../../apps/extension/src/background/runtime/native-app/render-transfer.ts) can send the bearer ticket to `/render-jobs-v1/block` on IPv4 loopback.

Each ticket permits one block up to 1 MiB for 30 seconds. Omit ambient credentials and caching. Reject redirects, ranges, compression and incorrect lengths. Check block and complete SHA-256 digests.

The private job record binds the approved snapshot, job and result to a random generation. Exclude media bytes and block tickets. Match the generation against local browser storage before resuming. Restart interrupted downloads from byte zero.

Permission loss clears the local generation. Loss of permission or trust and explicit Quit stop automatic recovery. Erasure waits for transfer shutdown and temporary file removal. Never acknowledge a missing, replaced or unverified result. Exclude tickets, headers and network responses from diagnostics.

## Paired local render server

[Pairing](../../apps/editor/render-pairing.mjs) starts with public data only. Require permission for the local port host or the selected HTTPS host. Omit ambient credentials and reject redirects. Check Host and extension Origin on each POST. Require matching comparison codes and approval in the extension and terminal within 60 seconds. Address, port and extension ID alone grant no access.

### HTTPS proxy

Use a dedicated TLS listener with a valid certificate for the exact public origin. Keep the [Node listener](../../apps/editor/render-host.mjs) on 127.0.0.1. Pass `--port N --https-origin https://host[:port]` to `render-server`. Use lowercase ASCII host labels. Omit the default HTTPS port, path, credentials, query and fragment.

Give the proxy and the server a separate random 32-byte credential. Set `SNIPTALE_RENDER_PROXY_TOKEN` to 64 lowercase hexadecimal characters only for this process. The command removes the variable before it starts a child. Exclude credentials from arguments, URLs, logs, project data and browser settings.

Forward only POST requests to `/render-jobs-v1/pair` and `/render-jobs-v1/exchange`. Reject other hosts and cleartext requests. Replace any client value of `X-Sniptale-Render-Proxy` with the credential. Set one `Host` header to the public host and any nondefault port. Preserve the extension Origin, the exact content length and the JSON content type. Disable redirects, compression, caches and request logging. Ignore forwarded address headers.

The host checks both values before reading the body. The credential identifies the trusted proxy. It cannot authorize a project transfer. Use a fresh credential if the proxy changes. Never expose the editor, CLI, MCP or browser control routes.

### Access and retention

Store the non-extractable P-256 private key and public pairing record in IndexedDB under `render-server-trust` for this installation. Check the revision to prevent late approval after revocation. Keep the server private key in memory. Access ends after 24 hours or server shutdown. After restart, use the same address, listener port and installation to pair again and recover a job. A local connection cannot recover an HTTPS job.

[Web Crypto](https://www.w3.org/TR/WebCryptoAPI/) provides ECDH, HKDF and AES-GCM. Bind separate directional keys and the comparison code to the complete pairing record. Encrypt commands and media. Give each message a unique ID and at most 30 seconds.

Check the ticket, direction, length and SHA-256 digest for every block. Permit one block up to 64 KiB per ticket. Limit all inputs together to 16 MiB and the result separately to 16 MiB.

The [paired server](../../apps/editor/render-state.mjs) accepts one job at a time. SQLite holds unencrypted media during transfer and before delivery. The server operator and programs under the same OS account can read it. Exclude keys, codes, tickets, paths and media from diagnostics.

Remove inputs when rendering starts. Remove the result after confirmation or cancellation. Incomplete transfers expire 24 hours after preparation. Completed files expire 24 hours after completion.

Retain metadata without media for at most seven more days. Status reads cannot extend retention. On startup, remove expired data.

Revocation removes local trust and stops recovery. Request cancellation only while access remains valid. Never send cleanup requests after [permission loss](manifest-permissions.md#local-render-server). Retention limits still apply if delivery fails. Preserve files in Library.

### System MP4 check

Only the [local engine](../../apps/editor/render-ffmpeg.mjs) runs the cancellable synthetic check. The extension, CLI and MCP cannot supply commands, program paths or media.

On Linux, check `/usr/bin/ffmpeg` and `/usr/bin/ffprobe`. Require root ownership of both files and parent directories. Reject links and group or public write access. Require matching releases and build configurations. The package includes neither program.

Start processes directly with a constant set of arguments and a minimal environment. Use only local files and pipes. Bound sizes, captured output and run time. Remove the temporary directory after the last process closes. Keep paths and process errors local. WebCodecs remains available independently.

### Managed MP4 export

The [capability ticket](../../apps/editor/render-bridge.mjs) sends no project data and grants no export or file write. Require a new ticket for the command, current document, saved version, output profile and frame rate. A failed check or missing encoder prevents upload. Recheck system files before encoding. A changed installation invalidates approval.

Both balanced server MP4 routes require one 12-second AVC video at 160 × 90 and 10 frames per second. Allow only a solid background and the complete original mono AAC-LC track at 48 kHz. Keep the source rate and balanced preset. Refuse an unsupported MP4 request without switching to WebM or browser output. Ordinary WebM export does not start FFmpeg.

The isolated renderer sends 120 opaque RGBA frames to FFmpeg on standard input. Standard output contains video-only AVC in MP4. Provide no project file, audio, output path or network input to FFmpeg. The renderer copies the original AAC packets and checks the result. The host checks the encoded video.

On page closure, stop the process and wait for exit before releasing the job. Preserve published output after a lost reply.

### Managed MP4 size target

Allow the size profile only in the managed editor or a Gallery with an approved local server. Check the saved projection and complete source before transfer. Reject unsupported edits, private events and insufficient budgets. Require an explicit size request. Limit input and recipe together to 16 MiB. Apply a separate 16 MiB limit to the output.

Send only encoder settings to the private WebCodecs probe. Give it no file or publication rights. Bind the plan and bitrate to the active ticket or paired connection. Check them again against the received source. Never pass the project or frames to a system process for this profile.

For a static window, bind the verified file to one internal key. Reject other keys. Never open a URL or grant network access to the isolated page. Release the decoder on completion, cancellation or failure.

Allow progress only before output transfer and only for increasing frame counts. Keep the 30-second idle timeout and a 180-second job deadline. Check the receipt, decoded sample times, frame grid and complete AAC copy before publication. A lost reply must preserve the original file. Release the writer only after the session accepts the result.

### Paired size approval

Use the existing sealed connection for `size-v1`. Limit the request to the encoder plan and bitrate. Exclude project IDs, names, source hashes and media. The extension worker checks the initiating document, connection, revision and complete selection. The server requires the same parameters at preparation. A changed target, bitrate or session invalidates approval for that transfer.

Only **Export MP4 on server** authorizes the upload. Bind approval to one job for up to 60 seconds. Keep the approved bitrate with the pending plan. Reject old block tickets after a change of approval. A user can resume a partial transfer after a new check of the same plan. Preserve the original fingerprint. Check the complete output and source audio before the library commit. Acknowledge only after this commit.

### Paired MP4 export

Only Gallery can request `mp4-v1` on an approved connection. **Check MP4 support** sends no project data. The [server approval](../../apps/editor/render-state.mjs) binds the encoder to one connection, specific profile and job in memory for up to 60 seconds. Restart, new pairing or a changed profile invalidates it. An older host can refuse this check and still accept WebM.

Require separate user approval through **Export MP4 on server**. CLI and MCP cannot approve Gallery transfers. Check the current connection and profile before a new upload or continuation. Recheck each grant and block. Keep a pending job on its approved profile when dialog settings change.

After a lost start reply, query the saved job. The same owner can cancel or fetch a completed file by job ID without another encoder check. Before Library publication, [Gallery](../../apps/extension/src/workflows/video-review/server-delivery.ts) checks all video frames, audio packets and timestamps against the approved request. Compare [AAC data](../../apps/extension/src/workflows/video-review/server-mp4.ts) with the original. Refuse publication and acknowledgement on failure.
