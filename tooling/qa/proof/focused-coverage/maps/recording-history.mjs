export const RECORDING_HISTORY_OWNER_MAPPINGS = [
  {
    owner: 'recording-telemetry-publication',
    productionFile: 'apps/extension/src/composition/persistence/recordings/telemetry.ts',
    reason:
      'Snapshot and native history tests exercise atomic publication, rollback, replay and deletion.',
    testFiles: [
      'apps/extension/src/composition/persistence/recordings/telemetry.snapshot.test.ts',
      'apps/extension/src/composition/persistence/recordings/native-history/publication.test.ts',
    ],
  },
  {
    owner: 'recording-session-boundary-consumers',
    productionFile: 'apps/extension/src/contracts/messaging/contracts/runtime/video/session.ts',
    reason:
      'Recording readiness exercises camera source admission and source-bound control contracts.',
    testFiles: [
      'apps/extension/src/contracts/messaging/parsers/boundary.recording-readiness.test.ts',
    ],
  },
  {
    owner: 'recording-deletion-scenario-consumer',
    productionFile: 'apps/extension/src/composition/persistence/sync-capture/apply-deletion.ts',
    reason:
      'Scenario deletion exercises the shared catalog deletion authority and retained source cleanup.',
    testFiles: ['apps/extension/src/composition/persistence/sync-capture/apply-scenario.test.ts'],
  },
  {
    owner: 'browser-recording-history-bootstrap',
    productionFile:
      'apps/extension/src/background/media/video/manager/preflight.content-surface.ts',
    exclusive: true,
    reason:
      'History mode bootstrap uses the content-surface owner and recording-context preparation suites.',
    testFiles: [
      'apps/extension/src/background/media/video/manager/preflight.content-surface.test.ts',
      'apps/extension/src/background/media/video/manager/preflight.content-surface.controlled.test.ts',
      'apps/extension/src/background/media/video/manager/recording-context.prepare.test.ts',
    ],
  },
  {
    owner: 'native-recording-history-lifecycle',
    productionFile: 'apps/extension/src/background/capture/native-app/history-ingestion.ts',
    exclusive: true,
    reason: `Recording ingestion, completed-parent recovery, lease refusal and exact receipt replay use the
recording controller suites.`,
    testFiles: [
      'apps/extension/src/background/capture/native-app/history-ingestion.test.ts',
      'apps/extension/src/background/capture/native-app/controller-recording.test.ts',
      'apps/extension/src/background/capture/native-app/recording-recovery.test.ts',
      'apps/extension/src/background/capture/native-app/history-pull.test.ts',
      'apps/extension/src/background/capture/native-app/controller-staging-failures.test.ts',
      'apps/extension/src/background/capture/native-app/controller-commit-failures.test.ts',
      'apps/extension/src/background/capture/native-app/controller.lifecycle-gate.test.ts',
      'apps/extension/src/background/capture/native-app/resume.test.ts',
    ],
  },
  {
    owner: 'native-recording-history-lifecycle',
    productionFile: 'apps/extension/src/background/capture/native-app/ingestion-types.ts',
    exclusive: true,
    reason: `Recording ingestion, completed-parent recovery, lease refusal and exact receipt replay use the
recording controller suites.`,
    testFiles: [
      'apps/extension/src/background/capture/native-app/history-ingestion.test.ts',
      'apps/extension/src/background/capture/native-app/controller-recording.test.ts',
      'apps/extension/src/background/capture/native-app/recording-recovery.test.ts',
      'apps/extension/src/background/capture/native-app/history-pull.test.ts',
      'apps/extension/src/background/capture/native-app/controller-staging-failures.test.ts',
      'apps/extension/src/background/capture/native-app/controller-commit-failures.test.ts',
      'apps/extension/src/background/capture/native-app/controller.lifecycle-gate.test.ts',
      'apps/extension/src/background/capture/native-app/resume.test.ts',
    ],
  },
  {
    owner: 'native-recording-history-lifecycle',
    productionFile: 'apps/extension/src/background/capture/native-app/recording.ts',
    exclusive: true,
    reason: `Recording ingestion, completed-parent recovery, lease refusal and exact receipt replay use the
recording controller suites.`,
    testFiles: [
      'apps/extension/src/background/capture/native-app/history-ingestion.test.ts',
      'apps/extension/src/background/capture/native-app/controller-recording.test.ts',
      'apps/extension/src/background/capture/native-app/recording-recovery.test.ts',
      'apps/extension/src/background/capture/native-app/history-pull.test.ts',
      'apps/extension/src/background/capture/native-app/controller-staging-failures.test.ts',
      'apps/extension/src/background/capture/native-app/controller-commit-failures.test.ts',
      'apps/extension/src/background/capture/native-app/controller.lifecycle-gate.test.ts',
      'apps/extension/src/background/capture/native-app/resume.test.ts',
    ],
  },
  {
    owner: 'native-recording-history-lifecycle',
    productionFile: 'apps/extension/src/background/capture/native-app/sessions.ts',
    exclusive: true,
    reason: `Recording ingestion, completed-parent recovery, lease refusal and exact receipt replay use the
recording controller suites.`,
    testFiles: [
      'apps/extension/src/background/capture/native-app/history-ingestion.test.ts',
      'apps/extension/src/background/capture/native-app/controller-recording.test.ts',
      'apps/extension/src/background/capture/native-app/recording-recovery.test.ts',
      'apps/extension/src/background/capture/native-app/history-pull.test.ts',
      'apps/extension/src/background/capture/native-app/controller-staging-failures.test.ts',
      'apps/extension/src/background/capture/native-app/controller-commit-failures.test.ts',
      'apps/extension/src/background/capture/native-app/controller.lifecycle-gate.test.ts',
      'apps/extension/src/background/capture/native-app/resume.test.ts',
    ],
  },
  {
    owner: 'review-transport-audio-consumers',
    productionFile: 'apps/extension/src/composition/video-review/use-review-transport.ts',
    exclusive: true,
    reason:
      'The real editor integration and audio runtime suites cover transport, source ownership and playback admission.',
    testFiles: [
      'apps/extension/src/composition/video-review/index.test.tsx',
      'apps/extension/src/composition/video-review/use-review-action-audio-runtime.test.tsx',
      'apps/extension/src/composition/video-review/use-review-audio-runtime.test.tsx',
    ],
  },
  {
    owner: 'recording-cursor-renderer-consumers',
    productionFile: 'apps/extension/src/workflows/video-review/cursor-trajectory.ts',
    exclusive: true,
    allowCrossOwner: true,
    reason: 'Review recording and rendering tests cover cursor availability and camera geometry.',
    testFiles: [
      'apps/extension/src/workflows/video-review/recording-review.test.ts',
      'apps/extension/src/workflows/video-review/recording-render.test.ts',
      'apps/extension/src/workflows/video-review/cursor-trajectory.test.ts',
    ],
  },
  {
    owner: 'review-cursor-source-transfer',
    productionFile: 'apps/extension/src/features/video/review/project-cursor.ts',
    exclusive: true,
    reason:
      'Review conversion exercises legacy and compact cursor bindings, source identity and reopen.',
    testFiles: ['apps/extension/src/features/video/review/project-conversion.cursor.test.ts'],
  },
];
