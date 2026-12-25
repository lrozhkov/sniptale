import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const glassInputControlsStylesheet = readFileSync(
  new URL('./input-controls.css', import.meta.url),
  'utf8'
);

describe('glass.input-controls contract', () => {
  it('only adapts the height of the shared range and inherits shared input and switch styles', () => {
    expect(glassInputControlsStylesheet).toContain(
      '--sniptale-range-shell-height: var(--sniptale-control-height)'
    );
    expect(glassInputControlsStylesheet).not.toContain('.sniptale-glass-input {');
    expect(glassInputControlsStylesheet).not.toContain('.sniptale-glass-switch {');
    expect(glassInputControlsStylesheet).not.toContain('.sniptale-glass-switch-thumb {');
    expect(glassInputControlsStylesheet).not.toContain('::-webkit-slider-thumb');
    expect(glassInputControlsStylesheet).not.toContain('::-moz-range-thumb');
  });

  it('keeps destructive and utility text treatments without swallowing color-specific chrome', () => {
    expect(glassInputControlsStylesheet).toContain('.sniptale-glass-destructive {');
    expect(glassInputControlsStylesheet).toContain('.sniptale-glass-muted {');
    expect(glassInputControlsStylesheet).not.toContain('.sniptale-glass-color-trigger {');
    expect(glassInputControlsStylesheet).toContain('min-height: 40px;');
    expect(glassInputControlsStylesheet).toContain('border: none;');
    expect(glassInputControlsStylesheet).toContain('font-size: 12px;');
  });
});
