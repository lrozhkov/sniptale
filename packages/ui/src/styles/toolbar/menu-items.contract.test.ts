import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const toolbarMenuItemsStylesheet = readFileSync(
  new URL('./menu-items.css', import.meta.url),
  'utf8'
);

describe('toolbar-menu-items contract', () => {
  it('keeps selectable menu rows, copy, and badge chrome on the items owner', () => {
    expect(toolbarMenuItemsStylesheet).toContain('.sniptale-popover-item {');
    expect(toolbarMenuItemsStylesheet).toContain('border-radius: var(--sniptale-control-radius);');
    expect(toolbarMenuItemsStylesheet).toContain('font-family: var(--sniptale-font-interface);');
    expect(toolbarMenuItemsStylesheet).toContain('.sniptale-popover-item-selected {');
    expect(toolbarMenuItemsStylesheet).toContain('.sniptale-toolbar-menu-item-badge {');
    expect(toolbarMenuItemsStylesheet).toContain('border: 1px solid var(--sniptale-control-edge);');
    expect(toolbarMenuItemsStylesheet).toContain('background: var(--sniptale-color-field);');
    expect(toolbarMenuItemsStylesheet).toContain('.sniptale-popover-divider {');
  });

  it('allows a compact menu item to keep an important hint visible', () => {
    expect(toolbarMenuItemsStylesheet).toContain(
      '.sniptale-toolbar-menu--compact .sniptale-toolbar-menu-item-hint--show-compact {'
    );
  });

  it('does not keep menu-surface or countdown ownership inline', () => {
    expect(toolbarMenuItemsStylesheet).not.toContain('.sniptale-popover-menu {');
    expect(toolbarMenuItemsStylesheet).not.toContain('.sniptale-countdown-toast {');
  });

  it('provides a neutral keyboard focus ring and suppresses focus rings in pointer modality', () => {
    const focusRule = toolbarMenuItemsStylesheet.match(
      /\.sniptale-popover-item:focus-visible:not\(\[data-focus-restoration='pointer'\]\)\s*\{[^}]*\}/u
    )?.[0];
    expect(focusRule).toBeTruthy();
    expect(focusRule).toContain('outline: 2px solid var(--sniptale-color-focus-ring);');
    expect(focusRule).not.toContain('var(--sniptale-color-accent)');
    expect(toolbarMenuItemsStylesheet).toContain(
      "[data-sniptale-input-modality='pointer'] .sniptale-popover-item:focus-visible"
    );
    expect(toolbarMenuItemsStylesheet).toContain(
      ":host([data-sniptale-input-modality='pointer']) .sniptale-popover-item:focus-visible"
    );
  });
});
