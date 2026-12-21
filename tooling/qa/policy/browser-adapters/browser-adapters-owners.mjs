export const LOCAL_STORAGE_OWNER_FILES = new Set([
  // E2E locale bootstrap runs before page modules. Remove when that bootstrap no longer writes storage.
  'tooling/test/e2e/support/cursor-camera-policy-proof.ts',
  // Production dist dev-surface bootstrap seeds locale/theme preferences before importing the dist entry.
  'tooling/dev-surface/prod-adapter.ts',
  // The standalone design reference owns only its two local picker mode flags.
  'tooling/design-reference/pickers/reference-picker-storage.ts',
  'apps/extension/src/popup/diagnostics/performance/index.ts',
  'apps/extension/src/popup/diagnostics/tracing/index.ts',
  'apps/extension/src/platform/i18n/locale/state.ts',
  'packages/platform/src/observability/logger/index.ts',
  'apps/extension/src/ui/theme/preference-service.ts',
]);

export const HISTORY_OWNER_FILES = new Set([
  'apps/extension/src/camera-recorder/platform/browser-driver/index.ts',
  'apps/extension/src/editor/document/page-session/index.ts',
  'apps/extension/src/gallery/platform/browser-driver/index.ts',
  'apps/extension/src/popup/platform/browser-driver/index.ts',
  'apps/extension/src/scenario-editor/platform/browser-driver/index.ts',
  // Production dist dev-surface bootstrap aligns Gallery query parameters before importing the dist entry.
  'tooling/dev-surface/prod-adapter.ts',
  'tooling/test/support/content/dom-tree-parser/iframe/context.helpers.ts',
]);

export const BROADCAST_CHANNEL_OWNER_FILES = new Set([
  'apps/extension/src/features/media-hub/events/index.ts',
]);

export const SYSTEM_DISPLAY_OWNER_FILES = new Set(['packages/platform/src/browser/displays.ts']);
