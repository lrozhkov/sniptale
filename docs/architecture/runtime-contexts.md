# Runtime contexts

The [runtime registry](../../tooling/qa/guards/architecture/runtime-topology/runtime-topology.data.json) lists extension roots and entry points. See [generated project facts](../engineering/project-facts.md) for the current inventory. Use this page to identify who starts an operation, who can authorize it and who must finish it.

## Coordination

| Initiator | Owner and boundary | Completion or refusal |
| --- | --- | --- |
| Popup, Settings or an editor | The service worker checks typed requests for privileged work. | The caller shows the owner's result. Closing a view does not prove cancellation. |
| A page control | Content owns the DOM. The worker checks access to the page and the requested action. | Content restores the page and releases temporary UI. |
| A recording control | Background owns the recording lease. Offscreen owns the sources and encoder. | Background publishes `IDLE` only after cleanup. |
| A Library tool | The tool owns its document. The storage owner controls writes and recovery. | The tool resolves pending edits before it closes. |
| A synchronization command | Background admits the operation. Offscreen runs it against the selected workspace. | A missing response cannot prove that network activity stopped. |

Parse messages at the receiver. Sender identity establishes the context. Each operation requires its own authorization. A privileged action from a DOM event requires a trusted local gesture or a short-lived capability from the owner. Check the owner, operation, purpose, target, generation, expiry and replay state before any side effect.

Follow [dependency direction](code-organization.md#dependency-direction), [package roles](code-organization.md#package-roles) and [app-core residency](code-organization.md#app-core-residency). Keep durable state with its [storage owner](storage-state-authority.md#owners). See [permissions](../security/manifest-permissions.md) and [data handling](../security/data-handling.md) for access, recipients, retention and diagnostics.

## Background

The [MV3 service worker](../../apps/extension/src/background/index.ts) controls privileged browser APIs, routing, capture and lifecycle transitions. The [ingress descriptors](../../apps/extension/src/contracts/messaging/contracts/runtime/background-ingress.data.ts) identify each route. Match every route to its parser, sender policy, authorization, handler and failure response. The [action kernel](../../apps/extension/src/background/runtime/routing/action-kernel/dispatcher.ts) dispatches the request. The domain owner decides the outcome. Legacy routers only adapt messages.

The worker can stop between messages. A new worker must check the current document and durable state before it resumes work. A cached status cannot grant access. The [capture state machine](../../apps/extension/src/background/capture/jobs/state-machine.ts) owns capture and download jobs. The [export ledger](../../apps/extension/src/composition/persistence/export-ledger/index.ts) retains prior project export records.

### Browser context menu

Settings saves the [layout](../../apps/extension/src/contracts/settings/context-menu-layout.ts) and keeps a local draft if the write fails. The [menu owner](../../apps/extension/src/background/runtime/context-menu/service.ts) maps available actions to Chrome menu items. It hides empty branches and preserves unavailable entries for later use. An imported title or position cannot add a command or grant access. Reject an invalid import before changing the saved menu.

## Content

[Page access](../../apps/extension/src/background/page-access/registration.ts) injects content into the current tab. Site and all-sites grants can use persistent `chrome.scripting` registration. Keep static `content_scripts` out of the manifest.

The launcher reads preferences without writing defaults. It can check status without loading the full [content runtime](../../apps/extension/src/content/index.tsx). A trusted action starts the required workflow. The full runtime owns page preparation, parsing, capture, export preparation and changes to the page. Treat the host DOM as untrusted.

Close waits for page restoration, unpinning and Scenario shutdown. Active work prevents disposal. After success or rollback, remove listeners before removing the host. [Page recovery](storage-state-authority.md#page-recovery) requires the current tab and document. A URL alone cannot restore authority.

### Page controls and capture

Keep the extension theme on the Shadow DOM root, portals and detached roots. Host styles must not control the extension UI. One owner handles focus, Escape and pointer capture for each layer. On dismissal, release capture and listeners. Restore the previous interaction mode and shortcuts. Ignore delayed responses from a previous editor.

Content owns drawing input and Canvas rendering. The drawing feature owns geometry and transforms. Keep the active tool and drawing disposable. Save only tool and palette preferences.

During a timed area capture, the page stays interactive until the countdown ends. [Selection](../../apps/extension/src/content/selection/selection-mode/frozen.ts) and cropping then use the same frozen raster. Keep the image in a closed shadow tree that the page cannot clone or serialize. Expose no image, URL or bytes through the open UI root.

- If a page change makes geometry uncertain during acquisition, offer manual selection with an accessible drag instruction. Disable element targeting for that session.
- When sampling reaches a geometry, pixel or time limit, keep completed regions. Limit unsampled areas to manual selection.
- Keep the original bounds if an element moves after capture. End selection on a viewport size or scale change.
- Release the raster and geometry on cancellation, replacement or disposal. Untimed selection remains dynamic.

### Quick-action screenshot appearance

The popup, corner group and toolbar have independent placement settings. The content menu closes before it sends a capture command. The tab transaction retains the accepted appearance and output settings. Its ID grants no capture permission.

Background checks the tab and transaction before preparation and publication. Offscreen renders only the window header through `OFFSCREEN_QUICK_ACTION_HEADER`. Background composes the raster and uses the same bytes for delivery and the Gallery copy.

On composition failure, keep the raw source in temporary storage and report the error. Cancellation, replacement or erasure blocks late publication and fallback writes.

### Design Review sessions

The [session owner](../../apps/extension/src/background/design-review-session/service.ts) serializes commands for each tab. Closing the tab detaches its session. Resume explicitly selects a detached session. Opening a page alone creates no session.

Content checks current page access and matches each target against the saved page and its semantic evidence. A missing or ambiguous match preserves feedback and previews without applying changes elsewhere. Navigation mode releases input without closing the session. Each preview capture requires a new trusted gesture. Copy, download and PDF use one snapshot. PDF uses retained previews without navigation.

## Extension and editing pages

Each page owns its shell and workflows. Follow the [video editor rules](video-editor-layering.md) for Review. The [build layout](../../apps/extension/build/layout.data.json) excludes the component catalog from release builds.

### Tools in the Library

Gallery opens Image, Scenario or the web archive viewer in a dialog. Each tool can also open in a tab. Gallery owns selection and the return destination. The tool must finish pending saves or ask whether to discard edits before closing.

The [frame check](../../apps/extension/src/platform/navigation/extension-pages/library-frame.ts) matches the Gallery tab and its only child extension page by extension, URL, frame and document IDs. An Image editor inside Scenario cannot reuse Gallery authority. The popup sends preparation and export requests through the [current viewer Port](../../apps/extension/src/background/capture/page-preparation/viewer-ports.ts). A replacement document cannot receive pending requests.

### Source lifetime

Gallery, Review, Image, Scenario and backup readers hold [resource leases](../../apps/extension/src/composition/persistence/assets/resource-sessions.ts) while they need source bytes. Gallery export holds its own lease through delivery or failure. Release readers after session cleanup. A cancelled `beforeunload` keeps the reader.

Gallery reads committed metadata before it schedules [maintenance](../../apps/extension/src/workflows/media-hub/maintenance.ts). Focus and visibility changes can schedule another pass after the five-minute interval. Reader release can resume blocked work sooner. Unmount cancels the pass. Project usage queries use the reverse index and expire after eight seconds.

Maintenance skips busy resources. It checks up to 32 orphan candidates under available locks. Recheck references and active writes before recording deletion intent. A failed pass must preserve that intent for recovery.

### Captions and subtitles

Video metadata can arrive before the first usable frame. If `VideoFrame` raises `InvalidStateError` at startup, the presentation session waits for a cancellable frame callback. Other capture or decoder errors remain failures.

Review [prepares cue geometry](../../apps/extension/src/workflows/video-review/render-captions.ts) once for preview and export. It releases the 1 × 1 measurement surface before frame sampling. Apply the full edit time map to the main sequence. Keep captions off the intro and outro. Refuse unsafe layouts before encoding.

[Subtitle files](../../apps/extension/src/features/video/review/subtitle-export.ts) use temporary cues. Normalizing SRT overlaps must preserve authored text and timing. A hidden video caption can still appear in the subtitle file.

### Sandboxes

The [effect sandbox](video-effect-bundles.md#runtime) renders checked Lottie frames. The tour sandbox previews an unchanged HTML file from a [committed Scenario](scenario-library-viewing.md). Neither sandbox has extension API authority.

The Scenario route `view=guide|tour` uses a read-only snapshot without autosave or export history writes. The [preview frame](../../apps/extension/src/tour-preview-sandbox/index.ts) checks its parent, origin and nonce before it accepts a bounded HTML Blob. It owns the temporary URL. Readiness and failure messages carry no commands. Keep archive content in the viewer's separate sandbox.

### Interface colors

The [theme service](../../apps/extension/src/ui/theme/index.ts) resolves the saved mode and both palette profiles. In System mode, it follows `prefers-color-scheme`. Each surface uses the profile for the effective mode. Keep the draft in its original mode if the system mode changes.

The [script for the first paint](../../apps/extension/public/popup-theme-paint.js) can read a local hint before the extension page loads. Version 2 contains 18 fixed color slots per mode. It contains no property names. The script checks the format and the contrast of the initial surfaces. The [page reader](../../apps/extension/src/ui/theme/paint-hint.ts) checks the full palette. Ignore invalid hints and hints from earlier versions. Replace temporary values with the [saved state](storage-state-authority.md#interface-palettes) when it becomes available.

If either selected palette has a contrast warning, remove the color hint under the existing storage permit. Keep the mode preference. Show standard colors until the saved state is available. Replace the hint when both selections pass the strict checks.

Settings can temporarily use the standard Sniptale colors in one document and its portals. Ignore edits to the Sniptale preset for these colors. Protect the recovery controls, the palette dialog and the contrast confirmation during import. The local sample still shows the draft.

At startup, Settings can wait up to three seconds for shared storage access before it enables the palette and import controls. This check cannot create a profile or an import marker. Each user action still needs a separate check. Do not retry an action automatically after data removal.

The connected editor sends the palette version with each palette request. Reject a version mismatch before access to the profiles. The appearance response includes only the selected preset and its edits for each mode. Keep the previous profile and contrast approval out of the draft that passes between frames.

Apply changes to the existing interface root. Release the subscription when the surface closes. Include the popup, content overlays, the camera window and the editor. Keep the host page styles and the project separate. An interface update must preserve playback, selection and undo history. Use the authorized settings connection for a connected editor. After an uncertain write, check the current state before the next user action.

## Offscreen

The [lifecycle service](../../apps/extension/src/background/offscreen-document/service.ts) creates and checks the [offscreen document](../../apps/extension/src/offscreen/offscreen.ts). `OFFSCREEN_READY` and a matching challenge response establish that listeners can receive commands. Storage readiness requires a separate check. A caller can cancel its wait without cancelling shared startup. An inconclusive probe cannot authorize closing a possibly active document.

Accept commands only from the checked background channel. Check the command binding, freshness and rate limit before recording replay state. Match repeated requests by binding generation and request, job or recording ID. See [platform tradeoffs](platform-patterns-and-tradeoffs.md#security-tradeoffs) for legacy fields.

The [data owner](../../apps/extension/src/offscreen/runtime/data-readiness.ts) shares database preparation and publication recovery within one connection. Connection loss invalidates both. Failed preparation permits retry. Page Package downloads must finish preparation before collecting pages or acquiring publication leases. A cold connection must refuse a lease without waiting under publication locks.

Offscreen handles clipboard images, viewport work and delegated media. One [media lease](../../apps/extension/src/offscreen/media-activity/lease.ts) coordinates recording, desktop capture and voice input. For desktop screenshots, offscreen uses `getDisplayMedia` for source selection and captures the frame after countdown. Closing the popup does not cancel an accepted capture. Background delivers the result and releases preparation on success or failure.

The [legacy Montage routes](../../apps/extension/src/background/media/video/runtime/authorization/project-export.ts) refuse new exports. At startup, [recovery](../../apps/extension/src/background/media/video/runtime/handlers/export/reconcile.ts) marks interrupted jobs as failed before removing temporary inputs. If a running job remains during erasure, check offscreen termination and the terminal session record. Raster commands remove expired jobs without clearing unrelated work.

## Recording media permissions

1. A toolbar action opens the [permission frame](../../apps/extension/src/media-permission/session.ts) for the extension origin. Content delegates only the requested device and uses a private `MessagePort`. Page scripts receive no device labels or capabilities.
2. Before `getUserMedia`, the frame requests a read-only surface check with `requestPermission: false`. Background checks the child document, tab and lease. Transport readiness cannot enable a device.
3. After permission succeeds, content repeats the original device command. The frame retains its stream during countdown, even if the user cancels the start. Release it after source acquisition, accepted disable, toolbar closure or disposal. Cancellation also stops any late stream.
4. Denial leaves the device disabled. Only a blocked extension permission exposes the action to open Chrome site details. Dismissal or host policy denial cannot open another tab automatically.

[Settings](../../apps/extension/src/settings/runtime/recording-media-access/session.ts) can retain disabled tracks for selected devices during preparation, countdown, recording and pause. These tracks preserve temporary access across section changes and supply no samples. A lock for each device type prevents duplicates across windows. Terminal state, revocation, a failed heartbeat or tab closure releases the tracks.

### Recording clock

Offscreen reserves `BEGIN` and binds the recording source before data preparation. It checks the previous recording completion record without waiting for global maintenance. Stop can cancel preparation. Offscreen owns the encoder and the camera recorder page owns its controls.

Before countdown, offscreen samples the same tab track to relate native timestamps to the encoder clock. Map initial and resumed timestamps to the encoder's presentation timestamps. Reader cancellation must leave the track active. Content starts observation before the optional [four-timestamp exchange](../../apps/extension/src/content/overlay/video-telemetry/clock-synchronization.ts). Keep original timestamps and report approximate timing if calibration exceeds its budget or fails.

On `pagehide` or disable, the outgoing document sends its final observations. Background checks the recording ID, source tab and top document. It merges duplicates by phase and observation identity. Pause and Stop release observers even if finalization fails. Exclude pauses from media time without rewriting original timestamps. Use [recording telemetry](video-editor-layering.md#recording-telemetry) and the [original blocks](storage-state-authority.md#cursor-trajectory-blocks) for projection.

### Recording completion

The [completion owner](../../apps/extension/src/background/media/video/runtime/recording-completion.ts) records Stop intent in the browser session lease before dispatch. Version 2 retains the source binding, disposition, outcome and remaining cleanup step. Version 1 prepared and active entries remain readable. Concurrent events and replies share one completion. Startup rollback cannot remove a lease while Stop owns it.

After offscreen reports completion, background releases the capture surface, clears the camera grant and removes the lease, in that order. Only then can it publish `IDLE`. On failure, retain the identity and show `STOPPING` with the error. A retry from the original popup requires its unexpired capability and continues from the remaining step.

Terminal evidence cannot restore live controls or extend permission. An idle response cannot resolve an unknown outcome. A verified saved result can release its own lease. Only explicit erasure can force termination and drain remaining work before storage cleanup. Preserve the [recording safety copy](storage-state-authority.md#recording-recovery) under its own recovery rules.

## State and egress

### AI providers, catalogs and selections

Content and extension pages send typed requests. The [provider factory](../../apps/extension/src/background/ai/providers.ts) selects the SDK adapter for the requested operation. Chrome AI runs in a local browser session. Apply [privacy rules](../../apps/extension/src/features/ai/privacy/index.ts) before sending page content.

Active Settings and model selectors can request [catalog maintenance](../../apps/extension/src/background/ai/settings/catalog-runtime.ts). Automatic refresh waits 24 hours after success or five minutes after failure. Manual refresh can bypass these delays. Maintenance cannot request access or unlock a secret. Failed discovery keeps the saved configuration.

[Each mounted selector](../../apps/extension/src/workflows/ai-settings/use-scenario-model-selection.ts) retains one choice. Opening it writes no preference. Actual use or explicit selection records the choice. If the saved model becomes unavailable, require a new selection. A catalog entry or another window cannot authorize a replacement. See [AI settings](storage-state-authority.md#ai-settings-graph-and-alpha-reset) for identity and refresh rules.

Before each provider request, check the source, selected operation, destination, credentials and origin permission. Keep SDK transport retries separate from bounded JSON validation. Set `maxRetries` to zero for SDK text requests. Do not retry audio automatically. A provider failure must not switch models or start another paid request.

### Voice input

Background binds the consumer Port and current preferences. Offscreen records from the acquired microphone and releases the track and lease before conversion or provider work. Background then owns recognition and optional correction. Background maps the private nonce to the consumer. Only top-level Settings can open the private history Port. Public Ports receive no history events.

Stop permits completion. Cancel, disconnect and erasure abort pending work. Chrome can stream text without correction. Model recognition or correction returns one final insertion. Preserve usable audio or the raw transcript on failure. Retry requires fresh source and provider checks.

### Audio operations

The [audio Port](../../apps/extension/src/background/ai/audio/port.ts) `sniptale-gallery-audio-job` binds one consumer for its lifetime. Gallery and standalone Review support transcription and speech. Scenario can request speech only for saved action text. An embedded Scenario requires the Gallery frame check.

- For transcription, check the workspace revision, source identity and continuous interval. Original transcription includes Cut intervals. A one-use ticket binds the staged mono PCM16 WAV. Check its shape, length and scope before dispatch. Multimodal recognition uses one complete interval. Review the proposed timing before Apply.
- For speech, check the saved phrase, revision, text and voice. A direct Review draft grants no source access. Each nonblank line has its own job.
- Scenario saves the source before generation. Check the slide, action and exact text before dispatch and staging. Apply checks the current project and narration again. A later failure preserves earlier imports.

The Port carries scoped handles, timing, text and fixed errors. Keep audio bytes and credentials outside it. The audio job has one 120-second deadline. A disconnect cancels pending admission and active requests. Worker restart invalidates tickets. Never resume paid work automatically.

### Text editing

The [Review service](../../apps/extension/src/background/ai/llm/review-text-job.ts) binds `sniptale-gallery-review-text` to the top Gallery document and the approved context. It checks committed text and timing before dispatch. Gallery owns the editable proposal. Only Apply changes the document.

The [content service](../../apps/extension/src/background/ai/llm/content-text-job.ts) binds `sniptale-content-text-rewrite` to the selected text and document. Before QuickEdit writes `textContent`, check the target, markup, text and frame ancestry. Stop, Close or replacement must preserve the source.

Erasure blocks new jobs before cancellation. It waits for active requests and metadata writes before it removes data.

### Diagnostics

The [diagnostic Port](../../apps/extension/src/background/application/diagnostics/ports.ts) `sniptale:diagnostic-summary:v1` accepts bounded reports from checked content and offscreen documents. Background assigns the runtime label and closes the Port after three seconds. Only the exact offscreen document can submit maintenance records or request local queue history delivery. A report grants no command authority and supplies no durable receipt.

## WebDAV and S3 synchronization lifecycle

Settings identifies the provider, host and workspace. The [coordinator](../../apps/extension/src/background/sync-connection/coordinator.ts) checks the selected connection and admits work. The [offscreen executor](../../apps/extension/src/offscreen/sync-connection/executor.ts) owns the queue workflow and HTTP requests. Native records preserve [pending work](storage-state-authority.md#synchronization) across restarts. Commands carry identities. Keep file bodies outside command messages.

Start acknowledges admission. Inspect returns a bounded snapshot without waiting for network traffic. Stop closes admission and aborts requests. It must wait for response bodies, workflows and locks to drain. A timeout cannot establish termination. After restart, challenge the surviving document and check its identity, revision and current authorization before reuse.

The worker accepts a permission query only from the offscreen document. Check the connection and HTTPS origin before and after the permission query. Avoid the coordinator queue and the admission lock that the caller holds. For S3, recheck authority after signing each request, including multipart completion and abort.

On permission loss, attempt durable revocation before Stop. Even if revocation fails, locate and stop active work. A failed drain or revocation blocks privacy completion. Keep local files and pending work. See the [WebDAV](../tooling/webdav-e2e.md) and [S3](../tooling/s3-e2e.md) test procedures.

### Pre-enrollment workspace execution

Settings can request CREATE or JOIN. The executor reserves one workspace operation before it replies. Queue work and workspace preparation exclude each other. Check the source kind and original intent across phase changes. If the intent disappears, changes identity or becomes unreadable, stop the old operation before proceeding.

Stop prevents that intent from restarting in the same document. A new intent needs a new identity. A failure permits explicit retry only after cleanup and a check of the current revision.

### Workspace enrollment handoff

The user approves enrollment after the workspace check. Require current readiness and either proof of executor absence or an acknowledged Stop. Recheck permission and the mutation generation before installation. The storage owner installs credentials and records the result atomically. Replaying a receipt cannot replace credentials. Readiness alone cannot start the queue.

For an enrolled workspace with a saved marker, check the marker before the first remote effect. A temporary failure uses the queue retry schedule. A missing or mismatched identity requires user action. Never initialize, overwrite or clean a different root. Legacy connections without a checked marker retain their existing policy.

### Folder synchronization and file selection

Folder edits follow pause and checkpoint rules. Sync now makes pending changes due. Reuse the same bytes and digest for a saved attempt. Check the workspace, complete listing and batch digests before replacing the local tree. A failed check preserves the previous tree. Incoming batches cannot create outgoing edits.

Resolve competing locations explicitly against both versions. A backup with folders needs a current listing and no unresolved conflicts. A backup without folder data skips that check.

Pickers request a specific version and, for saved HTML, an export ID. Review also binds each selection to the initiating document. Offscreen checks the selection and sends the Blob through a single-use `BroadcastChannel`. Check the completion record, size and digest before use. Count every download attempt against the selection limit.

To disconnect, Settings first prepares a complete local copy. Background pauses the connection and drains the executor. The final transaction checks the catalog digest, live versions, local receipts and pending work. On refusal, keep the connection, queue and local files. Successful disconnection leaves remote files in place.

### Sync retry wake-up

The [retry owner](../../apps/extension/src/background/sync-connection/retry-wakeup.ts) uses a periodic alarm and a browser startup listener. Startup restores a missing alarm. Overlapping requests share a bounded pass. Only the coordinator can dispatch work to the executor. The history alarm cannot start transfers.

Defer work while its job runs. If observation fails, preserve the schedule. To recover an abandoned operation, acquire its workflow lock. Elapsed time cannot prove that the previous owner stopped.

### Shared secret runtime authority

Background creates one [secret service](../../apps/extension/src/background/secret-protection/composition.ts) for AI and synchronization. Its `webdav` participant covers both WebDAV and S3. Offscreen requests credentials through the worker bridge for each HTTP attempt. Check the current protection epoch before dispatch. Never include a credential lease in a status snapshot.

Lock and startup recovery must stop and drain the executor before issuing replacement leases. Preserve the user's pause. A normal unlock resumes eligible work without changing checkpoint deadlines. Only the original one-use sync request can bypass an interval. Refuse an expired, cancelled or replaced request.

## Local server for extension video export

The user starts `sniptale-editor render-server` in a terminal. The process uses IPv4 loopback and its own job directory. It opens no editor session. The managed editor has a private renderer for CLI and MCP requests. [Desktop](native-app-integration.md#background-export-on-windows) uses Native Messaging and a separate job record.

For a separate HTTPS server, the operator runs `sniptale-editor render-server --port N --https-origin https://host[:port]`. A [trusted proxy](../security/data-handling.md#paired-local-render-server) handles the TLS connection. The Node process still listens only on 127.0.0.1. The extension sends an HTTPS origin instead of a private port during pairing. The reply includes that origin and the listener port. Only the public origin can receive HTTPS requests.

1. Settings or Gallery requests [host access](../security/manifest-permissions.md#local-render-server) on user action. The worker owns `RENDER_SERVER` and checks the address, port and initiating document.
2. For HTTPS, the user first compares the address and extension ID with the operator. The user compares the terminal and extension codes. If they match, the user approves in the extension. The user also enters `yes` on a separate line in the terminal. Both approvals must arrive within 60 seconds. A mismatch or timeout requires a new request.
3. The connection expires after 24 hours or when the server stops. After a server restart, use the same address and listener port and repeat pairing. A connection check sends no media.
4. Only Gallery can submit a job. Each transfer needs separate user approval. The worker checks the saved revision, source and current connection. The CLI and MCP cannot approve a Gallery transfer.

The server accepts one job at a time. For balanced export, both local renderers accept one complete 12-second AVC/AAC MP4 at 160 × 90 and 10 fps. A solid background must be the only effect. Use the balanced preset. The source and recipe together must fit in 16 MiB. The result has a separate 16 MiB limit.

The [standard offer](../../packages/runtime-contracts/src/video/render-jobs/local-server.ts) supports WebM with VP9 and Opus at 10 or 30 fps. Normal WebM export does not start FFmpeg. Older clients can still use WebM. An older host can refuse the MP4 check without disabling WebM. Never change an explicit MP4 request to WebM or browser export.

### Managed MP4 size target

The managed editor and a paired Gallery use the [same size planner](../../apps/extension/src/composition/video-review/size-export.ts) and private WebCodecs renderer. The [command](video-editor-layering.md#export-commands) with only `version` checks the default profiles. Desktop keeps its existing profile.

The editor checks the saved project, source and audio budget locally. A disposable context encodes a synthetic frame at the planned bitrate. The probe has a 12-second limit. Each managed export repeats the check with a new ticket. The renderer uses the same composition and bitrate calculation as the editor. It copies every source AAC packet into the final MP4. The host checks the frame times and compares the audio with the source before publication.

For a static track window, the renderer builds one sequence from the saved rectangle and the verified video. The shared decoder reads the file from memory. It uses no source URL. Other preview and export sessions keep their usual source readers.

### Paired size target

In Gallery, **Check MP4 size target** sends the numeric plan and bitrate through the approved connection. The [server](../../apps/editor/render-state.mjs) returns a separate `size-v1` offer after the encoder check. The offer expires with the connection or after 60 seconds, whichever comes first. The worker binds the selection to the document and project revision. A different target requires another check, even for the same bitrate.

**Export MP4 on server** authorizes one transfer. The host checks the plan and bitrate at preparation. The renderer checks the budget again with the complete original. A retry of a partial transfer requires the original plan and the same job. A lost start reply requires a status check before another transfer. A completed file needs no new encoder check.

### System MP4 check

Only the host can call `probeSystemMp4`. The [Linux check](../../apps/editor/render-ffmpeg.mjs) uses `/usr/bin/ffmpeg` and `/usr/bin/ffprobe` with matching builds and configurations. It uses synthetic media, compares AAC packets and timestamps, and checks both decoded tracks. Each engine permits one check at a time. The system check has a 15-second limit. Shutdown cancels the check and waits for cleanup.

MP4 requires the original full mono AAC-LC track at 48 kHz. Keep the 10 fps source rate.

- In the managed editor, `export.capabilities` checks the saved version and source. Its ticket cannot start an export or write a file. [`export.start`](video-editor-layering.md#export-commands) needs a new ticket for the current document, version and profile.
- In Gallery, **Check MP4 support** requests `mp4-v1` on the approved connection. The check sends no project data. **Export MP4 on server** requires another user action.
- The [server](../../apps/editor/render-state.mjs) retains the encoder approval in memory for up to 60 seconds for one connection and one job. A restart, new pairing or profile change invalidates it. Recheck access before starting or resuming an upload. The host checks each grant and block.

Before encoding, the host checks the system programs again. The isolated renderer sends 120 opaque RGBA frames. The host returns a video-only MP4 with AVC packets. The renderer copies the original AAC packets into the final file and checks the result. The host compares the output with the encoded video.

### Delivery and recovery

After the server accepts Start, the user can close the browser. Preserve the approved profile even if the dialog settings change. After a lost reply, check the original job before repeating any upload. Cancellation and retrieval of a completed file require the same owner and job ID. Neither action needs a live encoder.

After restart, [Gallery](../../apps/extension/src/workflows/video-review/server-delivery.ts) checks all video frames, audio packets and timestamps against the saved request. For MP4, compare the AAC packets with the original track. A failed result check blocks publication and acknowledgement. The worker acknowledges delivery only after the Library commits the file and checks the record. A retry must never create a second recording.

## Runtime changes

For a runtime change, update the registry, entry points and applicable [manifest](../../apps/extension/manifest.json) or build inputs. Check [runtime topology](../../tooling/qa/guards/architecture/runtime-topology/check.mjs) and the affected callers. For a new privileged route, declare its owner and policy state with its parser. Cover authorization, replay, failure, cancellation and restart where they apply.
