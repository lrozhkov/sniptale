export const LOCAL_OWNER_MAPPINGS = [
  {
    owner: 'audio-library-audition-consumers',
    productionFile: 'apps/extension/src/composition/audio-library/audition.ts',
    allowCrossOwner: true,
    reason: 'Both selection surfaces exercise disposable playback and retained auditioned bytes.',
    testFiles: [
      'apps/extension/src/composition/audio-library/selection.test.tsx',
      'apps/extension/src/composition/video-review/text-voice-gallery.test.tsx',
    ],
  },
  {
    owner: 'web-snapshot-raster-header-consumers',
    productionFile: 'apps/extension/src/features/web-snapshot/screenshot-validation.ts',
    allowCrossOwner: true,
    reason:
      'Snapshot asset, screenshot and background consumers use the same bounded header reader.',
    testFiles: [
      'apps/extension/src/features/web-snapshot/asset-validation.test.ts',
      'apps/extension/src/features/web-snapshot/screenshot-validation.test.ts',
      'apps/extension/src/workflows/background-images/intake.test.ts',
    ],
  },
  {
    owner: 'editor-native-image-restore',
    productionFile: 'apps/extension/src/editor/document/page-session/index.ts',
    reason:
      'Image restore tests cover native generations, parallel writers, retries and delayed acknowledgements.',
    testFiles: [
      'apps/extension/src/editor/document/page-session/index.test.ts',
      'apps/extension/src/editor/shell/page/runtime.bootstrap.test.ts',
      'apps/extension/src/composition/persistence/image-aggregates/mutations.history.integration.test.ts',
      'apps/extension/src/editor/document/session-autosave/durable-history.test.ts',
    ],
  },
  {
    owner: 'project-source-interaction-editing',
    productionFile: 'apps/extension/src/features/video/project/source-interaction-authoring.ts',
    reason:
      'Conversion and Native effect commands cover retained input timing, point edits, reset and deletion.',
    testFiles: [
      'apps/extension/src/features/video/review/project-conversion.actions.test.ts',
      'apps/extension/src/video-editor/project/state/effects.source-interaction.test.ts',
    ],
  },
  {
    owner: 'gallery-focus-insertion',
    productionFile: 'apps/extension/src/composition/video-review/focus-placement.ts',
    reason:
      'Timeline binding and zoom editor tests exercise immediate focus insertion and selection admission.',
    testFiles: [
      'apps/extension/src/composition/video-review/timeline-binding.test.tsx',
      'apps/extension/src/composition/video-review/zoom-editor.test.tsx',
      'apps/extension/src/composition/video-review/zoom-editor.revision.test.tsx',
    ],
  },
  {
    owner: 'gallery-original-audio-inspector',
    productionFile: 'apps/extension/src/composition/video-review/original-audio-inspector.tsx',
    reason: 'Mounted original audio controls cover gain, deletion and inspector commands.',
    testFiles: ['apps/extension/src/composition/video-review/original-audio-track.test.tsx'],
  },
  {
    owner: 'gallery-comment-markers',
    productionFile: 'apps/extension/src/composition/video-review/timeline-comment-markers.tsx',
    reason:
      'Timeline interaction tests retain comment identities, navigation and inserted display time.',
    testFiles: ['apps/extension/src/composition/video-review/timeline.test.tsx'],
  },
  {
    owner: 'gallery-voiceover-save',
    productionFile: 'apps/extension/src/composition/video-review/voiceover-save.ts',
    reason:
      'Voiceover recording tests exercise retained take attachment, publication failure and retry.',
    testFiles: ['apps/extension/src/composition/video-review/voiceover-recording.test.tsx'],
  },
  {
    owner: 'gallery-timeline-command-slots',
    productionFile: 'apps/extension/src/composition/video-review/selection-command-slots.ts',
    reason:
      'Mounted selection actions prove slot routing, disabled guards and inspector command fallback.',
    testFiles: ['apps/extension/src/composition/video-review/selection-actions.test.tsx'],
  },
  {
    owner: 'gallery-live-seek-toolbar',
    productionFile: 'apps/extension/src/composition/video-review/live-seek-icon.tsx',
    reason:
      'Gallery entrypoint and toolbar tests retain the Live Seek command and its preview lifetime.',
    testFiles: [
      'apps/extension/src/composition/video-review/index.test.tsx',
      'apps/extension/src/composition/video-review/use-live-seek.test.tsx',
      'apps/extension/src/composition/video-review/review-toolbar.test.tsx',
    ],
  },
  {
    owner: 'review-inserted-time-contract',
    productionFile: 'apps/extension/src/features/video/review/time-segment.ts',
    reason:
      'Timeline, lane and export tests cover source/result intervals and held source samples.',
    testFiles: [
      'apps/extension/src/features/video/review/timeline.test.ts',
      'apps/extension/src/features/video/review/document.test.ts',
      'apps/extension/src/features/video/review/freeze-ripple.test.ts',
      'apps/extension/src/features/video/review/voiceover-edits.test.ts',
      'apps/extension/src/features/video/review/project-timeline.test.ts',
      'apps/extension/src/workflows/video-review/render-schedule.test.ts',
      'apps/extension/src/workflows/video-review/audio-render.test.ts',
    ],
  },
  {
    owner: 'review-authored-contract',
    productionFile: 'apps/extension/src/features/video/review/types.ts',
    reason:
      'History, validation, conversion and persistence test authored review operations and time maps.',
    testFiles: [
      'apps/extension/src/features/video/review/timeline.test.ts',
      'apps/extension/src/features/video/review/document.test.ts',
      'apps/extension/src/features/video/review/freeze-ripple.test.ts',
      'apps/extension/src/features/video/review/fragment.test.ts',
      'apps/extension/src/features/video/review/project-conversion.camera.test.ts',
      'apps/extension/src/features/video/review/project-conversion.voiceover.test.ts',
      'apps/extension/src/features/video/review/advanced/advanced-state.test.ts',
      'apps/extension/src/composition/persistence/review-workspaces/store.test.ts',
    ],
  },
  {
    owner: 'review-source-audio-anchor-admission',
    productionFile: 'apps/extension/src/features/video/review/voiceover-validation.ts',
    reason:
      'Audio projection and advanced admission tests check retained sample anchors and source maps.',
    testFiles: [
      'apps/extension/src/features/video/review/voiceover-edits.test.ts',
      'apps/extension/src/features/video/review/advanced/advanced.test.ts',
      'apps/extension/src/features/video/review/advanced/advanced-state.test.ts',
      'apps/extension/src/composition/persistence/review-workspaces/store-voiceover.test.ts',
    ],
  },
  {
    owner: 'review-comment-navigation',
    productionFile: 'apps/extension/src/composition/video-review/use-review-comments.ts',
    reason: 'Mounted comment and selection tests check navigation and pause ownership.',
    testFiles: [
      'apps/extension/src/composition/video-review/review-selection.integration.test.tsx',
      'apps/extension/src/composition/video-review/review-selection-tools.integration.test.tsx',
      'apps/extension/src/composition/video-review/index.test.tsx',
      'apps/extension/src/composition/video-review/review.test.tsx',
    ],
  },
  {
    owner: 'review-editing-tool-admission',
    productionFile: 'apps/extension/src/composition/video-review/use-review-editing.ts',
    reason:
      'Mounted editing, source admission and workspace CAS tests check history commands and refused writes.',
    testFiles: [
      'apps/extension/src/composition/video-review/use-review-editing.test.tsx',
      'apps/extension/src/composition/video-review/index.test.tsx',
      'apps/extension/src/composition/video-review/review-selection-tools.integration.test.tsx',
      'apps/extension/src/composition/video-review/use-edits.test.tsx',
      'apps/extension/src/workflows/video-review/freeze-frame.test.ts',
      'apps/extension/src/composition/persistence/review-workspaces/store.test.ts',
    ],
  },
  {
    owner: 'review-selection-lifecycle',
    productionFile: 'apps/extension/src/composition/video-review/use-review-selection.ts',
    reason:
      'Direct unit and mounted selection integration tests cover selection state and lifecycle.',
    testFiles: [
      'apps/extension/src/composition/video-review/use-review-selection.test.ts',
      'apps/extension/src/composition/video-review/review-selection.integration.test.tsx',
    ],
  },
  {
    owner: 'review-result-clock-adapter',
    productionFile: 'apps/extension/src/composition/video-review/use-review-time.ts',
    reason: 'Transport and mounted readouts test source/result clocks and pause or seek updates.',
    testFiles: [
      'apps/extension/src/composition/video-review/use-playback.test.tsx',
      'apps/extension/src/composition/video-review/timeline-chrome.test.tsx',
      'apps/extension/src/composition/video-review/use-review-transport.test.tsx',
      'apps/extension/src/composition/video-review/index.test.tsx',
    ],
  },
  {
    owner: 'review-transport-controller',
    productionFile: 'apps/extension/src/composition/video-review/transport.ts',
    reason:
      'Controlled transport and adapter tests check atomic time, freeze, loops, recovery and accepted map changes.',
    testFiles: [
      'apps/extension/src/composition/video-review/transport.test.ts',
      'apps/extension/src/composition/video-review/use-playback.test.tsx',
      'apps/extension/src/composition/video-review/use-review-transport.test.tsx',
      'apps/extension/src/composition/video-review/use-review-audio-runtime.test.tsx',
    ],
  },
  {
    owner: 'review-presented-clock',
    productionFile: 'apps/extension/src/composition/video-review/playback-presentation-clock.ts',
    reason:
      'Mounted readouts use transport position; preview receipts do not change the logical clock.',
    testFiles: [
      'apps/extension/src/composition/video-review/use-playback.test.tsx',
      'apps/extension/src/composition/video-review/timeline-chrome.test.tsx',
      'apps/extension/src/composition/video-review/stage-presentation.test.tsx',
    ],
  },
  {
    owner: 'review-project-motion-conversion',
    productionFile: 'apps/extension/src/features/video/review/project-motion.ts',
    reason:
      'Camera conversion covers independent 3D, source bindings, transitions, cursor orientation and scene settings.',
    testFiles: [
      'apps/extension/src/features/video/review/project-conversion.motion.test.ts',
      'apps/extension/src/features/video/review/project-conversion.camera.test.ts',
      'apps/extension/src/features/video/review/project-conversion.cursor.test.ts',
      'apps/extension/src/features/video/review/project-conversion.scene.test.ts',
      'apps/extension/src/features/video/review/project-conversion.test.ts',
    ],
  },
  {
    owner: 'review-workspace-source-admission',
    productionFile: 'apps/extension/src/composition/persistence/review-workspaces/parser.ts',
    reason:
      'Admission checks baseline, redo, canonical append, asset closure, embedded sources and portable restore.',
    testFiles: [
      'apps/extension/src/composition/persistence/review-workspaces/parser.test.ts',
      'apps/extension/src/composition/persistence/review-workspaces/store-incremental.test.ts',
      'apps/extension/src/composition/persistence/review-workspaces/store-annotation-retention.test.ts',
      'apps/extension/src/composition/persistence/review-workspaces/annotation-effects.test.ts',
      'apps/extension/src/composition/persistence/review-workspaces/asset-refs.operations.test.ts',
      'apps/extension/src/composition/persistence/review-workspaces/asset-refs.test.ts',
      'apps/extension/src/composition/persistence/review-workspaces/backup-restore-authored-content.test.ts',
      'apps/extension/src/composition/persistence/review-workspaces/focus-compatibility.test.ts',
      'apps/extension/src/composition/persistence/review-workspaces/backup-restore.test.ts',
    ],
  },
  {
    owner: 'review-authored-interaction-ui',
    productionFile: 'apps/extension/src/composition/video-review/interaction-editor.tsx',
    reason:
      'Mounted authoring flows cover press creation, timing, copy, deletion and journal recovery.',
    testFiles: [
      'apps/extension/src/composition/video-review/review-selection.integration.test.tsx',
      'apps/extension/src/composition/video-review/review-selection-tools.integration.test.tsx',
      'apps/extension/src/composition/video-review/use-advanced-content.test.tsx',
      'apps/extension/src/composition/video-review/action-properties.test.tsx',
      'apps/extension/src/composition/video-review/timeline-telemetry.test.tsx',
      'apps/extension/src/composition/video-review/keyboard-chord.test.tsx',
    ],
  },
  {
    owner: 'review-track-inspector-navigation',
    productionFile: 'apps/extension/src/composition/video-review/track-workspace.tsx',
    reason:
      'Inspector and mounted editor suites cover lane tabs, selection, mode, Back and pending-note admission.',
    testFiles: [
      'apps/extension/src/composition/video-review/inspector.test.tsx',
      'apps/extension/src/composition/video-review/review.test.tsx',
      'apps/extension/src/composition/video-review/review-selection.integration.test.tsx',
      'apps/extension/src/composition/video-review/review-selection-tools.integration.test.tsx',
      'apps/extension/src/composition/video-review/timeline-track-selection.test.tsx',
    ],
  },
  {
    owner: 'review-history-row-presentation',
    reason: 'History rows preserve selection, navigation and displayed action details.',
    testFiles: [
      'apps/extension/src/composition/video-review/action-history.test.tsx',
      'apps/extension/src/composition/video-review/action-history-rendering.test.tsx',
    ],
    productionFile: 'apps/extension/src/composition/video-review/action-history-list.tsx',
  },
  {
    owner: 'review-authored-cursor-ui',
    reason: 'Authored cursor controls use the existing content journal and inspector selection.',
    testFiles: [
      'apps/extension/src/composition/video-review/cursor-motion-editor.test.tsx',
      'apps/extension/src/composition/video-review/use-advanced-content.test.tsx',
      'apps/extension/src/composition/video-review/inspector.test.tsx',
      'apps/extension/src/composition/video-review/review-selection-tools.integration.test.tsx',
    ],
    productionFile: 'apps/extension/src/composition/video-review/cursor-motion-editor.tsx',
  },
  {
    owner: 'review-authored-cursor-ui',
    reason: 'Authored cursor controls use the existing content journal and inspector selection.',
    testFiles: [
      'apps/extension/src/composition/video-review/cursor-motion-editor.test.tsx',
      'apps/extension/src/composition/video-review/use-advanced-content.test.tsx',
      'apps/extension/src/composition/video-review/inspector.test.tsx',
      'apps/extension/src/composition/video-review/review-selection-tools.integration.test.tsx',
    ],
    productionFile: 'apps/extension/src/composition/video-review/cursor-motion-overlay.tsx',
  },
  {
    owner: 'review-track-collection-actions',
    reason:
      'Collection actions preserve batch identities, clone placement and selected-item navigation.',
    testFiles: [
      'apps/extension/src/composition/video-review/timeline-batch-inspector.test.tsx',
      'apps/extension/src/composition/video-review/timeline-batch-selection.test.ts',
      'apps/extension/src/composition/video-review/timeline-clone.test.ts',
      'apps/extension/src/composition/video-review/track-items.test.ts',
      'apps/extension/src/composition/video-review/review-selection-tools.integration.test.tsx',
      'apps/extension/src/composition/video-review/inspector.test.tsx',
    ],
    productionFile: 'apps/extension/src/composition/video-review/timeline-batch-inspector.tsx',
  },
  {
    owner: 'review-track-collection-actions',
    reason:
      'Collection actions preserve batch identities, clone placement and selected-item navigation.',
    testFiles: [
      'apps/extension/src/composition/video-review/timeline-batch-inspector.test.tsx',
      'apps/extension/src/composition/video-review/timeline-batch-selection.test.ts',
      'apps/extension/src/composition/video-review/timeline-clone.test.ts',
      'apps/extension/src/composition/video-review/track-items.test.ts',
      'apps/extension/src/composition/video-review/review-selection-tools.integration.test.tsx',
      'apps/extension/src/composition/video-review/inspector.test.tsx',
    ],
    productionFile: 'apps/extension/src/composition/video-review/timeline-clone-action.tsx',
  },
  {
    owner: 'review-track-collection-actions',
    reason:
      'Collection actions preserve batch identities, clone placement and selected-item navigation.',
    testFiles: [
      'apps/extension/src/composition/video-review/timeline-batch-inspector.test.tsx',
      'apps/extension/src/composition/video-review/timeline-batch-selection.test.ts',
      'apps/extension/src/composition/video-review/timeline-clone.test.ts',
      'apps/extension/src/composition/video-review/track-items.test.ts',
      'apps/extension/src/composition/video-review/review-selection-tools.integration.test.tsx',
      'apps/extension/src/composition/video-review/inspector.test.tsx',
    ],
    productionFile: 'apps/extension/src/composition/video-review/track-items-inspector.tsx',
  },
  {
    owner: 'review-edit-snap-consumers',
    reason: 'Edit snapping is exercised by source-axis magnets and timeline gestures.',
    testFiles: [
      'apps/extension/src/composition/video-review/timeline-magnets.test.tsx',
      'apps/extension/src/composition/video-review/timeline-drag.test.tsx',
      'apps/extension/src/composition/video-review/timeline-selection.test.tsx',
    ],
    productionFile: 'apps/extension/src/composition/video-review/timeline-edit-snap.ts',
  },
  {
    owner: 'review-webcam-position-gesture',
    reason: 'Webcam position editing preserves source-axis placement and selection.',
    testFiles: [
      'apps/extension/src/composition/video-review/webcam-ui.test.tsx',
      'apps/extension/src/composition/video-review/webcam-editor.test.tsx',
      'apps/extension/src/composition/video-review/timeline-binding.test.tsx',
    ],
    productionFile: 'apps/extension/src/composition/video-review/webcam-position-marker.tsx',
  },
  {
    owner: 'i18n-catalog-data-proof',
    productionDataFiles: [
      'apps/extension/src/platform/i18n/catalogs/en.json',
      'apps/extension/src/platform/i18n/catalogs/ru.json',
    ],
    allowCrossOwner: true,
    reason:
      'Catalog data defines typed keys, fallback lookup, translated copy, and compact runtime selections.',
    testFiles: [
      'apps/extension/src/platform/i18n/catalog-reader.test.ts',
      'apps/extension/src/platform/i18n/catalog-types.test.ts',
      'apps/extension/src/platform/i18n/catalog-store.test.ts',
      'apps/extension/src/platform/i18n/catalog-transport.test.ts',
      'apps/extension/src/platform/i18n/locale/state.test.ts',
      'apps/extension/src/platform/i18n/index.test.ts',
      'apps/extension/src/platform/i18n/popup.test.ts',
      'apps/extension/src/platform/i18n/highlighter-messages.test.ts',
      'apps/extension/src/platform/i18n/editor-canvas-messages.test.ts',
      'apps/extension/src/platform/i18n/editor-scene-messages.test.ts',
      'apps/extension/src/platform/i18n/editor-toolbar-layer-messages.test.ts',
      'apps/extension/src/platform/i18n/editor-compact-shape-messages.test.ts',
      'apps/extension/src/content/runtime/shim/preferences.test.ts',
      'apps/extension/src/content/runtime/shim/launcher.test.ts',
    ],
  },
  {
    owner: 'archive-native-mime-consumers',
    productionFile:
      'apps/extension/src/workflows/media-hub-backup/v6/root-codecs/object-inventory.ts',
    reason:
      'Typed MIME declarations affect backup staging, restore capture and verified sync replicas.',
    testFiles: [
      'apps/extension/src/workflows/media-hub-backup/v6/root-codecs/object-inventory.test.ts',
      'apps/extension/src/workflows/media-hub-backup/v6/staging.test.ts',
      'apps/extension/src/workflows/media-hub-backup/v6/root-publication/media.capture.test.ts',
      'apps/extension/src/workflows/media-hub-backup/v6/restore.test.ts',
      'apps/extension/src/workflows/media-hub-backup/v6/restore-lifecycle.test.ts',
      'apps/extension/src/workflows/sync-transfer/portable-root.test.ts',
      'apps/extension/src/workflows/sync-transfer/portable-review.test.ts',
      'apps/extension/src/workflows/sync-transfer/incoming-project.test.ts',
      'apps/extension/src/workflows/sync-transfer/native-residency.test.ts',
    ],
  },
  {
    owner: 'asset-writing-handoff-consumers',
    productionFile: 'apps/extension/src/composition/persistence/assets/opfs-store.ts',
    reason: `Writer handoff and marker recovery affect native sources, saved exports, archives, downloads and
publication rollback.`,
    testFiles: [
      'apps/extension/src/composition/persistence/assets/opfs-store.test.ts',
      'apps/extension/src/composition/persistence/assets/opfs-store.cleanup.test.ts',
      'apps/extension/src/composition/persistence/assets/operations.test.ts',
      'apps/extension/src/composition/persistence/asset-publication-recovery/index.test.ts',
      'apps/extension/src/composition/persistence/asset-publication-recovery/maintenance.integration.test.ts',
      'apps/extension/src/composition/persistence/projects/asset-publication.test.ts',
      'apps/extension/src/composition/persistence/projects/index.exports.test.ts',
      'apps/extension/src/composition/persistence/recordings/batch.test.ts',
      'apps/extension/src/composition/persistence/recordings/staging/coordinator.test.ts',
      'apps/extension/src/composition/persistence/scenario/store/audio-import.test.ts',
      'apps/extension/src/composition/persistence/scenario/aggregate-mutations.test.ts',
      'apps/extension/src/composition/persistence/scenario/export-artifacts.test.ts',
      'apps/extension/src/composition/persistence/web-snapshots/records.test.ts',
      'apps/extension/src/workflows/media-hub-backup/v6/staging.test.ts',
      'apps/extension/src/workflows/media-hub-backup/v6/restore.test.ts',
      'apps/extension/src/workflows/media-hub-backup/v6/restore-lifecycle.test.ts',
      'apps/extension/src/background/capture/page-package/job/storage.test.ts',
      'apps/extension/src/background/capture/page-package/job/download.test.ts',
    ],
  },
  {
    owner: 'outgoing-asset-handoff-consumers',
    productionFile: 'apps/extension/src/workflows/sync-transfer/outgoing.ts',
    reason: `Outgoing handoff must preserve frozen sources, native reuse, parameterized MIME, replica
recovery and publication failure semantics.`,
    testFiles: [
      'apps/extension/src/workflows/sync-transfer/outgoing.test.ts',
      'apps/extension/src/workflows/sync-transfer/captured-image.test.ts',
      'apps/extension/src/workflows/sync-transfer/captured-scenario.test.ts',
      'apps/extension/src/workflows/sync-transfer/captured-project.test.ts',
      'apps/extension/src/workflows/sync-transfer/native-residency.test.ts',
      'apps/extension/src/composition/persistence/sync-capture/outgoing.test.ts',
    ],
  },
  {
    owner: 'sync-image-shared-binary-consumers',
    productionFile: 'apps/extension/src/workflows/sync-transfer/captured-image.ts',
    reason: `Shared image objects require frozen-source admission, concurrent preparation, deletion recovery,
dispatch retry and native replica validation.`,
    testFiles: [
      'apps/extension/src/workflows/sync-transfer/captured-image.test.ts',
      'apps/extension/src/composition/persistence/sync-capture/outgoing.test.ts',
      'apps/extension/src/workflows/sync-transfer/outgoing.test.ts',
      'apps/extension/src/composition/persistence/sync-capture/apply-image.test.ts',
      'apps/extension/src/workflows/sync-transfer/wire-record.test.ts',
    ],
  },
  {
    owner: 'image-document-shared-asset-publication',
    productionFile: 'apps/extension/src/composition/persistence/document-assets/codec.ts',
    reason: `Shared document assets require role ownership, publication rollback, concurrent saves,
purged-root refusal and recovery validation.`,
    testFiles: [
      'apps/extension/src/composition/persistence/document-assets/codec.test.ts',
      'apps/extension/src/composition/persistence/document-assets/codec.vector-elements.test.ts',
      'apps/extension/src/composition/persistence/document-assets/ownership.test.ts',
      'apps/extension/src/composition/persistence/image-aggregates/mutations.test.ts',
      'apps/extension/src/composition/persistence/image-aggregates/mutations.reused-assets.test.ts',
      'apps/extension/src/composition/persistence/image-aggregates/mutations.root-lifecycle.test.ts',
      'apps/extension/src/composition/persistence/image-aggregates/mutations.vector-assets.test.ts',
    ],
  },
  {
    owner: 'image-aggregate-mutation',
    productionFile: 'apps/extension/src/composition/persistence/image-aggregates/mutations.ts',
    reason:
      'Image aggregate tests prove source reuse, staged cleanup, publication retry and deletion.',
    testFiles: [
      'apps/extension/src/composition/persistence/image-aggregates/mutations.test.ts',
      'apps/extension/src/composition/persistence/image-aggregates/mutations.history.integration.test.ts',
      'apps/extension/src/composition/persistence/image-aggregates/mutations.reused-assets.test.ts',
      'apps/extension/src/composition/persistence/image-aggregates/mutations.root-lifecycle.test.ts',
      'apps/extension/src/composition/persistence/image-aggregates/mutations.vector-assets.test.ts',
    ],
  },
  {
    owner: 'review-text-source-placement',
    productionFile: 'apps/extension/src/composition/video-review/use-review-text.ts',
    reason:
      'Text track gestures and hidden Cut placement exercise the mounted text editor and its source projection.',
    testFiles: [
      'apps/extension/src/composition/video-review/original-speech-track.text.test.tsx',
      'apps/extension/src/composition/video-review/use-review-text.test.ts',
      'apps/extension/src/composition/video-review/text-panel.test.tsx',
    ],
  },
  {
    owner: 'review-text-track-source-gestures',
    productionFile: 'apps/extension/src/composition/video-review/original-speech-track.tsx',
    reason:
      'The mounted text track proves source placement, drag admission, cancellation and explicit timing changes.',
    testFiles: ['apps/extension/src/composition/video-review/original-speech-track.text.test.tsx'],
  },
  {
    owner: 'gallery-source-style-timeline',
    productionFile: 'apps/extension/src/composition/video-review/source-style-timeline.tsx',
    reason:
      'Mounted source lanes and Style planning prove drag, snap, peer clamping, freeze trims and commit.',
    testFiles: [
      'apps/extension/src/composition/video-review/timeline-selection.test.tsx',
      'apps/extension/src/composition/video-review/use-source-styles.test.tsx',
    ],
  },

  {
    owner: 'sync-captured-root-portable-consumers',
    productionFile: 'apps/extension/src/workflows/sync-transfer/captured-root.ts',
    reason:
      'Frozen root encoding is exercised through portable recording, review, image and project consumers.',
    testFiles: [
      'apps/extension/src/workflows/sync-transfer/portable-root.test.ts',
      'apps/extension/src/workflows/sync-transfer/portable-recording.test.ts',
      'apps/extension/src/workflows/sync-transfer/portable-review.test.ts',
      'apps/extension/src/workflows/sync-transfer/captured-image.test.ts',
      'apps/extension/src/workflows/sync-transfer/captured-project.test.ts',
      'apps/extension/src/workflows/sync-transfer/captured-scenario.test.ts',
      'apps/extension/src/workflows/sync-transfer/native-residency.test.ts',
    ],
  },
  {
    owner: 'sync-native-cache-release',
    productionFile: 'apps/extension/src/workflows/sync-transfer/native-cache.ts',
    reason:
      'Cache release fixtures verify native bytes and preserve history resources reserved for ZIP preparation.',
    testFiles: [
      'apps/extension/src/workflows/sync-transfer/native-residency.test.ts',
      'apps/extension/src/workflows/media-hub-backup/v6/root-publication/video-project-history.test.ts',
    ],
  },
  {
    owner: 'sync-native-cache-policy',
    productionFile: 'apps/extension/src/workflows/sync-transfer/native-cache-policy.ts',
    reason:
      'Native residency fixtures drive budget trim, pinned roots and pending capture protection.',
    testFiles: ['apps/extension/src/workflows/sync-transfer/native-residency.test.ts'],
  },
  {
    owner: 'sync-prepared-root-native-consumers',
    productionFile: 'apps/extension/src/workflows/sync-transfer/prepared-root.ts',
    reason:
      'Prepared root parsing and editing closure are consumed by replica staging and native hydration.',
    testFiles: [
      'apps/extension/src/workflows/sync-transfer/portable-root.test.ts',
      'apps/extension/src/workflows/sync-transfer/prepared-review.test.ts',
      'apps/extension/src/workflows/sync-transfer/prepared-scenario.test.ts',
      'apps/extension/src/workflows/sync-transfer/incoming.test.ts',
      'apps/extension/src/workflows/sync-transfer/incoming-project.test.ts',
      'apps/extension/src/workflows/sync-transfer/incoming-review.test.ts',
      'apps/extension/src/workflows/sync-transfer/native-residency.test.ts',
    ],
  },

  {
    owner: 'animated-title-fields',
    productionFile: 'apps/extension/src/ui/animated-title-appearance.tsx',
    exclusive: true,
    allowCrossOwner: true,
    reason: 'Both editors mount the same fields with separate command and preset adapters.',
    testFiles: [
      'apps/extension/src/video-editor/workspace/sidebar/selection/inputs/text-shape.test.tsx',
      'apps/extension/src/video-editor/project/state/clip-property/content.test.ts',
      'apps/extension/src/composition/video-review/annotation-text-interactions.test.tsx',
      'apps/extension/src/composition/video-review/annotation-effects-editor.test.tsx',
      'apps/extension/src/composition/persistence/annotation-text-templates/storage.test.ts',
    ],
  },
  {
    owner: 'animated-title-fields',
    productionFile: 'apps/extension/src/ui/animated-title-motion.tsx',
    exclusive: true,
    allowCrossOwner: true,
    reason: 'Both editors mount the same fields with separate command and preset adapters.',
    testFiles: [
      'apps/extension/src/video-editor/workspace/sidebar/selection/inputs/text-shape.test.tsx',
      'apps/extension/src/video-editor/project/state/clip-property/content.test.ts',
      'apps/extension/src/composition/video-review/annotation-text-interactions.test.tsx',
      'apps/extension/src/composition/video-review/annotation-effects-editor.test.tsx',
      'apps/extension/src/composition/persistence/annotation-text-templates/storage.test.ts',
    ],
  },
  {
    owner: 'gallery-annotation-text-inspector',
    productionFile: 'apps/extension/src/composition/video-review/annotation-text-inspector.tsx',
    exclusive: true,
    allowCrossOwner: true,
    reason:
      'The mounted title inspector uses the project command and profile catalog for distinct writes.',
    testFiles: [
      'apps/extension/src/composition/video-review/annotation-text-interactions.test.tsx',
      'apps/extension/src/composition/video-review/annotation-effects-editor.test.tsx',
      'apps/extension/src/composition/persistence/annotation-text-templates/storage.test.ts',
    ],
  },
  {
    owner: 'gallery-annotation-text-inspector',
    productionFile: 'apps/extension/src/composition/video-review/annotation-text-templates.tsx',
    exclusive: true,
    allowCrossOwner: true,
    reason:
      'The mounted title inspector uses the project command and profile catalog for distinct writes.',
    testFiles: [
      'apps/extension/src/composition/video-review/annotation-text-interactions.test.tsx',
      'apps/extension/src/composition/video-review/annotation-effects-editor.test.tsx',
      'apps/extension/src/composition/persistence/annotation-text-templates/storage.test.ts',
    ],
  },
  {
    owner: 'gallery-annotation-text-inspector',
    productionFile:
      'apps/extension/src/composition/video-review/use-annotation-text-template-catalog.ts',
    exclusive: true,
    allowCrossOwner: true,
    reason:
      'The mounted title inspector uses the project command and profile catalog for distinct writes.',
    testFiles: [
      'apps/extension/src/composition/video-review/annotation-text-interactions.test.tsx',
      'apps/extension/src/composition/video-review/annotation-effects-editor.test.tsx',
      'apps/extension/src/composition/persistence/annotation-text-templates/storage.test.ts',
    ],
  },
  {
    owner: 'gallery-annotation-text-overlay',
    productionFile: 'apps/extension/src/composition/video-review/annotation-text-overlay.tsx',
    exclusive: true,
    reason:
      'Mounted title overlay tests cover selection handles, drag gestures, attachment projection and anchored timing.',
    testFiles: [
      'apps/extension/src/composition/video-review/annotation-text-interactions.test.tsx',
    ],
  },
  {
    owner: 'video-clip-split-commands',
    productionFile: 'apps/extension/src/video-editor/project/state/clip-timeline/split.ts',
    reason:
      'Split and duplicate tests cover source windows, linked documents, clip shifts and partial selections.',
    testFiles: [
      'apps/extension/src/video-editor/project/state/clip-timeline/clip-shifts.test.ts',
      'apps/extension/src/video-editor/project/state/clip-timeline/mutations.test.ts',
      'apps/extension/src/video-editor/project/state/clip-timeline/playback-window.test.ts',
      'apps/extension/src/video-editor/project/state/clip-timeline/split-comments.test.ts',
      'apps/extension/src/video-editor/project/state/clip-timeline/split-partial.test.ts',
      'apps/extension/src/video-editor/project/state/clip-timeline/split-source-audio.test.ts',
      'apps/extension/src/video-editor/project/state/clip-timeline/split-source-voiceover.test.ts',
      'apps/extension/src/video-editor/project/state/clip-timeline/split-text.test.ts',
    ],
  },
  {
    owner: 'video-clip-text-edits',
    productionFile: 'apps/extension/src/video-editor/project/state/clip-property/text.ts',
    reason:
      'Text style and conversion tests cover preset edits, retained timing and stale selections.',
    testFiles: [
      'apps/extension/src/video-editor/project/state/clip-property/content.test.ts',
      'apps/extension/src/video-editor/project/state/clip-property/conversion.test.ts',
    ],
  },
  {
    owner: 'video-scene-join-contract',
    productionFile: 'apps/extension/src/features/video/project/scene/joins-types.ts',
    reason:
      'Join validation and composition tests check source binding, timing, scope and disabled states.',
    testFiles: [
      'apps/extension/src/features/video/project/scene/joins.test.ts',
      'apps/extension/src/features/video/project/scene/composition-join.test.ts',
    ],
  },
  {
    owner: 'native-focus-key-controls',
    productionFile: 'apps/extension/src/video-editor/workspace/sidebar/selection/motion/keys.tsx',
    reason: 'Mounted motion inspector tests exercise key navigation, easing edits and deletion.',
    testFiles: [
      'apps/extension/src/video-editor/workspace/sidebar/selection/inspection/motion.test.tsx',
    ],
  },
  {
    owner: 'video-effect-reference-validation',
    productionFile:
      'apps/extension/src/features/video/project/validation/effect-instance-references.ts',
    reason: 'Project admission checks the instance targets, title attachments and host references.',
    testFiles: [
      'apps/extension/src/features/video/project/validation/effect-instances.test.ts',
      'apps/extension/src/features/video/project/validation/root.test.ts',
      'apps/extension/src/features/video/project/validation/clips.test.ts',
      'apps/extension/src/features/video/project/validation/project.test.ts',
      'apps/extension/src/features/video/project/text/animated-title.test.ts',
    ],
  },
  {
    owner: 'cursor-shape-labels',
    productionFile: 'apps/extension/src/ui/cursor-shape-labels.ts',
    reason: 'The mounted cursor picker selects a named shape and verifies the emitted value.',
    testFiles: ['apps/extension/src/ui/cursor-style-fields.test.tsx'],
  },
  {
    owner: 'prepared-annotation-text',
    productionFile: 'apps/extension/src/workflows/video-review/prepared-annotation-text.ts',
    reason:
      'GPU preview tests exercise prepared text layers, their geometry and resource lifetime.',
    testFiles: ['apps/extension/src/workflows/video-review/gpu-preview.test.ts'],
  },
  {
    owner: 'video-annotation-text-layout',
    allowCrossOwner: true,
    productionFile: 'apps/extension/src/features/video/composition/draw/annotation-text-layout.ts',
    exclusive: true,
    reason: 'The shared frame renderer retains geometry through reveal, hold, preview and export.',
    testFiles: [
      'apps/extension/src/features/video/composition/draw/annotation-text.test.ts',
      'apps/extension/src/features/video/composition/draw/annotation-text-fonts.test.ts',
      'apps/extension/src/workflows/video-review/render-preview.test.ts',
      'apps/extension/src/workflows/video-review/gpu-preview-geometry.test.ts',
      'apps/extension/src/workflows/video-review/export-lifecycle.test.ts',
    ],
  },
  {
    owner: 'review-inspector-section-consumers',
    productionFile: 'apps/extension/src/composition/video-review/inspector-sections.tsx',
    reason:
      'The shared section presentation and remembered disclosure owner serves scene, selection, \
history, speech, note and camera inspector consumers.',
    testFiles: [
      'apps/extension/src/composition/video-review/inspector.test.tsx',
      'apps/extension/src/composition/video-review/annotation-effects-inspector.test.tsx',
      'apps/extension/src/composition/video-review/annotation-effects-editor.test.tsx',
      'apps/extension/src/composition/video-review/cursor-path-overlay.test.tsx',
      'apps/extension/src/composition/video-review/selected-properties.test.tsx',
      'apps/extension/src/composition/video-review/speech-panel.test.tsx',
      'apps/extension/src/composition/video-review/advanced-panels.test.tsx',
      'apps/extension/src/composition/video-review/zoom-inspector.test.tsx',
      'apps/extension/src/composition/video-review/click-animation-fields.test.tsx',
      'apps/extension/src/composition/video-review/key-animation-fields.test.tsx',
      'apps/extension/src/composition/video-review/comment-editor.test.tsx',
      'apps/extension/src/composition/video-review/original-audio-track.test.tsx',
      'apps/extension/src/composition/video-review/audio-editor.test.tsx',
      'apps/extension/src/composition/video-review/webcam-ui.test.tsx',
      'apps/extension/src/composition/video-review/action-history.test.tsx',
      'apps/extension/src/composition/video-review/action-properties.test.tsx',
      'apps/extension/src/composition/video-review/text-panel.test.tsx',
      'apps/extension/src/composition/video-review/caption-controls.test.tsx',
      'apps/extension/src/composition/video-review/review-selection.integration.test.tsx',
    ],
  },
  {
    owner: 'review-speech-phrase-consumers',
    productionFile: 'apps/extension/src/composition/video-review/speech-phrase.tsx',
    reason:
      'The shared phrase receiver preserves native text input, captions, speech panel editing and subtitle delivery.',
    testFiles: [
      'apps/extension/src/composition/video-review/selected-properties.test.tsx',
      'apps/extension/src/composition/video-review/caption-controls.test.tsx',
      'apps/extension/src/composition/video-review/text-input-save.test.tsx',
      'apps/extension/src/composition/video-review/speech-panel.test.tsx',
      'apps/extension/src/composition/video-review/text-panel.test.tsx',
      'apps/extension/src/composition/video-review/review-subtitles.test.tsx',
    ],
  },
  {
    owner: 'review-webcam-hidden-marker-gestures',
    productionFile: 'apps/extension/src/composition/video-review/webcam-hidden-marker.tsx',
    reason:
      'The camera UI proves source-axis hidden ranges, delayed keyboard admission, stale gesture \
refusal, unmount cancellation and retry.',
    testFiles: [
      'apps/extension/src/composition/video-review/timeline-binding.test.tsx',
      'apps/extension/src/composition/video-review/webcam-ui.test.tsx',
      'apps/extension/src/composition/video-review/webcam-editor.test.tsx',
      'apps/extension/src/composition/video-review/review-selection-tools.integration.test.tsx',
    ],
  },
  {
    owner: 'review-webcam-track-gestures',
    productionFile: 'apps/extension/src/composition/video-review/webcam-track.tsx',
    reason:
      'The camera track consumer proves source-axis placement, source selection, admitted drag \
cancellation and keyboard movement.',
    testFiles: [
      'apps/extension/src/composition/video-review/timeline-binding.test.tsx',
      'apps/extension/src/composition/video-review/webcam-ui.test.tsx',
      'apps/extension/src/composition/video-review/webcam-editor.test.tsx',
      'apps/extension/src/composition/video-review/review-selection-tools.integration.test.tsx',
    ],
  },
  {
    owner: 'settings-context-menu-tree-row',
    exclusive: true,
    productionFile:
      'apps/extension/src/settings/sections/general/interface-browser/content/context-menu-tree-row.tsx',
    reason: 'The mounted tree exercises keyboard rename, pointer rename and blur.',
    testFiles: [
      'apps/extension/src/settings/sections/general/interface-browser/content/context-menu-tree.test.tsx',
    ],
  },
  {
    owner: 'review-composer-field',
    productionFile: 'apps/extension/src/composition/video-review/composer.tsx',
    reason: 'The mounted composer test covers dictation, focus and clearing the comment field.',
    testFiles: ['apps/extension/src/composition/video-review/voice.test.tsx'],
  },
  {
    owner: 'review-search-field',
    productionFile: 'apps/extension/src/composition/video-review/search-field.tsx',
    reason: 'The search consumers cover filtering, clearing and retaining the search input.',
    testFiles: [
      'apps/extension/src/composition/video-review/action-history.test.tsx',
      'apps/extension/src/composition/video-review/action-history-rendering.test.tsx',
      'apps/extension/src/composition/video-review/text-panel.test.tsx',
      'apps/extension/src/composition/video-review/track-items-inspector.test.tsx',
    ],
  },
  {
    owner: 'review-advanced-content-gesture-journal',
    productionFile: 'apps/extension/src/composition/video-review/use-advanced-content.ts',
    allowCrossOwner: true,
    reason:
      'The content writer preserves closed gesture groups, failed-capture retry, concurrent \
rebasing, reset generations and the existing autosave session boundary.',
    testFiles: [
      'apps/extension/src/workflows/video-review/session.project-purge.test.ts',
      'apps/extension/src/composition/video-review/annotation-effects-editor.test.tsx',
      'apps/extension/src/composition/video-review/use-advanced-content.test.tsx',
      'apps/extension/src/composition/video-review/use-advanced.test.tsx',
      'apps/extension/src/composition/video-review/use-advanced.autosave.test.tsx',
      'apps/extension/src/workflows/video-review/session.autosave.test.ts',
    ],
  },
  {
    owner: 'native-workspace-preview-selection',
    productionFile: 'apps/extension/src/video-editor/runtime/controller/workspace/core.ts',
    reason:
      'Preview selection opens the inspector and preserves recording destinations across workspace commands.',
    testFiles: [
      'apps/extension/src/video-editor/runtime/controller/workspace-state.test.tsx',
      'apps/extension/src/video-editor/runtime/controller/workspace/sidebar-placement-actions.test.ts',
      'apps/extension/src/video-editor/runtime/controller/workspace/sidebar.test.ts',
      'apps/extension/src/video-editor/runtime/controller/workspace/timeline-actions.test.ts',
      'apps/extension/src/video-editor/runtime/controller/workspace/timeline-auto-transform.test.ts',
    ],
  },
  {
    owner: 'shared-audio-take-fields',
    productionFile: 'apps/extension/src/ui/audio/take-fields.tsx',
    allowCrossOwner: true,
    reason:
      'Shared take fields preserve Gallery numeric editing, tempo, fades and bounds across both editor consumers.',
    testFiles: ['apps/extension/src/composition/video-review/audio-editor.test.tsx'],
  },
  {
    owner: 'source-voiceover-playback-consumers',
    productionFile: 'apps/extension/src/features/video/project/source-voiceover-playback.ts',
    allowCrossOwner: true,
    reason:
      'Source voice projection preserves pure clocks, actual Native splitting and offscreen export collection.',
    testFiles: [
      'apps/extension/src/features/video/project/source-voiceover-playback.test.ts',
      'apps/extension/src/video-editor/project/state/clip-timeline/split-source-voiceover.test.ts',
      'apps/extension/src/offscreen/project-export/offline-audio/clip-audio/source-voiceover.test.ts',
    ],
  },
  {
    owner: 'native-project-state-mutations',
    productionFile: 'apps/extension/src/video-editor/project/state/helpers.ts',
    reason:
      'Preserves selection and history on projection refusal and existing clip, asset and guarded root editing flows.',
    testFiles: [
      'apps/extension/src/video-editor/project/state/actions.test.ts',
      'apps/extension/src/video-editor/project/state/actions.guards.test.ts',
      'apps/extension/src/video-editor/project/state/actions.playback-rate.test.ts',
      'apps/extension/src/video-editor/project/state/asset-actions.annotation.test.ts',
      'apps/extension/src/video-editor/project/state/bookend-presets.test.ts',
      'apps/extension/src/video-editor/project/state/clip-timeline/split-source-voiceover.test.ts',
    ],
  },
  {
    owner: 'review-project-conversion-branches',
    productionFile: 'apps/extension/src/features/video/review/project-conversion.ts',
    allowCrossOwner: true,
    reason:
      'Conversion preserves source branches and rejects stale snapshots before destination publication.',
    testFiles: [
      'apps/extension/src/features/video/review/project-conversion.test.ts',
      'apps/extension/src/features/video/review/project-conversion.actions.test.ts',
      'apps/extension/src/features/video/review/project-conversion.voiceover.test.ts',
      'apps/extension/src/features/video/review/project-conversion.cursor.test.ts',
      'apps/extension/src/video-editor/project/operations/workspace.review-transfer.test.ts',
      'apps/extension/src/composition/persistence/projects/index.stale-save.test.ts',
      'apps/extension/src/composition/persistence/projects/library-project-binding.transfer.test.ts',
      'apps/extension/src/composition/persistence/projects/index.save.test.ts',
      'apps/extension/src/composition/persistence/projects/backup-restore.test.ts',
      'apps/extension/src/features/video/review/advanced/audio-plan.test.ts',
      'apps/extension/src/workflows/media-hub-backup/v6/root-publication/video-project.references.test.ts',
      'apps/extension/src/video-editor/project/state/clip-timeline/reorder-history.test.ts',
    ],
  },
  {
    owner: 'native-workspace-review-transfer',
    productionFile: 'apps/extension/src/video-editor/project/operations/workspace.ts',
    allowCrossOwner: true,
    reason:
      'Saved review transfer preserves raw intake, resource preparation and exact source admission \
in the actual destination transaction.',
    testFiles: [
      'apps/extension/src/video-editor/project/operations/workspace.test.ts',
      'apps/extension/src/video-editor/project/operations/workspace.review-transfer.test.ts',
      'apps/extension/src/composition/persistence/projects/index.stale-save.test.ts',
      'apps/extension/src/composition/persistence/projects/library-project-binding.transfer.test.ts',
    ],
  },

  {
    owner: 'shared-bookend-preset-consumers',
    productionPrefix: 'apps/extension/src/features/video/project/scene/bookend-',
    allowCrossOwner: true,
    reason:
      'Shared media settings preserve both editor forms, ordinary instance edits and all retained \
source references through save, copy and restore.',
    testFiles: [
      'apps/extension/src/features/video/project/scene/bookend-media.test.ts',
      'apps/extension/src/features/video/project/scene/bookend-presets.test.ts',
      'apps/extension/src/features/video/project/validation/root.test.ts',
      'apps/extension/src/features/video/project/media-usage.test.ts',
      'apps/extension/src/features/video/project/library-source-removal.test.ts',
      'apps/extension/src/features/video/review/advanced/presentation.test.ts',
      'apps/extension/src/composition/video-review/use-review-presentation.test.tsx',
      'apps/extension/src/composition/video-review/presentation-inspector.test.tsx',
      'apps/extension/src/composition/video-review/presentation-binding.test.tsx',
      'apps/extension/src/composition/video-review/presentation-media-preview.test.tsx',
      'apps/extension/src/video-editor/project/state/bookend-presets.test.ts',
      'apps/extension/src/video-editor/project/state/insertion/bookend.test.ts',
      'apps/extension/src/video-editor/project/state/clip-property/timing.test.ts',
      'apps/extension/src/video-editor/project/state/actions.playback-rate.test.ts',
      'apps/extension/src/video-editor/runtime/controller/store.test.tsx',
      'apps/extension/src/video-editor/workspace/sidebar/selection/inspection/scene-bookends.test.tsx',
      'apps/extension/src/video-editor/workspace/sidebar/selection/inspection/scene-bookend-preset.test.tsx',
      'apps/extension/src/video-editor/workspace/sidebar/selection/inspection/scene-bookend-preview.test.tsx',
      'apps/extension/src/video-editor/workspace/surface/main.test.tsx',
      'apps/extension/src/ui/presentation-media-fields.test.tsx',
      'apps/extension/src/composition/persistence/projects/index.save.test.ts',
      'apps/extension/src/composition/persistence/projects/index.stale-save.test.ts',
      'apps/extension/src/composition/persistence/projects/backup-restore.test.ts',
      'apps/extension/src/video-editor/project/operations/workspace.test.ts',
      'apps/extension/src/workflows/media-hub-backup/v6/root-publication/video-project.references.test.ts',
    ],
  },
  {
    owner: 'shared-watermark-contract-consumers',
    productionPrefix: 'apps/extension/src/features/video/project/scene/watermark',
    allowCrossOwner: true,
    reason:
      'The shared watermark contract preserves parser, rendering, inspector and retained project assets.',
    testFiles: [
      'apps/extension/src/features/video/project/scene/watermark.test.ts',
      'apps/extension/src/features/video/project/validation/root.test.ts',
      'apps/extension/src/features/video/project/media-usage.test.ts',
      'apps/extension/src/features/video/project/library-source-removal.test.ts',
      'apps/extension/src/features/video/composition/canvas/watermark.test.ts',
      'apps/extension/src/features/video/composition/canvas/project-watermark.test.ts',
      'apps/extension/src/composition/persistence/projects/index.save.test.ts',
      'apps/extension/src/composition/persistence/projects/backup-restore.test.ts',
      'apps/extension/src/workflows/media-hub-backup/v6/root-publication/video-project.references.test.ts',
      'apps/extension/src/video-editor/project/operations/workspace.test.ts',
      'apps/extension/src/video-editor/workspace/sidebar/selection/inspection/watermark.test.tsx',
      'apps/extension/src/ui/watermark/inspector.test.tsx',
      'apps/extension/src/composition/video-review/watermark-overlay.test.tsx',
      'apps/extension/src/composition/video-review/use-review-watermark.test.tsx',
      'apps/extension/src/workflows/video-review/watermark-image.test.ts',
      'apps/extension/src/workflows/video-review/render-export-watermark.test.ts',
    ],
  },
  {
    owner: 'canonical-dropdown-command-consumers',
    productionFile: 'packages/ui/src/product-menus/dropdown/index.tsx',
    reason:
      'Command semantics must preserve existing shell, disabled, selection and wheel behavior.',
    testFiles: [
      'packages/ui/src/product-menus/dropdown.test.tsx',
      'packages/ui/src/product-menus/dropdown/index.test.tsx',
      'packages/ui/src/product-menus/dropdown/wheel.test.tsx',
    ],
  },
  {
    owner: 'native-bookend-command-consumers',
    productionFile: 'apps/extension/src/video-editor/contracts/commands/project.ts',
    allowCrossOwner: true,
    reason:
      'The exact-snapshot command is admitted by project state and invoked through the inspector port.',
    testFiles: [
      'apps/extension/src/video-editor/project/state/actions.test.ts',
      'apps/extension/src/video-editor/project/state/insertion/bookend.test.ts',
      'apps/extension/src/video-editor/runtime/controller/store.test.tsx',
      'apps/extension/src/video-editor/workspace/sidebar/selection/inspection/scene-bookends.test.tsx',
    ],
  },
  {
    owner: 'native-bookend-port-consumers',
    productionFile: 'apps/extension/src/video-editor/contracts/controller-store.ts',
    allowCrossOwner: true,
    reason: 'Explicit controller projections must expose the command used by the Scene inspector.',
    testFiles: [
      'apps/extension/src/video-editor/runtime/controller/composition/provider.test.tsx',
      'apps/extension/src/video-editor/runtime/controller/store.test.tsx',
      'apps/extension/src/video-editor/workspace/sidebar/selection/inspection/scene-bookends.test.tsx',
    ],
  },
  {
    owner: 'video-composition-prefix-consumers',
    productionFile: 'apps/extension/src/features/video/project/timeline/composition-prefix.ts',
    allowCrossOwner: true,
    reason:
      'Whole-composition translation must preserve source clocks through Native reconciliation, \
history and persistence.',
    testFiles: [
      'apps/extension/src/features/video/project/timeline/composition-prefix.test.ts',
      'apps/extension/src/video-editor/project/state/insertion/bookend.test.ts',
      'apps/extension/src/video-editor/workspace/sidebar/selection/inspection/scene-bookends.test.tsx',
      'apps/extension/src/video-editor/workspace/sidebar/selection/inspection/scene-edges.test.tsx',
      'apps/extension/src/video-editor/runtime/controller/composition/provider.test.tsx',
      'apps/extension/src/video-editor/runtime/controller/store.test.tsx',
      'apps/extension/src/features/video/project/validation/root.test.ts',
      'apps/extension/src/features/video/project/comments/projection.test.ts',
      'apps/extension/src/features/video/project/text/projection.test.ts',
      'apps/extension/src/features/video/project/effect-instance/editing.test.ts',
      'apps/extension/src/video-editor/project/operations/source-timed-clips.test.ts',
      'apps/extension/src/video-editor/project/history/index.test.ts',
      'apps/extension/src/composition/persistence/projects/backup-restore.test.ts',
    ],
  },
  {
    owner: 'shared-camera-motion-blur-phases',
    productionFile: 'apps/extension/src/features/video/project/motion/blur.ts',
    allowCrossOwner: true,
    reason:
      'Shared authored camera exposure serves Gallery, Montage, restore and both render adapters.',
    testFiles: [
      'apps/extension/src/composition/persistence/projects/backup-restore.test.ts',
      'apps/extension/src/composition/persistence/projects/index.save.test.ts',
      'apps/extension/src/composition/persistence/projects/index.stale-save.test.ts',
      'apps/extension/src/features/video/composition/motion/blur.test.ts',
      'apps/extension/src/features/video/composition/motion/camera-interval.test.ts',
      'apps/extension/src/features/video/composition/motion/camera.test.ts',
      'apps/extension/src/features/video/composition/motion/index.performance.test.ts',
      'apps/extension/src/features/video/composition/motion/index.test.ts',
      'apps/extension/src/features/video/composition/motion/layer-camera.test.ts',
      'apps/extension/src/features/video/composition/motion/project-follow.test.ts',
      'apps/extension/src/features/video/composition/motion/resolution.test.ts',
      'apps/extension/src/features/video/composition/motion/utility-lanes.test.ts',
      'apps/extension/src/features/video/composition/motion/viewport-path.test.ts',
      'apps/extension/src/features/video/composition/timeline/render.test.ts',
      'apps/extension/src/features/video/project/camera/visibility.test.ts',
      'apps/extension/src/features/video/project/hydration/index.test.ts',
      'apps/extension/src/features/video/project/hydration/motion.test.ts',
      'apps/extension/src/features/video/project/library-source-removal.test.ts',
      'apps/extension/src/features/video/project/motion/blur.test.ts',
      'apps/extension/src/features/video/project/motion/index.test.ts',
      'apps/extension/src/features/video/project/motion/placement.test.ts',
      'apps/extension/src/features/video/project/motion/source-binding.test.ts',
      'apps/extension/src/features/video/project/mutation.test.ts',
      'apps/extension/src/features/video/project/scene/background-settings.test.ts',
      'apps/extension/src/features/video/project/timeline/track-audio.test.ts',
      'apps/extension/src/features/video/project/validation/project-domain-boundary.test.ts',
      'apps/extension/src/features/video/project/validation/root.test.ts',
      'apps/extension/src/features/video/review/advanced/motion-blur.test.ts',
      'apps/extension/src/features/video/review/advanced/zoom.test.ts',
      'apps/extension/src/features/video/review/validation.test.ts',
      'apps/extension/src/composition/video-review/zoom-editor.revision.test.tsx',
      'apps/extension/src/composition/video-review/zoom-inspector.test.tsx',
      'apps/extension/src/offscreen/project-export/render-composite.test.ts',
      'apps/extension/src/offscreen/project-export/renderer/frame.locked-overlays.motion-blur.test.ts',
      'apps/extension/src/offscreen/project-export/renderer/frame.test.ts',
      'apps/extension/src/video-editor/preview/stage/scene/locked-overlays-motion-blur.test.tsx',
      'apps/extension/src/workflows/video/native-composition/render-visual.test.tsx',
      'apps/extension/src/video-editor/project/state/clip-timeline/actions.test.ts',
      'apps/extension/src/video-editor/project/state/clip-timeline/split-partial.test.ts',
      'apps/extension/src/video-editor/project/state/clip-timeline/split-text.test.ts',
      'apps/extension/src/video-editor/project/state/effects.motion-blur.test.ts',
      'apps/extension/src/video-editor/project/state/effects.scoped-flow.test.ts',
      'apps/extension/src/video-editor/project/state/effects.test.ts',
      'apps/extension/src/video-editor/project/state/effects.utility-lanes.test.ts',
      'apps/extension/src/video-editor/workspace/sidebar/selection/inspection/motion.test.tsx',
      'apps/extension/src/video-editor/workspace/sidebar/selection/motion/actions.test.tsx',
      'apps/extension/src/video-editor/workspace/sidebar/selection/motion/fields.test.tsx',
    ],
  },

  {
    owner: 'edge-padded-background-blur',
    productionFile: 'apps/extension/src/features/video/composition/canvas/edge-padded-blur.ts',
    allowCrossOwner: true,
    reason: 'Shared filtering serves Gallery spotlight and scene backgrounds in both editors.',
    testFiles: [
      'apps/extension/src/features/video/composition/canvas/edge-padded-blur.test.ts',
      'apps/extension/src/workflows/video-review/scene-background.test.ts',
      'apps/extension/src/workflows/video-review/render-spotlight.test.ts',
      'apps/extension/src/workflows/video-review/render-settings.test.ts',
      'apps/extension/src/features/video/project/scene/background-settings.test.ts',
      'apps/extension/src/features/video/project/scene/background.test.ts',
      'apps/extension/src/features/video/project/validation/root.test.ts',
      'apps/extension/src/video-editor/runtime/controller/shared-actions.test.ts',
      'apps/extension/src/video-editor/workspace/sidebar/selection/scene-background/fields.test.tsx',
      'apps/extension/src/workflows/video/native-composition/canvas.test.tsx',
      'apps/extension/src/offscreen/project-export/renderer/background.test.ts',
      'apps/extension/src/features/video/project/library-source-removal.test.ts',
      'apps/extension/src/composition/persistence/media-library/delete-cascade.test.ts',
      'apps/extension/src/composition/persistence/projects/index.save.test.ts',
    ],
  },
  {
    owner: 'media-window-geometry',
    productionFile: 'apps/extension/src/features/video/project/window-geometry.ts',
    allowCrossOwner: true,
    reason:
      'Window geometry serves both editors, framing, crop/header rendering, source interactions and admission.',
    testFiles: [
      'apps/extension/src/workflows/video-review/presentation-frame.test.ts',
      'apps/extension/src/features/video/project/factories/clip.test.ts',
      'apps/extension/src/features/video/project/factories/framing-presets.test.ts',
      'apps/extension/src/features/video/review/advanced/scene.test.ts',
      'apps/extension/src/video-editor/project/state/clip-property/media-padding.test.ts',
      'apps/extension/src/video-editor/project/state/clip-property/constraints.test.ts',
      'apps/extension/src/video-editor/workspace/sidebar/selection/inputs/camera-layout.test.tsx',
      'apps/extension/src/video-editor/workspace/sidebar/selection/inputs/media-crop.test.tsx',
      'apps/extension/src/features/video/project/window-geometry.test.ts',
      'apps/extension/src/features/video/project/validation/root.test.ts',
      'apps/extension/src/features/video/project/validation/clips.test.ts',
      'apps/extension/src/features/video/composition/draw/fitted-media.test.ts',
      'apps/extension/src/features/video/composition/draw/media-shadow.test.ts',
      'apps/extension/src/features/video/composition/draw/window-header.test.ts',
      'apps/extension/src/features/video/composition/draw/visual.media-source.test.ts',
      'apps/extension/src/features/video/composition/timeline/frame/actions.test.ts',
      'apps/extension/src/features/video/composition/timeline/frame/cursor.test.ts',
      'apps/extension/src/features/video/composition/motion/camera-geometry.test.ts',
      'apps/extension/src/features/video/composition/motion/project-follow.test.ts',
      'apps/extension/src/features/video/composition/motion/spatial-projection-bounds.test.ts',
      'apps/extension/src/features/video/review/advanced/camera-geometry.test.ts',
      'apps/extension/src/features/video/review/advanced/scene-camera-plan.test.ts',
      'apps/extension/src/video-editor/project/state/clip-property/media-roundness.test.ts',
      'apps/extension/src/video-editor/project/state/clip-property/media-crop.test.ts',
      'apps/extension/src/video-editor/project/state/clip-property/media-shadow.test.ts',
      'apps/extension/src/video-editor/project/state/clip-timeline/split-partial.test.ts',
      'apps/extension/src/video-editor/workspace/sidebar/selection/inputs/media-frame.test.tsx',
      'apps/extension/src/composition/persistence/projects/index.save.test.ts',
    ],
  },
  {
    owner: 'montage-background-variants',
    productionFile: 'apps/extension/src/features/video/project/scene/background-settings.ts',
    allowCrossOwner: true,
    reason: 'Scene variants affect project admission, history, resources and both render adapters.',
    testFiles: [
      'apps/extension/src/features/video/project/scene/background-settings.test.ts',
      'apps/extension/src/features/video/project/library-source-removal.test.ts',
      'apps/extension/src/composition/persistence/media-library/delete-cascade.test.ts',
      'apps/extension/src/composition/persistence/media-library/delete-cascade.sources.test.ts',
      'apps/extension/src/composition/persistence/media-library/delete-cascade.scenario.test.ts',
      'apps/extension/src/features/video/project/media-usage.test.ts',
      'apps/extension/src/video-editor/project/state/actions.test.ts',
      'apps/extension/src/features/video/project/scene/background.test.ts',
      'apps/extension/src/features/video/project/scene/background-gradient.test.ts',
      'apps/extension/src/features/video/project/validation/root.test.ts',
      'apps/extension/src/features/video/project/validation/project.test.ts',
      'apps/extension/src/video-editor/runtime/controller/shared-actions.test.ts',
      'apps/extension/src/video-editor/runtime/commands/assets.test.tsx',
      'apps/extension/src/video-editor/workspace/sidebar/selection/scene-background/fields.test.tsx',
      'apps/extension/src/composition/persistence/projects/index.save.test.ts',
      'apps/extension/src/composition/persistence/media-library/dependencies.test.ts',
      'apps/extension/src/offscreen/project-export/media-loading/image.test.ts',
    ],
  },
  {
    owner: 'camera-window-link-admission',
    productionFile: 'apps/extension/src/features/video/composition/motion/project-follow.ts',
    reason: `Native follow admission serves full projects and exported fragments.
Both paths must apply the same expansion policy and conflict interval.`,
    testFiles: [
      'apps/extension/src/features/video/composition/motion/project-follow.test.ts',
      'apps/extension/src/features/video/composition/motion/source-window.test.ts',
    ],
  },
  {
    owner: 'camera-source-geometry',
    productionFile:
      'apps/extension/src/features/video/composition/motion/camera-source-geometry.ts',
    reason: 'Animated camera source bounds feed cursor rendering and continuous follow admission.',
    testFiles: [
      'apps/extension/src/features/video/composition/motion/camera-source-geometry.test.ts',
      'apps/extension/src/features/video/composition/motion/camera-geometry.test.ts',
      'apps/extension/src/features/video/composition/motion/project-follow.test.ts',
      'apps/extension/src/features/video/composition/timeline/frame/cursor.test.ts',
    ],
  },
  {
    owner: 'media-source-crop',
    productionFile: 'apps/extension/src/features/video/project/media-crop.ts',
    allowCrossOwner: true,
    reason:
      'Source crop feeds both editors, Montage schema, geometry, source interactions, commands and inspector.',
    testFiles: [
      'apps/extension/src/features/video/project/media-crop.test.ts',
      'apps/extension/src/features/video/project/validation/root.test.ts',
      'apps/extension/src/features/video/project/validation/clips.test.ts',
      'apps/extension/src/features/video/composition/draw/fitted-media.test.ts',
      'apps/extension/src/features/video/composition/draw/window-header.test.ts',
      'apps/extension/src/features/video/composition/draw/visual.media-source.test.ts',
      'apps/extension/src/features/video/composition/timeline/frame/actions.test.ts',
      'apps/extension/src/features/video/composition/timeline/frame/cursor.test.ts',
      'apps/extension/src/features/video/composition/motion/project-follow.test.ts',
      'apps/extension/src/features/video/composition/motion/camera-geometry.test.ts',
      'apps/extension/src/video-editor/project/state/clip-property/media-crop.test.ts',
      'apps/extension/src/video-editor/project/state/clip-timeline/split-partial.test.ts',
      'apps/extension/src/video-editor/workspace/sidebar/selection/inputs/media-crop.test.tsx',
      'apps/extension/src/video-editor/workspace/sidebar/selection/inputs/media-crop-preview.test.tsx',
      'apps/extension/src/features/video/review/advanced/canvas.test.ts',
      'apps/extension/src/features/video/review/advanced/scene.test.ts',
      'apps/extension/src/features/video/review/advanced/scene-camera-plan.test.ts',
      'apps/extension/src/composition/video-review/stage-geometry.test.tsx',
      'apps/extension/src/composition/video-review/source-crop-editor.test.tsx',
      'apps/extension/src/workflows/video-review/render-settings.test.ts',
    ],
  },
  {
    owner: 'camera-source-visibility',
    productionFile: 'apps/extension/src/features/video/project/camera/visibility.ts',
    allowCrossOwner: true,
    reason:
      'Source visibility affects both editor boundaries, camera commands, composition and inspector edits.',
    testFiles: [
      'apps/extension/src/features/video/project/validation/root.test.ts',
      'apps/extension/src/features/video/project/validation/clips.test.ts',
      'apps/extension/src/features/video/project/validation/project.test.ts',
      'apps/extension/src/features/video/project/camera/appearance.test.ts',
      'apps/extension/src/features/video/project/camera/animation.test.ts',
      'apps/extension/src/features/video/composition/draw/camera-appearance.test.ts',
      'apps/extension/src/features/video/composition/draw/visual.media-source.test.ts',
      'apps/extension/src/features/video/composition/draw/fitted-media.test.ts',
      'apps/extension/src/features/video/composition/draw/window-header.test.ts',
      'apps/extension/src/video-editor/workspace/sidebar/selection/inputs/camera-appearance.test.tsx',
      'apps/extension/src/video-editor/workspace/sidebar/selection/inputs/camera-crop-preview.test.tsx',
      'apps/extension/src/video-editor/project/state/clip-timeline/split-partial.test.ts',
      'apps/extension/src/features/video/project/timeline/track-audio.test.ts',
      'apps/extension/src/features/video/review/advanced/webcam.test.ts',
      'apps/extension/src/workflows/video-review/render-webcam.test.ts',
      'apps/extension/src/video-editor/preview/stage/point-overlay/index.test.tsx',
      'apps/extension/src/features/video/composition/timeline/frame/actions.test.ts',
      'apps/extension/src/features/video/project/effect-instance/apply-targets.test.ts',
      'apps/extension/src/video-editor/preview/stage/runtime/camera-transform.test.ts',
      'apps/extension/src/video-editor/project/state/clip-property/media-shadow.test.ts',
      'apps/extension/src/video-editor/project/state/clip-property/media-crop.test.ts',
      'apps/extension/src/features/video/project/camera/visibility.test.ts',
      'apps/extension/src/video-editor/workspace/sidebar/selection/inputs/camera-visibility.test.tsx',
      'apps/extension/src/video-editor/workspace/sidebar/selection/inspection/clip.test.tsx',
    ],
  },
  {
    owner: 'montage-camera-source-trajectory',
    productionFile: 'apps/extension/src/features/video/project/camera/animation.ts',
    allowCrossOwner: true,
    reason:
      'Camera trajectories and source crops share evaluation with inverse canvas edits and media commands.',
    testFiles: [
      'apps/extension/src/features/video/project/camera/animation.test.ts',
      'apps/extension/src/features/video/project/camera/appearance.test.ts',
      'apps/extension/src/features/video/composition/timeline/frame/actions.test.ts',
      'apps/extension/src/video-editor/project/state/clip-timeline/split-partial.test.ts',
      'apps/extension/src/video-editor/preview/stage/runtime/camera-transform.test.ts',
      'apps/extension/src/video-editor/project/state/clip-property/media-shadow.test.ts',
    ],
  },
  {
    owner: 'montage-media-shadow-color',
    productionFile: 'apps/extension/src/video-editor/project/state/clip-property/media.ts',
    allowCrossOwner: true,
    reason:
      'Media shadow commands affect schema admission, track copies, shared rendering and inspector routing.',
    testFiles: [
      'apps/extension/src/video-editor/project/state/clip-property/media-crop.test.ts',
      'apps/extension/src/video-editor/project/state/clip-property/media-padding.test.ts',
      'apps/extension/src/video-editor/project/state/clip-property/media-roundness.test.ts',
      'apps/extension/src/video-editor/project/state/clip-property/source-filters.test.ts',
      'apps/extension/src/video-editor/workspace/sidebar/selection/inputs/source-filters.test.tsx',
      'apps/extension/src/features/video/project/validation/root.test.ts',
      'apps/extension/src/features/video/project/validation/clips.test.ts',
      'apps/extension/src/features/video/project/hydration/clip.test.ts',
      'apps/extension/src/features/video/composition/draw/camera-appearance.test.ts',
      'apps/extension/src/features/video/composition/draw/visual.media-source.test.ts',
      'apps/extension/src/features/video/composition/draw/window-header.test.ts',
      'apps/extension/src/video-editor/project/state/clip-property/media-shadow.test.ts',
      'apps/extension/src/video-editor/project/state/clip-timeline/split-partial.test.ts',
      'apps/extension/src/video-editor/workspace/sidebar/selection/inputs/media-frame.test.tsx',
      'apps/extension/src/video-editor/project/state/actions.test.ts',
      'apps/extension/src/video-editor/runtime/controller/store.test.tsx',
      'apps/extension/src/video-editor/workspace/surface/sidebar-props.test.ts',
      'apps/extension/src/features/video/review/advanced/webcam.test.ts',
      'apps/extension/src/workflows/video-review/render-webcam.test.ts',
    ],
  },
  {
    owner: 'montage-camera-pixel-orientation',
    productionFile: 'apps/extension/src/features/video/project/camera/editing.ts',
    allowCrossOwner: true,
    reason:
      'Camera commands affect schema admission, clip copies, source pixels and inspector crops.',
    testFiles: [
      'apps/extension/src/features/video/project/validation/root.test.ts',
      'apps/extension/src/features/video/project/validation/clips.test.ts',
      'apps/extension/src/features/video/project/validation/project.test.ts',
      'apps/extension/src/features/video/project/camera/appearance.test.ts',
      'apps/extension/src/features/video/project/effect-instance/apply-targets.test.ts',
      'apps/extension/src/features/video/project/camera/animation.test.ts',
      'apps/extension/src/features/video/composition/draw/camera-appearance.test.ts',
      'apps/extension/src/features/video/composition/draw/visual.media-source.test.ts',
      'apps/extension/src/features/video/composition/draw/fitted-media.test.ts',
      'apps/extension/src/features/video/composition/timeline/frame/actions.test.ts',
      'apps/extension/src/video-editor/preview/stage/point-overlay/index.test.tsx',
      'apps/extension/src/features/video/composition/draw/window-header.test.ts',
      'apps/extension/src/video-editor/workspace/sidebar/selection/inputs/camera-appearance.test.tsx',
      'apps/extension/src/video-editor/workspace/sidebar/selection/inputs/camera-crop-preview.test.tsx',
      'apps/extension/src/video-editor/project/state/clip-timeline/split-partial.test.ts',
      'apps/extension/src/features/video/project/timeline/track-audio.test.ts',
      'apps/extension/src/features/video/review/advanced/webcam.test.ts',
      'apps/extension/src/workflows/video-review/render-webcam.test.ts',
    ],
  },
  {
    owner: 'shared-video-audio-fades',
    productionFile: 'apps/extension/src/features/video/audio/fades.ts',
    allowCrossOwner: true,
    reason: 'Fade geometry and limits affect Gallery and Montage authoring, preview and export.',
    testFiles: [
      'apps/extension/src/features/video/audio/fades.test.ts',
      'apps/extension/src/features/video/review/advanced/audio.test.ts',
      'apps/extension/src/features/video/review/advanced/audio-plan.test.ts',
      'apps/extension/src/features/video/review/advanced/advanced-state.test.ts',
      'apps/extension/src/features/video/project/timeline/presentation.test.ts',
      'apps/extension/src/composition/video-review/audio-editor.test.tsx',
      'apps/extension/src/video-editor/project/state/clip-property/timing.test.ts',
      'apps/extension/src/video-editor/workspace/sidebar/selection/inputs/clip-timing.test.tsx',
      'apps/extension/src/video-editor/workspace/sidebar/selection/inputs/timing-fields.test.tsx',
      'apps/extension/src/offscreen/project-export/offline-audio/clip-audio/collect.test.ts',
      'apps/extension/src/offscreen/project-export/offline-audio/mix/schedule.test.ts',
      'apps/extension/src/workflows/video-review/audio-render.test.ts',
    ],
  },

  {
    owner: 'montage-audio-track-master',
    productionFile: 'apps/extension/src/features/video/project/timeline/track-audio.ts',
    allowCrossOwner: true,
    reason:
      'Track masters affect admission, hydration, preview, scene response, export and mounted history.',
    testFiles: [
      'apps/extension/src/features/video/project/timeline/track-audio.test.ts',
      'apps/extension/src/features/video/project/validation/tracks.test.ts',
      'apps/extension/src/features/video/project/validation/root.test.ts',
      'apps/extension/src/features/video/project/mutation.test.ts',
      'apps/extension/src/features/video/project/scene/background-audio.test.ts',
      'apps/extension/src/features/video/project/timeline/original-audio.test.ts',
      'apps/extension/src/offscreen/project-export/offline-audio/clip-audio/collect.test.ts',
      'apps/extension/src/offscreen/project-export/offline-audio/mix/schedule.test.ts',
      'apps/extension/src/video-editor/preview/stage/runtime/audio.test.tsx',
      'apps/extension/src/video-editor/preview/stage/runtime/playback/audio-graph.test.ts',
      'apps/extension/src/video-editor/workspace/sidebar/selection/track/sections.test.tsx',
      'apps/extension/src/video-editor/project/state/clip-timeline/split-text.test.ts',
    ],
  },
  {
    owner: 'montage-original-audio-authoring-consumers',
    productionFile: 'apps/extension/src/features/video/project/timeline/original-audio.ts',
    reason:
      'Original audio identities and track gates affect authoring, preview, export and source editing.',
    testFiles: [
      'apps/extension/src/features/video/project/timeline/original-audio.test.ts',
      'apps/extension/src/features/video/project/text/authoring.test.ts',
      'apps/extension/src/features/video/project/timeline/presentation.test.ts',
      'apps/extension/src/features/video/project/scene/background-audio.test.ts',
      'apps/extension/src/features/video/project/timeline/overwrite.helpers.test.ts',
      'apps/extension/src/offscreen/project-export/offline-audio/clip-audio/collect.test.ts',
      'apps/extension/src/offscreen/project-export/offline-audio/mix/schedule.test.ts',
      'apps/extension/src/video-editor/project/state/clip-timeline/split-text.test.ts',
    ],
  },
  {
    owner: 'montage-original-audio-placement-controls',
    productionFile:
      'apps/extension/src/video-editor/workspace/sidebar/selection/inspection/text-voice.tsx',
    reason: 'The speech panel composes original source selection with mounted placement and Apply.',
    testFiles: [
      'apps/extension/src/video-editor/workspace/sidebar/selection/inputs/original-audio.test.tsx',
      'apps/extension/src/video-editor/runtime/session/text-voice.test.tsx',
    ],
  },
  {
    owner: 'source-audio-attenuation-consumers',
    productionFile: 'apps/extension/src/features/video/audio/source-attenuation.ts',
    reason: 'The shared interval policy must preserve Gallery projection, rendering and export.',
    testFiles: [
      'apps/extension/src/features/video/audio/source-attenuation.test.ts',
      'apps/extension/src/features/video/review/advanced/original-audio-mutes.test.ts',
      'apps/extension/src/features/video/review/advanced/effective.test.ts',
      'apps/extension/src/workflows/video-review/audio-render.test.ts',
      'apps/extension/src/workflows/video-review/export-lifecycle-audio.test.ts',
    ],
  },
  {
    owner: 'montage-composite-audio-consumers',
    allowCrossOwner: true,
    productionFile: 'apps/extension/src/features/video/project/timeline/presentation.gain.ts',
    reason:
      'Canonical gain drives preview, scene response, offline mixing and realtime export after \
unchanged project admission.',
    testFiles: [
      'apps/extension/src/features/video/project/timeline/audio.test.ts',
      'apps/extension/src/features/video/project/timeline/track-audio.test.ts',
      'apps/extension/src/features/video/project/hydration/clip.test.ts',
      'apps/extension/src/features/video/project/hydration/index.test.ts',
      'apps/extension/src/composition/persistence/project-export-inputs/index.test.ts',
      'apps/extension/src/offscreen/project-export/offline-audio/clip-audio/collect.test.ts',
      'apps/extension/src/offscreen/project-export/offline-audio/mix/schedule.test.ts',
      'apps/extension/src/offscreen/project-export/media-playback/playback.test.ts',
      'apps/extension/src/video-editor/preview/stage/runtime/audio.test.tsx',
      'apps/extension/src/features/video/project/timeline/original-audio.test.ts',
      'apps/extension/src/features/video/project/timeline/presentation.test.ts',
      'apps/extension/src/features/video/project/timeline/presentation.transitions.test.ts',
      'apps/extension/src/features/video/project/scene/background-audio.test.ts',
    ],
  },
  {
    owner: 'preference-initialization-consumer',
    productionFile:
      'apps/extension/src/composition/persistence/infrastructure/preference-service/browser-io.ts',
    allowCrossOwner: true,
    reason:
      'Locale initialization proves conditional writes, failure, and ordering with user choices and erasure.',
    testFiles: [
      'apps/extension/src/composition/persistence/infrastructure/preference-service/accessors.test.ts',
      'apps/extension/src/composition/persistence/infrastructure/preference-service/helpers.test.ts',
      'apps/extension/src/composition/persistence/infrastructure/preference-service/index.test.ts',
      'apps/extension/src/platform/i18n/locale/initialization.test.ts',
    ],
  },
  {
    owner: 'video-review-local-session-reset',
    productionFile: 'apps/extension/src/workflows/video-review/local-session.ts',
    reason: 'Local reset candidates use session reset, queue, history and snapshot CAS proof.',
    testFiles: [
      'apps/extension/src/workflows/video-review/local-session.test.ts',
      'apps/extension/src/workflows/video-review/session.reset.test.ts',
      'apps/extension/src/workflows/video-review/session.test.ts',
      'apps/extension/src/workflows/video-review/session.history-start.test.ts',
      'apps/extension/src/composition/persistence/review-workspaces/store.test.ts',
    ],
  },
  {
    owner: 'shared-paint-selector-editor',
    productionFile: 'apps/extension/src/ui/paint-selector/editor-content.tsx',
    reason:
      'The selector integration tests exercise solid and gradient stop editing, preview, alpha and cancellation.',
    testFiles: [
      'apps/extension/src/ui/paint-selector/index.test.tsx',
      'apps/extension/src/ui/paint-selector/popup.test.tsx',
    ],
  },
  {
    owner: 'gradient-template-save',
    productionFile: 'apps/extension/src/ui/paint-selector/template-save.tsx',
    reason: 'The template panel suite operates the save field, retry and keyboard dismissal.',
    testFiles: ['apps/extension/src/ui/paint-selector/template-panel.test.tsx'],
  },
  {
    owner: 'surface-style-editor-fields',
    productionFile: 'apps/extension/src/ui/surface-style-selector/editor-panel.tsx',
    reason: 'The surface selector suite operates the editor and verifies its active draft.',
    testFiles: ['apps/extension/src/ui/surface-style-selector/index.test.tsx'],
  },
  {
    owner: 'watermark-inspector-fields',
    productionFile: 'apps/extension/src/ui/watermark/controls.tsx',
    reason: 'The watermark inspector suite operates exact numeric entry, opacity and preview.',
    testFiles: ['apps/extension/src/ui/watermark/inspector.test.tsx'],
  },
  {
    owner: 'shared-paint-selector-trigger',
    productionFile: 'apps/extension/src/ui/paint-selector/trigger.tsx',
    reason:
      'Trigger variants, expansion, cancellation and focus restoration use the selector integration suite.',
    testFiles: ['apps/extension/src/ui/paint-selector/index.test.tsx'],
  },
  {
    owner: 'cursor-timeline-consumers',
    productionFile: 'apps/extension/src/features/video/project/cursor-focus-path/timeline.ts',
    reason:
      'Shared cursor controls and the standalone timeline prove picking and projected navigation.',
    testFiles: [
      'apps/extension/src/ui/cursor-focus-timeline-keys.test.tsx',
      'apps/extension/src/video-editor/timeline/project/effect-lanes/cursor-focus-keys.test.tsx',
    ],
  },
  {
    owner: 'review-audio-runtime-consumers',
    productionFile: 'apps/extension/src/composition/video-review/use-review-audio-runtime.ts',
    reason:
      'Playback preparation and queued audio lifetime use both runtime and action-audio suites.',
    testFiles: [
      'apps/extension/src/composition/video-review/use-review-audio-runtime.test.tsx',
      'apps/extension/src/composition/video-review/use-review-action-audio-runtime.test.tsx',
    ],
  },
  {
    owner: 'project-cursor-focus-consumers',
    productionFile: 'apps/extension/src/features/video/project/cursor-focus-path/projection.ts',
    reason:
      'Existing handoff and editor suites prove source projection, anchors and retained edits.',
    testFiles: [
      'apps/extension/src/features/video/review/standalone-interactions.test.ts',
      'apps/extension/src/video-editor/project/state/effects.cursor.test.ts',
    ],
  },
  {
    owner: 'review-cursor-focus-consumers',
    productionFile: 'apps/extension/src/features/video/review/advanced/cursor-focus-path.ts',
    reason:
      'Handoff and camera suites prove retained anchors, cropped observations and continuity.',
    testFiles: [
      'apps/extension/src/features/video/review/standalone-interactions.test.ts',
      'apps/extension/src/features/video/review/advanced/scene-camera-plan.test.ts',
    ],
  },
  {
    owner: 'review-scene-camera-consumers',
    productionFile: 'apps/extension/src/features/video/review/advanced/scene.ts',
    reason: 'Camera-plan consumers prove output fitting and link-gap rejection.',
    testFiles: ['apps/extension/src/features/video/review/advanced/scene-camera-plan.test.ts'],
  },
  {
    owner: 'review-project-concurrency',
    productionFile:
      'apps/extension/src/composition/persistence/review-workspaces/project-commands.ts',
    reason: 'Real writer tests prevent deleted content from returning after purge and recreation.',
    testFiles: [
      'apps/extension/src/composition/persistence/review-workspaces/sync-capture.test.ts',
      'apps/extension/src/composition/persistence/review-workspaces/store.test.ts',
      'apps/extension/src/workflows/video-review/session.project-purge.test.ts',
      'apps/extension/src/composition/video-review/use-session.purge.test.tsx',
    ],
  },
  {
    owner: 'review-edit-history-inspector',
    productionFile: 'apps/extension/src/composition/video-review/edit-history.tsx',
    reason:
      'Mounted Gallery tests cover menu entry, cursor selection, reset, and failed save retry.',
    testFiles: [
      'apps/extension/src/composition/video-review/index.test.tsx',
      'apps/extension/src/composition/video-review/review-reset.test.tsx',
    ],
  },
  {
    owner: 'review-workspace-history-cursor',
    productionFile:
      'apps/extension/src/composition/persistence/review-workspaces/history-cursor.ts',
    reason: 'Session and store tests prove retained step identity, cursor ordering, and rollback.',
    testFiles: [
      'apps/extension/src/workflows/video-review/session.history-start.test.ts',
      'apps/extension/src/composition/persistence/review-workspaces/store.history-start.test.ts',
    ],
  },
  {
    owner: 'review-workspace-concurrency',
    productionFile: 'apps/extension/src/composition/persistence/review-workspaces/store.ts',
    reason:
      'Real writer and session tests prove purge/recreation, failed save retry and late ACKs.',
    testFiles: [
      'apps/extension/src/composition/persistence/review-workspaces/sync-capture.test.ts',
      'apps/extension/src/composition/persistence/review-workspaces/store-history-retention.test.ts',
      'apps/extension/src/composition/persistence/review-workspaces/store.history-start.test.ts',
      'apps/extension/src/workflows/video-review/session-buffer-autosave.test.ts',
      'apps/extension/src/workflows/video-review/session.autosave.test.ts',
      'apps/extension/src/workflows/video-review/session.project-purge.test.ts',
      'apps/extension/src/composition/video-review/use-session.purge.test.tsx',
    ],
  },
  {
    owner: 'asset-reader-concurrency',
    productionFile: 'apps/extension/src/composition/persistence/assets/resource-sessions.ts',
    reason: 'Real writer tests prevent deleted content from returning after purge and recreation.',
    testFiles: [
      'apps/extension/src/workflows/video-review/session.project-purge.test.ts',
      'apps/extension/src/composition/video-review/use-session.purge.test.tsx',
    ],
  },
  {
    owner: 'review-session-concurrency',
    productionFile: 'apps/extension/src/workflows/video-review/session.ts',
    reason:
      'Local acceptance, publication recovery and native purge share the session writer lifetime.',
    testFiles: [
      'apps/extension/src/workflows/video-review/session.project-purge.test.ts',
      'apps/extension/src/workflows/video-review/session-buffer-autosave.test.ts',
      'apps/extension/src/workflows/video-review/session.autosave.test.ts',
      'apps/extension/src/workflows/video-review/session.checkpoint-publication.test.ts',
      'apps/extension/src/workflows/video-review/session.checkpoint-receipt.test.ts',
      'apps/extension/src/workflows/video-review/session.test.ts',
      'apps/extension/src/workflows/video-review/session.reset.test.ts',
      'apps/extension/src/workflows/video-review/session.history-start.test.ts',
    ],
  },
  {
    owner: 'review-loading-concurrency',
    productionFile: 'apps/extension/src/composition/video-review/use-session.ts',
    reason: 'Real writer tests prevent deleted content from returning after purge and recreation.',
    testFiles: [
      'apps/extension/src/composition/video-review/use-session.purge.test.tsx',
      'apps/extension/src/composition/video-review/use-session.loaded.test.tsx',
      'apps/extension/src/composition/video-review/use-session.resources.test.tsx',
      'apps/extension/src/composition/persistence/review-workspaces/store.test.ts',
    ],
  },
  {
    owner: 'background-review-audio-authorization',
    productionFile: 'apps/extension/src/background/ai/audio/authorization.ts',
    reason: `Sender, durable source selection, native ranges and transcript scope are checked by
      the authorization and provider request consumer suites.`,
    testFiles: [
      'apps/extension/src/background/ai/audio/authorization.test.ts',
      'apps/extension/src/background/ai/audio/authorization.source.test.ts',
      'apps/extension/src/background/ai/audio/authorization.project.test.ts',
      'apps/extension/src/background/ai/audio/authorization.project-text.test.ts',
      'apps/extension/src/background/ai/audio/chat-transcription.test.ts',
      'apps/extension/src/background/ai/audio/model-config.test.ts',
    ],
  },
  {
    owner: 'indexed-db-usage-index-estimation',
    productionFile:
      'apps/extension/src/composition/persistence/infrastructure/indexed-db/usage-index-migration.ts',
    reason: `The schema admission and usage-index upgrade suites execute estimation through the
      registered migration, including source failure and alias cursor validation.`,
    testFiles: [
      'apps/extension/src/composition/persistence/infrastructure/indexed-db/schema-contracts.test.ts',
      'apps/extension/src/composition/persistence/infrastructure/indexed-db/upgrade/usage-index.test.ts',
    ],
  },
  {
    owner: 'video-review-session-durable-access',
    productionFile: 'apps/extension/src/workflows/video-review/session-durable-access.ts',
    reason: `The session suites exercise source/revision CAS, autosave, reset, retained history,
      speech receipts and annotation acquisition through the owning session.`,
    testFiles: [
      'apps/extension/src/workflows/video-review/session.project-purge.test.ts',
      'apps/extension/src/workflows/video-review/session.test.ts',
      'apps/extension/src/workflows/video-review/session.autosave.test.ts',
      'apps/extension/src/workflows/video-review/session.reset.test.ts',
      'apps/extension/src/workflows/video-review/session.history-start.test.ts',
      'apps/extension/src/workflows/video-review/local-session.test.ts',
      'apps/extension/src/workflows/video-review/speech-publication.test.ts',
      'apps/extension/src/workflows/video-review/speech-publication-state.test.ts',
      'apps/extension/src/workflows/video-review/annotation-acquisition.test.ts',
    ],
  },
  {
    owner: 'video-review-session-private-contracts',
    productionFile: 'apps/extension/src/workflows/video-review/session-types.ts',
    reason: `Private session state and persistence contracts are consumed by the session and
      durable-access suites; this module has no independent runtime.`,
    testFiles: [
      'apps/extension/src/workflows/video-review/session.test.ts',
      'apps/extension/src/workflows/video-review/session.autosave.test.ts',
      'apps/extension/src/workflows/video-review/session.reset.test.ts',
      'apps/extension/src/workflows/video-review/session.history-start.test.ts',
      'apps/extension/src/workflows/video-review/local-session.test.ts',
      'apps/extension/src/workflows/video-review/speech-publication.test.ts',
      'apps/extension/src/workflows/video-review/speech-publication-state.test.ts',
      'apps/extension/src/workflows/video-review/annotation-acquisition.test.ts',
    ],
  },
  {
    owner: 'scenario-content-capture-transport',
    productionFile: 'apps/extension/src/content/overlay/scenario/runtime/transport/capture.ts',
    reason: 'The transport suite executes capture messaging and its content intent boundary.',
    testFiles: ['apps/extension/src/content/overlay/scenario/runtime/transport.test.ts'],
  },
  {
    owner: 'scenario-content-step-transport',
    productionFile: 'apps/extension/src/content/overlay/scenario/runtime/transport/steps.ts',
    reason: 'The transport suite executes save, delete and move message contracts.',
    testFiles: ['apps/extension/src/content/overlay/scenario/runtime/transport.test.ts'],
  },
  {
    owner: 'video-stage-point-overlay',
    productionFile: 'apps/extension/src/video-editor/preview/stage/point-overlay/helpers.ts',
    reason:
      'Mounted point, drag and stage tests exercise placement, projection and displayed-frame visibility.',
    testFiles: [
      'apps/extension/src/video-editor/preview/stage/point-overlay/index.test.tsx',
      'apps/extension/src/video-editor/preview/stage/point-overlay/motion-focus-drag.test.tsx',
      'apps/extension/src/video-editor/preview/stage/canvas/root.test.tsx',
    ],
  },
  {
    owner: 'video-project-source-clocks',
    productionFile: 'apps/extension/src/features/video/project/timeline/rate.ts',
    allowCrossOwner: true,
    reason:
      'Clip edits, camera layout and the Native preview and export readers exercise the same retained clocks.',
    testFiles: [
      'apps/extension/src/features/video/project/camera/animation.test.ts',
      'apps/extension/src/features/video/project/camera/split.test.ts',
      'apps/extension/src/features/video/project/action-occurrences.test.ts',
      'apps/extension/src/video-editor/project/operations/source-timed-clips.test.ts',
      'apps/extension/src/video-editor/project/state/clip-timeline/playback-window.test.ts',
      'apps/extension/src/video-editor/project/state/clip-property/timing.test.ts',
      'apps/extension/src/workflows/video/native-composition/source-frames.test.ts',
      'apps/extension/src/workflows/video-review/decoded-video-sample.test.ts',
    ],
  },
  {
    owner: 'video-editor-playback-shortcuts',
    productionFile: 'apps/extension/src/video-editor/runtime/session/playback/shortcuts.ts',
    reason: 'Shortcut suites cover effect deletion and the complete keyboard routing surface.',
    testFiles: [
      'apps/extension/src/video-editor/runtime/session/playback.effect-instance-delete.test.tsx',
      'apps/extension/src/video-editor/runtime/session/playback.space-intercept.test.tsx',
    ],
  },
  {
    owner: 'video-editor-playback-preparation',
    productionFile: 'apps/extension/src/video-editor/runtime/session/playback/prepare.ts',
    reason:
      'Mounted transport and stage tests exercise pause, pending preparation and displayed-frame edits.',
    testFiles: [
      'apps/extension/src/video-editor/runtime/session/playback/index.test.tsx',
      'apps/extension/src/video-editor/runtime/session/playback.prepare-rejection.test.tsx',
      'apps/extension/src/video-editor/runtime/session/playback.rerender.test.tsx',
      'apps/extension/src/video-editor/preview/stage/runtime/controller.test.tsx',
    ],
  },
  {
    owner: 'video-editor-playback-preparation',
    productionFile:
      'apps/extension/src/video-editor/runtime/session/playback/preparation-runtime.ts',
    reason:
      'Transport tests cover clock settlement, cancellation and seek. Stage tests commit the displayed pose.',
    testFiles: [
      'apps/extension/src/video-editor/runtime/session/playback/index.test.tsx',
      'apps/extension/src/video-editor/runtime/session/playback.prepare-rejection.test.tsx',
      'apps/extension/src/video-editor/runtime/session/playback.rerender.test.tsx',
      'apps/extension/src/video-editor/preview/stage/runtime/controller.test.tsx',
    ],
  },
  {
    owner: 'settings-transfer-workflow',
    productionPrefix: 'apps/extension/src/workflows/settings-transfer/',
    exclusive: true,
    reason:
      'Settings transfer behavior is exercised by its owner-local package and registry suites.',
    testFiles: [
      'apps/extension/src/workflows/settings-transfer/planner.test.ts',
      'apps/extension/src/workflows/settings-transfer/registry.test.ts',
      'apps/extension/src/workflows/settings-transfer/selection.test.ts',
      'apps/extension/src/workflows/settings-transfer/settings-coverage.test.ts',
      'apps/extension/src/workflows/settings-transfer/domain-parser.test.ts',
      'apps/extension/src/workflows/settings-transfer/node-projection.test.ts',
    ],
  },
  {
    owner: 'settings-transfer-persistence',
    productionPrefix: 'apps/extension/src/composition/persistence/settings-transfer/',
    reason:
      'Transfer storage owns actual apply, compensation and readback under the existing mutation barrier.',
    testFiles: [
      'apps/extension/src/composition/persistence/settings-transfer/read.test.ts',
      'apps/extension/src/composition/persistence/settings-transfer/apply.test.ts',
      'apps/extension/src/composition/persistence/settings-transfer/apply-ai-configuration.test.ts',
      'apps/extension/src/composition/persistence/settings-transfer/page-launch-apply.integration.test.ts',
      'apps/extension/src/composition/persistence/infrastructure/mutation-barrier.test.ts',
      'apps/extension/src/composition/persistence/settings/coordination.test.ts',
    ],
  },
  {
    owner: 'background-service-worker-entrypoint',
    productionFile: 'apps/extension/src/background/index.ts',
    reason: 'The service-worker entrypoint is exercised by its bounded runtime bootstrap suite.',
    testFiles: ['apps/extension/src/background/runtime/bootstrap/index.test.ts'],
  },
  {
    owner: 'offscreen-sync-executor-test-fixture',
    productionFile: 'apps/extension/src/offscreen/sync-connection/test-support/executor.ts',
    reason: 'Queue, workspace and product executor suites exercise the shared controlled fixture.',
    testFiles: [
      'apps/extension/src/offscreen/sync-connection/executor.test.ts',
      'apps/extension/src/offscreen/sync-connection/executor-product.test.ts',
    ],
  },
  {
    owner: 'offscreen-document-entrypoint',
    productionFile: 'apps/extension/src/offscreen/offscreen.ts',
    reason: 'The offscreen entrypoint is exercised by its bounded runtime entrypoint suite.',
    testFiles: ['apps/extension/src/offscreen/runtime/entrypoint.test.ts'],
  },
  {
    owner: 'common-secret-unlock-request-store',
    productionFile:
      'apps/extension/src/composition/persistence/secret-protection/secret-unlock-requests.store.ts',
    exclusive: true,
    allowCrossOwner: true,
    reason: 'Secret-unlock records require storage lifecycle and protected-provider route proof.',
    testFiles: [
      'apps/extension/src/composition/persistence/secret-protection/secret-unlock-requests.store.test.ts',
      'apps/extension/src/background/ai/settings/secret-unlock-route.review-text.test.ts',
      'apps/extension/src/background/ai/settings/secret-unlock-route.lifecycle.test.ts',
      'apps/extension/src/background/ai/settings/authorization/secret-unlock.test.ts',
    ],
  },
  {
    owner: 'common-secret-unlock-request-parser',
    productionFile:
      'apps/extension/src/composition/persistence/secret-protection/secret-unlock-requests.parser.ts',
    exclusive: true,
    allowCrossOwner: true,
    reason:
      'Secret-unlock admission requires storage lifecycle and protected-provider route proof.',
    testFiles: [
      'apps/extension/src/composition/persistence/secret-protection/secret-unlock-requests.store.test.ts',
      'apps/extension/src/background/ai/settings/secret-unlock-route.review-text.test.ts',
      'apps/extension/src/background/ai/settings/secret-unlock-route.lifecycle.test.ts',
      'apps/extension/src/background/ai/settings/authorization/secret-unlock.test.ts',
    ],
  },
  {
    owner: 'indexed-db-core',
    productionFile: 'apps/extension/src/composition/persistence/infrastructure/indexed-db/core.ts',
    exclusive: true,
    reason: 'IndexedDB schema and upgrade authority are exercised by the owner-local core suite.',
    testFiles: [
      'apps/extension/src/composition/persistence/infrastructure/indexed-db/core.test.ts',
      'apps/extension/src/composition/persistence/infrastructure/indexed-db/core.lock.test.ts',
      'apps/extension/src/composition/persistence/infrastructure/indexed-db/core.recovery.test.ts',
    ],
  },
  {
    owner: 'media-hub-references',
    productionFile: 'apps/extension/src/features/media-hub/references.ts',
    exclusive: true,
    reason: 'Media reference projection is exercised by its owner-local mixed-source suite.',
    testFiles: ['apps/extension/src/features/media-hub/references.test.ts'],
  },
  {
    owner: 'extension-editor-navigation',
    productionFile: 'apps/extension/src/platform/navigation/extension-pages/editor.ts',
    exclusive: true,
    reason: 'Canonical editor URL construction is exercised by the owner-local URL suite.',
    testFiles: ['apps/extension/src/platform/navigation/extension-pages/editor.test.ts'],
  },
  {
    owner: 'scenario-persistence-contracts',
    productionFile: 'apps/extension/src/composition/persistence/scenario/contracts.ts',
    allowCrossOwner: true,
    reason:
      'Scenario persistence record contracts are exercised through the project read-guard boundary suite.',
    testFiles: ['apps/extension/src/composition/persistence/projects/index.read-guards.test.ts'],
  },
  {
    owner: 'scenario-persistence-read-guards',
    productionFile: 'apps/extension/src/composition/persistence/scenario/read-guards.ts',
    allowCrossOwner: true,
    reason:
      'Scenario record parsers are exercised by the project persistence read-guard boundary suite.',
    testFiles: ['apps/extension/src/composition/persistence/projects/index.read-guards.test.ts'],
  },
  {
    owner: 'editor-bootstrap-contract',
    productionFile: 'apps/extension/src/features/editor/contracts/bootstrap.ts',
    allowCrossOwner: true,
    reason:
      'The editor bootstrap contract is exercised through the workflow owner that consumes and assembles it.',
    testFiles: ['apps/extension/src/workflows/editor/bootstrap/index.test.ts'],
  },
  {
    owner: 'highlighter-auto-blur-contract',
    productionFile: 'apps/extension/src/features/highlighter/contracts/auto-blur.ts',
    reason:
      'Auto-blur category order and contract constants are exercised by storage parsing and selection behavior suites.',
    testFiles: [
      'apps/extension/src/content/overlay/auto-blur/persistence/index.test.ts',
      'apps/extension/src/content/selection/auto-blur-runtime/match-selection.test.ts',
    ],
  },
  {
    owner: 'content-auto-blur-controller',
    productionPrefix: 'apps/extension/src/content/overlay/auto-blur/controller/',
    exclusive: true,
    reason:
      'Auto-blur session transitions, effects, and workflows have one owner-level behavior suite.',
    testFiles: ['apps/extension/src/content/overlay/auto-blur/controller/index.test.tsx'],
  },
  {
    owner: 'content-ai-pick-submit-feedback-predecessor',
    productionFile: 'apps/extension/src/content/overlay/ai/pick/controller/submit/feedback.ts',
    exclusive: true,
    allowMissingProductionTarget: true,
    reason: 'The apply transaction covers the removed feedback leaf and its visible outcomes.',
    testFiles: ['apps/extension/src/content/overlay/ai/pick/controller/submit/apply.test.ts'],
  },
  {
    owner: 'content-ai-pick-submit-types-predecessor',
    productionFile: 'apps/extension/src/content/overlay/ai/pick/controller/submit/types.ts',
    exclusive: true,
    allowMissingProductionTarget: true,
    reason:
      'The removed local type bag is covered by the narrowed apply, submit, and request owner contracts.',
    testFiles: [
      'apps/extension/src/content/overlay/ai/pick/controller/submit/apply.test.ts',
      'apps/extension/src/content/overlay/ai/pick/controller/submit/index.test.ts',
      'apps/extension/src/content/overlay/ai/pick/controller/submit/request.test.ts',
    ],
  },
  {
    owner: 'content-design-review-popover',
    productionPrefix: 'apps/extension/src/content/overlay/design-review/popover/',
    exclusive: true,
    reason: 'Direct proof covers review controls, settings, autosave, and the closed popover.',
    testFiles: [
      'apps/extension/src/content/overlay/design-review/popover/comment.test.tsx',
      'apps/extension/src/content/overlay/design-review/popover/view.test.tsx',
    ],
  },
  {
    owner: 'content-design-review-feedback-controls',
    productionFile: 'apps/extension/src/content/overlay/design-review/feedback-panel/controls.tsx',
    exclusive: true,
    reason:
      'The feedback-panel surface suite proves search and filter controls in their rendered owner composition.',
    testFiles: ['apps/extension/src/content/overlay/design-review/feedback-panel/view.test.tsx'],
  },
  {
    owner: 'content-design-review-feedback-list',
    productionFile: 'apps/extension/src/content/overlay/design-review/feedback-panel/list.tsx',
    exclusive: true,
    reason:
      'The feedback-panel surface suite proves list, preview, summary, and empty-result states.',
    testFiles: [
      'apps/extension/src/content/overlay/design-review/feedback-panel/view.test.tsx',
      'apps/extension/src/content/overlay/design-review/feedback-panel/list.privacy.test.tsx',
    ],
  },
  {
    owner: 'content-design-review-appearance',
    productionFile:
      'apps/extension/src/content/overlay/design-review/settings/sections/appearance.tsx',
    exclusive: true,
    reason:
      'The direct appearance suite proves color and shadow remain while asset and gradient inputs are retired.',
    testFiles: [
      'apps/extension/src/content/overlay/design-review/settings/appearance-fields.test.tsx',
    ],
  },
  {
    owner: 'content-design-review-layout-settings',
    productionFile: 'apps/extension/src/content/overlay/design-review/settings/sections/frame.tsx',
    exclusive: true,
    reason: 'The settings suite covers localized size, spacing, width, and height controls.',
    testFiles: ['apps/extension/src/content/overlay/design-review/settings/view.test.tsx'],
  },
  {
    owner: 'content-design-review-text-settings',
    productionFile: 'apps/extension/src/content/overlay/design-review/settings/sections/text.tsx',
    exclusive: true,
    reason: 'The settings suite covers default text controls and selected-section replacement.',
    testFiles: ['apps/extension/src/content/overlay/design-review/settings/view.test.tsx'],
  },
  {
    owner: 'content-design-review-view-contract',
    productionFile: 'apps/extension/src/content/overlay/design-review/types.ts',
    exclusive: true,
    reason: 'Popover and settings suites cover the shared review action and view-state contract.',
    testFiles: [
      'apps/extension/src/content/overlay/design-review/popover/view.test.tsx',
      'apps/extension/src/content/overlay/design-review/settings/view.test.tsx',
    ],
  },
  {
    owner: 'content-design-review-surface',
    productionFile: 'apps/extension/src/content/overlay/design-review/view.tsx',
    exclusive: true,
    reason:
      'The surface suite proves the extension-owned composition retains both review markers and the active popover.',
    testFiles: ['apps/extension/src/content/overlay/design-review/view.test.tsx'],
  },
  {
    owner: 'content-design-review-record',
    productionFile: 'apps/extension/src/content/overlay/design-review/runtime/record.ts',
    exclusive: true,
    reason:
      'The record suite covers metadata, serialization, deletion, rollback, and history restore.',
    testFiles: ['apps/extension/src/content/overlay/design-review/runtime/comment.test.ts'],
  },
  {
    owner: 'content-design-review-picker',
    productionFile: 'apps/extension/src/content/selection/design-review/picker.ts',
    exclusive: true,
    reason:
      'The picker suite covers shadow and iframe selection, fallback, and extension-UI exclusion.',
    testFiles: ['apps/extension/src/content/selection/design-review/picker.test.ts'],
  },
  {
    owner: 'content-design-review-mode',
    productionFile: 'apps/extension/src/content/selection/design-review/mode.ts',
    exclusive: true,
    reason: 'The mode suite covers activation, sibling exclusion, selection, and deactivation.',
    testFiles: ['apps/extension/src/content/selection/design-review/mode.test.ts'],
  },
  {
    owner: 'content-design-review-frame',
    productionFile: 'apps/extension/src/content/selection/design-review/frame.ts',
    exclusive: true,
    reason:
      'The frame suite proves exact absolute geometry and the frozen two-pixel black outline.',
    testFiles: ['apps/extension/src/content/selection/design-review/frame.test.ts'],
  },
  {
    owner: 'content-runtime-bridge-types',
    productionFile: 'apps/extension/src/content/runtime/bridge/types.ts',
    exclusive: true,
    reason:
      'Core and router suites prove surviving message families and no page-style handler slot.',
    testFiles: [
      'apps/extension/src/content/runtime/bridge/core.test.ts',
      'apps/extension/src/content/runtime/bridge/router.test.ts',
    ],
  },
  {
    owner: 'content-overlay-app-layout-projection',
    productionFile: 'apps/extension/src/content/overlay/app-layout/props.ts',
    exclusive: true,
    reason: 'The app composition covers scenario, toolbar, and dialog layout projection.',
    testFiles: ['apps/extension/src/content/overlay/app/view/index.test.tsx'],
  },
  {
    owner: 'content-app-mode-flags',
    productionFile: 'apps/extension/src/content/overlay/app/content-mode/state/flags.ts',
    exclusive: true,
    reason: 'The content-mode hook covers grouped flags and standalone Design Review state.',
    testFiles: ['apps/extension/src/content/overlay/app/content-mode/index.test.tsx'],
  },
  {
    owner: 'content-toolbar-view-model',
    productionFile: 'apps/extension/src/content/overlay/toolbar/state/view-model.ts',
    exclusive: true,
    reason:
      'The direct hook suite proves Design Review mode and capture actions retain their narrowed role contracts.',
    testFiles: ['apps/extension/src/content/overlay/toolbar/state/view-model.test.tsx'],
  },
  {
    owner: 'content-toolbar-page-control-visibility',
    productionFile: 'apps/extension/src/content/overlay/toolbar/controls/control-visibility.tsx',
    reason: 'The page-controls suite operates real customization choices and protected controls.',
    testFiles: ['apps/extension/src/content/overlay/toolbar/state/page-controls.test.tsx'],
  },
  {
    owner: 'content-toolbar-page-control-settings',
    productionFile: 'apps/extension/src/content/overlay/toolbar/capture/page-control-settings.tsx',
    reason: 'The page-controls suite operates customization, reveal, Done, and retry menu actions.',
    testFiles: ['apps/extension/src/content/overlay/toolbar/state/page-controls.test.tsx'],
  },
  {
    owner: 'content-overlay-scenario-controller',
    productionFile: 'apps/extension/src/content/overlay/scenario/controller.ts',
    exclusive: true,
    reason: 'The orchestration suite covers scenario state, runtime, view state, and effects.',
    testFiles: ['apps/extension/src/content/overlay/scenario/controller.test.tsx'],
  },
  {
    owner: 'content-overlay-toolbar-capture-menus',
    productionFile: 'apps/extension/src/content/overlay/toolbar/capture/menus.tsx',
    exclusive: true,
    reason:
      'Toolbar capture menu visibility and exact dropdown/viewport composition execute through its direct owner suite.',
    testFiles: ['apps/extension/src/content/overlay/toolbar/capture/menus.test.tsx'],
  },
  {
    owner: 'content-screenshot-surface-binding',
    productionFile: 'apps/extension/src/content/overlay/viewport-selector/capability.ts',
    reason:
      'Toolbar status and session tests cover binding replacement, delayed responses, cancellation, \
and operation generations.',
    testFiles: [
      'apps/extension/src/content/overlay/toolbar/shell/viewport-status.test.tsx',
      'apps/extension/src/content/overlay/toolbar/shell/surface-session.test.ts',
      'apps/extension/src/content/overlay/toolbar/shell/viewport-change.test.ts',
    ],
  },
  {
    owner: 'content-overlay-toolbar-viewport-mutation',
    productionFile: 'apps/extension/src/content/overlay/toolbar/view.tsx',
    exclusive: true,
    reason:
      'Toolbar viewport changes use the shared owner and its injected viewer-local mutation port.',
    testFiles: [
      'apps/extension/src/content/overlay/toolbar/shell/viewport-change.test.ts',
      'apps/extension/src/content/overlay/toolbar/shell/view.test.tsx',
    ],
  },
  {
    owner: 'popup-export-page-content',
    productionFile: 'apps/extension/src/popup/shell/export/pages/content.tsx',
    reason:
      'Popup export page content switches between grouped session transfer state and ready selection props.',
    testFiles: ['apps/extension/src/popup/shell/export/pages/content.test.tsx'],
  },
  {
    owner: 'content-area-selection-controller',
    productionFile: 'apps/extension/src/content/selection/area-selector/controller.ts',
    reason:
      'Area-selection listener, settlement, and cleanup ownership is exercised through its public controller suite.',
    testFiles: ['apps/extension/src/content/selection/area-selector/index.test.ts'],
  },
  {
    owner: 'content-highlighter-runtime-listeners',
    productionFile: 'apps/extension/src/content/selection/highlighter-runtime/runtime-listeners.ts',
    reason:
      'Highlighter listener registration and Escape policy are split across two owner-local behavior suites.',
    testFiles: [
      'apps/extension/src/content/selection/highlighter-runtime/runtime-escape-key.test.ts',
      'apps/extension/src/content/selection/highlighter-runtime/runtime-listeners.test.ts',
    ],
  },
  {
    owner: 'content-highlighter-runtime-mode',
    productionFile: 'apps/extension/src/content/selection/highlighter-runtime/mode.ts',
    reason:
      'Highlighter enable and disable lifecycle transactions retain separate owner-local behavior suites.',
    testFiles: [
      'apps/extension/src/content/selection/highlighter-runtime/mode.disable.test.ts',
      'apps/extension/src/content/selection/highlighter-runtime/mode.enable.test.ts',
    ],
  },
  {
    owner: 'content-frame-runtime-contracts',
    productionFile: 'apps/extension/src/content/selection/frame-runtime/contracts/index.ts',
    reason:
      'Frame runtime contract shape is exercised through the frame manager, history bridge, and mutation owner suites.',
    testFiles: [
      'apps/extension/src/content/selection/frame-runtime/react/useFrameManager.test.tsx',
      'apps/extension/src/content/selection/frame-runtime/react/useFrameManagerMutations.test.tsx',
      'apps/extension/src/content/selection/frame-runtime/history/bridge.test.ts',
      'apps/extension/src/content/selection/frame-runtime/manager/runtime-mutations.test.ts',
    ],
  },
  {
    owner: 'content-frame-runtime-state',
    productionPrefix: 'apps/extension/src/content/selection/frame-runtime/state/',
    reason:
      'Frame UI store state has owner-local frame history, mutation, and UI-controller coverage.',
    testFiles: [
      'apps/extension/src/content/selection/frame-runtime/history/bridge.test.ts',
      'apps/extension/src/content/selection/frame-runtime/mutation-actions/clear.test.ts',
      'apps/extension/src/content/selection/frame-runtime/mutation-actions/dom.test.ts',
      'apps/extension/src/content/selection/frame-runtime/mutation-actions/remove.test.ts',
      'apps/extension/src/content/selection/frame-runtime/ui-controller/effects.test.tsx',
    ],
  },
  {
    owner: 'content-frame-settings-popover-state',
    productionFile: 'apps/extension/src/content/selection/frame-settings-popover/state/index.ts',
    reason:
      'Frame-settings session state is exercised by the public surface, lifecycle, and action suites.',
    testFiles: [
      'apps/extension/src/content/selection/frame-settings-popover/index.test.tsx',
      'apps/extension/src/content/selection/frame-settings-popover/state/helpers.test.ts',
      'apps/extension/src/content/selection/frame-settings-popover/state/lifecycle.test.tsx',
    ],
  },
  {
    owner: 'content-frame-settings-popover-surface',
    productionFile: 'apps/extension/src/content/selection/frame-settings-popover/index.tsx',
    exclusive: true,
    reason:
      'Frame-settings controller, portal shell, and view wiring have one public surface proof.',
    testFiles: ['apps/extension/src/content/selection/frame-settings-popover/index.test.tsx'],
  },
  {
    owner: 'content-frame-settings-popover-body-predecessor',
    productionFile: 'apps/extension/src/content/selection/frame-settings-popover/body.tsx',
    exclusive: true,
    allowMissingProductionTarget: true,
    reason: 'The removed body forwarding layer is consolidated into the public popover surface.',
    testFiles: ['apps/extension/src/content/selection/frame-settings-popover/index.test.tsx'],
  },
  {
    owner: 'content-frame-settings-popover-portal-predecessor',
    productionFile: 'apps/extension/src/content/selection/frame-settings-popover/surface.tsx',
    exclusive: true,
    allowMissingProductionTarget: true,
    reason: 'The removed portal forwarding layer is consolidated into the public popover surface.',
    testFiles: ['apps/extension/src/content/selection/frame-settings-popover/index.test.tsx'],
  },
  {
    owner: 'content-frame-settings-popover-shell-predecessor',
    productionFile: 'apps/extension/src/content/selection/frame-settings-popover/surface-shell.tsx',
    exclusive: true,
    allowMissingProductionTarget: true,
    reason: 'The removed shell forwarding layer is consolidated into the public popover surface.',
    testFiles: ['apps/extension/src/content/selection/frame-settings-popover/index.test.tsx'],
  },
  {
    owner: 'gallery-library-types',
    productionFile: 'apps/extension/src/gallery/library/types.ts',
    reason:
      'Gallery filter, grid, and preview contracts have state, selector, and surface coverage.',
    testFiles: [
      'apps/extension/src/gallery/state/types.test.ts',
      'apps/extension/src/gallery/state/selectors.test.ts',
      'apps/extension/src/gallery/shell/app-shell/layout.test.tsx',
    ],
  },
  {
    owner: 'gallery-shared-download',
    productionFile: 'apps/extension/src/platform/media-utils/blob-download.ts',
    reason:
      'Gallery suites cover download lifecycle, failure, cleanup, and video-review publication.',
    testFiles: [
      'apps/extension/src/gallery/library/actions/shared.download.test.ts',
      'apps/extension/src/composition/video-review/review.test.tsx',
      'apps/extension/src/composition/video-review/use-export.test.tsx',
    ],
  },
  {
    owner: 'content-frame-runtime-test-support',
    productionFile: 'apps/extension/src/content/selection/frame-runtime/test-support.ts',
    reason:
      'Frame runtime fixtures are covered by owner-local frame runtime suites that consume the shared builders.',
    testFiles: [
      'apps/extension/src/content/selection/frame-runtime/effects/geometry.test.ts',
      'apps/extension/src/content/selection/frame-runtime/effects/overlay-descriptors.test.ts',
      'apps/extension/src/content/selection/frame-runtime/history/bridge.test.ts',
      'apps/extension/src/content/selection/frame-runtime/host-layout/reconcile.test.ts',
      'apps/extension/src/content/selection/frame-runtime/host-layout/service.test.ts',
    ],
  },
  {
    owner: 'settings-editor-section',
    productionFile: 'apps/extension/src/settings/sections/styles/editor-resources/tools/model.ts',
    reason: 'Settings tool preset ordering is covered by the owner-local model suite.',
    testFiles: ['apps/extension/src/settings/sections/styles/editor-resources/tools/model.test.ts'],
  },
  {
    owner: 'settings-editor-section',
    productionFile:
      'apps/extension/src/settings/sections/styles/editor-resources/palettes/model.ts',
    reason: 'Settings palette ordering is covered by the owner-local model suite.',
    testFiles: [
      'apps/extension/src/settings/sections/styles/editor-resources/palettes/view.test.tsx',
    ],
  },
  {
    owner: 'offscreen-project-export-service-root',
    productionFile: 'apps/extension/src/offscreen/project-export/service/index.ts',
    reason: 'Project export service root side-effect ordering is covered by root service tests.',
    testFiles: [
      'apps/extension/src/offscreen/project-export/service/branches.test.ts',
      'apps/extension/src/offscreen/project-export/service/index.test.ts',
      'apps/extension/src/offscreen/project-export/service/lifecycle.test.ts',
      'apps/extension/src/offscreen/project-export/service/notifications.test.ts',
      'apps/extension/src/offscreen/project-export/service/root.test.ts',
    ],
  },
  {
    owner: 'settings-highlighter-persistence',
    productionFile:
      'apps/extension/src/settings/sections/styles/annotations/borders/persistence.ts',
    reason:
      'Highlighter persistence queue ownership is covered by queue and session regression suites.',
    testFiles: [
      'apps/extension/src/settings/sections/styles/annotations/borders/ordering-actions.queue.test.ts',
      'apps/extension/src/settings/sections/styles/annotations/borders/persistence-actions.behavior.test.ts',
      'apps/extension/src/settings/sections/styles/annotations/borders/persistence-session.test.ts',
      'apps/extension/src/settings/sections/styles/annotations/borders/persistence.test.ts',
    ],
  },
  {
    owner: 'settings-highlighter-persistence-actions',
    productionFile:
      'apps/extension/src/settings/sections/styles/annotations/borders/persistence-actions.ts',
    reason: 'Highlighter settings persistence actions are covered by behavior regressions.',
    testFiles: [
      'apps/extension/src/settings/sections/styles/annotations/borders/persistence-actions.behavior.test.ts',
    ],
  },
  {
    owner: 'settings-highlighter-crud-actions',
    productionFile:
      'apps/extension/src/settings/sections/styles/annotations/borders/crud-actions.ts',
    reason: 'Highlighter preset CRUD actions are covered by focused action suites.',
    testFiles: [
      'apps/extension/src/settings/sections/styles/annotations/borders/actions.integration.test.ts',
      'apps/extension/src/settings/sections/styles/annotations/borders/actions.test.ts',
    ],
  },
  {
    owner: 'settings-highlighter-ordering-actions',
    productionFile:
      'apps/extension/src/settings/sections/styles/annotations/borders/ordering-actions.ts',
    reason:
      'Highlighter insertion-intent persistence ordering is covered by queue and integration tests.',
    testFiles: [
      'apps/extension/src/settings/sections/styles/annotations/borders/actions.integration.test.ts',
      'apps/extension/src/settings/sections/styles/annotations/borders/ordering-actions.queue.test.ts',
    ],
  },
  {
    owner: 'settings-highlighter-storage-state',
    productionFile: 'apps/extension/src/settings/sections/styles/annotations/borders/state.ts',
    reason: 'Highlighter storage sync lifecycle is covered by state storage and race suites.',
    testFiles: [
      'apps/extension/src/settings/sections/styles/annotations/borders/state.loading-race.test.tsx',
      'apps/extension/src/settings/sections/styles/annotations/borders/state.storage-sync.test.tsx',
      'apps/extension/src/settings/sections/styles/annotations/borders/state.test.tsx',
    ],
  },
  {
    owner: 'settings-highlighter-section-composition',
    productionFile:
      'apps/extension/src/settings/sections/styles/annotations/borders/useHighlighterSection.ts',
    reason:
      'Highlighter section composition keeps disposable UI state separate from its persistence session.',
    testFiles: [
      'apps/extension/src/settings/sections/styles/annotations/borders/useHighlighterSection.test.tsx',
    ],
  },
  {
    owner: 'shared-video-project-validation',
    productionFile: 'apps/extension/src/features/video/project/validation/clips.ts',
    reason:
      'Media identity admission shares clip validation with project parser and camera contracts.',
    testFiles: [
      'apps/extension/src/features/video/project/timeline/original-audio.test.ts',
      'apps/extension/src/features/video/project/validation/root.test.ts',
      'apps/extension/src/features/video/project/validation/clips.test.ts',
      'apps/extension/src/features/video/project/validation/project.test.ts',
      'apps/extension/src/features/video/project/camera/appearance.test.ts',
      'apps/extension/src/features/video/project/camera/animation.test.ts',
    ],
  },
  {
    owner: 'shared-video-project-validation',
    productionFile: 'apps/extension/src/features/video/project/validation/root.ts',
    reason:
      'Video project boundary validation covers parser, export and concurrent durable publication.',
    testFiles: [
      'apps/extension/src/features/video/project/camera/animation.test.ts',
      'apps/extension/src/features/video/project/motion/source-binding.test.ts',
      'apps/extension/src/features/video/project/camera/visibility.test.ts',
      'apps/extension/src/features/video/project/motion/blur.test.ts',
      'apps/extension/src/features/video/project/motion/spatial.test.ts',
      'apps/extension/src/features/video/project/motion/transitions.test.ts',
      'apps/extension/src/features/video/project/scene/background-settings.test.ts',
      'apps/extension/src/features/video/project/comments/validation.test.ts',
      'apps/extension/src/features/video/project/timeline/original-audio.test.ts',
      'apps/extension/src/features/video/project/source-voiceover.test.ts',
      'apps/extension/src/features/video/project/validation/root.test.ts',
      'apps/extension/src/offscreen/project-export/service/root.test.ts',
      'apps/extension/src/contracts/messaging/video/validators.project-export.test.ts',
      'apps/extension/src/composition/persistence/projects/index.read-guards.test.ts',
      'apps/extension/src/composition/persistence/projects/index.stale-save.test.ts',
      'apps/extension/src/features/video/project/validation/project-domain-boundary.test.ts',
      'apps/extension/src/features/video/project/validation/project.test.ts',
    ],
  },
  {
    owner: 'shared-video-project-validation',
    productionFile: 'apps/extension/src/features/video/project/validation/optional-branches.ts',
    reason: 'Optional video project branches are covered by focused parser fixtures.',
    testFiles: [
      'apps/extension/src/features/video/project/validation/project-domain-boundary.test.ts',
    ],
  },
  {
    owner: 'shared-color-selector-channel-fields',
    productionFile: 'apps/extension/src/ui/color-selector/picker-channel-fields.tsx',
    reason:
      'RGB/HSL channel composition is exercised by the expanded, section, and typography suites.',
    testFiles: [
      'apps/extension/src/ui/color-selector/expanded.test.tsx',
      'apps/extension/src/ui/color-selector/picker-sections.test.tsx',
      'apps/extension/src/ui/color-selector/typography.test.tsx',
    ],
  },
  {
    owner: 'shared-command-palette-results',
    productionFile: 'apps/extension/src/ui/command-palette/results.tsx',
    reason: 'Result grouping, empty state, selection, and shortcuts are covered by section suites.',
    testFiles: ['apps/extension/src/ui/command-palette/sections.test.tsx'],
  },
  {
    owner: 'shared-compact-inspector-row-controls',
    productionFile: 'apps/extension/src/ui/compact-inspector-controls/row-controls.tsx',
    reason: 'Option, status, and search rows are exercised by the compact surface suite.',
    testFiles: ['apps/extension/src/ui/compact-inspector-controls/surfaces.test.tsx'],
  },
  {
    owner: 'shared-compact-inspector-interactive-style',
    productionFile: 'apps/extension/src/ui/compact-inspector-controls/interactive-control-style.ts',
    reason: 'Interactive control variables and class contracts are covered by the index suite.',
    testFiles: ['apps/extension/src/ui/compact-inspector-controls/index.test.tsx'],
  },
];
