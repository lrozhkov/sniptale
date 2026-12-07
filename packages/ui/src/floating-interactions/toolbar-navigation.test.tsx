// @vitest-environment jsdom

import { act, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  focusFirstActionableControl,
  focusFirstMenuItem,
  isKeyboardInputModalityActive,
  useMenuKeyboardNavigation,
  useToolbarKeyboardNavigation,
  type ToolbarNavigationOrientation,
} from './toolbar-navigation';

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('useToolbarKeyboardNavigation', () => {
  it('manages horizontal roving tabindex and skips disabled, hidden, inert, and nested overlays', () => {
    const onOpenTriggerMenu = vi.fn();
    function Harness({
      orientation = 'horizontal',
    }: {
      orientation?: ToolbarNavigationOrientation;
    }) {
      const containerRef = useRef<HTMLDivElement | null>(null);
      useToolbarKeyboardNavigation({ containerRef, onOpenTriggerMenu, orientation });
      return (
        <div ref={containerRef} role="toolbar" aria-orientation={orientation}>
          <button type="button" data-testid="first">
            First
          </button>
          <button type="button" disabled data-testid="disabled">
            Disabled
          </button>
          <button type="button" hidden data-testid="hidden">
            Hidden
          </button>
          <div inert>
            <button type="button" data-testid="inert">
              Inert
            </button>
          </div>
          <button type="button" aria-haspopup="menu" aria-expanded="false" data-testid="trigger">
            Menu
          </button>
          <div role="menu">
            <button type="button" role="menuitem" data-testid="nested-item">
              Nested
            </button>
          </div>
          <button type="button" data-testid="last">
            Last
          </button>
        </div>
      );
    }

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    act(() => root.render(<Harness />));

    const first = host.querySelector<HTMLButtonElement>('[data-testid="first"]')!;
    const trigger = host.querySelector<HTMLButtonElement>('[data-testid="trigger"]')!;
    const last = host.querySelector<HTMLButtonElement>('[data-testid="last"]')!;
    const nested = host.querySelector<HTMLButtonElement>('[data-testid="nested-item"]')!;

    expect(first.tabIndex).toBe(0);
    expect(trigger.tabIndex).toBe(-1);
    expect(last.tabIndex).toBe(-1);

    first.focus();
    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(document.activeElement).toBe(trigger);
    expect(first.tabIndex).toBe(-1);
    expect(trigger.tabIndex).toBe(0);

    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(onOpenTriggerMenu).toHaveBeenCalledTimes(1);
    expect(onOpenTriggerMenu.mock.calls[0]?.[0]).toBe(trigger);

    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(document.activeElement).toBe(last);

    last.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(document.activeElement).toBe(first);

    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(document.activeElement).toBe(last);

    last.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(document.activeElement).toBe(first);

    // Events inside nested [role="menu"] must not move toolbar focus.
    nested.focus();
    nested.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(document.activeElement).toBe(nested);

    act(() => root.unmount());
  });

  it('navigates vertical toolbars with ArrowDown/ArrowUp and yields to native text/spinbutton inputs', () => {
    const onOpenTriggerMenu = vi.fn();
    function Harness() {
      const containerRef = useRef<HTMLDivElement | null>(null);
      useToolbarKeyboardNavigation({ containerRef, onOpenTriggerMenu, orientation: 'vertical' });
      return (
        <div ref={containerRef} role="toolbar" aria-orientation="vertical">
          <button type="button" data-testid="top">
            Top
          </button>
          <input type="text" data-testid="input" />
          <button type="button" aria-haspopup="menu" aria-expanded="false" data-testid="bottom">
            Bottom
          </button>
        </div>
      );
    }

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    act(() => root.render(<Harness />));

    const top = host.querySelector<HTMLButtonElement>('[data-testid="top"]')!;
    const input = host.querySelector<HTMLInputElement>('[data-testid="input"]')!;
    const bottom = host.querySelector<HTMLButtonElement>('[data-testid="bottom"]')!;

    top.focus();
    top.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(bottom);

    bottom.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(onOpenTriggerMenu).toHaveBeenCalledTimes(1);

    bottom.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(document.activeElement).toBe(top);

    input.focus();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(input);

    act(() => root.unmount());
  });

  it('supports Shadow DOM activeElement and composedPath', () => {
    const shadowHost = document.createElement('div');
    const shadowRoot = shadowHost.attachShadow({ mode: 'open' });
    const mount = document.createElement('div');
    shadowRoot.append(mount);
    document.body.append(shadowHost);

    function Harness() {
      const containerRef = useRef<HTMLDivElement | null>(null);
      useToolbarKeyboardNavigation({ containerRef, orientation: 'horizontal' });
      return (
        <div ref={containerRef} role="toolbar">
          <button type="button" data-testid="a">
            A
          </button>
          <button type="button" data-testid="b">
            B
          </button>
        </div>
      );
    }

    const root = createRoot(mount);
    act(() => root.render(<Harness />));

    const buttonA = shadowRoot.querySelector<HTMLButtonElement>('[data-testid="a"]')!;
    const buttonB = shadowRoot.querySelector<HTMLButtonElement>('[data-testid="b"]')!;

    buttonA.focus();
    buttonA.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, composed: true })
    );
    expect(shadowRoot.activeElement).toBe(buttonB);
    expect(buttonB.tabIndex).toBe(0);
    expect(buttonA.tabIndex).toBe(-1);

    act(() => root.unmount());
  });
});

describe('useMenuKeyboardNavigation', () => {
  it('moves focus with ArrowDown, ArrowUp, Home, End and delegates Tab via onTabOut', () => {
    const onTabOut = vi.fn();
    function Harness() {
      const containerRef = useRef<HTMLDivElement | null>(null);
      useMenuKeyboardNavigation({ containerRef, onTabOut });
      return (
        <div ref={containerRef} role="menu">
          <button type="button" role="menuitem" data-testid="item-1">
            One
          </button>
          <button type="button" role="menuitem" disabled data-testid="item-disabled">
            Disabled
          </button>
          <button type="button" role="menuitemradio" aria-checked="true" data-testid="item-2">
            Two
          </button>
        </div>
      );
    }

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    act(() => root.render(<Harness />));

    const menu = host.querySelector<HTMLDivElement>('[role="menu"]')!;
    const item1 = host.querySelector<HTMLButtonElement>('[data-testid="item-1"]')!;
    const item2 = host.querySelector<HTMLButtonElement>('[data-testid="item-2"]')!;

    expect(focusFirstMenuItem(menu)).toBe(item1);
    expect(document.activeElement).toBe(item1);

    item1.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(item2);

    item2.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(item1);

    item1.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(document.activeElement).toBe(item2);

    item2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(document.activeElement).toBe(item1);

    item1.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(document.activeElement).toBe(item2);

    item2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(onTabOut).toHaveBeenCalledTimes(1);

    act(() => root.unmount());
  });

  it('focuses the first visible actionable control in a portal and detects keyboard modality', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const shadow = host.attachShadow({ mode: 'open' });
    const portal = document.createElement('div');
    portal.innerHTML =
      '<button disabled>Disabled</button>' +
      '<button hidden>Hidden</button>' +
      '<button style="display:none">DisplayNone</button>' +
      '<button data-testid="first-actionable">Action</button>';
    shadow.append(portal);

    const first = portal.querySelector<HTMLButtonElement>('[data-testid="first-actionable"]')!;
    expect(isKeyboardInputModalityActive(first)).toBe(false);
    host.setAttribute('data-sniptale-input-modality', 'keyboard');
    expect(isKeyboardInputModalityActive(first)).toBe(true);
    host.setAttribute('data-sniptale-input-modality', 'pointer');
    expect(isKeyboardInputModalityActive(first)).toBe(false);

    expect(focusFirstActionableControl(portal)).toBe(first);
    expect(shadow.activeElement).toBe(first);
  });
});
