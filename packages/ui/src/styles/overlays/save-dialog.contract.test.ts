import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const overlaysSaveDialogStylesheet = readFileSync(
  new URL('./save-dialog.css', import.meta.url),
  'utf8'
);

describe('overlays.save-dialog contract', () => {
  it('uses shared control and panel tokens without a legacy adopted override layer', () => {
    expect(overlaysSaveDialogStylesheet).toContain('border-radius: var(--sniptale-radius-md);');
    expect(overlaysSaveDialogStylesheet).toContain(
      'border-radius: var(--sniptale-control-radius);'
    );
    expect(overlaysSaveDialogStylesheet).toContain('height: var(--sniptale-control-height);');
    expect(overlaysSaveDialogStylesheet).toContain(
      'border: 1px solid var(--sniptale-control-edge);'
    );
    expect(overlaysSaveDialogStylesheet).toContain(
      'border-color: var(--sniptale-control-focus-edge);'
    );
    expect(overlaysSaveDialogStylesheet).toContain('font: var(--sniptale-control-value-font);');
    expect(overlaysSaveDialogStylesheet).toContain('background: var(--sniptale-color-field);');
    expect(overlaysSaveDialogStylesheet).toContain('var(--sniptale-font-interface)');
    expect(overlaysSaveDialogStylesheet).not.toContain('.sniptale-save-dialog-adopted');
    expect(overlaysSaveDialogStylesheet).not.toContain('.sniptale-ai-icon-badge');
  });

  it('keeps save dialog sections flat and icon badges inline on the unified surface', () => {
    const sectionBlock = overlaysSaveDialogStylesheet.match(
      /\.sniptale-save-dialog-section\s*\{([^}]+)\}/
    )?.[1];
    expect(sectionBlock).toBeDefined();
    expect(sectionBlock).toContain('display: flex;');
    expect(sectionBlock).toContain('flex-direction: column;');
    expect(sectionBlock).not.toContain('border:');
    expect(sectionBlock).not.toContain('background:');

    const iconBadgeBlock = overlaysSaveDialogStylesheet.match(
      /\.sniptale-save-dialog-icon-badge\s*\{([^}]+)\}/
    )?.[1];
    expect(iconBadgeBlock).toBeDefined();
    expect(iconBadgeBlock).not.toContain('background:');
    expect(iconBadgeBlock).not.toContain('border:');
  });

  it('styles destination rows, clear action, checkbox row, and reduced motion consistently', () => {
    expect(overlaysSaveDialogStylesheet).toContain(
      '.sniptale-save-dialog-item,\n.sniptale-save-dialog-system {'
    );
    expect(overlaysSaveDialogStylesheet).toContain(
      ':is(.sniptale-save-dialog-item, .sniptale-save-dialog-system):enabled:hover {'
    );
    expect(overlaysSaveDialogStylesheet).toContain(
      ':is(.sniptale-save-dialog-item, .sniptale-save-dialog-system):focus-visible:not('
    );
    expect(overlaysSaveDialogStylesheet).toContain(
      ':is(.sniptale-save-dialog-item, .sniptale-save-dialog-system):disabled {'
    );
    expect(overlaysSaveDialogStylesheet).toContain('.sniptale-save-dialog-clear {');
    expect(overlaysSaveDialogStylesheet).toContain('.sniptale-save-dialog-checkbox-row {');
    expect(overlaysSaveDialogStylesheet).toContain('@media (prefers-reduced-motion: reduce)');
  });
});
