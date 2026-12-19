# Video editor layering

Video-editor imports follow this order:

```text
project + contracts
        ↑
interaction + state + runtime
        ↑
preview + timeline + library + export + chrome
        ↑
workspace
        ↑
shell
```

An owner may import a peer in its row only while the owner graph remains acyclic. An owner may import a lower row. A lower row must not import a higher row.

`project` owns serializable project policy. `state` owns serializable editor state. `runtime` adapts those contracts to sessions and effects. `workspace` composes product surfaces. `shell` composes the page.

Keep `contracts` independent of React, Zustand, browser APIs, and product surfaces. Put reusable editor chrome in `chrome`. Put neutral formatting in `contracts`. The existing `application`, `persistence`, `recording`, and `diagnostics` seams have no invented row order, but they remain subject to the [general dependency rule](code-organization.md#dependency-direction). Do not add a reverse edge against an established owner dependency or a cycle through those seams.

Keep project history in memory with a maximum of 100 actions. Reset it after accepted project replacement. Commit one activated timeline pointer gesture as one history transaction. Keep `runtime/controller/store.ts` as the only adapter from full Zustand state to the controller port.

## Recording telemetry

Controlled-tab and native capture produce `RecordingTelemetryEntry` values and commit them through `saveRecordingTelemetrySafely`. The `recording_telemetry` store owns compact telemetry and source descriptors. The [cursor trajectory and event stores](persistence-contracts.md#cursor-trajectory-blocks) own the archived source facts. Parse entries before writes, after reads, and during backup restore.

Load telemetry for the distinct recording origins in project materials and `project.baseRecordingId`. Keep the loaded collection disposable. Do not expand all archived facts into the authored project. Reject mismatched, foreign, or late results when the project or its source set changes. One unavailable source must not discard other available sources.

Refresh on matching media-hub sidecar updates, not on timeline playback or timing edits. Normalize project coordinates in `video-editor/project/operations/telemetry.ts`. Project history projection enumerates concrete source clip instances and namespaces marker identity by source and instance.

Permit auto-processing only if the project still contains source-timed clips for the recording. Also require telemetry with an action, cursor sample, or an observed idle or typing range. Use the same predicate for UI availability and mutation admission.

Treat missing, malformed, metadata-only, and stale telemetry as unavailable. Do not synthesize fallback telemetry. Delete telemetry through the recording and media-hub lifecycle owners. Export telemetry through those same owners.

## Export lifecycle

The background runtime commits matching offscreen progress and terminal events to the project-export ledger before it forwards them to the editor owner. Serialize these transitions with export start/cancel admission. Ignore superseded jobs and late progress after terminal state.

The offscreen document supplies rendering events through runtime messages. It cannot write Chrome session storage. A completed editor notification must therefore never be the only evidence of completion while the admission ledger remains running.

## Quick-review source crop

The advanced canvas owner stores an optional normalized source rectangle. The scene owner derives its aspect from the selected canvas and preserves its center within source bounds. Resolution changes with the same aspect retain the rectangle. The derived rectangle contains at least one source pixel where the aspect permits this.

`videoRect` and `videoTransform` retain original source coordinates. They can extend beyond the visible cropped window. `visibleVideoRect` describes the cropped video before camera motion. `windowRect` includes that rectangle and the window header. The original decorated window remains the coordinate basis for authored focus objects and manual camera targets.

The existing scene renderer clips source pixels before camera, perspective, blur, and magnification passes. Content objects use the source projection and crop boundary. Viewport objects and separate webcam frames retain their existing geometry. Camera planning clips disposable observations at crop entry and exit. It preserves separate visible visits and never changes stored events or paths.

The crop editor keeps a local draft and commits once on Apply. Cancel and Escape discard that draft. The editor uses the existing frame decoder at the time selected when the editor opens. Crop changes use the existing workspace queue and history.

## Gallery and Native ownership

These editors share domain rules and rendering owners. They retain separate temporal adapters and mutation authorities.

Paths in the following table are relative to `apps/extension/src/`.

| Behavior | Shared owner | Gallery adapter | Native adapter |
| --- | --- | --- | --- |
| Text documents and accepted snapshots | `features/video/review/text-document.ts`, `text-validation.ts`, `speech-validation.ts` | `composition/video-review/use-review-text.ts` and the review history writer | `features/video/project/text/` and `video-editor/runtime/session/text-voice.ts` |
| Recognition, rewrite, and voice requests | `workflows/audio-jobs/`, `workflows/video-review/speech-audio.ts`, `recognition-text.ts`, `text-rewrite-client.ts` | `workflows/video-review/recognition.ts`, `text-rewrite.ts`, `text-voice.ts`, `speech-publication.ts` | `workflows/video/project-recognition.ts`, `project-text-rewrite.ts`, `project-text-voice.ts`, `project-voice-take.ts` |
| Scene, motion, and spatial rendering | `features/video/composition/` and `features/video/project/scene/` | `features/video/review/advanced/` and review timeline projection | Project scene fields and the composition timeline |
| Lottie annotation sources, resources, and execution | `features/video/project/effect-bundle/`, `effect-instance/`, `features/video/composition/effect-runtime/` | `features/video/review/annotation-effects/` | Project EFFECT clips and standalone scene instances |
| GL transitions and composition joins | `features/video/project/transition/` and `features/video/composition/canvas/gl-transition.ts` | Review join settings and source timeline projection | Project transition junctions and GL track plans |
| Portable resource restoration | `workflows/media-hub-backup/v6/` and `composition/persistence/` | Review workspace roots | Video project roots and project resources |
| Tags and saved views | `features/media-hub/`, `workflows/media-hub/`, `composition/persistence/media-library/` | Gallery library selection | Native material selection |

Text edits change the current document. An accepted take retains its captured text, timing, and resource identity. Material names do not identify resources.

The Gallery timeline maps source intervals through cuts and speed changes. Native project operations retain separate clips, tracks, logical lanes, source instances, and overlap policies. `features/video/project/source-voiceover-playback.ts` supplies the Native source-take playback plan. Preview and offline audio consume that same plan.

Effect catalog entries supply verified documents and resources when the user applies an effect. The accepted project retains snapshots and resource references. Catalog replacement must not rewrite accepted project instances. Theme and style classify effects. Media tags remain library metadata. Grouping and linking remain montage relationships.

### Live preview

Gallery and Native use the same preparation, execution and publication contracts. They retain different scene projections and transport adapters. The shared scheduler does not interpret authored effects.

| Responsibility | Owner |
| --- | --- |
| Source sample identity, decode reuse and leases | `workflows/video/preview-source.ts` |
| Future resource admission by first use | `workflows/video/preview-frame-preparation.ts` |
| Bounded execution and GPU submission leases | `workflows/video/preview-frame-execution.ts` |
| Ready output selection, clock and publication | `workflows/video/preview-presentation.ts` |
| Gallery scene and dependency projection | `workflows/video-review/preview-frame-inputs.ts`, `prepared-gpu-scene.ts`, `gpu-preview.ts` |
| Gallery playback and hover adapters | `composition/video-review/preview-presentation-session.ts`, `use-live-seek.ts` |
| Native scene and output tree | `workflows/video/native-composition/frame-plan.ts`, `materializer-join-plan.ts`, `materializer.ts` |
| Native mounted transport and composition session | `video-editor/preview/stage/scene/render-scheduler.ts`, `joins.ts` |
| Native visual archive facts | `workflows/video/native-composition/materializer-history.ts` |

The composer specifies frame inputs at exact output times. It announces resource identity, lifetime, first use and preparation readiness through the common admission contract. Keep effect semantics, source mapping, layer order and shader choice in the composer. Do not add scheduler rules for individual effects, presets or projects.

Separate preparation, source acquisition, drawing and ready output publication. A blocked future dependency must not prevent publication of a ready current frame. Admit advisory pixel producers only within the existing execution budget. Transport and isolated plan preparation do not require a pixel producer slot. Cancellation releases the resource leases when their owners finish. A stale revision cannot publish over the current scene.

An ordinary Native frame, a held frame and a join use one mounted materializer. A join describes a tree of complete scene samples with independent source positions. Retain an unchanged side only while its resource identity remains valid. Keep one session's device, effect transport and source provider across scene boundaries. Select WebCodecs or the precise HTML source adapter inside that session. Select rendering backends without adding another mounted executor.

Gallery enables prepared scenes and ready images by default. Its hover adapter uses the shared presentation contract without driving the playback clock. Coalesce obsolete pointer demands and retain valid intermediate images during movement. Resolve the exact position on settlement. Keep the click handoff consistent with the accepted playback frame. Diagnostic overrides do not establish a second production architecture.

Source filters affect the selected source layer, not unrelated decoration, camera or text layers. The scene owns the order of source filters, camera transforms, decoration and overlays. Keep fixed materials and GPU programs for their valid resource lifetime. Change only the time-dependent inputs on ordinary output ticks.

Preview raster and export resolution are separate. Gallery can limit the working pixels of scalable live passes while it preserves the selected output raster. Detailed paused rendering and final export do not acquire a reduced-quality playback result as their source. Native uses the selected raster and the project rate or an explicit rate cap.

The mounted clock advances without a React update of the complete editor on each frame. Move the playhead independently of unrelated inspector and lane state. Publish the image, its exact time and its render geometry together. Current accepted render facts support display and hit testing. Editing and saving continue to use the authored project.

Read recording history within the disposable visual owner. Reuse valid cursor and event windows for the current source and project version. Reuse prepared camera facts until their inputs change. Do not rehydrate the complete recording for each output tick. Inspector readers for distinct tasks do not acquire stage authority.

If Native Live cannot read the recording events, retain the valid picture and available cursor. Keep that failure scoped to its event window. A manual camera fallback requires confirmed missing cursor coverage at the requested time. Report each archive failure with the accepted frame and preserve the independent audio failure. Retry clears the affected preparation owner. Strict export refuses unavailable required facts. Neither fallback mutates authored or captured data.

Native has no manual Cache playback mode. A stored Cache preference reads as Live without rewriting storage. New preferences accept Live only. Keep timeline thumbnails, effect posters, original media and export in their existing owners. Detached derived preview ranges remain subject to existing cleanup and erasure.

Use the [preview proof protocol](../tooling/preview-performance.md#acceptance-for-preview-changes) for changes to these contracts.

### Transfer and publication

`features/video/review/project-conversion.ts` plans conversion into existing Native project fields. Its presentation, annotation, motion, camera, cursor, audio, and document planners preserve their respective domain rules.

`video-editor/project/operations/workspace.ts` captures the Gallery workspace and prepares its resources. The existing project persistence transaction checks that captured source before it publishes the destination. The conversion planner does not acquire write authority.

Conversion creates a separate editable project. It does not flatten the Gallery result or make the catalog a runtime dependency. Missing resources, changed source data, and unsupported authored values produce explicit refusal before destination publication. Retry captures the source again.

Deleting a Gallery project differs from purging its recording. Retained Native resources follow the existing persistence reference and deletion policies. Passive legacy fields do not enable retired overlays or speech behavior.

### UI and future changes

Both inspectors consume `@sniptale/ui/categorized-inspector`. Native shell surfaces also consume `@sniptale/ui/inspector-shell`. `ui/compact-inspector-controls/` supplies the shared parameter controls. Editor adapters select applicable sections and keep their own selection and draft state.

Change a shared domain owner when both editors need the same rule. Keep temporal projection, placement, mutation, and save behavior in the applicable adapter. An editor-specific feature does not require a placeholder implementation in the other editor. Add a shared contract only when an actual second consumer needs it.

The mounted editor retains mutation, history, and save authority during asynchronous proposals. Background admission and offscreen rendering retain their existing message and resource boundaries. A proposal or staged preview is not accepted project data.

### Proof discovery

`tooling/qa/proof/focused-coverage/maps/local.mjs` supplies the existing focused consumer map. Transitive affected-test discovery remains applicable where that map does not cover the changed behavior.

The `native-workspace-review-transfer` entry includes workspace, transfer, and stale-save publication tests. The `source-voiceover-playback-consumers` entry includes playback planning, split behavior, and offline audio consumers. Update these existing entries when a supported consumer changes. Checkpoint must select and execute the required tests.

Browser acceptance must exercise the actual editor operation. A prepared bitmap proves projection only. Owner tests prove controlled admission and concurrency. Real resource transfer and encoding require their own connected proof. Production MV3 dispatch requires a separate runtime witness when host harness tests bypass that boundary.
