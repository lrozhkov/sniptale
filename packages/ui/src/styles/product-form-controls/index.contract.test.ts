import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const productFormControlsStylesheet = readFileSync(new URL('./index.css', import.meta.url), 'utf8');
const productRangeStylesheet = readFileSync(new URL('./range.css', import.meta.url), 'utf8');
const productSelectStylesheet = readFileSync(new URL('./select.css', import.meta.url), 'utf8');

function readRangeRuleBlock(selector: string, occurrence = 0): string {
  let blockStart = -1;
  let searchFrom = 0;
  for (let index = 0; index <= occurrence; index += 1) {
    blockStart = productRangeStylesheet.indexOf(selector, searchFrom);
    searchFrom = blockStart + selector.length;
  }

  expect(blockStart).toBeGreaterThanOrEqual(0);
  const bodyStart = productRangeStylesheet.indexOf('{', blockStart);
  const bodyEnd = productRangeStylesheet.indexOf('\n}', bodyStart);
  expect(bodyStart).toBeGreaterThanOrEqual(0);
  expect(bodyEnd).toBeGreaterThan(bodyStart);
  return productRangeStylesheet.slice(bodyStart, bodyEnd);
}

function expectProductRangeThumbContract() {
  const webkitThumbBlock = readRangeRuleBlock('.sniptale-range::-webkit-slider-thumb');
  const mozThumbBlock = readRangeRuleBlock('.sniptale-range::-moz-range-thumb');
  const webkitThumbHoverBlock = readRangeRuleBlock(
    '.sniptale-range:enabled:is(:hover, :focus-visible)::-webkit-slider-thumb'
  );
  const mozThumbHoverBlock = readRangeRuleBlock(
    '.sniptale-range:enabled:is(:hover, :focus-visible)::-moz-range-thumb'
  );
  const webkitThumbActiveBlock = readRangeRuleBlock(
    '.sniptale-range:enabled:active::-webkit-slider-thumb'
  );
  const mozThumbActiveBlock = readRangeRuleBlock(
    '.sniptale-range:enabled:active::-moz-range-thumb'
  );

  expect(productRangeStylesheet).toContain('--sniptale-range-thumb-size: 11px;');
  expect(productRangeStylesheet).toContain('--sniptale-range-shell-border-hover: transparent;');
  expect(productRangeStylesheet).toContain('--sniptale-range-shell-bg-hover: transparent;');
  expect(productRangeStylesheet).toContain('--sniptale-range-shell-shadow-hover: none;');
  expect(productRangeStylesheet).toContain('--sniptale-range-shell-border-active: transparent;');
  expect(productRangeStylesheet).toContain('--sniptale-range-shell-bg-active: transparent;');
  expect(productRangeStylesheet).toContain('--sniptale-range-shell-shadow-active: none;');
  expect(webkitThumbBlock).toContain('border: 2px solid var(--sniptale-color-accent);');
  expect(webkitThumbBlock).toContain('border-radius: 50%;');
  expect(webkitThumbBlock).toContain('background: var(--sniptale-color-surface-panel);');
  expect(webkitThumbBlock).toContain(
    'calc((var(--sniptale-range-track-height) - var(--sniptale-range-thumb-size)) / 2)'
  );
  expect(mozThumbBlock).toContain('border: 2px solid var(--sniptale-color-accent);');
  expect(mozThumbBlock).toContain('border-radius: 50%;');
  expect(mozThumbBlock).toContain('background: var(--sniptale-color-surface-panel);');
  expect(webkitThumbHoverBlock).toContain('transform: scale(1.12);');
  expect(webkitThumbHoverBlock).toContain('box-shadow: 0 0 0 4px var(--sniptale-control-tint);');
  expect(mozThumbHoverBlock).toContain('transform: scale(1.12);');
  expect(mozThumbHoverBlock).toContain('box-shadow: 0 0 0 4px var(--sniptale-control-tint);');
  expect(webkitThumbActiveBlock).toContain('transition: none;');
  expect(mozThumbActiveBlock).toContain('transition: none;');
}

describe('product-form-controls contract', () => {
  it('uses text-entry cursors for editable fields without weakening disabled feedback', () => {
    expect(productFormControlsStylesheet).toContain('cursor: text;');
    expect(productFormControlsStylesheet).toContain(
      '.sniptale-input:disabled,\n.sniptale-textarea:disabled {\n  opacity: 0.55;\n  cursor: not-allowed;\n}'
    );
    expect(productFormControlsStylesheet).toContain(
      '.sniptale-input:focus::placeholder,\n.sniptale-textarea:focus::placeholder {'
    );
    expect(productFormControlsStylesheet).toContain(
      '.sniptale-input::placeholder,\n.sniptale-textarea::placeholder {'
    );
    expect(productFormControlsStylesheet).toContain(
      'font-style: var(--sniptale-placeholder-style, normal);'
    );
    expect(productFormControlsStylesheet).toContain('opacity: 0;');
    expect(productFormControlsStylesheet).toContain(
      '.sniptale-text-value > input.sniptale-input-compact {'
    );
    expect(productFormControlsStylesheet).toContain('min-height: var(--sniptale-control-height);');
  });

  it('keeps product range track and thumb rendering under the shared form owner', () => {
    const webkitTrackBlock = readRangeRuleBlock('.sniptale-range::-webkit-slider-runnable-track');
    const mozTrackBlock = readRangeRuleBlock('.sniptale-range::-moz-range-track');
    const mozProgressBlock = readRangeRuleBlock('.sniptale-range::-moz-range-progress');

    expect(productFormControlsStylesheet).toContain("@import './range.css';");
    expect(productRangeStylesheet).toContain('--sniptale-range-fill-ratio: 50%;');
    expect(productRangeStylesheet).toContain('--sniptale-range-shell-height: 40px;');
    expect(productRangeStylesheet).toContain('--sniptale-range-shell-padding-inline: 0px;');
    expect(productRangeStylesheet).toContain('--sniptale-range-shell-border-idle: transparent;');
    expect(productRangeStylesheet).toContain('.sniptale-range:hover {');
    expect(productRangeStylesheet).toContain('.sniptale-range:focus-visible,');
    expect(productRangeStylesheet).toContain('--sniptale-range-track-height: 3px;');
    expect(webkitTrackBlock).toContain('height: var(--sniptale-range-track-height);');
    expect(webkitTrackBlock).not.toContain('transform:');
    expect(webkitTrackBlock).toContain('var(--sniptale-range-fill-ratio)');
    expect(webkitTrackBlock).toContain('var(--sniptale-color-field-border)');
    expect(mozTrackBlock).toContain('height: var(--sniptale-range-track-height);');
    expect(mozTrackBlock).not.toContain('transform:');
    expect(mozTrackBlock).toContain('var(--sniptale-color-field-border)');
    expect(mozProgressBlock).toContain('height: var(--sniptale-range-track-height);');
    expect(mozProgressBlock).not.toContain('transform:');
    expect(mozProgressBlock).toContain('var(--sniptale-color-accent)');
    expect(productRangeStylesheet).toContain(
      '.sniptale-range.sniptale-range--edge::-webkit-slider-runnable-track'
    );
    expect(productRangeStylesheet).toContain(
      '.sniptale-range.sniptale-color-selector-hue-range::-webkit-slider-runnable-track'
    );
    expectProductRangeThumbContract();
  });

  it('uses the unified thin inspector switch design for product toggles, glass switches, sm, and data-state-label', () => {
    expect(productFormControlsStylesheet).toContain(
      '.sniptale-product-toggle,\n.sniptale-glass-switch {'
    );
    expect(productFormControlsStylesheet).toContain(
      ':is(.sniptale-product-toggle-checked, .sniptale-glass-switch--on):not([data-state-label])::before {\n  background: var(--sniptale-color-accent);\n}'
    );
    expect(productFormControlsStylesheet).toContain(
      'background: var(--sniptale-color-toggle-thumb);'
    );
    expect(productFormControlsStylesheet).toContain('transform: translateX(16px);');
    expect(productFormControlsStylesheet).toContain('.sniptale-product-toggle-sm {');
    expect(productFormControlsStylesheet).toContain('transform: translateX(14px);');
    expect(productFormControlsStylesheet).toContain('content: attr(data-state-label);');
  });

  it('keeps compact select labels single-line in triggers and two-line clamped in menus', () => {
    expect(productFormControlsStylesheet).toContain("@import './select.css';");
    expect(productSelectStylesheet).toContain(
      '--sniptale-field-bg-idle: var(--sniptale-color-field);'
    );
    expect(productSelectStylesheet).toContain(
      '.sniptale-select:hover:not(.sniptale-select-disabled) {'
    );
    expect(productSelectStylesheet).toContain('.sniptale-select-open {');
    expect(productSelectStylesheet).toContain('.sniptale-select-value-label-trigger {');
    expect(productSelectStylesheet).toContain('text-overflow: ellipsis;');
    expect(productSelectStylesheet).toContain('white-space: nowrap;');
    expect(productSelectStylesheet).toContain('.sniptale-select-value-label-menu {');
    expect(productSelectStylesheet).toContain('-webkit-line-clamp: 2;');
    expect(productSelectStylesheet).toContain('word-break: break-word;');
  });
});

it('keeps form fields on one surface even when AI styles load later', () => {
  const sources = [
    '../ai-modal-content/fields.css',
    '../overlays/ai-modal-overrides/surface.css',
    '../overlays/ai-modal-overrides/template-editor.css',
  ];
  for (const source of sources) {
    const css = readFileSync(new URL(source, import.meta.url), 'utf8');
    expect(css).not.toMatch(
      /\.sniptale-(?:textarea|input)(?![a-z-]|::)[^{}]*\{[^}]*(?:box-shadow|border-radius|linear-gradient)/
    );
  }
  expect(productFormControlsStylesheet).toContain(
    'border: 1px solid var(--sniptale-control-edge);'
  );
  expect(productFormControlsStylesheet).toContain('font: var(--sniptale-control-value-font);');
});
