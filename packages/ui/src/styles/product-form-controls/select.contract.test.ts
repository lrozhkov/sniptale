import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const selectStylesheet = readFileSync(new URL('./select.css', import.meta.url), 'utf8');

describe('product-form-controls.select contract', () => {
  it.each(['.sniptale-select {', '.sniptale-select-menu {'])(
    'uses canonical control value typography in %s',
    (selector) => {
      const start = selectStylesheet.indexOf(selector);
      expect(start).toBeGreaterThanOrEqual(0);
      const rule = selectStylesheet.slice(start, selectStylesheet.indexOf('}', start) + 1);
      expect(rule).toContain('--sniptale-control-value-font');
      expect(rule).toContain('var(--sniptale-font-interface)');
    }
  );

  it('keeps select trigger and menu surfaces on shared control and panel tokens', () => {
    const selectRule = selectStylesheet.slice(
      selectStylesheet.indexOf('.sniptale-select {'),
      selectStylesheet.indexOf('}', selectStylesheet.indexOf('.sniptale-select {')) + 1
    );
    const menuRule = selectStylesheet.slice(
      selectStylesheet.indexOf('.sniptale-select-menu {'),
      selectStylesheet.indexOf('}', selectStylesheet.indexOf('.sniptale-select-menu {')) + 1
    );

    expect(selectRule).toContain('--sniptale-field-height: var(--sniptale-control-height, 32px);');
    expect(selectRule).toContain('--sniptale-field-radius: var(--sniptale-control-radius, 6px);');
    expect(selectRule).toContain('--sniptale-field-bg-idle: var(--sniptale-color-field);');
    expect(selectRule).toContain(
      '--sniptale-field-border-idle: var(--sniptale-control-edge, var(--sniptale-color-field-border));'
    );
    expect(selectRule).toContain('--sniptale-control-focus-edge');
    expect(menuRule).toContain('border-radius: var(--sniptale-radius-md);');
    expect(menuRule).toContain('background: var(--sniptale-color-surface-panel);');
  });

  it('lets portaled menus use the viewport instead of imposing the inline scroll cap', () => {
    const portalRule = selectStylesheet.slice(
      selectStylesheet.indexOf('.sniptale-select-menu-portal {'),
      selectStylesheet.indexOf('}', selectStylesheet.indexOf('.sniptale-select-menu-portal {')) + 1
    );

    expect(portalRule).toContain('position: fixed;');
    expect(portalRule).toContain('max-height: calc(100dvh - 16px);');
    expect(portalRule).not.toContain('max-height: 16rem;');
  });
});
