export const LAYER_LEAKAGE_BASELINE = {
  'content-logic-imports-content-hooks': [],
  'content-parser-imports-content-overlay': [],
};

export const RAW_STORAGE_MUTATION_BASELINE = {
  'raw-browser-storage-write': [],
};

export const RAW_STORAGE_MUTATION_OWNER_PATHS = [
  { path: 'apps/extension/src/background/capture/page-package/job/storage.ts' },
  { path: 'apps/extension/src/background/capture/page-package/job/temporary-tabs-storage.ts' },
  { path: 'apps/extension/src/background/media/video/content-surface/camera-peer-cleanup.ts' },
  { path: 'apps/extension/src/background/media/video/content-surface/surface-lease.ts' },
  { path: 'apps/extension/src/background/capture/download/save-directory/' },
  { path: 'apps/extension/src/content/overlay/ai/persistence/' },
  { path: 'apps/extension/src/content/overlay/auto-blur/persistence/' },
  { path: 'apps/extension/src/editor/persistence/' },
  { path: 'apps/extension/src/popup/persistence/' },
  { path: 'apps/extension/src/scenario-editor/persistence/' },
];
