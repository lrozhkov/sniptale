export const EDITOR_OWNER_MAPPINGS = [
  {
    owner: 'gallery-live-region-follow',
    productionFile: 'apps/extension/src/composition/video-review/live-region-follow.tsx',
    reason: 'The shape inspector starts tracking and checks the active graphics lane.',
    testFiles: [
      'apps/extension/src/composition/video-review/annotation-shape-inspector.test.tsx',
      'apps/extension/src/workflows/video-review/track-region.test.ts',
    ],
  },
  {
    owner: 'review-source-access',
    productionFile: 'apps/extension/src/workflows/video-review/source-access.ts',
    reason: 'Tracking and raw frame reads enforce source masks and protected intervals.',
    testFiles: [
      'apps/extension/src/gallery/video-review/agent-output.test.ts',
      'apps/extension/src/workflows/video-review/track-region.test.ts',
    ],
  },
  {
    owner: 'gallery-agent-session',
    productionFile: 'apps/extension/src/gallery/video-review/agent-session.ts',
    reason:
      'Mounted sessions dispatch media, scene, preview and export commands with version checks.',
    testFiles: [
      'apps/extension/src/gallery/video-review/agent-session.test.ts',
      'apps/extension/src/gallery/video-review/agent-media.test.ts',
      'apps/extension/src/gallery/video-review/agent-scene.test.ts',
      'apps/extension/src/gallery/video-review/agent-preview.test.ts',
      'apps/extension/src/gallery/video-review/agent-output.test.ts',
    ],
  },
  {
    owner: 'gallery-agent-tracks',
    productionFile: 'apps/extension/src/gallery/video-review/agent-tracks.ts',
    reason: 'Agent sessions read effect catalogs and validate selections before insertion.',
    testFiles: [
      'apps/extension/src/gallery/video-review/agent-session.test.ts',
      'apps/extension/src/gallery/video-review/agent-tracks.test.ts',
    ],
  },
  {
    owner: 'gallery-project-events',
    productionFile: 'apps/extension/src/gallery/video-review/project-events.ts',
    reason: 'Session tests replay history and verify notification and cursor changes.',
    testFiles: ['apps/extension/src/gallery/video-review/agent-session.test.ts'],
  },
  {
    owner: 'gallery-export-contract',
    productionFile: 'apps/extension/src/composition/video-review/export-contract.ts',
    reason: 'Server export tests exercise settings, destination and selection validation.',
    testFiles: [
      'apps/extension/src/gallery/video-review/project-export.test.ts',
      'apps/extension/src/composition/video-review/use-connected-export.test.tsx',
    ],
  },
  {
    owner: 'gallery-review-write',
    productionFile: 'apps/extension/src/composition/video-review/review-write.ts',
    reason: 'Review commands and the mounted inbox cover task changes and stale revisions.',
    testFiles: [
      'apps/extension/src/gallery/video-review/project-review.test.ts',
      'apps/extension/src/composition/video-review/review-inbox.test.tsx',
    ],
  },

  {
    owner: 'editor-frame-annotation-export',
    productionFile:
      'apps/extension/src/editor/controller/public-api/document/frame-annotation-export.ts',
    reason:
      'Frame export proof covers render order, proxy restoration, format conversion, cancellation and stale results.',
    testFiles: ['apps/extension/src/editor/frame-annotation/export.test.ts'],
  },
  {
    owner: 'editor-frame-annotation-projection',
    productionFile: 'apps/extension/src/editor/frame-annotation/projection-read-only.tsx',
    reason:
      'Mounted crop and interactive projections prove comment visibility and badge fill and shadow settings.',
    testFiles: ['apps/extension/src/editor/frame-annotation/projection.test.tsx'],
  },
  {
    owner: 'editor-frame-annotation-projection',
    productionFile: 'apps/extension/src/editor/frame-annotation/step-badge-appearance.ts',
    reason:
      'Mounted crop and interactive projections prove comment visibility and badge fill and shadow settings.',
    testFiles: ['apps/extension/src/editor/frame-annotation/projection.test.tsx'],
  },
  {
    owner: 'gallery-camera-preview-gestures',
    productionFile: 'apps/extension/src/composition/video-review/camera-gesture.ts',
    reason:
      'Mounted inspectors exercise pointer projection, keyboard edits, cancellation and accepted camera revisions.',
    testFiles: [
      'apps/extension/src/composition/video-review/stage-focus.test.tsx',
      'apps/extension/src/composition/video-review/zoom-preview-canvas.test.tsx',
      'apps/extension/src/composition/video-review/zoom-preview.test.tsx',
      'apps/extension/src/composition/video-review/spotlight-preview.test.tsx',
      'apps/extension/src/composition/video-review/zoom-editor.revision.test.tsx',
      'apps/extension/src/composition/video-review/zoom-preview-gpu.test.ts',
    ],
  },
  {
    owner: 'gallery-transition-endpoint-owner',
    productionFile: 'apps/extension/src/composition/video-review/preview-transition-endpoints.ts',
    reason:
      'Mounted consumers prove decoded pair admission, deadlines, retained borrows, cancellation and disposal.',
    testFiles: [
      'apps/extension/src/composition/video-review/cut-transition-preview.test.tsx',
      'apps/extension/src/composition/video-review/preview-presentation-session.sources.test.ts',
    ],
  },
  {
    owner: 'gallery-presentation-admission',
    productionFile: 'apps/extension/src/composition/video-review/preview-presentation-admission.ts',
    reason:
      'Mounted presentation proves source, frame and camera reservations, failures and cleanup.',
    testFiles: [
      'apps/extension/src/composition/video-review/use-preview-presentation.test.tsx',
      'apps/extension/src/composition/video-review/use-preview-presentation-captions.test.tsx',
      'apps/extension/src/composition/video-review/preview-presentation-frame.test.ts',
    ],
  },
  {
    owner: 'gallery-presentation-description',
    productionFile: 'apps/extension/src/composition/video-review/preview-presentation-state.ts',
    reason:
      'Presentation and stage consumers prove draft identity, completed geometry, source timing and invalidation.',
    testFiles: [
      'apps/extension/src/composition/video-review/use-preview-presentation.test.tsx',
      'apps/extension/src/composition/video-review/use-preview-presentation-captions.test.tsx',
      'apps/extension/src/composition/video-review/preview-presentation-frame.test.ts',
      'apps/extension/src/composition/video-review/stage-presentation.test.tsx',
      'apps/extension/src/composition/video-review/stage.test.tsx',
    ],
  },
  {
    owner: 'gallery-mini-gpu-artwork',
    productionFile: 'apps/extension/src/composition/video-review/zoom-preview-gpu-artwork.ts',
    reason:
      'Renderer and mounted previews prove retained artwork, source replacement, effects and disposal.',
    testFiles: [
      'apps/extension/src/composition/video-review/zoom-preview-gpu.test.ts',
      'apps/extension/src/composition/video-review/zoom-preview-canvas.test.tsx',
      'apps/extension/src/composition/video-review/zoom-preview.test.tsx',
      'apps/extension/src/composition/video-review/spotlight-preview.test.tsx',
    ],
  },
  {
    owner: 'gallery-mini-presentation-queue',
    productionFile: 'apps/extension/src/composition/video-review/zoom-preview-paint-owner.ts',
    reason:
      'Queue and mounted inspectors prove coalescing, stale cancellation, revisions, retries and publication.',
    testFiles: [
      'apps/extension/src/composition/video-review/zoom-preview-gpu.test.ts',
      'apps/extension/src/composition/video-review/zoom-preview-canvas.test.tsx',
      'apps/extension/src/composition/video-review/zoom-preview.test.tsx',
      'apps/extension/src/composition/video-review/zoom-editor.revision.test.tsx',
      'apps/extension/src/composition/video-review/spotlight-preview.test.tsx',
    ],
  },
  {
    owner: 'video-review-gpu-endpoint-scene',
    productionFile: 'apps/extension/src/workflows/video-review/gpu-preview-scene.ts',
    reason:
      'Renderer consumers prove endpoint time, geometry, exposures, animated backgrounds and frame cleanup.',
    testFiles: [
      'apps/extension/src/workflows/video-review/gpu-preview.test.ts',
      'apps/extension/src/workflows/video-review/gpu-preview-layers.test.ts',
      'apps/extension/src/workflows/video-review/gpu-preview-geometry.test.ts',
      'apps/extension/src/workflows/video-review/render-preview.test.ts',
      'apps/extension/src/workflows/video-review/render-preview-performance.test.ts',
      'apps/extension/src/workflows/video-review/cut-transition-frames.test.ts',
    ],
  },
  {
    owner: 'video-preview-canvas-region-gestures',
    productionFile: 'apps/extension/src/video-editor/preview/stage/canvas/effect-handles.tsx',
    reason:
      'Lottie object anchors retain arrow decoding, pointer preview, single commit and cancellation behavior.',
    testFiles: [
      'apps/extension/src/video-editor/preview/stage/canvas/root.test.tsx',
      'apps/extension/src/video-editor/preview/stage/canvas/index.test.tsx',
    ],
  },
  {
    owner: 'local-voice-selected-source-admission',
    productionFile: 'apps/extension/src/workflows/video/local-voice-source.ts',
    allowCrossOwner: true,
    reason:
      'Review and project consumers share local file or auditioned Library source identity and inspection.',
    testFiles: [
      'apps/extension/src/workflows/video-review/text-voice-local.test.ts',
      'apps/extension/src/workflows/video/project-voice-take.local.test.ts',
      'apps/extension/src/workflows/video/project-voice-take.test.ts',
    ],
  },
  {
    owner: 'scene-spotlight-sampling',
    productionFile: 'apps/extension/src/features/video/composition/scene-spotlight.ts',
    allowCrossOwner: true,
    reason: 'Both timeline adapters share opening geometry and evaluated interpolation.',
    testFiles: [
      'apps/extension/src/features/video/composition/scene-spotlight.test.ts',
      'apps/extension/src/features/video/review/advanced/focus.test.ts',
      'apps/extension/src/features/video/review/advanced/focus-layout.test.ts',
      'apps/extension/src/features/video/review/advanced/focus-reveal.test.ts',
    ],
  },
  {
    owner: 'scene-spotlight-paint',
    productionFile: 'apps/extension/src/features/video/composition/draw/spotlight.ts',
    allowCrossOwner: true,
    reason: 'Mask projection, union coverage and allocation failure serve both editors.',
    testFiles: [
      'apps/extension/src/workflows/video-review/render-spotlight.test.ts',
      'apps/extension/src/workflows/video-review/render-scene-overlays.test.ts',
      'apps/extension/src/composition/video-review/spotlight-preview.test.tsx',
    ],
  },
  {
    owner: 'native-focus-authoring',
    productionFile: 'apps/extension/src/features/video/project/motion/focus-appearance.ts',
    allowCrossOwner: true,
    reason: 'Current commands and disposable previews share strict partial focus edits.',
    testFiles: [
      'apps/extension/src/features/video/project/motion/focus-appearance.test.ts',
      'apps/extension/src/video-editor/project/state/effects.focus.test.ts',
      'apps/extension/src/video-editor/runtime/controller/workspace-state.test.tsx',
    ],
  },
  {
    owner: 'native-spotlight-frame',
    productionFile: 'apps/extension/src/features/video/composition/timeline/frame/spotlights.ts',
    allowCrossOwner: true,
    reason: 'Native clocks, target coverage and compatible morphs enter scene and effect inputs.',
    testFiles: [
      'apps/extension/src/features/video/composition/timeline/frame/spotlights.test.ts',
      'apps/extension/src/features/video/composition/timeline/frame/layers.test.ts',
      'apps/extension/src/video-editor/project/state/effects.focus.test.ts',
    ],
  },
  {
    owner: 'native-spotlight-projection',
    productionFile: 'apps/extension/src/features/video/composition/draw/project-spotlight.ts',
    allowCrossOwner: true,
    reason: 'Native source phases and attachment geometry share mask protection rules.',
    testFiles: ['apps/extension/src/features/video/composition/draw/project-spotlight.test.ts'],
  },
  {
    owner: 'native-video-window-draw',
    productionFile: 'apps/extension/src/features/video/composition/draw/video.ts',
    allowCrossOwner: true,
    reason: 'Video isolation owns source fit, decorations, sharp feedback and failure cleanup.',
    testFiles: [
      'apps/extension/src/workflows/video-review/source-filters-render.test.ts',
      'apps/extension/src/features/video/composition/draw/video.test.ts',
      'apps/extension/src/features/video/composition/draw/visual.test.ts',
      'apps/extension/src/features/video/composition/draw/visual.media-source.test.ts',
      'apps/extension/src/features/video/composition/draw/visual.scaling.test.ts',
      'apps/extension/src/features/video/composition/draw/camera-appearance.test.ts',
      'apps/extension/src/features/video/composition/draw/window-header.test.ts',
      'apps/extension/src/features/video/composition/draw/decoded-sample.test.ts',
    ],
  },
  {
    owner: 'fitted-media-raster',
    productionFile: 'apps/extension/src/features/video/composition/draw/fitted-media.ts',
    allowCrossOwner: true,
    reason: 'Header raster density must retain authored source coordinates and clip geometry.',
    testFiles: [
      'apps/extension/src/features/video/composition/draw/fitted-media.test.ts',
      'apps/extension/src/features/video/composition/draw/window-header.test.ts',
      'apps/extension/src/features/video/composition/draw/visual.scaling.test.ts',
      'apps/extension/src/features/video/composition/draw/camera-appearance.test.ts',
    ],
  },

  {
    owner: 'scene-border-sampling',
    productionFile: 'apps/extension/src/features/video/composition/scene-border.ts',
    allowCrossOwner: true,
    reason: 'Both timeline adapters use the same geometry, reveal and retained phase sampling.',
    testFiles: [
      'apps/extension/src/features/video/composition/scene-border.test.ts',
      'apps/extension/src/features/video/review/advanced/border.test.ts',
    ],
  },
  {
    owner: 'scene-border-paint',
    productionFile: 'apps/extension/src/features/video/composition/draw/border.ts',
    allowCrossOwner: true,
    reason: 'Gallery and Native retain path, opacity, destination transforms and surface cleanup.',
    testFiles: [
      'apps/extension/src/workflows/video-review/render-border.test.ts',
      'apps/extension/src/workflows/video-review/render-export-focus.test.ts',
      'apps/extension/src/workflows/video-review/render-scene-overlays.test.ts',
      'apps/extension/src/features/video/composition/scene-border.test.ts',
    ],
  },
  {
    owner: 'native-border-frame',
    productionFile: 'apps/extension/src/features/video/composition/timeline/frame/borders.ts',
    allowCrossOwner: true,
    reason:
      'Explicit targets retain source phase through split, rate and duplicate without moving the camera.',
    testFiles: [
      'apps/extension/src/features/video/composition/motion/border-isolation.test.ts',
      'apps/extension/src/video-editor/project/state/effects.focus.test.ts',
    ],
  },
  {
    owner: 'focus-appearance-fields',
    productionPrefix: 'apps/extension/src/ui/focus-appearance/',
    allowCrossOwner: true,
    reason: 'Shared controlled fields preserve Gallery gestures and Native inspector grouping.',
    testFiles: [
      'apps/extension/src/composition/video-review/border-inspector.test.tsx',
      'apps/extension/src/composition/video-review/zoom-inspector.test.tsx',
      'apps/extension/src/video-editor/workspace/sidebar/selection/inspection/motion.test.tsx',
    ],
  },
  {
    owner: 'native-focus-inspector',
    productionFile:
      'apps/extension/src/video-editor/workspace/sidebar/selection/motion/appearance.tsx',
    allowCrossOwner: true,
    reason: 'The inspector uses current commands and the existing disposable preview owner.',
    testFiles: [
      'apps/extension/src/video-editor/workspace/sidebar/selection/inspection/motion.test.tsx',
      'apps/extension/src/video-editor/runtime/controller/workspace-state.test.tsx',
      'apps/extension/src/video-editor/project/state/effects.focus.test.ts',
    ],
  },
  {
    owner: 'native-focus-area',
    productionFile: 'apps/extension/src/video-editor/preview/stage/area-overlay/focus.tsx',
    allowCrossOwner: true,
    reason:
      'Window projection and pointer cancellation preserve accepted data until one gesture commits.',
    testFiles: [
      'apps/extension/src/video-editor/preview/stage/area-overlay/focus.test.tsx',
      'apps/extension/src/features/video/composition/draw/fitted-media.test.ts',
    ],
  },
  {
    owner: 'video-focus-appearance',
    productionFile: 'apps/extension/src/features/video/project/scene/focus-appearance.ts',
    allowCrossOwner: true,
    reason:
      'Spotlight and border admission retain Gallery scene, edit, persistence and backup contracts.',
    testFiles: [
      'apps/extension/src/composition/persistence/review-workspaces/store.test.ts',
      'apps/extension/src/composition/persistence/review-workspaces/store-advanced.test.ts',
      'apps/extension/src/features/video/review/advanced/focus.test.ts',
      'apps/extension/src/features/video/review/advanced/border.test.ts',
      'apps/extension/src/features/video/composition/scene-spotlight.test.ts',
      'apps/extension/src/features/video/review/advanced/advanced-state.test.ts',
      'apps/extension/src/features/video/review/advanced/migration.test.ts',
      'apps/extension/src/composition/persistence/review-workspaces/focus-compatibility.test.ts',
      'apps/extension/src/composition/persistence/review-workspaces/backup-restore.test.ts',
    ],
  },
  {
    owner: 'source-key-feedback',
    productionPrefix: 'apps/extension/src/features/video/project/action-feedback/',
    allowCrossOwner: true,
    reason:
      'Captured key styles retain source facts through handoff, commands, and portable backup.',
    testFiles: [
      'apps/extension/src/features/video/project/action-feedback/key-animation.test.ts',
      'apps/extension/src/features/video/project/action-feedback/key-projection.test.ts',
      'apps/extension/src/features/video/project/action-presentation.keys.test.ts',
      'apps/extension/src/features/video/review/standalone-key-interactions.test.ts',
      'apps/extension/src/features/video/composition/timeline/frame/keys.test.ts',
      'apps/extension/src/video-editor/project/state/effects.source-key.test.ts',
      'apps/extension/src/video-editor/workspace/sidebar/selection/effect-controls/key-feedback-fields.test.tsx',
      'apps/extension/src/workflows/media-hub-backup/v6/root-publication/video-project.action-feedback.test.ts',
    ],
  },
  {
    owner: 'native-source-feedback-command-adapter',
    productionFile: 'apps/extension/src/video-editor/project/state/effects.ts',
    reason: 'Legacy effects and captured click and key commands preserve their edit contracts.',
    testFiles: [
      'apps/extension/src/video-editor/project/state/effects.test.ts',
      'apps/extension/src/video-editor/project/state/effects.source-click.test.ts',
      'apps/extension/src/video-editor/project/state/effects.source-key.test.ts',
    ],
  },
  {
    owner: 'native-source-click-inspector-adapter',
    productionFile:
      'apps/extension/src/video-editor/workspace/sidebar/selection/effect-controls/action-feedback-fields.tsx',
    reason:
      'Sound, captured gestures and ordinary clicks use the same current project update port.',
    testFiles: [
      'apps/extension/src/video-editor/workspace/sidebar/selection/effect-controls/action-feedback-fields.test.tsx',
      'apps/extension/src/video-editor/workspace/sidebar/selection/effect-controls/\
action-feedback-click-fields.test.tsx',
    ],
  },
  {
    owner: 'video-project-gesture-feedback',
    productionFile: 'apps/extension/src/features/video/review/project-action-audio.ts',
    allowCrossOwner: true,
    reason:
      'Native composition and portable backup prove retained source gesture appearance and identity.',
    testFiles: [
      'apps/extension/src/features/video/review/project-action-audio.test.ts',
      'apps/extension/src/features/video/composition/timeline/frame/actions.test.ts',
      'apps/extension/src/workflows/media-hub-backup/v6/root-publication/video-project.references.test.ts',
      'apps/extension/src/workflows/media-hub-backup/v6/root-publication/video-project.action-feedback.test.ts',
    ],
  },
  {
    owner: 'gallery-authored-speech-queue',
    productionFile: 'apps/extension/src/composition/video-review/use-text-voice.ts',
    allowCrossOwner: true,
    reason: 'The active form and batch history prove generation policy, retention and publication.',
    testFiles: [
      'apps/extension/src/composition/video-review/text-voice-panel.test.tsx',
      'apps/extension/src/composition/video-review/text-voice-batch-history.integration.test.tsx',
    ],
  },
  {
    owner: 'shared-speech-queue',
    productionFile: 'apps/extension/src/workflows/audio-jobs/speech-queue.ts',
    allowCrossOwner: true,
    reason:
      'Both editors prove sequential generation, completed preview retention and cancellation.',
    testFiles: [
      'apps/extension/src/workflows/video-review/speech-queue.test.ts',
      'apps/extension/src/composition/video-review/text-voice-panel.test.tsx',
      'apps/extension/src/composition/video-review/text-voice-batch-history.integration.test.tsx',
      'apps/extension/src/workflows/video/project-text-voice.test.ts',
      'apps/extension/src/workflows/video/project-text-voice-queue.test.ts',
      'apps/extension/src/video-editor/runtime/session/text-voice.test.tsx',
    ],
  },
  {
    owner: 'gallery-speech-queue',
    productionFile: 'apps/extension/src/workflows/video-review/speech-queue.ts',
    allowCrossOwner: true,
    reason:
      'Both editors prove sequential generation, completed preview retention and cancellation.',
    testFiles: [
      'apps/extension/src/workflows/video-review/speech-queue.test.ts',
      'apps/extension/src/workflows/video/project-text-voice.test.ts',
      'apps/extension/src/workflows/video/project-text-voice-queue.test.ts',
      'apps/extension/src/video-editor/runtime/session/text-voice.test.tsx',
    ],
  },
  {
    owner: 'montage-speech-generation',
    productionFile: 'apps/extension/src/workflows/video/project-text-voice.ts',
    allowCrossOwner: true,
    reason:
      'Both editors prove sequential generation, completed preview retention and cancellation.',
    testFiles: [
      'apps/extension/src/workflows/video-review/speech-queue.test.ts',
      'apps/extension/src/workflows/video/project-text-voice.test.ts',
      'apps/extension/src/workflows/video/project-text-voice-queue.test.ts',
      'apps/extension/src/video-editor/runtime/session/text-voice.test.tsx',
    ],
  },
  {
    owner: 'montage-recording-preview-playback',
    productionFile:
      'apps/extension/src/video-editor/runtime/session/text-voice-recording-playback.ts',
    allowCrossOwner: true,
    reason:
      'Mounted capture and its audio sinks prove range, cancellation and silent playback admission.',
    testFiles: [
      'apps/extension/src/video-editor/runtime/session/text-voice-recording.test.tsx',
      'apps/extension/src/video-editor/runtime/session/text-voice.test.tsx',
      'apps/extension/src/video-editor/preview/stage/runtime/audio.test.tsx',
      'apps/extension/src/video-editor/preview/stage/runtime/audio-cleanup.test.tsx',
      'apps/extension/src/video-editor/preview/stage/runtime/effect-audio.test.ts',
    ],
  },
  {
    owner: 'montage-recording-preview-mute',
    productionFile: 'apps/extension/src/video-editor/workspace/surface/canvas.tsx',
    allowCrossOwner: true,
    reason: 'Canvas consumer and media sync prove recording mute without changing project audio.',
    testFiles: [
      'apps/extension/src/video-editor/workspace/surface/main.test.tsx',
      'apps/extension/src/video-editor/preview/stage/runtime/audio.test.tsx',
      'apps/extension/src/video-editor/preview/stage/runtime/audio-cleanup.test.tsx',
      'apps/extension/src/video-editor/preview/stage/runtime/effect-audio.test.ts',
    ],
  },
  {
    owner: 'shared-recording-level-presentation',
    productionFile: 'apps/extension/src/composition/audio-recording/dialog/level-meter.tsx',
    allowCrossOwner: true,
    reason: 'Compact inspector and existing Gallery consumers preserve complete meter status.',
    testFiles: [
      'apps/extension/src/composition/audio-recording/dialog/level-meter.test.tsx',
      'apps/extension/src/composition/video-review/text-voice-recording.test.tsx',
      'apps/extension/src/video-editor/runtime/session/text-voice-recording.test.tsx',
    ],
  },
  {
    owner: 'shared-recording-discard-placement',
    productionFile: 'apps/extension/src/composition/audio-recording/dialog/dismissal.tsx',
    allowCrossOwner: true,
    reason: 'Inline and portaled consumers preserve recording admission, focus and take recovery.',
    testFiles: [
      'apps/extension/src/composition/audio-recording/dialog/dismissal.test.tsx',
      'apps/extension/src/composition/audio-recording/dialog/index.test.tsx',
      'apps/extension/src/composition/video-review/text-voice-recording.test.tsx',
      'apps/extension/src/video-editor/recording/audio-modal/dismissal.test.tsx',
      'apps/extension/src/video-editor/runtime/session/text-voice-recording.test.tsx',
    ],
  },
  {
    owner: 'mounted-microphone-session',
    productionFile: 'apps/extension/src/video-editor/runtime/session/text-voice-recording.ts',
    allowCrossOwner: true,
    reason:
      'Recording lifecycle and its actual consumers prove admission, preservation and suspension.',
    testFiles: [
      'apps/extension/src/video-editor/runtime/session/text-voice-recording.test.tsx',
      'apps/extension/src/video-editor/runtime/session/text-voice.test.tsx',
      'apps/extension/src/workflows/video/project-voice-take.local.test.ts',
    ],
  },
  {
    owner: 'montage-microphone-view',
    productionFile:
      'apps/extension/src/video-editor/workspace/sidebar/selection/inspection/text-voice-recording.tsx',
    allowCrossOwner: true,
    reason:
      'Recording lifecycle and its actual consumers prove admission, preservation and suspension.',
    testFiles: ['apps/extension/src/video-editor/runtime/session/text-voice-recording.test.tsx'],
  },
  {
    owner: 'montage-mounted-inspector-voice',
    productionFile: 'apps/extension/src/video-editor/workspace/floating/inspector-stack.tsx',
    allowCrossOwner: true,
    reason:
      'Recording lifecycle and its actual consumers prove admission, preservation and suspension.',
    testFiles: [
      'apps/extension/src/video-editor/workspace/floating/inspector-stack.test.tsx',
      'apps/extension/src/video-editor/runtime/session/text-voice-recording.test.tsx',
      'apps/extension/src/video-editor/runtime/session/text-voice.test.tsx',
    ],
  },
  {
    owner: 'shared-recording-suspension',
    productionFile: 'apps/extension/src/composition/audio-recording/dialog/controller.ts',
    allowCrossOwner: true,
    reason:
      'Recording lifecycle and its actual consumers prove admission, preservation and suspension.',
    testFiles: [
      'apps/extension/src/composition/audio-recording/dialog/controller.test.tsx',
      'apps/extension/src/composition/audio-recording/dialog/controller.playback.test.tsx',
      'apps/extension/src/composition/audio-recording/dialog/index.test.tsx',
      'apps/extension/src/composition/video-review/text-voice-recording.test.tsx',
      'apps/extension/src/video-editor/recording/audio-modal/index.test.tsx',
      'apps/extension/src/video-editor/recording/audio-modal/dismissal.test.tsx',
      'apps/extension/src/video-editor/runtime/session/text-voice-recording.test.tsx',
    ],
  },
  {
    owner: 'shared-recording-device-controls',
    productionFile: 'apps/extension/src/composition/audio-recording/dialog/controls.tsx',
    allowCrossOwner: true,
    reason:
      'Recording lifecycle and its actual consumers prove admission, preservation and suspension.',
    testFiles: [
      'apps/extension/src/composition/audio-recording/dialog/controls.test.tsx',
      'apps/extension/src/composition/audio-recording/dialog/index.test.tsx',
      'apps/extension/src/video-editor/runtime/session/text-voice-recording.test.tsx',
    ],
  },
  {
    owner: 'workspace-recording-leave-admission',
    productionFile: 'apps/extension/src/video-editor/runtime/controller/workspace-state.ts',
    allowCrossOwner: true,
    reason:
      'Recording lifecycle and its actual consumers prove admission, preservation and suspension.',
    testFiles: [
      'apps/extension/src/video-editor/runtime/controller/workspace-state.test.tsx',
      'apps/extension/src/video-editor/runtime/controller/composition/provider.test.tsx',
      'apps/extension/src/video-editor/runtime/session/text-voice-recording.test.tsx',
    ],
  },
  {
    owner: 'mounted-recording-context',
    productionFile: 'apps/extension/src/video-editor/runtime/controller/composition/contexts.tsx',
    allowCrossOwner: true,
    reason:
      'Recording lifecycle and its actual consumers prove admission, preservation and suspension.',
    testFiles: [
      'apps/extension/src/video-editor/runtime/controller/composition/provider.test.tsx',
      'apps/extension/src/video-editor/runtime/controller/composition/hooks.test.tsx',
      'apps/extension/src/video-editor/runtime/session/text-voice-recording.test.tsx',
    ],
  },
  {
    owner: 'recording-provider-admission',
    productionFile: 'apps/extension/src/video-editor/runtime/controller/composition/provider.tsx',
    allowCrossOwner: true,
    reason:
      'Recording lifecycle and its actual consumers prove admission, preservation and suspension.',
    testFiles: [
      'apps/extension/src/video-editor/runtime/controller/composition/provider.test.tsx',
      'apps/extension/src/video-editor/runtime/session/text-voice-recording.test.tsx',
    ],
  },
  {
    owner: 'montage-local-voice-preparation',
    productionFile: 'apps/extension/src/workflows/video/project-voice-take.ts',
    allowCrossOwner: true,
    reason:
      'Local recording bases preserve common acceptance and mounted AI and Library consumers.',
    testFiles: [
      'apps/extension/src/workflows/video/project-voice-take.local.test.ts',
      'apps/extension/src/workflows/video/project-voice-take.test.ts',
      'apps/extension/src/workflows/video/project-voice-take.batch.test.ts',
      'apps/extension/src/workflows/video/project-text-voice.test.ts',
      'apps/extension/src/workflows/video/project-text-voice-queue.test.ts',
      'apps/extension/src/features/video/project/text/voice-scope.test.ts',
      'apps/extension/src/video-editor/runtime/session/text-voice.test.tsx',
    ],
  },
  {
    owner: 'montage-text-voice-panel',
    productionFile:
      'apps/extension/src/video-editor/workspace/sidebar/selection/inspection/text-voice.tsx',
    allowCrossOwner: true,
    reason: 'Mounted voice sessions exercise the actual panel and its local and AI controls.',
    testFiles: [
      'apps/extension/src/video-editor/runtime/session/text-voice.test.tsx',
      'apps/extension/src/video-editor/workspace/sidebar/selection/inspection/text.test.tsx',
    ],
  },
  {
    owner: 'media-library-search-typography',
    productionFile: 'apps/extension/src/ui/media-library-header.tsx',
    allowCrossOwner: true,
    reason: 'The shared header and its resource adapters preserve typed queries and filtering.',
    testFiles: [
      'apps/extension/src/ui/media-library-header.test.tsx',
      'apps/extension/src/composition/background-resources/library.test.tsx',
      'apps/extension/src/composition/video-review/presentation-library.test.tsx',
    ],
  },
  {
    owner: 'shared-audio-library-selection',
    productionFile: 'apps/extension/src/composition/audio-library/selection.tsx',
    allowCrossOwner: true,
    reason:
      'Shared selection and the Gallery adapter prove audition identity, cancellation and preparation.',
    testFiles: [
      'apps/extension/src/composition/audio-library/selection.test.tsx',
      'apps/extension/src/composition/video-review/text-voice-gallery.test.tsx',
    ],
  },
  {
    owner: 'montage-text-voice-session',
    productionFile: 'apps/extension/src/video-editor/runtime/session/text-voice.ts',
    allowCrossOwner: true,
    reason: 'Mounted local and AI consumers retain the common take acceptance and Save contracts.',
    testFiles: [
      'apps/extension/src/video-editor/runtime/session/text-voice.test.tsx',
      'apps/extension/src/video-editor/runtime/session/text-voice-recording.test.tsx',
      'apps/extension/src/video-editor/workspace/sidebar/selection/inspection/text.test.tsx',
      'apps/extension/src/video-editor/workspace/floating/inspector-stack.test.tsx',
      'apps/extension/src/workflows/video/project-voice-take.test.ts',
      'apps/extension/src/workflows/video/project-voice-take.batch.test.ts',
      'apps/extension/src/workflows/video/project-voice-take.local.test.ts',
      'apps/extension/src/workflows/video/project-text-voice.test.ts',
      'apps/extension/src/workflows/video/project-text-voice-queue.test.ts',
    ],
  },
  {
    owner: 'montage-voice-text-basis',
    productionFile: 'apps/extension/src/features/video/project/text/voice-scope.ts',
    allowCrossOwner: true,
    reason: 'Canonical authorization and staging consumers prove the shared voice basis contract.',
    testFiles: [
      'apps/extension/src/features/video/project/text/voice-scope.test.ts',
      'apps/extension/src/composition/persistence/projects/text-audio-scope.test.ts',
      'apps/extension/src/background/ai/audio/authorization.project-text.test.ts',
      'apps/extension/src/background/ai/audio/service.project-text.test.ts',
      'apps/extension/src/composition/persistence/assets/audio-staging.project-text.test.ts',
    ],
  },
  {
    owner: 'montage-text-phrase-inspection',
    productionFile:
      'apps/extension/src/video-editor/workspace/sidebar/selection/inspection/text-phrase.tsx',
    reason: 'Mounted text consumers prove phrase editing, navigation and rewrite command behavior.',
    testFiles: [
      'apps/extension/src/video-editor/workspace/sidebar/selection/inspection/text.test.tsx',
      'apps/extension/src/video-editor/workspace/sidebar/selection/inspection/text-rewrite.test.tsx',
    ],
  },
  {
    owner: 'review-host-actions',
    productionFile: 'apps/extension/src/composition/video-review/review-host.ts',
    reason:
      'Mounted editors and host adapters exercise settings, delivery, export and managed sessions.',
    testFiles: [
      'apps/extension/src/composition/video-review/index.test.tsx',
      'apps/extension/src/composition/video-review/review-export.test.tsx',
      'apps/extension/src/composition/video-review/review-inbox.test.tsx',
      'apps/extension/src/composition/video-review/preview-frame.test.tsx',
      'apps/extension/src/composition/video-review/start.test.tsx',
      'apps/extension/src/gallery/shell/review-host.test.ts',
      'apps/extension/src/video-editor/review-page.test.tsx',
    ],
  },
  {
    owner: 'review-start-videos',
    productionFile: 'apps/extension/src/composition/video-review/start-videos.tsx',
    reason:
      'Mounted start and catalog tests cover screen selection and project opening in both hosts.',
    testFiles: [
      'apps/extension/src/composition/video-review/start.test.tsx',
      'apps/extension/src/composition/video-review/start-catalog.test.ts',
      'apps/extension/src/gallery/shell/connected-start.test.ts',
      'apps/extension/src/video-editor/local-start.test.ts',
      'apps/extension/src/video-editor/review-page.test.tsx',
    ],
  },
  {
    owner: 'gallery-review-opening-and-feedback',
    productionFile: 'apps/extension/src/composition/video-review/index.tsx',
    reason:
      'Mounted shell and selection suites cover opening, navigation, tools and transient preview controls.',
    testFiles: [
      'apps/extension/src/composition/video-review/review.test.tsx',
      'apps/extension/src/composition/video-review/index.test.tsx',
      'apps/extension/src/composition/video-review/review-selection.integration.test.tsx',
      'apps/extension/src/composition/video-review/review-selection-tools.integration.test.tsx',
    ],
  },
  {
    owner: 'gallery-review-opening-and-feedback',
    productionFile: 'apps/extension/src/composition/video-review/feedback.tsx',
    reason: 'The modal integration suite exercises opening, retry, feedback and editor navigation.',
    testFiles: ['apps/extension/src/composition/video-review/review.test.tsx'],
  },
  {
    owner: 'gallery-review-timeline-binding',
    productionFile: 'apps/extension/src/composition/video-review/timeline-binding.tsx',
    reason:
      'Modal integration exercises source tools, focus, tracks and audio through the real timeline binding.',
    testFiles: ['apps/extension/src/composition/video-review/review.test.tsx'],
  },
  {
    owner: 'gallery-review-inspector-binding',
    productionFile: 'apps/extension/src/composition/video-review/inspector-binding.tsx',
    reason: `The modal integration suite exercises inspector composition, note/report actions,
      selection and ordered close/recovery through the real binding.`,
    testFiles: ['apps/extension/src/composition/video-review/review.test.tsx'],
  },
  {
    owner: 'gallery-review-stage-presentation',
    productionFile: 'apps/extension/src/composition/video-review/stage-presentation.tsx',
    reason:
      'Mounted stage tests cover scene feedback; direct feedback tests cover camera failure and retry.',
    testFiles: [
      'apps/extension/src/composition/video-review/stage.test.tsx',
      'apps/extension/src/composition/video-review/stage-presentation.test.tsx',
    ],
  },
  {
    owner: 'gallery-review-preview-presentation-session',
    productionFile: 'apps/extension/src/composition/video-review/preview-presentation-session.ts',
    reason: `Mounted preview hooks exercise the session acquisition, source callbacks, stale
      results, publication, cancellation, failure diagnostics and retry lifecycle.`,
    testFiles: [
      'apps/extension/src/composition/video-review/preview-presentation-session.test.ts',
      'apps/extension/src/composition/video-review/preview-presentation-session.sources.test.ts',
      'apps/extension/src/composition/video-review/use-preview-presentation-camera.test.tsx',
      'apps/extension/src/composition/video-review/use-preview-presentation-performance.test.tsx',
      'apps/extension/src/composition/video-review/use-preview-presentation.test.tsx',
      'apps/extension/src/composition/video-review/use-preview-presentation-captions.test.tsx',
    ],
  },
  {
    owner: 'video-review-export-diagnostics',
    productionFile: 'apps/extension/src/workflows/video-review/export-diagnostics.ts',
    allowCrossOwner: true,
    reason: `Actual exporters and mounted Gallery consumers prove terminal summaries, nested
      stages, cancellation, cleanup, privacy and advisory sink failures.`,
    testFiles: [
      'apps/extension/src/workflows/video-review/export-diagnostics.test.ts',
      'apps/extension/src/workflows/video-review/export-lifecycle.diagnostics.test.ts',
      'apps/extension/src/workflows/video-review/export-lifecycle.test.ts',
      'apps/extension/src/workflows/video-review/render-export.diagnostics.test.ts',
      'apps/extension/src/workflows/video-review/render-export.test.ts',
      'apps/extension/src/workflows/video-review/render-presentation-export.test.ts',
      'apps/extension/src/workflows/video-review/packet-export.test.ts',
      'apps/extension/src/workflows/video-review/decoded-video-sample.test.ts',
      'apps/extension/src/workflows/video-review/presentation-media.test.ts',
      'apps/extension/src/composition/video-review/use-export.test.tsx',
      'apps/extension/src/composition/video-review/use-preview-presentation.test.tsx',
      'apps/extension/src/composition/video-review/use-preview-presentation-captions.test.tsx',
    ],
  },
  {
    owner: 'video-review-frame-export-setup',
    productionFile: 'apps/extension/src/workflows/video-review/render-export-setup.ts',
    reason: `The frame exporter executes decoration acquisition, partial failure compensation,
      codec configuration and unchanged caller-owned cleanup.`,
    testFiles: [
      'apps/extension/src/workflows/video-review/render-export.test.ts',
      'apps/extension/src/workflows/video-review/render-export.diagnostics.test.ts',
      'apps/extension/src/workflows/video-review/render-export-captions.test.ts',
      'apps/extension/src/workflows/video-review/render-export-watermark.test.ts',
      'apps/extension/src/workflows/video-review/render-adaptive.test.ts',
      'apps/extension/src/workflows/video-review/render-probe.test.ts',
    ],
  },
  {
    owner: 'gallery-review-native-stage',
    productionFile: 'apps/extension/src/composition/video-review/stage-video.tsx',
    reason: `The stage consumer suites exercise native video, header, selection geometry and
      composition parity through the mounted stage.`,
    testFiles: [
      'apps/extension/src/composition/video-review/stage.test.tsx',
      'apps/extension/src/composition/video-review/stage-geometry.test.tsx',
    ],
  },

  {
    owner: 'gallery-review-annotation-numeric',
    productionFile: 'apps/extension/src/composition/video-review/annotation-effects-numeric.tsx',
    reason: `Actual inspector scrub proposals, local anchor bounds and cancellation are proved
      through presentation and canonical annotation history.`,
    testFiles: [
      'apps/extension/src/composition/video-review/annotation-effects-inspector.test.tsx',
      'apps/extension/src/composition/video-review/annotation-effects-editor.test.tsx',
    ],
  },
  {
    owner: 'gallery-review-timeline-hover',
    productionFile: 'apps/extension/src/composition/video-review/timeline-hover.tsx',
    reason: `Real timeline hit-target tests exercise seek/draw cursor admission, snapped guides,
      item/control guards and capture cleanup.`,
    testFiles: ['apps/extension/src/composition/video-review/timeline-hit-targets.test.tsx'],
  },
  {
    owner: 'gallery-review-capture-coverage',
    productionFile: 'apps/extension/src/composition/video-review/action-history-coverage.ts',
    reason:
      'Available-empty, unavailable, unknown and mixed mouse coverage use the real timeline and history inspector.',
    testFiles: [
      'apps/extension/src/composition/video-review/timeline-telemetry.test.tsx',
      'apps/extension/src/composition/video-review/action-history.test.tsx',
      'apps/extension/src/composition/video-review/use-review-wiring.test.tsx',
    ],
  },
  {
    owner: 'video-project-source-authoring-retention',
    productionFile: 'apps/extension/src/features/video/project/source-interactions.ts',
    allowCrossOwner: true,
    reason: `Real feature removal, editor Undo/Redo and selected portable backup/restore prove
      source-bound authoring retention.`,
    testFiles: [
      'apps/extension/src/features/video/project/library-source-removal.test.ts',
      'apps/extension/src/video-editor/project/state/actions.test.ts',
      'apps/extension/src/workflows/media-hub-backup/v6/root-publication/video-project.references.test.ts',
    ],
  },
  {
    owner: 'gallery-review-history-filters',
    productionFile: 'apps/extension/src/composition/video-review/action-history-filters.tsx',
    reason:
      'History filter admission, element facets, intervals and selection are exercised by the owning history panel.',
    testFiles: ['apps/extension/src/composition/video-review/action-history.test.tsx'],
  },
  {
    owner: 'gallery-review-recorded-event-labels',
    productionFile: 'apps/extension/src/composition/video-review/controls.tsx',
    reason:
      'Changed recorded-event labels and mouse-button hints are exercised by real history rows and action properties.',
    testFiles: [
      'apps/extension/src/composition/video-review/timeline-telemetry.test.tsx',
      'apps/extension/src/composition/video-review/action-history.test.tsx',
      'apps/extension/src/composition/video-review/action-properties.test.tsx',
    ],
  },
  {
    owner: 'gallery-review-cursor-inspection',
    productionFile: 'apps/extension/src/composition/video-review/cursor-path-editor.tsx',
    reason: `The adjacent overlay suite renders this actual inspector and exercises source-point
      edits, tangents and global policy.`,
    testFiles: ['apps/extension/src/composition/video-review/cursor-path-overlay.test.tsx'],
  },
  {
    owner: 'gallery-review-focus-keyframe-inspector',
    productionFile: 'apps/extension/src/composition/video-review/focus-keyframe-panel.tsx',
    reason: 'Mounted inspectors and editor commands prove pose isolation, selection and reset.',
    testFiles: [
      'apps/extension/src/composition/video-review/selected-properties.test.tsx',
      'apps/extension/src/composition/video-review/zoom-editor.test.tsx',
      'apps/extension/src/composition/video-review/zoom-inspector.test.tsx',
    ],
  },
  {
    owner: 'gallery-review-keyframe-timeline-markers',
    productionFile: 'apps/extension/src/composition/video-review/keyframe-markers.tsx',
    reason: 'Focus and Cursor tracks prove marker gestures and exact result-time selection.',
    testFiles: [
      'apps/extension/src/composition/video-review/cursor-motion-editor.test.tsx',
      'apps/extension/src/composition/video-review/review-selection.integration.test.tsx',
      'apps/extension/src/composition/video-review/use-review-selection.test.ts',
      'apps/extension/src/composition/video-review/zoom-track.test.tsx',
    ],
  },
  {
    owner: 'gallery-review-result-time-lane-adapters',
    productionFile: 'apps/extension/src/composition/video-review/timeline-lane-bindings.tsx',
    reason: `Timeline binding and audio placement suites render these adapters with real
      source/result projection and command gates.`,
    testFiles: [
      'apps/extension/src/composition/video-review/timeline-binding.test.tsx',
      'apps/extension/src/composition/video-review/audio-track-placement.test.tsx',
    ],
  },
  {
    owner: 'gallery-review-editor-state',
    productionFile: 'apps/extension/src/composition/video-review/use-editor-state.ts',
    reason:
      'Native modal and selection integrations cover editor commands, recovery, persisted replay and contextual tools.',
    testFiles: [
      'apps/extension/src/composition/video-review/review.test.tsx',
      'apps/extension/src/composition/video-review/review-selection.integration.test.tsx',
      'apps/extension/src/composition/video-review/review-selection-tools.integration.test.tsx',
      'apps/extension/src/composition/video-review/index.test.tsx',
    ],
  },
  {
    owner: 'gallery-review-track-control-requests',
    productionFile: 'apps/extension/src/composition/video-review/use-track-control-requests.ts',
    allowCrossOwner: true,
    reason:
      'Track control queue order, projection, held menus, render isolation and persistence are proved.',
    testFiles: [
      'apps/extension/src/composition/video-review/annotation-effects-editor.test.tsx',
      'apps/extension/src/gallery/video-review/connected-edits.test.ts',
      'apps/extension/src/composition/video-review/review-selection.integration.test.tsx',
      'apps/extension/src/composition/video-review/timeline-binding.test.tsx',
      'apps/extension/src/composition/video-review/track-row.test.tsx',
      'apps/extension/src/composition/video-review/use-advanced.autosave.test.tsx',
      'apps/extension/src/composition/video-review/use-advanced.test.tsx',
      'apps/extension/src/workflows/video-review/session-buffer-autosave.test.ts',
      'apps/extension/src/workflows/video-review/session.autosave.test.ts',
      'apps/extension/src/workflows/video-review/session.project-purge.test.ts',
      'apps/extension/src/workflows/video-review/session.test.ts',
    ],
  },

  {
    owner: 'content-drawing-history',
    productionFile: 'apps/extension/src/content/drawing/history.ts',
    reason:
      'Canonical history integration and gesture consumers prove drawing commit, replay and reset.',
    testFiles: [
      'apps/extension/src/content/drawing/history.integration.test.ts',
      'apps/extension/src/content/drawing/surface.gesture-parity.test.tsx',
    ],
  },
  {
    owner: 'content-drawing-preferences',
    productionFile: 'apps/extension/src/content/drawing/preferences.ts',
    reason:
      'Drawing preference hydration and persistence are covered through the drawing controller suite.',
    testFiles: ['apps/extension/src/content/drawing/controller.test.ts'],
  },
  {
    owner: 'content-drawing-renderer',
    productionFile: 'apps/extension/src/content/drawing/render.ts',
    reason:
      'Drawing path rendering is covered by frame rendering and freehand geometry parity suites.',
    testFiles: [
      'apps/extension/src/content/drawing/frame.test.ts',
      'apps/extension/src/content/drawing/freehand-parity.test.ts',
      'apps/extension/src/content/drawing/render.test.ts',
      'apps/extension/src/content/drawing/capture.test.ts',
    ],
  },
  {
    owner: 'video-annotation-builtins',
    productionPrefix: 'apps/extension/src/features/video/project/annotation-engine/builtins/',
    reason: `Built-in template factories, key mapping, and both shipped packs are covered by the
      focused built-in helper suite.`,
    testFiles: [
      'apps/extension/src/features/video/project/annotation-engine/builtins/helpers.test.ts',
    ],
  },
  {
    owner: 'editor-shell-defaults',
    productionFile: 'apps/extension/src/editor/shell/page/defaults.ts',
    reason: 'Editor default hydration is covered by the page runtime suite.',
    testFiles: ['apps/extension/src/editor/shell/page/runtime.test.ts'],
  },
  {
    owner: 'editor-state-drawing-settings',
    productionFile: 'apps/extension/src/editor/state/factories.ts',
    reason: 'Editor drawing state defaults and mutations are covered by store action suites.',
    testFiles: ['apps/extension/src/editor/state/actions.test.ts'],
  },
  {
    owner: 'editor-state-drawing-settings',
    productionFile: 'apps/extension/src/editor/state/helpers.ts',
    reason: 'Editor drawing state helpers are covered by store action suites.',
    testFiles: ['apps/extension/src/editor/state/actions.test.ts'],
  },
  {
    owner: 'editor-state-drawing-settings',
    productionFile: 'apps/extension/src/editor/state/tool-settings.ts',
    reason: 'Editor drawing tool settings are covered by store action suites.',
    testFiles: ['apps/extension/src/editor/state/actions.test.ts'],
  },
  {
    owner: 'editor-state-drawing-settings',
    productionFile: 'apps/extension/src/editor/state/useEditorStore.ts',
    reason: 'Editor drawing store composition is covered by store action and viewport suites.',
    testFiles: [
      'apps/extension/src/editor/state/actions.test.ts',
      'apps/extension/src/editor/state/viewport-preview.test.ts',
    ],
  },
  {
    owner: 'editor-controller-layer-publication',
    productionFile: 'apps/extension/src/editor/controller/core/controller-layer-actions.ts',
    reason:
      'Real layer publication and Undo proof supplements the existing controller delegation contract.',
    testFiles: [
      'apps/extension/src/editor/controller/core/controller-layer-actions.test.ts',
      'apps/extension/src/editor/controller/core/controller.instance-delegation.test.ts',
    ],
  },
  {
    owner: 'editor-controller-layer-selection',
    productionFile: 'apps/extension/src/editor/controller/public-api/layer-selection-actions.ts',
    reason: 'Block publication and existing selection callbacks share this public API boundary.',
    testFiles: [
      'apps/extension/src/editor/controller/core/controller-layer-actions.test.ts',
      'apps/extension/src/editor/controller/public-api/layer-selection-actions.test.ts',
      'apps/extension/src/editor/controller/public-api/actions.coverage.test.ts',
      'apps/extension/src/editor/controller/public-api/actions.callbacks.coverage.test.ts',
    ],
  },
  {
    owner: 'editor-controller-core-instance',
    productionFile: 'apps/extension/src/editor/controller/core/controller.ts',
    reason: 'Controller instance ownership is covered by core instance and crop delegation tests.',
    testFiles: [
      'apps/extension/src/editor/controller/core/base.instance-ownership.test.ts',
      'apps/extension/src/editor/controller/core/controller-crop-actions.test.ts',
    ],
  },
  {
    owner: 'editor-controller-core-instance',
    productionFile: 'apps/extension/src/editor/controller/core/controller-crop-actions.ts',
    reason: 'Crop action delegation must stay bound to the controller instance seam.',
    testFiles: ['apps/extension/src/editor/controller/core/controller-crop-actions.test.ts'],
  },
  {
    owner: 'editor-controller-core-instance',
    productionFile: 'apps/extension/src/editor/controller/core/controller-state.ts',
    reason: 'Controller state ownership is covered by the core instance ownership suite.',
    testFiles: ['apps/extension/src/editor/controller/core/base.instance-ownership.test.ts'],
  },
  {
    owner: 'editor-step-drawing-pointer',
    productionFile: 'apps/extension/src/editor/controller/tools/step-drawing/pointer.ts',
    reason: 'Step insertion and value advancement are covered by the step tool-mode suite.',
    testFiles: [
      'apps/extension/src/editor/controller/tools/step-drawing/pointer.test.ts',
      'apps/extension/src/editor/controller/tools/tool-mode/step-value.test.ts',
    ],
  },
  {
    owner: 'editor-crop-workflow',
    productionPrefix: 'apps/extension/src/editor/controller/crop-workflow/',
    reason: 'Crop pointer and apply behavior are covered by the workflow integration suites.',
    testFiles: [
      'apps/extension/src/editor/controller/crop-workflow/index.test.ts',
      'apps/extension/src/editor/controller/crop-workflow/pointer.test.ts',
      'apps/extension/src/editor/controller/crop-workflow/apply.test.ts',
      'apps/extension/src/editor/controller/crop-workflow/apply/orchestrate.test.ts',
    ],
  },
  {
    owner: 'editor-prepared-object-lifecycle',
    productionPrefix: 'apps/extension/src/editor/controller/document/objects/',
    reason:
      'Prepared object geometry and interaction lifecycle are covered by focused object suites.',
    testFiles: [
      'apps/extension/src/editor/controller/document/objects/geometry-refresh.drawing.test.ts',
      'apps/extension/src/editor/controller/document/objects/interaction-patches.test.ts',
      'apps/extension/src/editor/controller/document/objects/prepare.drawing.test.ts',
      'apps/extension/src/editor/controller/document/objects/rich-shape-controls.test.ts',
      'apps/extension/src/editor/controller/document/objects/textbox-lifecycle.drawing.test.ts',
      'apps/extension/src/editor/controller/document/objects/textbox-lifecycle.test.ts',
    ],
  },
  {
    owner: 'editor-runtime-events',
    productionPrefix: 'apps/extension/src/editor/controller/events/',
    reason:
      'Runtime event routing is covered by focused canvas, movement, source, window, and drawing suites.',
    testFiles: [
      'apps/extension/src/editor/controller/events/draw-session-completion.test.ts',
      'apps/extension/src/editor/controller/events/drawing.test.ts',
      'apps/extension/src/editor/controller/events/index.owners.test.ts',
      'apps/extension/src/editor/controller/events/pan.test.ts',
      'apps/extension/src/editor/controller/events/runtime.canvas.test.ts',
      'apps/extension/src/editor/controller/events/runtime.crop-guide.test.ts',
      'apps/extension/src/editor/controller/events/runtime.object-moving.test.ts',
      'apps/extension/src/editor/controller/events/runtime.lifecycle.test.ts',
      'apps/extension/src/editor/controller/events/runtime.rich-shape.test.ts',
      'apps/extension/src/editor/controller/events/runtime.source-sync.test.ts',
      'apps/extension/src/editor/controller/events/runtime.window.test.ts',
      'apps/extension/src/editor/controller/events/text-target.test.ts',
    ],
  },
  {
    owner: 'editor-document-drawing-import-boundary',
    productionFile: 'apps/extension/src/editor/document/import-boundary.ts',
    reason:
      'Drawing metadata and recursive Fabric document import limits have focused parser proof.',
    testFiles: ['apps/extension/src/editor/document/import-boundary.test.ts'],
  },
  {
    owner: 'editor-drawing-preferences-runtime',
    productionFile: 'apps/extension/src/editor/drawing/preferences.ts',
    reason:
      'Editor drawing preference reconciliation and failure paths have focused adapter proof.',
    testFiles: ['apps/extension/src/editor/drawing/preferences.test.ts'],
  },
  {
    owner: 'editor-controller-binding-fixtures',
    productionPrefix: 'apps/extension/src/editor/controller/instance/bindings/test-fixtures',
    reason:
      'Controller binding fixtures are exercised by the instance and event binding owner suites.',
    testFiles: [
      'apps/extension/src/editor/controller/core/base.instance-ownership.test.ts',
      'apps/extension/src/editor/controller/instance/bindings/event/owners.test.ts',
    ],
  },
  {
    owner: 'editor-rich-shape-formatting',
    productionFile: 'apps/extension/src/editor/controller/rich-shape-formatting/patch.ts',
    reason: 'Rich-shape patch formatting is covered through the public selection action suite.',
    testFiles: ['apps/extension/src/editor/controller/public-actions/selection/rich-shape.test.ts'],
  },
  {
    owner: 'editor-selection-sync-dispatch',
    productionFile: 'apps/extension/src/editor/controller/selection/sync/dispatch.ts',
    reason: 'Selection synchronization dispatch is covered by image, step, and branch suites.',
    testFiles: [
      'apps/extension/src/editor/controller/selection/sync.image.test.ts',
      'apps/extension/src/editor/controller/selection/sync-step-style.test.ts',
      'apps/extension/src/editor/controller/selection/sync.coverage-branches.test.ts',
    ],
  },
  {
    owner: 'editor-rich-shape-drawing-transform',
    productionPrefix: 'apps/extension/src/editor/controller/tools/rich-shape-drawing/',
    reason:
      'Rich-shape selection and resize behavior are covered by runtime and object-control suites.',
    testFiles: [
      'apps/extension/src/editor/controller/events/runtime.rich-shape.test.ts',
      'apps/extension/src/editor/controller/document/objects/rich-shape-controls.test.ts',
      'apps/extension/src/editor/controller/tools/rich-shape-drawing/owners.test.ts',
    ],
  },
  {
    owner: 'editor-draw-session-transient-state',
    productionFile: 'apps/extension/src/editor/controller/transient/index.ts',
    reason: 'Draw-session completion state is covered by the shared drawing completion suite.',
    testFiles: [
      'apps/extension/src/editor/controller/draw-workflow/completion.drawing.test.ts',
      'apps/extension/src/editor/controller/transient/index.test.ts',
    ],
  },
  {
    owner: 'editor-preset-header-shared',
    productionFile:
      'apps/extension/src/editor/inspector/sidebar-controller/preset-header/shared.ts',
    reason: 'Preset header state and save panels are covered by focused preset header suites.',
    testFiles: [
      'apps/extension/src/editor/inspector/sidebar-controller/preset-header/shared.test.tsx',
      'apps/extension/src/editor/inspector/presets/header.test.tsx',
      'apps/extension/src/editor/inspector/presets/header.save-panel.test.tsx',
    ],
  },
  {
    owner: 'editor-tool-inspector-shape-routes',
    productionPrefix: 'apps/extension/src/editor/inspector/tools/tool-inspector/routes/',
    reason:
      'Tool inspector route selection and shape catalog rendering are covered by inspector and shape-browser suites.',
    testFiles: [
      'apps/extension/src/editor/inspector/tools/tool-inspector/index.test.tsx',
      'apps/extension/src/editor/inspector/tools/tool-inspector/routes/shape-branches.test.tsx',
      'apps/extension/src/editor/inspector/tools/shape-browser/index.test.tsx',
    ],
  },
  {
    owner: 'editor-input-window-events',
    productionFile: 'apps/extension/src/editor/controller/input/window-events.ts',
    reason: 'Window input adaptation is covered by focused, public facade, and integration suites.',
    testFiles: ['apps/extension/src/editor/controller/input/window-events.test.ts'],
  },
  {
    owner: 'editor-input-double-click',
    productionFile: 'apps/extension/src/editor/controller/input/double-click.ts',
    reason: 'Text editing entry is covered by the focused double-click suite.',
    testFiles: ['apps/extension/src/editor/controller/input/double-click.test.ts'],
  },
  {
    owner: 'editor-input-keyboard-editing',
    productionFile: 'apps/extension/src/editor/controller/input/keyboard-editing.ts',
    reason: 'Editing-key precedence is covered by focused resolver and composed keyboard suites.',
    testFiles: [
      'apps/extension/src/editor/controller/input/keyboard-editing.test.ts',
      'apps/extension/src/editor/controller/input/keyboard.test.ts',
    ],
  },
  {
    owner: 'editor-input-keyboard-shortcuts',
    productionFile: 'apps/extension/src/editor/controller/input/keyboard-shortcuts.ts',
    reason: 'Modifier shortcut precedence is covered by focused and composed keyboard suites.',
    testFiles: [
      'apps/extension/src/editor/controller/input/keyboard-shortcuts.test.ts',
      'apps/extension/src/editor/controller/input/keyboard.test.ts',
    ],
  },
  {
    owner: 'editor-input-keyboard-action-runner',
    productionPrefix: 'apps/extension/src/editor/controller/input/keyboard-action-runner/',
    reason:
      'Keyboard action dispatch and editing precedence are covered by the composed keyboard suite.',
    testFiles: ['apps/extension/src/editor/controller/input/keyboard.test.ts'],
  },
  {
    owner: 'editor-selection-root-contract',
    productionFile: 'apps/extension/src/editor/controller/selection/index.ts',
    reason: 'The selection root contract is covered by the combined apply and sync owner suite.',
    testFiles: ['apps/extension/src/editor/controller/selection/apply.image.test.ts'],
  },
  {
    owner: 'editor-layer-state-actions',
    productionPrefix: 'apps/extension/src/editor/controller/layer-actions/state/',
    reason: 'Layer state mutations are covered by lock, selection, and visibility action suites.',
    testFiles: [
      'apps/extension/src/editor/controller/layer-actions/state/lock.test.ts',
      'apps/extension/src/editor/controller/layer-actions/state/resize.test.ts',
      'apps/extension/src/editor/controller/layer-actions/state/selection.test.ts',
      'apps/extension/src/editor/controller/layer-actions/state/visibility.test.ts',
    ],
  },
  {
    owner: 'editor-selection-object-actions',
    productionPrefix: 'apps/extension/src/editor/controller/public-actions/selection/objects/',
    reason:
      'Selection mutations are covered by active-selection, delete, duplicate, and nudge suites.',
    testFiles: [
      'apps/extension/src/editor/controller/public-actions/selection/objects/active-selection.test.ts',
      'apps/extension/src/editor/controller/public-actions/selection/objects/delete.test.ts',
      'apps/extension/src/editor/controller/public-actions/selection/objects/duplicate.test.ts',
      'apps/extension/src/editor/controller/public-actions/selection/objects/nudge.test.ts',
      'apps/extension/src/editor/controller/public-actions/selection/objects/settings.test.ts',
    ],
  },
  {
    owner: 'editor-selection-settings-apply',
    productionPrefix: 'apps/extension/src/editor/controller/selection/apply/',
    reason:
      'Selection setting dispatch is covered by the current image and drawing selection suite.',
    testFiles: [
      'apps/extension/src/editor/controller/selection/apply.drawing.test.ts',
      'apps/extension/src/editor/controller/selection/apply.image.test.ts',
    ],
  },
  {
    owner: 'editor-selection-public-api',
    productionFile: 'apps/extension/src/editor/controller/public-api/document/selection.ts',
    reason:
      'Selection apply and preview callback adaptation is covered by the focused public API suite.',
    testFiles: ['apps/extension/src/editor/controller/public-api/document/selection.test.ts'],
  },
  {
    owner: 'editor-technical-data-insertion',
    productionPrefix: 'apps/extension/src/editor/controller/tools/technical-data-insertion/',
    reason:
      'Technical data content, sizing, and positioning are covered by focused insertion suites.',
    testFiles: [
      'apps/extension/src/editor/controller/tools/technical-data-insertion/content.test.ts',
      'apps/extension/src/editor/controller/tools/technical-data-insertion/positioning.test.ts',
      'apps/extension/src/editor/controller/tools/technical-data-insertion/sizing.test.ts',
      'apps/extension/src/editor/controller/tools/technical-data-positioning.test.ts',
    ],
  },
  {
    owner: 'editor-tool-mode-policy',
    productionPrefix: 'apps/extension/src/editor/controller/tools/tool-mode/',
    reason: 'Tool classification and interactivity are covered by crop and step mode suites.',
    testFiles: [
      'apps/extension/src/editor/controller/tools/tool-mode/classification.test.ts',
      'apps/extension/src/editor/controller/tools/tool-mode/crop-guide.test.ts',
      'apps/extension/src/editor/controller/tools/tool-mode/step-value.test.ts',
    ],
  },
  {
    owner: 'editor-tool-settings-preview',
    productionFile: 'apps/extension/src/editor/controller/tools/settings-preview.ts',
    reason: 'Shared drawing preview rendering is covered by the focused settings preview suite.',
    testFiles: ['apps/extension/src/editor/controller/tools/settings-preview.test.ts'],
  },
  {
    owner: 'editor-scene-resize-dimensions',
    productionFile:
      'apps/extension/src/editor/controller/public-actions/scene/resize/dimensions.ts',
    reason: 'Scene dimension mutations are covered by the resize and public action suites.',
    testFiles: [
      'apps/extension/src/editor/controller/public-actions/index.test.ts',
      'apps/extension/src/editor/controller/public-actions/scene/resize.coverage.test.ts',
    ],
  },
  {
    owner: 'editor-scene-resize-geometry',
    productionFile: 'apps/extension/src/editor/controller/public-actions/scene/resize/geometry.ts',
    reason: 'Scene geometry classification is covered directly and through resize actions.',
    testFiles: [
      'apps/extension/src/editor/controller/public-actions/scene/resize.coverage.test.ts',
      'apps/extension/src/editor/controller/public-actions/scene/resize/geometry.test.ts',
    ],
  },
  {
    owner: 'editor-scene-browser-frame-layout',
    productionFile:
      'apps/extension/src/editor/controller/public-actions/scene/browser-frame/layout.ts',
    reason: 'Browser-frame layout policy is covered by pure scene and composed mutation suites.',
    testFiles: [
      'apps/extension/src/editor/controller/public-actions/scene/browser-frame/mutation.test.ts',
      'apps/extension/src/editor/controller/public-actions/scene/browser-frame/scene.test.ts',
    ],
  },
  {
    owner: 'editor-scene-browser-frame-mutation',
    productionFile:
      'apps/extension/src/editor/controller/public-actions/scene/browser-frame/mutation.ts',
    reason: 'Browser-frame mutation ordering is covered directly and through scene actions.',
    testFiles: [
      'apps/extension/src/editor/controller/public-actions/scene/browser-frame/mutation.test.ts',
      'apps/extension/src/editor/controller/public-actions/scene/index.test.ts',
      'apps/extension/src/editor/controller/public-api/scene-actions/owners.test.ts',
    ],
  },
  {
    owner: 'editor-rich-shape-mutation-contract',
    productionPrefix: 'apps/extension/src/editor/objects/rich-shape/mutation/',
    reason: 'Rich-shape mutation behavior is covered by the root, mutation, and callout suites.',
    testFiles: [
      'apps/extension/src/editor/objects/rich-shape/mutation.test.ts',
      'apps/extension/src/editor/objects/rich-shape/mutation/owners.test.ts',
    ],
  },
  {
    owner: 'editor-rich-shape-text-frame-contract',
    productionPrefix: 'apps/extension/src/editor/objects/rich-shape/text-frame/',
    reason: 'Text-frame behavior is covered at the object owner and controller projection seams.',
    testFiles: [
      'apps/extension/src/editor/controller/rich-shape-text-editor/geometry.test.ts',
      'apps/extension/src/editor/objects/rich-shape/text-frame/owners.test.ts',
    ],
  },
  {
    owner: 'editor-rectangle-shape-geometry',
    productionPrefix: 'apps/extension/src/editor/objects/shape-style-rectangle/',
    reason: 'Rectangle shape geometry is covered by owner, root contract, and scaling consumers.',
    testFiles: [
      'apps/extension/src/editor/objects/facade.contract.test.ts',
      'apps/extension/src/editor/objects/shape-style-apply.test.ts',
      'apps/extension/src/editor/objects/shape-style-rectangle.test.ts',
      'apps/extension/src/editor/objects/shape-style-rectangle/owners.test.ts',
      'apps/extension/src/editor/objects/shape-style.extra.test.ts',
      'apps/extension/src/editor/objects/shape-style.normalize.test.ts',
    ],
  },
  {
    owner: 'editor-blur-render-lifecycle',
    productionPrefix: 'apps/extension/src/editor/objects/annotation/blur/render/',
    reason: 'Blur rendering is covered by lifecycle, owner, and public rendering suites.',
    testFiles: [
      'apps/extension/src/editor/objects/annotation/blur-rendering.test.ts',
      'apps/extension/src/editor/objects/annotation/blur/render.test.ts',
      'apps/extension/src/editor/objects/annotation/blur/render/owners.test.ts',
    ],
  },
  {
    owner: 'editor-blur-backdrop-capture',
    productionPrefix: 'apps/extension/src/editor/objects/annotation/blur/backdrop/',
    reason: 'Blur backdrop capture is covered by bounds, canvas, capture, and render integration.',
    testFiles: [
      'apps/extension/src/editor/objects/annotation/blur/backdrop.test.ts',
      'apps/extension/src/editor/objects/annotation/blur/backdrop/bounds.test.ts',
      'apps/extension/src/editor/objects/annotation/blur/backdrop/canvas.test.ts',
      'apps/extension/src/editor/objects/annotation/blur/backdrop/canvas/owners.test.ts',
      'apps/extension/src/editor/objects/annotation/blur/backdrop/capture.test.ts',
      'apps/extension/src/editor/objects/annotation/blur/render.test.ts',
    ],
  },
  {
    owner: 'editor-magnet-manager',
    productionFile: 'apps/extension/src/editor/controller/magnet/manager.ts',
    reason: 'Magnet manager behavior is covered by focused manager tests.',
    testFiles: [
      'apps/extension/src/editor/controller/magnet/manager.test.ts',
      'apps/extension/src/editor/controller/magnet/manager.active-tool.test.ts',
    ],
  },
  {
    owner: 'editor-floating-workspace-tool-properties',
    productionFile: 'apps/extension/src/editor/workspace/floating/tool-properties-rail.tsx',
    reason: 'Floating tool properties rail behavior is covered by its focused component suite.',
    testFiles: ['apps/extension/src/editor/workspace/floating/tool-properties-rail.test.tsx'],
  },
  {
    owner: 'editor-floating-workspace-view-controls',
    productionFile: 'apps/extension/src/editor/workspace/floating/view-controls-popovers.tsx',
    reason: 'Floating view control popovers are covered through the view controls suite.',
    testFiles: ['apps/extension/src/editor/workspace/floating/view-controls.test.tsx'],
  },
  {
    owner: 'editor-compact-tool-command-routing',
    productionPrefix: 'apps/extension/src/editor/inspector/compact/tool-commands/',
    reason: 'Compact tool command routing is covered by image and template command suites.',
    testFiles: [
      'apps/extension/src/editor/inspector/compact/tool-commands/image.test.tsx',
      'apps/extension/src/editor/inspector/compact/tool-commands/index.owners.test.tsx',
      'apps/extension/src/editor/inspector/compact/tool-commands/template.test.tsx',
    ],
  },
  {
    owner: 'editor-sidebar-controller',
    productionPrefix: 'apps/extension/src/editor/inspector/sidebar-controller/',
    reason:
      'Sidebar action and preset composition is covered by controller builder and state suites.',
    testFiles: [
      'apps/extension/src/editor/inspector/sidebar-controller/action-rail.test.ts',
      'apps/extension/src/editor/inspector/sidebar-controller/actions.coverage.test.tsx',
      'apps/extension/src/editor/inspector/sidebar-controller/actions.helpers.test.ts',
      'apps/extension/src/editor/inspector/sidebar-controller/actions.state.test.tsx',
      'apps/extension/src/editor/inspector/sidebar-controller/border-preset.test.ts',
      'apps/extension/src/editor/inspector/sidebar-controller/builders.action-props.test.ts',
      'apps/extension/src/editor/inspector/sidebar-controller/builders.actions.coverage.test.ts',
      'apps/extension/src/editor/inspector/sidebar-controller/builders.test.ts',
      'apps/extension/src/editor/inspector/sidebar-controller/derived.locked.test.tsx',
      'apps/extension/src/editor/inspector/sidebar-controller/derived.source-image.test.tsx',
      'apps/extension/src/editor/inspector/sidebar-controller/drafts.test.tsx',
      'apps/extension/src/editor/inspector/sidebar-controller/index.image.test.tsx',
      'apps/extension/src/editor/inspector/sidebar-controller/preset-headers.test.ts',
      'apps/extension/src/editor/inspector/sidebar-controller/save-options.test.tsx',
      'apps/extension/src/editor/inspector/sidebar-controller/store.test.tsx',
    ],
  },
  {
    owner: 'shared-drawing-model',
    productionPrefix: 'apps/extension/src/features/drawing/',
    reason:
      'Shared drawing geometry, creation, updates, selection, and sessions are covered by focused model suites.',
    testFiles: [
      'apps/extension/src/features/drawing/alignment.test.ts',
      'apps/extension/src/features/drawing/alignment-relations.test.ts',
      'apps/extension/src/features/drawing/arrow.test.ts',
      'apps/extension/src/features/drawing/create-update.test.ts',
      'apps/extension/src/features/drawing/geometry.test.ts',
      'apps/extension/src/features/drawing/model.test.ts',
      'apps/extension/src/features/drawing/parser.test.ts',
      'apps/extension/src/features/drawing/text-ink.test.ts',
      'apps/extension/src/features/drawing/preferences-sync.test.ts',
      'apps/extension/src/features/drawing/selection.test.ts',
      'apps/extension/src/features/drawing/session.test.ts',
      'apps/extension/src/features/drawing/text-layout.test.ts',
      'apps/extension/src/features/drawing/updates.test.ts',
    ],
  },
  {
    owner: 'editor-preset-display',
    productionPrefix: 'apps/extension/src/features/editor/presets/',
    reason: 'Preset preview and comparable settings behavior are covered by the display suite.',
    testFiles: ['apps/extension/src/features/editor/presets/display.test.ts'],
  },
  {
    owner: 'editor-custom-shape-import',
    productionPrefix: 'apps/extension/src/editor/objects/custom-shapes/',
    reason:
      'Custom shape import parsing, budget, and persistence are covered by focused import suites.',
    testFiles: [
      'apps/extension/src/editor/objects/custom-shapes/budget.test.ts',
      'apps/extension/src/editor/objects/custom-shapes/importer.test.ts',
      'apps/extension/src/editor/objects/custom-shapes/import-persistence.test.ts',
      'apps/extension/src/editor/objects/custom-shapes/excalidraw/parser.test.ts',
      'apps/extension/src/editor/objects/custom-shapes/excalidraw/geometry.test.ts',
      'apps/extension/src/editor/objects/custom-shapes/path-data.test.ts',
      'apps/extension/src/editor/objects/custom-shapes/svg-safety.test.ts',
    ],
  },
  {
    owner: 'editor-shape-browser-custom-import',
    productionPrefix: 'apps/extension/src/editor/inspector/tools/shape-browser/',
    reason:
      'Shape browser custom import state and diagnostics are covered by focused browser import suites.',
    testFiles: [
      'apps/extension/src/editor/inspector/tools/shape-browser/custom-shapes.import.test.tsx',
      'apps/extension/src/editor/inspector/tools/shape-browser/custom-shapes.hook.test.tsx',
      'apps/extension/src/editor/inspector/tools/shape-browser/custom-shapes.stale.test.tsx',
      'apps/extension/src/editor/inspector/tools/shape-browser/custom-shapes.test.tsx',
    ],
  },
  {
    owner: 'editor-raster-region',
    productionFile: 'apps/extension/src/editor/raster-editing/vendor/flood-fill.ts',
    reason:
      'Region, pixel and Worker tests cover fill tolerance, selection, transparency and clipped growth.',
    testFiles: [
      'apps/extension/src/editor/raster-editing/region.test.ts',
      'apps/extension/src/editor/raster-editing/pixels.test.ts',
      'apps/extension/src/editor/raster-editing/compute.test.ts',
    ],
  },
  {
    owner: 'editor-raster-brush',
    productionFile: 'apps/extension/src/editor/raster-editing/brush.ts',
    reason:
      'Brush tests cover live end caps, fast strokes, release coordinates, single stamps, Restore and clipping.',
    testFiles: ['apps/extension/src/editor/raster-editing/brush.test.ts'],
  },
];
