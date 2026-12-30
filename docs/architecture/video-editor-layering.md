# Video editor layering

The [extension page](../../apps/extension/src/video-editor/review-page.tsx), [Gallery](../../apps/extension/src/gallery/shell/standalone.tsx) and [connected editor](../../apps/extension/src/gallery/shell/connected-review.tsx) mount the same `VideoReview` controls. The host selects the workspace and restores focus on exit. The npm server can run without a visible window. The editor-only option omits the Gallery UI.

## Agent access

A user must be able to request the same edit through the UI, CLI and MCP. Map gestures to coordinates, times or ranges. Each client owns its preview position. Preserve file grants, task permissions and provider consent.

1. Identify the UI action, session method, accepted result and recovery path.
2. Check local and connected editors. Include optional fields, defaults and applicable modes.
3. Check the [public schema](../../packages/runtime-contracts/src/video/editing.ts). Both clients derive their action list from it. Check how a user finds the command.
4. Read the target through `project.inspect` or `tracks.read`. Use public identifiers. Keep private storage identifiers out of results.
5. Apply the edit with the current version. Use `montage.edit` for individual tracks and clips. Check nested values and project references before acceptance.
6. Read the result again. Save and reopen it in the other client. Test undo and redo for history changes.
7. For visible or audible changes, inspect the affected times. Include the exported file when applicable.
8. Exercise each applicable refusal. Keep valid edits and source files. Record required user actions, missing coverage and the responsible owner.
9. Update CLI help, the MCP guide, examples and the [editor skill](../../apps/editor/skills/sniptale-editor/SKILL.md).
10. Check the installed package and skill. Use a fresh project and an agent without prior instructions for a new workflow.

For a source frame, check all uses of the same file against the protection rules. Include offsets, held frames, other tracks and crops. Refuse uncertain access. For imports, check access after preparation and before publication. Report the result of an accepted write.

### Export commands

The CLI and MCP share `export.start`, `export.status` and `export.cancel`. Keep the saved version and job ID. A timeout ends only the wait. Preserve the first failure. Never discard sound or effects to satisfy a container request.

Use the video and material workflows for rendering. Use the existing subtitle, structure and report writers for text. The accepted profile determines the file extension. Only the local CLI accepts a copy path. Test refusal, retry, cancellation and competing writes. Gallery returns the published media ID.

For a managed MP4 size target, include `container: "mp4"` and `render` in `export.capabilities`. Set `provider` to `server`, `codec` to `avc`, `preset` to `size` and `targetBytes` to a positive integer. Require an available server profile with AVC and AAC in MP4. Use the same fields and saved version for `export.start`. Request a full video download. The check grants no write access.

Use one complete 1920×1080 AVC SDR MP4 at 30 frames per second for up to 30 seconds. Keep the original mono AAC-LC track at 48 kHz. Use a solid opaque background. A full track covers the background. The sequence uses the track position for the visible frame. Canvas padding, corners and shadow do not change this position.

Allow one static `window` on a track with the original timing and audio. Keep the rectangle on the canvas. Require at least one pixel on each axis. Reject crops, position keys, clip framing, track effects and other edits. Check the saved position and the exported frame. Use the default position only for the audio copy check after verification.

Keep the recipe within 4096 bytes. Input and recipe together must fit in 16 MiB. The result has a separate 16 MiB limit. The target includes audio and container overhead. Reject an insufficient budget before upload. The actual size can differ from the target.

For server export from Gallery, first connect in Settings or in the export dialog. Choose a local port or a trusted HTTPS address. Check the address, comparison code and server connection before you approve a transfer. The [paired server](runtime-contexts.md#local-server-for-extension-video-export) receives the full original and the supported recipe only after explicit submission. The operator can read them. A different address requires a new pairing. The managed CLI and MCP never accept pairing credentials or a server address in project operations.

In a paired Gallery, select **Target size** and **Check MP4 size target**. The [shared planner](../../apps/extension/src/composition/video-review/size-export.ts) uses the same source, timing and audio requirements as the managed editor. The check sends only numeric settings. After approval, **Export MP4 on server** sends the complete original and the layout recipe. The CLI and MCP cannot authorize this transfer. Gallery checks the returned file and stores the result once in the library.

For balanced [local rendering](../../packages/runtime-contracts/src/video/render-jobs/index.ts), use one complete 12-second AVC/AAC recording at 160×90 and 10 frames per second. Use a solid background as the only effect. Keep the balanced preset and source resolution. Limit the recipe to 4096 bytes. The source and recipe together must fit in 16 MiB.

| Client | Admission and result |
| --- | --- |
| Managed CLI or MCP | Call `export.capabilities` for the saved version. Require `mp4`, `avc` and `aac` in one server profile. Set `container` to `mp4`, `render.provider` to `server` and `render.codec` to `avc`. Keep the source rate. |
| Paired Gallery | The user selects **Check MP4 support**. This sends no project data. After success, **Export MP4 on server** authorizes a separate transfer. Neither the CLI nor MCP can approve it for Gallery. |

For balanced MP4, the server encodes AVC at 10 frames per second and copies the original AAC audio. Keep a pending job on its approved profile when dialog settings change. Before publication, compare video timestamps and AAC packets with the approved job. Follow the [paired transfer rules](../security/data-handling.md#paired-mp4-export).

A failed encoder check or incompatible peer prevents MP4. Never substitute WebM for an explicit MP4 request. The [ordinary WebM offer](../../packages/runtime-contracts/src/video/render-jobs/local-server.ts) remains available to compatible older peers. It uses VP9 and Opus at 10 or 30 frames per second without FFmpeg.

## Recording telemetry

Controlled-tab and native capture commit `RecordingTelemetryEntry` values through [saveRecordingTelemetrySafely](../../apps/extension/src/workflows/media-hub/store.ts). Keep compact telemetry and source descriptors in `recording_telemetry`. Keep archived facts in [trajectory and event stores](storage-state-authority.md#cursor-trajectory-blocks).

Parse entries before writes, after reads and during restore. Treat missing, malformed, metadata-only or stale entries as unavailable. Never synthesize replacements. Use the recording and media lifecycle owners for removal and export.

## Export lifecycle

Review exports the selected workspace. The background rejects new requests for the retired Montage exporter. At startup it checks for interrupted jobs. Release temporary input only after a terminal result. Keep saved results available for download.

## Quick-review source crop

The advanced canvas stores a normalized source rectangle. The scene keeps its center within source bounds and derives the aspect from the canvas. Preserve the rectangle across resolution changes with the same aspect. Include at least one source pixel where possible.

- `videoRect` and `videoTransform` retain original source coordinates outside the crop.
- `visibleVideoRect` describes the cropped video before camera motion. `windowRect` includes the header.
- Authored focus objects and manual camera targets use the original decorated window.

Clip source pixels before camera, perspective, blur and magnification. Clip content objects to the projected crop. Preserve viewport and separate webcam geometry. Clip temporary camera observations at crop boundaries. Keep separate visits and original events and paths.

Use the frame decoder at the opening time. Keep a local draft. Apply commits once through the workspace queue and history. Cancel and Escape discard the draft.

## Review ownership

Paths are relative to `apps/extension/src/`.

| Owner | Responsibility |
| --- | --- |
| `composition/video-review/` | Start page, timeline, preview, inspector and session |
| `features/video/review/` | Serializable edits, text, validation, accepted snapshots and timeline projection through cuts and speed changes |
| `workflows/video-review/` and `workflows/audio-jobs/` | Media access, recognition, rewrite, speech publication, preview and export |
| `features/video/composition/` and `features/video/project/` | Scenes, motion, effects, GL transitions and joins. See [effect bundles](video-effect-bundles.md). |
| `composition/persistence/review-workspaces/` and `workflows/media-hub-backup/v6/` | Saved versions, concurrent writes and portable resources |
| `features/media-hub/`, `workflows/media-hub/` and `composition/persistence/media-library/` | Tags, saved views and resource references |

Editing text cannot change a previously accepted take's text, timing or resource identity. Material names cannot identify resources. Keep all original recordings in each group. The selected screen supplies the main video. Changing the catalog cannot replace accepted effect snapshots or resource references.

### Live preview

Both entry points use the same contracts.

| Owner | Decision |
| --- | --- |
| `workflows/video/preview-source.ts` | Sample identity, decode reuse and leases |
| `workflows/video/preview-frame-preparation.ts` | Admission by first use |
| `workflows/video/preview-frame-execution.ts` | Execution budget and GPU leases |
| `workflows/video/preview-presentation.ts` | Ready output, clock and publication |
| `workflows/video-review/` | Scene and dependencies in `preview-frame-inputs.ts`, `prepared-gpu-scene.ts` and `gpu-preview.ts` |
| `composition/video-review/` | Playback in `preview-presentation-session.ts` and hover in `use-live-seek.ts` |

The composer specifies inputs at each output time. It declares resource identity, lifetime, first use and readiness. It owns source mapping, effects, shaders and layer order. Apply source filters only to the selected source. Keep effect and preset decisions out of the scheduler. Diagnostic overrides cannot define a second production path.

Separate preparation, acquisition, drawing and publication. A future dependency cannot block a ready current frame. Admit optional pixel producers within the execution budget. Transport and isolated plan preparation use no producer slot. After cancellation, release leases when owners finish. Reject stale publication.

Gallery uses prepared scenes and ready images by default. Hover uses the same presentation contract without advancing playback. Combine obsolete pointer requests. Retain valid intermediate images during movement. Resolve the exact position at rest. Hand off clicks to the accepted playback frame.

Reuse stable materials and GPU programs. Read recording history in the temporary visual owner. Reuse valid cursor and event windows for the source and project version. Keep prepared camera facts until their inputs change. Do not reload complete recordings on each tick.

Limit working pixels only for scalable live passes. Preserve the selected output raster. Never use reduced playback output for detailed paused rendering or export.

Advance the clock and playhead independently of unrelated React controls. Publish the picture, exact time and geometry together for display and hit testing. Use the authored project for editing and saving. Inspector readers cannot control the stage. Use [preview proof](../tooling/preview-performance.md#acceptance-for-preview-changes) for changes to these rules.

### Project selection and publication

Open the same saved workspace by identity from each entry point. The editor retains mutation, history and save authority during asynchronous proposals. Preserve current edits until the user resolves source conflicts. Apply [library retention rules](storage-state-authority.md#deletion) to project resources.

### Proof discovery

Use the [consumer map](../../tooling/qa/proof/focused-coverage/maps/local.mjs) and transitive discovery for uncovered consumers. Exercise the actual editor operation. A prepared bitmap establishes projection only. Use controlled owner tests for admission and concurrency. Check transfer and encoding with connected clients. Exercise production MV3 dispatch separately when a test host bypasses it.
