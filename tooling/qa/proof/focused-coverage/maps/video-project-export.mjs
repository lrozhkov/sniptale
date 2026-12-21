export const VIDEO_PROJECT_EXPORT_OWNER_MAPPINGS = [
  {
    owner: 'video-project-export-runtime-authority',
    productionFile: 'apps/extension/src/background/runtime/routing/action-kernel/handlers.ts',
    reason:
      'Action kernel tests cover descriptor matching, refusal of project export and delegation of other actions.',
    testFiles: [
      'apps/extension/src/background/runtime/routing/action-kernel/handlers.glue.test.ts',
      'apps/extension/src/background/runtime/routing/action-kernel/handlers.project-export.test.ts',
      'apps/extension/src/background/runtime/routing/action-kernel/registry.drift.test.ts',
    ],
  },
  {
    owner: 'video-project-export-runtime-authority',
    productionFile: 'apps/extension/src/background/media/video/runtime/sender-policy.ts',
    reason: 'Video editor sender ownership is covered by sender-policy and router tests.',
    testFiles: [
      'apps/extension/src/background/media/video/runtime/sender-policy.test.ts',
      'apps/extension/src/background/runtime/routing/action-kernel/handlers.project-export.test.ts',
    ],
  },
  {
    owner: 'video-project-export-sidecar-contract',
    productionFile: 'apps/extension/src/contracts/messaging/contracts/runtime/video/export.ts',
    reason: 'Recording sidecar IPC validation is covered by focused sidecar boundary fixtures.',
    testFiles: [
      'apps/extension/src/contracts/messaging/contracts/runtime/video/export.test.ts',
      'apps/extension/src/contracts/messaging/contracts/runtime/video/export-sidecar-boundary.test.ts',
    ],
  },
  {
    owner: 'video-project-export-capability-contract',
    productionFile:
      'apps/extension/src/contracts/messaging/contracts/runtime/video/export-capabilities.ts',
    reason: 'Export capability request/response parser drift is covered by focused contract tests.',
    testFiles: [
      'apps/extension/src/contracts/messaging/contracts/runtime/video/export-capabilities.test.ts',
    ],
  },
  {
    owner: 'video-project-export-capability-contract',
    productionFile: 'apps/extension/src/contracts/messaging/contracts/types.ts',
    reason:
      'Runtime export capability payload shape is covered by focused capability contract tests.',
    testFiles: [
      'apps/extension/src/contracts/messaging/contracts/runtime/video/export-capabilities.test.ts',
    ],
  },
  {
    owner: 'video-project-export-ledger-owner',
    productionFile: 'apps/extension/src/composition/persistence/export-ledger/index.ts',
    reason: 'Project export ledger ownership persistence is covered by focused ledger tests.',
    testFiles: [
      'apps/extension/src/composition/persistence/export-ledger/index.test.ts',
      'apps/extension/src/composition/persistence/export-ledger/owner.test.ts',
    ],
  },
  {
    owner: 'video-project-export-ledger-owner',
    productionFile: 'apps/extension/src/composition/persistence/export-ledger/write-queue.ts',
    reason: 'Project export ledger write serialization is covered by ledger and erasure tests.',
    testFiles: [
      'apps/extension/src/composition/persistence/export-ledger/index.test.ts',
      'apps/extension/src/composition/persistence/export-ledger/privacy-erasure.test.ts',
    ],
  },
  {
    owner: 'video-project-export-ledger-owner',
    productionFile: 'apps/extension/src/composition/persistence/export-ledger/privacy-erasure.ts',
    reason: 'Corrupt ledger removal is covered by the owner-local privacy erasure test.',
    testFiles: ['apps/extension/src/composition/persistence/export-ledger/privacy-erasure.test.ts'],
  },
  {
    owner: 'video-project-export-ledger-owner',
    productionFile: 'apps/extension/src/composition/persistence/export-ledger/guards.ts',
    reason: 'Project export ledger owner parsing is covered by focused ledger owner tests.',
    testFiles: ['apps/extension/src/composition/persistence/export-ledger/owner.test.ts'],
  },
  {
    owner: 'video-project-export-ledger-owner',
    productionFile: 'apps/extension/src/composition/persistence/export-ledger/types.ts',
    reason: 'Project export ledger owner fields are covered by focused ledger owner tests.',
    testFiles: ['apps/extension/src/composition/persistence/export-ledger/owner.test.ts'],
  },
];
