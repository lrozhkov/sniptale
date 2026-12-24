import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const glassColorControlsStylesheet = readFileSync(
  new URL('./color-controls.css', import.meta.url),
  'utf8'
);

describe('glass.color-controls contract', () => {
  it('keeps color field layout, trigger, and palette selectors on the color owner', () => {
    expect(glassColorControlsStylesheet).toContain('.sniptale-glass-color-row {');
    expect(glassColorControlsStylesheet).toContain('.sniptale-glass-color-trigger {');
    expect(glassColorControlsStylesheet).toContain('.sniptale-glass-color-option {');
    expect(glassColorControlsStylesheet).toContain('.sniptale-glass-color-option:focus-visible {');
  });

  it('supports the runtime disabled class contract used by ProductGlassControls', () => {
    expect(glassColorControlsStylesheet).toContain('.sniptale-glass-color-trigger--disabled,');
    expect(glassColorControlsStylesheet).toContain('.sniptale-glass-hidden-color {');
  });

  it('uses shared control tokens without legacy bevels or glow rings', () => {
    expect(glassColorControlsStylesheet).toContain('min-height: var(--sniptale-control-height);');
    expect(glassColorControlsStylesheet).toContain(
      'border-radius: var(--sniptale-control-radius);'
    );
    expect(glassColorControlsStylesheet).toContain('font: var(--sniptale-control-value-font);');
    expect(glassColorControlsStylesheet).not.toContain('border-radius: 999px;');
    expect(glassColorControlsStylesheet).not.toContain('inset 0 1px 0');
  });

  it('separates the active outline from the fill, including on hover', () => {
    const active = glassColorControlsStylesheet
      .split('.sniptale-glass-color-option--active:hover:not(:disabled) {')[1]
      ?.split('}')[0];
    expect(active).toContain('border-color: transparent;');
    expect(active).toContain('background-clip: padding-box;');
    expect(active).toContain('box-shadow: none;');
    const outline = glassColorControlsStylesheet
      .split('.sniptale-glass-color-option--active:not(:focus-visible) {')[1]
      ?.split('}')[0];
    expect(outline).toContain('outline: 1px solid var(--sniptale-color-accent);');
    expect(outline).toContain('outline-offset: 0;');
  });
});
