# Video editor layering

The extension uses one Review editor. The standalone page and the Gallery overlay mount the same controls.

- `video-editor/` starts the extension page and resolves its initial selection.
- `gallery/video-review/` connects the editor to the Gallery selection and restores focus on exit.
- `composition/video-review/` owns the start page, timeline, preview, inspector and editor session.
- `workflows/video-review/` coordinates media access, preview and export.
- `features/video/review/` owns serializable edit rules and timeline projection.
- `composition/persistence/review-workspaces/` owns saved versions and concurrent writes.

The npm server can run without a visible window. The editor-only option omits the Gallery UI.

## Recording telemetry

Controlled-tab and native capture produce `RecordingTelemetryEntry` values and commit them through `saveRecordingTelemetrySafely`. The `recording_telemetry` store owns compact telemetry and source descriptors. The [cursor trajectory and event stores](persistence-contracts.md#cursor-trajectory-blocks) own the archived source facts. Parse entries before writes, after reads, and during backup restore.

Treat missing, malformed, metadata-only, and stale telemetry as unavailable. Do not synthesize fallback telemetry. Delete telemetry through the recording and media-hub lifecycle owners. Export telemetry through those same owners.

## Export lifecycle

Review exports the selected workspace. The background rejects requests to start the retired Montage exporter. At startup, the background checks for an interrupted export and releases its temporary input after terminal confirmation. Saved results remain available for download.

## Quick-review source crop

The advanced canvas owner stores an optional normalized source rectangle. The scene owner derives its aspect from the selected canvas and preserves its center within source bounds. Resolution changes with the same aspect retain the rectangle. The derived rectangle contains at least one source pixel where the aspect permits this.

`videoRect` and `videoTransform` retain original source coordinates. They can extend beyond the visible cropped window. `visibleVideoRect` describes the cropped video before camera motion. `windowRect` includes that rectangle and the window header. The original decorated window remains the coordinate basis for authored focus objects and manual camera targets.

The existing scene renderer clips source pixels before camera, perspective, blur, and magnification passes. Content objects use the source projection and crop boundary. Viewport objects and separate webcam frames retain their existing geometry. Camera planning clips disposable observations at crop entry and exit. It preserves separate visible visits and never changes stored events or paths.

The crop editor keeps a local draft and commits once on Apply. Cancel and Escape discard that draft. The editor uses the existing frame decoder at the time selected when the editor opens. Crop changes use the existing workspace queue and history.

## Review ownership

Paths in the following table are relative to `apps/extension/src/`.

| Behavior | Shared owner | Gallery adapter |
| --- | --- | --- |
| Text documents and accepted snapshots | `features/video/review/text-document.ts`, `text-validation.ts`, `speech-validation.ts` | `composition/video-review/use-review-text.ts` and the review history writer |
| Recognition, rewrite, and voice requests | `workflows/audio-jobs/`, `workflows/video-review/speech-audio.ts`, `recognition-text.ts`, `text-rewrite-client.ts` | `workflows/video-review/recognition.ts`, `text-rewrite.ts`, `text-voice.ts`, `speech-publication.ts` |
| Scene, motion, and spatial rendering | `features/video/composition/` and `features/video/project/scene/` | `features/video/review/advanced/` and review timeline projection |
| Lottie annotation sources, resources, and execution | `features/video/project/effect-bundle/`, `effect-instance/`, `features/video/composition/effect-runtime/` | `features/video/review/annotation-effects/` |
| GL transitions and composition joins | `features/video/project/transition/` and `features/video/composition/canvas/gl-transition.ts` | Review join settings and source timeline projection |
| Portable resource restoration | `workflows/media-hub-backup/v6/` and `composition/persistence/` | Review workspace roots |
| Tags and saved views | `features/media-hub/`, `workflows/media-hub/`, `composition/persistence/media-library/` | Gallery library selection |

Text edits change the current document. An accepted take retains its captured text, timing, and resource identity. Material names do not identify resources.

The timeline maps source intervals through cuts and speed changes. Each group keeps all original recordings. The selected screen supplies the main video.

Effect catalog entries supply verified documents and resources when the user applies an effect. The accepted project retains snapshots and resource references. Catalog replacement must not rewrite accepted project instances. Theme and style classify effects. Media tags remain library metadata.

### Live preview

The scheduler uses the same preparation and publication contracts for both entry points.

| Responsibility | Owner |
| --- | --- |
| Source sample identity, decode reuse and leases | `workflows/video/preview-source.ts` |
| Future resource admission by first use | `workflows/video/preview-frame-preparation.ts` |
| Bounded execution and GPU submission leases | `workflows/video/preview-frame-execution.ts` |
| Ready output selection, clock and publication | `workflows/video/preview-presentation.ts` |
| Gallery scene and dependency projection | `workflows/video-review/preview-frame-inputs.ts`, `prepared-gpu-scene.ts`, `gpu-preview.ts` |
| Gallery playback and hover adapters | `composition/video-review/preview-presentation-session.ts`, `use-live-seek.ts` |

The composer specifies frame inputs at exact output times. It announces resource identity, lifetime, first use and preparation readiness through the common admission contract. Keep effect semantics, source mapping, layer order and shader choice in the composer. Do not add scheduler rules for individual effects, presets or projects.

Separate preparation, source acquisition, drawing and ready output publication. A blocked future dependency must not prevent publication of a ready current frame. Admit advisory pixel producers only within the existing execution budget. Transport and isolated plan preparation do not require a pixel producer slot. Cancellation releases the resource leases when their owners finish. A stale revision cannot publish over the current scene.

Gallery enables prepared scenes and ready images by default. Its hover adapter uses the shared presentation contract without driving the playback clock. Coalesce obsolete pointer demands and retain valid intermediate images during movement. Resolve the exact position on settlement. Keep the click handoff consistent with the accepted playback frame. Diagnostic overrides do not establish a second production architecture.

Source filters affect the selected source layer, not unrelated decoration, camera or text layers. The scene owns the order of source filters, camera transforms, decoration and overlays. Keep fixed materials and GPU programs for their valid resource lifetime. Change only the time-dependent inputs on ordinary output ticks.

Preview raster and export resolution are separate. Gallery can limit the working pixels of scalable live passes while it preserves the selected output raster. Detailed paused rendering and final export do not acquire a reduced-quality playback result as their source.

The mounted clock advances without a React update of the complete editor on each frame. Move the playhead independently of unrelated inspector and lane state. Publish the image, its exact time and its render geometry together. Current accepted render facts support display and hit testing. Editing and saving continue to use the authored project.

Read recording history within the disposable visual owner. Reuse valid cursor and event windows for the current source and project version. Reuse prepared camera facts until their inputs change. Do not rehydrate the complete recording for each output tick. Inspector readers for distinct tasks do not acquire stage authority.

Use the [preview proof protocol](../tooling/preview-performance.md#acceptance-for-preview-changes) for changes to these contracts.

### Project selection and publication

Open the saved workspace by its identity. Do not copy it when the user changes the entry point. The editor keeps its mutation, history and save authority during asynchronous proposals. If the source changes, keep the current edits until the user resolves the conflict. The library retains project resources according to its reference and deletion rules.

### Proof discovery

`tooling/qa/proof/focused-coverage/maps/local.mjs` supplies the existing focused consumer map. Transitive affected-test discovery remains applicable where that map does not cover the changed behavior.

Browser acceptance must exercise the actual editor operation. A prepared bitmap proves projection only. Owner tests prove controlled admission and concurrency. Real resource transfer and encoding require their own connected proof. Production MV3 dispatch requires a separate runtime witness when host harness tests bypass that boundary.
