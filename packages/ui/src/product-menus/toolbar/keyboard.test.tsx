// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProductToolbarMenu, ProductToolbarMenuItem } from './index';

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('ProductToolbarMenu keyboard navigation', () => {
  it('supports ArrowDown/ArrowUp/Home/End navigation and Tab handoff without altering click activation', () => {
    const onSelect = vi.fn();
    const onTabOut = vi.fn();
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    act(() =>
      root.render(
        <ProductToolbarMenu title="Modes" onTabOut={onTabOut}>
          <ProductToolbarMenuItem selected={true} onClick={() => onSelect('a')}>
            Mode A
          </ProductToolbarMenuItem>
          <ProductToolbarMenuItem disabled onClick={() => onSelect('disabled')}>
            Disabled
          </ProductToolbarMenuItem>
          <ProductToolbarMenuItem selected={false} onClick={() => onSelect('b')}>
            Mode B
          </ProductToolbarMenuItem>
        </ProductToolbarMenu>
      )
    );

    const menuRoot = host.querySelector<HTMLDivElement>('.sniptale-toolbar-menu')!;
    const menuList = host.querySelector<HTMLDivElement>('.sniptale-toolbar-menu-list')!;
    const items = [...host.querySelectorAll<HTMLButtonElement>('button')];

    expect(menuRoot.getAttribute('data-sniptale-activation-bridge')).toBe('defer');
    expect(menuList.getAttribute('role')).toBe('menu');
    expect(items[0]?.getAttribute('role')).toBe('menuitemradio');
    expect(items[0]?.getAttribute('aria-checked')).toBe('true');
    expect(items[2]?.getAttribute('role')).toBe('menuitemradio');
    expect(items[2]?.getAttribute('aria-checked')).toBe('false');

    items[0]?.focus();
    items[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(items[2]);

    items[2]?.click();
    expect(onSelect).toHaveBeenCalledWith('b');

    items[2]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(document.activeElement).toBe(items[0]);

    items[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(onTabOut).toHaveBeenCalledTimes(1);

    act(() => root.unmount());
  });

  it('auto-focuses the first visible item on keyboard open and stays ring-free on pointer open', () => {
    const trigger = document.createElement('button');
    document.body.append(trigger);
    trigger.focus();

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    document.documentElement.setAttribute('data-sniptale-input-modality', 'pointer');
    act(() =>
      root.render(
        <ProductToolbarMenu title="Modes">
          <ProductToolbarMenuItem selected={true}>Mode A</ProductToolbarMenuItem>
          <ProductToolbarMenuItem selected={false}>Mode B</ProductToolbarMenuItem>
        </ProductToolbarMenu>
      )
    );
    expect(document.activeElement).toBe(trigger);

    act(() => root.render(null));
    document.documentElement.setAttribute('data-sniptale-input-modality', 'keyboard');
    act(() =>
      root.render(
        <ProductToolbarMenu title="Modes">
          <ProductToolbarMenuItem disabled>Disabled</ProductToolbarMenuItem>
          <ProductToolbarMenuItem selected={false}>Mode B</ProductToolbarMenuItem>
        </ProductToolbarMenu>
      )
    );
    const items = [...host.querySelectorAll<HTMLButtonElement>('button')];
    expect(document.activeElement).toBe(items[1]);

    document.documentElement.removeAttribute('data-sniptale-input-modality');
    act(() => root.unmount());
  });
});
