import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const contentPopoverIndexStylesheet = readFileSync(new URL('./index.css', import.meta.url), 'utf8');
const contentPopoverSurfaceStylesheet = readFileSync(
  new URL('./surface.css', import.meta.url),
  'utf8'
);
const contentPopoverOwnerStylesheet = [
  contentPopoverIndexStylesheet,
  contentPopoverSurfaceStylesheet,
].join('\n');

function readRuleBlock(selector: string, occurrence = 0): string {
  let blockStart = -1;
  let searchFrom = 0;
  for (let index = 0; index <= occurrence; index += 1) {
    blockStart = contentPopoverOwnerStylesheet.indexOf(selector, searchFrom);
    searchFrom = blockStart + selector.length;
  }

  expect(blockStart).toBeGreaterThanOrEqual(0);
  const bodyStart = contentPopoverOwnerStylesheet.indexOf('{', blockStart);
  const bodyEnd = contentPopoverOwnerStylesheet.indexOf('\n}', bodyStart);
  expect(bodyStart).toBeGreaterThanOrEqual(0);
  expect(bodyEnd).toBeGreaterThan(bodyStart);
  return contentPopoverOwnerStylesheet.slice(bodyStart, bodyEnd);
}

describe('content-popover surface contract', () => {
  it('keeps the canonical content-popover owner stylesheet as the surface owner', () => {
    expect(contentPopoverIndexStylesheet).toContain("@import './surface.css';");
    const surfaceBlock = readRuleBlock('.sniptale-content-popover {');
    expect(surfaceBlock).toContain('background: var(--sniptale-color-surface-panel);');
    expect(surfaceBlock).toContain(
      'border: 1px solid var(--sniptale-control-edge, var(--sniptale-color-field-border));'
    );
    expect(surfaceBlock).toContain('border-radius: var(--sniptale-radius-lg);');
    expect(surfaceBlock).toContain('font-family: var(--sniptale-font-interface);');
    const sectionBlock = readRuleBlock('.sniptale-content-popover-section,');
    expect(sectionBlock).toContain('border-radius: var(--sniptale-radius-md);');
    expect(contentPopoverOwnerStylesheet).toContain('.sniptale-content-popover--toolbar-menu,');
    expect(contentPopoverOwnerStylesheet).toContain('.sniptale-content-popover-section,');
    expect(contentPopoverOwnerStylesheet).toContain('.sniptale-content-popover,');
    expect(contentPopoverOwnerStylesheet).toContain('.sniptale-content-popover * {');
    expect(contentPopoverOwnerStylesheet).toContain('user-select: none;');
    expect(contentPopoverOwnerStylesheet).toContain('-webkit-user-select: none;');
    expect(contentPopoverOwnerStylesheet).toContain(
      '.sniptale-content-popover :is(input, textarea, select, [contenteditable]),'
    );
    expect(contentPopoverOwnerStylesheet).toContain(
      '.sniptale-content-popover [contenteditable] * {'
    );
  });

  it('delegates switch, input, and range visuals to product-form-controls while keeping compact contextual sizing', () => {
    expect(contentPopoverIndexStylesheet).not.toContain('.sniptale-glass-switch');
    expect(contentPopoverIndexStylesheet).not.toContain(
      '.sniptale-content-popover .sniptale-glass-input'
    );
    expect(contentPopoverIndexStylesheet).not.toContain('::-webkit-slider-runnable-track');
    expect(contentPopoverIndexStylesheet).not.toContain('::-moz-range-track');
    expect(contentPopoverIndexStylesheet).not.toContain('::-moz-range-progress');
    expect(contentPopoverIndexStylesheet).not.toContain('::-webkit-slider-thumb');
    expect(contentPopoverIndexStylesheet).not.toContain('::-moz-range-thumb');

    expect(readRuleBlock('.sniptale-content-popover--compact .sniptale-glass-range {')).toContain(
      'height: 22px;'
    );
    const compactInputBlock = readRuleBlock(
      '.sniptale-content-popover--compact .sniptale-glass-input {'
    );
    expect(compactInputBlock).toContain('min-height: 30px;');
    expect(compactInputBlock).toContain('padding: 6px 8px;');
  });

  it('provides a compact density without shrinking readable text', () => {
    expect(readRuleBlock('.sniptale-content-popover--compact {')).toContain('padding: 8px;');
    expect(
      readRuleBlock('.sniptale-content-popover--compact.sniptale-content-popover--toolbar-menu')
    ).toContain('padding: var(--sniptale-toolbar-menu-edge-inset);');
    expect(
      readRuleBlock('.sniptale-content-popover--compact .sniptale-content-popover-body')
    ).toContain('gap: 8px;');
    const sectionBlock = readRuleBlock(
      '.sniptale-content-popover--compact .sniptale-content-popover-section'
    );
    expect(sectionBlock).toContain('gap: 6px;');
    expect(sectionBlock).toContain('padding: 8px 10px;');
    expect(contentPopoverOwnerStylesheet).toContain(
      '.sniptale-content-popover--compact.sniptale-content-popover--toolbar-menu\n  .sniptale-content-popover-section {'
    );
    expect(contentPopoverOwnerStylesheet).toContain('padding-inline: 2px;');
    expect(contentPopoverOwnerStylesheet).toContain(
      '.sniptale-content-popover--compact.sniptale-content-popover--toolbar-menu\n  > .sniptale-content-popover-body {'
    );
    expect(readRuleBlock('.sniptale-content-popover--compact .sniptale-glass-chip')).toContain(
      'min-height: 28px;'
    );
    expect(
      readRuleBlock('.sniptale-content-popover--compact .sniptale-glass-range-meta')
    ).not.toContain('font-size:');
    const rangeGridBlock = readRuleBlock('.sniptale-content-popover-range-grid {');
    expect(rangeGridBlock).toContain('display: flex;');
    expect(rangeGridBlock).toContain('flex-direction: column;');
    expect(rangeGridBlock).toContain('gap: 4px;');
    const inlineColorLabelBlock = readRuleBlock(
      '.sniptale-content-popover .sniptale-glass-color-label--inline {'
    );
    expect(inlineColorLabelBlock).toContain('width: auto;');
    expect(inlineColorLabelBlock).toContain('white-space: nowrap;');
  });

  it('keeps toolbar popover content on the canonical menu edge inset', () => {
    expect(readRuleBlock('.sniptale-content-popover--toolbar-menu,')).toContain(
      'padding: var(--sniptale-toolbar-menu-edge-inset);'
    );
    expect(
      readRuleBlock('.sniptale-content-popover--toolbar-menu .sniptale-content-popover-section')
    ).toContain('padding: 10px 2px;');
    expect(contentPopoverOwnerStylesheet).toContain(
      '.sniptale-settings-popover-header\n  + .sniptale-content-popover-section {'
    );
    expect(contentPopoverOwnerStylesheet).toContain('padding-top: 0;');
  });
});

describe('content-popover destructive action contract', () => {
  it('keeps destructive popover actions on the matte danger button contract', () => {
    const destructiveButtonBlock = readRuleBlock(
      '.sniptale-content-popover .sniptale-glass-destructive'
    );

    expect(destructiveButtonBlock).toContain('border: none;');
    expect(destructiveButtonBlock).toContain('background: transparent;');
    expect(destructiveButtonBlock).toContain('var(--sniptale-color-danger) 72%');
  });
});

it('reserves a separate contextual slider strip below embedded inspector labels', () => {
  const embedded = readRuleBlock('.sniptale-content-popover .sniptale-compact-workspace');
  expect(embedded).toContain('--sniptale-parameter-row-height: 40px');
  expect(embedded).toContain('--sniptale-parameter-context-space: 8px');
  expect(embedded).toContain('--sniptale-inspector-range-bottom: 4px');
  expect(embedded).toContain('--sniptale-parameter-range-hit-top: -4px');
});

it('obscures host-page text beneath content annotation controls', () => {
  const block = readRuleBlock('.sniptale-content-popover.sniptale-content-appearance-surface');
  expect(block).toContain('background: rgb(from var(--sniptale-color-surface-panel) r g b / 1)');
});
