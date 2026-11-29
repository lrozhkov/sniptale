export const BG_RUNTIME_MESSAGING_OWNER_MAPPINGS = [
  {
    owner: 'background-shared-secret-startup',
    productionFile: 'apps/extension/src/background/runtime/routing/runtime-wiring/startup.ts',
    reason:
      'Shared protection readiness must precede AI-only reset and storage initialization; refusals remain retryable.',
    testFiles: [
      'apps/extension/src/background/runtime/routing/runtime-wiring/startup.test.ts',
      'apps/extension/src/background/runtime/routing/runtime-wiring/startup.secret-protection.test.ts',
    ],
  },
  {
    owner: 'background-draft-maintenance',
    productionFile:
      'apps/extension/src/background/runtime/routing/runtime-wiring/draft-maintenance.ts',
    allowCrossOwner: true,
    reason:
      'Scheduled expiry must preserve committed references, restored rows and recreated identities.',
    testFiles: [
      'apps/extension/src/background/runtime/routing/runtime-wiring/draft-maintenance.test.ts',
      'apps/extension/src/composition/persistence/library-lifecycle/cleanup-batching.test.ts',
      'apps/extension/src/composition/persistence/library-lifecycle/cleanup-races.test.ts',
    ],
  },
  {
    owner: 'background-page-launch-runtime-routing',
    productionFile:
      'apps/extension/src/background/runtime/routing/action-kernel/owned-route-handlers.ts',
    reason: 'The corner command requires registered dispatch and rejected action-kind proof.',
    testFiles: [
      'apps/extension/src/background/runtime/routing/action-kernel/owned-route-handlers.test.ts',
      'apps/extension/src/background/runtime/routing/action-kernel/owned-route-handlers.simplify.test.ts',
      'apps/extension/src/background/runtime/routing/action-kernel/owned-route-handlers.vector-catalog.test.ts',
      'apps/extension/src/background/runtime/routing/action-kernel/handlers.page-launch.test.ts',
      'apps/extension/src/background/runtime/routing/action-kernel/background-owned-route-topology.test.ts',
      'apps/extension/src/background/runtime/routing/action-kernel/handlers.content-action-capabilities.test.ts',
      'apps/extension/src/background/runtime/routing/action-kernel/handlers.glue.test.ts',
      'apps/extension/src/background/runtime/routing/action-kernel/handlers.project-export.test.ts',
      'apps/extension/src/background/runtime/routing/action-kernel/index.test.ts',
    ],
  },
  {
    owner: 'background-editor-catalog-compute-authorization',
    productionFile: 'apps/extension/src/background/runtime/routing/authorization/owned.ts',
    reason:
      'The authorization owner retains its policy suites plus registered catalog and Simplify caller proof.',
    testFiles: [
      'apps/extension/src/background/runtime/routing/authorization/background-owned-route.test.ts',
      'apps/extension/src/background/runtime/routing/authorization/background-owned.aggregate-promotion.test.ts',
      'apps/extension/src/background/runtime/routing/authorization/background-owned.content-action.test.ts',
      'apps/extension/src/background/runtime/routing/authorization/background-owned.matrix.test.ts',
      'apps/extension/src/background/runtime/routing/authorization/background-owned.query.test.ts',
      'apps/extension/src/background/runtime/routing/authorization/background-owned.wakeup.test.ts',
      'apps/extension/src/background/runtime/routing/authorization/content-action-capabilities.test.ts',
      'apps/extension/src/background/runtime/routing/authorization/index.test.ts',
      'apps/extension/src/background/runtime/routing/authorization/policy-registry.incident.test.ts',
      'apps/extension/src/background/runtime/routing/authorization/policy-registry.invalid-kind.test.ts',
      'apps/extension/src/background/runtime/routing/authorization/policy-registry.policy-state.test.ts',
      'apps/extension/src/background/runtime/routing/authorization/policy-registry.test.ts',
      'apps/extension/src/background/runtime/routing/authorization/policy-registry.video-control-no-tab.test.ts',
      'apps/extension/src/background/runtime/routing/action-kernel/owned-route-handlers.simplify.test.ts',
      'apps/extension/src/background/runtime/routing/action-kernel/owned-route-handlers.vector-catalog.test.ts',
    ],
  },
  {
    owner: 'background-page-launch-runtime-routing',
    productionFile: 'apps/extension/src/background/runtime/routing/action-kernel/registry.ts',
    reason: 'The corner command requires registered dispatch and rejected action-kind proof.',
    testFiles: [
      'apps/extension/src/background/runtime/routing/action-kernel/handlers.page-launch.test.ts',
      'apps/extension/src/background/runtime/routing/action-kernel/background-owned-route-topology.test.ts',
      'apps/extension/src/background/runtime/routing/action-kernel/handlers.content-action-capabilities.test.ts',
      'apps/extension/src/background/runtime/routing/action-kernel/handlers.glue.test.ts',
      'apps/extension/src/background/runtime/routing/action-kernel/handlers.project-export.test.ts',
      'apps/extension/src/background/runtime/routing/action-kernel/index.test.ts',
    ],
  },

  {
    owner: 'background-video-surface-commands',
    productionFile: 'apps/extension/src/background/media/video/content-surface/commands.ts',
    reason:
      'Surface command proof includes direct permission and settings cases plus lease-authorized ' +
      'lifecycle and durable rollback routing.',
    testFiles: [
      'apps/extension/src/background/media/video/content-surface/commands.test.ts',
      'apps/extension/src/background/media/video/content-surface/route.test.ts',
    ],
  },
  {
    owner: 'background-routing-runtime-messaging-services',
    productionPrefix: 'apps/extension/src/background/routing-contracts/runtime-messaging/',
    exclusive: true,
    reason:
      'Background runtime messaging service injection is covered by its adjacent service suite.',
    testFiles: [
      'apps/extension/src/background/routing-contracts/runtime-messaging/services.test.ts',
    ],
  },
  {
    owner: 'background-page-access-readiness-messaging',
    productionFile: 'apps/extension/src/background/page-access/readiness.ts',
    exclusive: true,
    reason: 'Content runtime readiness probes are covered by the page-access readiness suite.',
    testFiles: ['apps/extension/src/background/page-access/readiness.test.ts'],
  },
  {
    owner: 'background-context-menu-service',
    productionFile: 'apps/extension/src/background/runtime/context-menu/service.ts',
    exclusive: true,
    reason:
      'Service suites prove menu creation, serialized rebuilds, visibility and listener ownership.',
    testFiles: [
      'apps/extension/src/background/runtime/context-menu/service.rebuild.test.ts',
      'apps/extension/src/background/runtime/context-menu/service.listeners.test.ts',
      'apps/extension/src/background/runtime/context-menu/service.no-tab.test.ts',
    ],
  },
  {
    owner: 'background-context-menu-messaging',
    productionPrefix: 'apps/extension/src/background/runtime/context-menu/',
    exclusive: true,
    reason: 'Context-menu tab messaging flows are covered by action helper and page-link suites.',
    testFiles: [
      'apps/extension/src/background/runtime/context-menu/action-helpers.test.ts',
      'apps/extension/src/background/runtime/context-menu/page-link/actions.test.ts',
    ],
  },
  {
    owner: 'background-capture-page-preparation-messaging',
    productionPrefix: 'apps/extension/src/background/capture/page-preparation/',
    exclusive: true,
    reason:
      'Page preparation content/viewer routing is covered by the page-preparation route suite.',
    testFiles: ['apps/extension/src/background/capture/page-preparation/route.test.ts'],
  },
  {
    owner: 'background-quick-actions-messaging',
    productionPrefix: 'apps/extension/src/background/capture/quick-actions/',
    exclusive: true,
    reason:
      'Quick-action tab messaging, finalization, and notification flows are covered by owner suites.',
    testFiles: [
      'apps/extension/src/background/capture/quick-actions/notifications.test.ts',
      'apps/extension/src/background/capture/quick-actions/appearance.test.ts',
      'apps/extension/src/background/capture/quick-actions/appearance-render.test.ts',
      'apps/extension/src/background/capture/quick-actions/desktop/workflow.test.ts',
      'apps/extension/src/background/capture/quick-actions/flow/surface.test.ts',
      'apps/extension/src/background/capture/quick-actions/flow/flows.test.ts',
      'apps/extension/src/background/capture/quick-actions/flow/finalize.test.ts',
      'apps/extension/src/background/capture/quick-actions/flow/finalize.job.test.ts',
    ],
  },
  {
    owner: 'background-video-manager-messaging',
    productionPrefix: 'apps/extension/src/background/media/video/manager/',
    exclusive: true,
    reason:
      'Video manager preflight, start, watchdog, and announcement messaging are covered by focused manager suites.',
    testFiles: [
      'apps/extension/src/background/media/video/manager/preflight.content-surface.test.ts',
      'apps/extension/src/background/media/video/manager/preflight.content-surface.controlled.test.ts',
      'apps/extension/src/background/media/video/manager/preflight.resolve.test.ts',
      'apps/extension/src/background/media/video/manager/preflight.resolve.multi-source.test.ts',
      'apps/extension/src/background/media/video/manager/preflight.resolve.multi-source-failure.test.ts',
      'apps/extension/src/background/media/video/manager/recording-context.prepare.test.ts',
      'apps/extension/src/background/media/video/manager/session.facade.test.ts',
      'apps/extension/src/background/media/video/manager/start-activation-watchdog.test.ts',
      'apps/extension/src/background/media/video/manager/start-helpers.test.ts',
      'apps/extension/src/background/media/video/manager/start.test.ts',
      'apps/extension/src/background/media/video/manager/start.cleanup.test.ts',
      'apps/extension/src/background/media/video/manager/start-owner.test.ts',
      'apps/extension/src/background/media/video/manager/transport.announce.test.ts',
      'apps/extension/src/background/media/video/manager/transport.finalize.test.ts',
    ],
  },
  {
    owner: 'background-video-ui-messaging',
    productionPrefix: 'apps/extension/src/background/media/video/ui/',
    exclusive: true,
    reason:
      'Desktop media, region selection, and recording overlay messaging are covered by video UI suites.',
    testFiles: [
      'apps/extension/src/background/media/video/ui/desktop-media.test.ts',
      'apps/extension/src/background/media/video/ui/requests.test.ts',
      'apps/extension/src/background/media/video/ui/region-selection.binding.test.ts',
      'apps/extension/src/background/media/video/ui/shared.test.ts',
    ],
  },
  {
    owner: 'background-video-runtime-manager-messaging',
    productionPrefix: 'apps/extension/src/background/media/video/runtime/manager/',
    exclusive: true,
    reason:
      'Video runtime manager control and controlled-cursor messaging is covered by focused ' +
      'runtime manager suites.',
    testFiles: [
      'apps/extension/src/background/media/video/runtime/manager/controlled-cursor/messages.test.ts',
      'apps/extension/src/background/media/video/runtime/manager/controlled-cursor/navigation-effects.test.ts',
      'apps/extension/src/background/media/video/runtime/manager/controls.pause-resume.test.ts',
      'apps/extension/src/background/media/video/runtime/recording-completion.start-failure.test.ts',
      'apps/extension/src/background/media/video/runtime/recording-completion.privacy-erasure.test.ts',
      'apps/extension/src/background/media/video/runtime/recording-completion.stop.test.ts',
      'apps/extension/src/background/media/video/runtime/manager/controls.stop/effects.test.ts',
      'apps/extension/src/background/media/video/runtime/manager/tab-navigation/page-effects.test.ts',
    ],
  },
  {
    owner: 'background-visible-capture',
    productionFile: 'apps/extension/src/background/capture/visible/flow.ts',
    exclusive: true,
    reason:
      'Visible capture natural-size, native fallback failure, and encoded output behavior are ' +
      'covered by focused flow suites.',
    testFiles: [
      'apps/extension/src/background/capture/visible/flow.native-failure.test.ts',
      'apps/extension/src/background/capture/visible/flow.test.ts',
      'apps/extension/src/background/capture/visible/flow.webp.test.ts',
    ],
  },
  {
    owner: 'background-screenshot-mode-router',
    productionPrefix: 'apps/extension/src/background/runtime/tab-mode-router-screenshot/',
    exclusive: true,
    reason:
      'Screenshot mode, navigation, viewer preparation, and viewport capability routing are ' +
      'covered by focused router suites.',
    testFiles: [
      'apps/extension/src/background/runtime/tab-mode-router-screenshot/index.test.ts',
      'apps/extension/src/background/runtime/tab-mode-router-screenshot/mode-navigation-viewer.test.ts',
      'apps/extension/src/background/runtime/tab-mode-router-screenshot/mode-navigation.test.ts',
      'apps/extension/src/background/runtime/tab-mode-router-screenshot/mode.test.ts',
      'apps/extension/src/background/runtime/tab-mode-router-screenshot/mode.viewer.test.ts',
      'apps/extension/src/background/runtime/tab-mode-router-screenshot/viewport.test.ts',
    ],
  },
  {
    owner: 'background-tab-mode-router',
    productionPrefix: 'apps/extension/src/background/runtime/tab-mode-router/',
    exclusive: true,
    reason:
      'Tab mode screenshot dispatch and route descriptors are covered by focused router and screenshot suites.',
    testFiles: [
      'apps/extension/src/background/runtime/tab-mode-router/editing.test.ts',
      'apps/extension/src/background/runtime/tab-mode-router/router.test.ts',
      'apps/extension/src/background/runtime/tab-mode-router/screenshot.test.ts',
    ],
  },
  {
    owner: 'sync-credential-bridge',
    productionPrefix: 'apps/extension/src/background/sync-connection/',
    allowCrossOwner: true,
    reason: 'Credential leases and containment control actual offscreen request admission.',
    testFiles: [
      'apps/extension/src/background/ai/settings/secret-unlock-route.lifecycle.test.ts',
      'apps/extension/src/background/sync-connection/coordinator.test.ts',
      'apps/extension/src/background/sync-connection/credential-route.test.ts',
      'apps/extension/src/workflows/sync-transfer/connection-requests.test.ts',
    ],
  },
];
