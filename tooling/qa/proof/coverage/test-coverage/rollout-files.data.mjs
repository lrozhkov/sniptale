export const COVERAGE_ROLLOUT_EXACT_FILES = {
  coreRuntimeOwners: [
    'apps/extension/src/workflows/media-hub-backup/v6/restore-session.ts',
    'apps/extension/src/workflows/media-hub-backup/v6/staging.ts',
  ],
  uiProductSurfaces: [
    'apps/extension/src/video-editor/index.tsx',
    'apps/extension/src/video-editor/local-start.ts',
    'apps/extension/src/video-editor/review-page.tsx',
    'apps/extension/src/workflows/video/preview-presentation.ts',
  ],
  contentParserExport: [
    'apps/extension/src/content/parser/backends/contracts.ts',
    'apps/extension/src/content/parser/backends/index.ts',
    'apps/extension/src/content/parser/backends/legacy-tree-walker/index.ts',
    'apps/extension/src/content/parser/export-manager/formats/froala.ts',
    'apps/extension/src/content/parser/dom-tree-parser/index.ts',
    'apps/extension/src/content/parser/dom-tree-parser/ai/editable-format.ts',
    'apps/extension/src/content/parser/dom-tree-parser/ai/markdown.ts',
    'apps/extension/src/content/parser/parsers/types.ts',
  ],
  contentHighlighterAndQuickEdit: [
    'apps/extension/src/content/selection/highlighter-runtime/controller.types.ts',
  ],
  contentSelectionAndCapture: [
    'apps/extension/src/content/selection/locker/index.ts',
    'apps/extension/src/content/selection/selection-mode/controller/index.ts',
    'apps/extension/src/content/selection/selection-mode/runtime/composition.ts',
    'apps/extension/src/content/parser/dom-utils/dom-helpers-selectors.ts',
    'apps/extension/src/content/parser/dom-utils/dom-helpers-text.ts',
    'apps/extension/src/content/parser/dom-utils/id-generator.ts',
  ],
};
