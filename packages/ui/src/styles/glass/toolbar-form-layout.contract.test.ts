import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const glassToolbarFormLayoutStylesheet = readFileSync(
  new URL('./toolbar-form-layout.css', import.meta.url),
  'utf8'
);

describe('glass.toolbar-form-layout contract', () => {
  it('keeps toolbar shell and button chrome on the layout owner', () => {
    expect(glassToolbarFormLayoutStylesheet).toContain('.sniptale-glass-toolbar {');
    expect(glassToolbarFormLayoutStylesheet).toContain('.sniptale-glass-toolbar-button {');
    expect(glassToolbarFormLayoutStylesheet).toContain(
      '.sniptale-glass-toolbar-button:focus-visible {'
    );
    expect(glassToolbarFormLayoutStylesheet).toContain('.sniptale-glass-toolbar-button:disabled {');
    expect(glassToolbarFormLayoutStylesheet).toContain('.sniptale-glass-toolbar-divider {');
    expect(glassToolbarFormLayoutStylesheet).toContain(
      'border-radius: var(--sniptale-control-radius);'
    );
    expect(glassToolbarFormLayoutStylesheet).toContain('background: var(--sniptale-control-edge);');
    expect(glassToolbarFormLayoutStylesheet).not.toContain('linear-gradient(');
    expect(glassToolbarFormLayoutStylesheet).toMatch(
      /\.sniptale-glass-toolbar-button--active\s*\{[^}]*background:\s*transparent;[^}]*box-shadow:\s*none;/s
    );
    expect(glassToolbarFormLayoutStylesheet).toMatch(
      /\.sniptale-glass-toolbar-button\.sniptale-glass-toolbar-button--active:hover:not\(:disabled\)\s*\{[^}]*color:\s*var\(--sniptale-color-accent-emphasis\);[^}]*background:\s*transparent;/s
    );
  });

  it('keeps toggle-row layout on the layout owner without swallowing form inputs', () => {
    expect(glassToolbarFormLayoutStylesheet).toContain('.sniptale-glass-toggle-row {');
    expect(glassToolbarFormLayoutStylesheet).not.toContain('.sniptale-glass-input {');
    expect(glassToolbarFormLayoutStylesheet).not.toContain('.sniptale-glass-color-trigger {');
  });
});

it('uses the same geometry for content actions and ordinary floating toolbars', () => {
  const button = glassToolbarFormLayoutStylesheet.match(
    /\.sniptale-glass-toolbar-button\s*\{([^}]+)\}/
  )?.[1];
  expect(button).toContain('width: var(--sniptale-control-height);');
  expect(button).toContain('height: var(--sniptale-control-height);');
  expect(button).toContain('border-radius: var(--sniptale-control-radius);');
  expect(glassToolbarFormLayoutStylesheet).not.toContain('border-radius: 4px;');
});
