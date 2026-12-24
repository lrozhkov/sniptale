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

  it('uses the accent border instead of a theme text border for an active color', () => {
    const activeRule = glassColorControlsStylesheet
      .split('.sniptale-glass-color-option--active {')[1]
      ?.split('}')[0];
    expect(activeRule).toContain('var(--sniptale-color-accent) 82%');
    expect(activeRule).not.toContain('var(--sniptale-color-text-primary-strong)');
    expect(activeRule).not.toContain('0 0 0 3px');
  });
});
