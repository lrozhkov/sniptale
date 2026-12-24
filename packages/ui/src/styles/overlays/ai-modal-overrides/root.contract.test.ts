import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const aiModalOverridesOwnerStylesheet = readFileSync(
  new URL('./root.css', import.meta.url),
  'utf8'
);
const aiModalOverridesSurfaceStylesheet = readFileSync(
  new URL('./surface.css', import.meta.url),
  'utf8'
);
const aiModalOverridesActionsStylesheet = readFileSync(
  new URL('./actions.css', import.meta.url),
  'utf8'
);
const aiModalOverridesTemplatePickerStylesheet = readFileSync(
  new URL('./template-picker.css', import.meta.url),
  'utf8'
);
const aiModalOverridesTemplateEditorStylesheet = readFileSync(
  new URL('./template-editor.css', import.meta.url),
  'utf8'
);
const designTokensStylesheet = readFileSync(
  new URL('../../design-tokens.css', import.meta.url),
  'utf8'
);
const aiModalPreviewActionsStylesheet = readFileSync(
  new URL('../../ai-modal-content/preview-actions.css', import.meta.url),
  'utf8'
);
const aiModalPreviewDataStylesheet = readFileSync(
  new URL('../../ai-modal-content/preview-data.css', import.meta.url),
  'utf8'
);

function expectStylesheetToContain(stylesheet: string, selectors: string[]): void {
  selectors.forEach((selector) => {
    expect(stylesheet).toContain(selector);
  });
}

describe('overlays.ai-modal-overrides contract', () => {
  it('keeps the canonical ai-modal overrides owner as the import-only aggregator', () => {
    expect(aiModalOverridesOwnerStylesheet.trim()).toBe(
      [
        "@import './surface.css';",
        "@import './actions.css';",
        "@import './template-picker.css';",
        "@import './template-editor.css';",
      ].join('\n')
    );
  });

  it('keeps overlay surface chrome on the surface owner', () => {
    expectStylesheetToContain(aiModalOverridesSurfaceStylesheet, [
      '.sniptale-ai-modal-root .sniptale-label,',
      '.sniptale-ai-modal-root .sniptale-data-container {',
      '.sniptale-ai-modal-root .sniptale-soft-divider {',
      '.sniptale-ai-modal-template-menu {',
      '.sniptale-ai-data-selected-filter {',
      '.sniptale-ai-modal-root .sniptale-ai-modal-prompt-textarea {',
    ]);
  });

  it('constrains the AI template menu and uses a transparent closed icon button', () => {
    expectStylesheetToContain(aiModalOverridesSurfaceStylesheet, [
      '.sniptale-ai-template-menu-adopted .sniptale-select-options {',
      'grid-template-columns: minmax(0, 1fr);',
      'overflow-x: hidden;',
      '--sniptale-field-bg-idle: transparent;',
      '.sniptale-ai-template-icon-select .sniptale-ai-template-icon-trigger.sniptale-select-open {',
      'text-overflow: ellipsis;',
    ]);
  });

  it('keeps overlay actions on the actions owner', () => {
    expectStylesheetToContain(aiModalOverridesActionsStylesheet, [
      '.sniptale-ai-modal-root .sniptale-ctrl-btn,',
      '.sniptale-ai-modal-root .sniptale-copy-btn:hover {',
      '.sniptale-ai-modal-root .sniptale-add-btn,',
    ]);
  });

  it('keeps template picker chrome and interactions on the template picker owner', () => {
    expectStylesheetToContain(aiModalOverridesTemplatePickerStylesheet, [
      '.sniptale-ai-modal-root .sniptale-template-container {',
      '.sniptale-ai-modal-root .sniptale-template-pill.drag-over {',
      '.sniptale-ai-modal-root .sniptale-template-dropdown {',
    ]);
  });

  it('keeps the template editor surface on the template editor owner', () => {
    expectStylesheetToContain(aiModalOverridesTemplateEditorStylesheet, [
      '.sniptale-ai-template-editor-backdrop {',
      '.sniptale-ai-template-editor-modal {',
    ]);
    expect(aiModalOverridesTemplateEditorStylesheet).not.toContain('.sniptale-textarea');
  });

  it('aligns AI drawer and small text popover typography to inspector tokens and interface fallbacks', () => {
    expect(designTokensStylesheet).toContain(
      "'Sniptale Interface', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto,"
    );
    expectStylesheetToContain(aiModalOverridesSurfaceStylesheet, [
      '--sniptale-font-sans: var(--sniptale-font-interface);',
      'font: var(--sniptale-font-weight-interface) 13px / 18px var(--sniptale-font-interface);',
      'font: var(--sniptale-font-weight-interface-heading) 13px / 18px var(--sniptale-font-interface);',
      "[data-ui='content.ai-text.popover'] .sniptale-textarea {",
      "[data-ui='content.ai-text.popover'] [data-ui='content.ai-text.footer'] button,",
      "[data-ui='content.ai-text.popover'] [data-ui='content.ai-text.review-footer'] button {",
    ]);
    expect(aiModalOverridesSurfaceStylesheet).not.toMatch(
      /\.sniptale-ai-(?:drawer|modal-adopted)[^}]*font:\s*600\b/s
    );
    expect(aiModalOverridesSurfaceStylesheet).not.toMatch(
      /\.sniptale-ai-drawer[^}]*font:[^;]*\b11px\b/s
    );
    expect(aiModalPreviewActionsStylesheet).toContain(
      '.sniptale-ai-modal-adopted .sniptale-ai-table-row-content {\n  min-width: 0;\n  font: var(--sniptale-font-weight-interface) 13px / 18px var(--sniptale-font-interface);'
    );
    expect(aiModalPreviewDataStylesheet).toContain(
      '.sniptale-ai-modal-adopted .sniptale-ai-field-label {\n  color: var(--sniptale-color-text-secondary);\n  font-weight: var(--sniptale-font-weight-interface);'
    );
  });

  it('distinguishes AI primary actions and uses a neutral comparison list without row fills', () => {
    expect(aiModalOverridesSurfaceStylesheet).toContain('@layer utilities {');
    expect(aiModalOverridesSurfaceStylesheet).toContain(
      '--sniptale-ai-primary-face: var(--sniptale-color-text-primary);'
    );
    expect(aiModalOverridesSurfaceStylesheet).toContain(
      '.sniptale-ai-drawer-review-before {\n  color: var(--sniptale-color-text-secondary);\n}'
    );
    expect(aiModalOverridesSurfaceStylesheet).toContain(
      '.sniptale-ai-drawer-review-item + .sniptale-ai-drawer-review-item {\n  border-top:'
    );
    expect(aiModalPreviewDataStylesheet).toContain(
      '.sniptale-ai-modal-adopted .sniptale-tree-row-field-selected {\n  border-color: transparent;\n  border-left-width: 1px;\n  background: transparent;'
    );
  });
});
