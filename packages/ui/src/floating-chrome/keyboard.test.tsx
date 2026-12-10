// @vitest-environment jsdom

import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FloatingChromeToolbar } from './index';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('FloatingChromeToolbar opt-in keyboard semantics', () => {
  it('preserves default markup and button tabIndex when keyboardNavigation is omitted', () => {
    act(() => {
      root?.render(
        <FloatingChromeToolbar>
          <button type="button">Undo</button>
          <button type="button">Redo</button>
        </FloatingChromeToolbar>
      );
    });

    const toolbar = container?.querySelector<HTMLElement>(
      '[data-ui="shared.ui.floating-chrome.toolbar"]'
    );
    const buttons = container?.querySelectorAll<HTMLButtonElement>('button') ?? [];

    expect(toolbar?.getAttribute('role')).toBeNull();
    expect(toolbar?.getAttribute('aria-orientation')).toBeNull();
    expect(buttons[0]?.getAttribute('tabindex')).toBeNull();
    expect(buttons[1]?.getAttribute('tabindex')).toBeNull();
  });

  it('enables toolbar role, roving tabindex, and arrow navigation when opted in', () => {
    const toolbarRef = createRef<HTMLDivElement>();

    act(() => {
      root?.render(
        <FloatingChromeToolbar ref={toolbarRef} keyboardNavigation>
          <button type="button">Select</button>
          <button type="button">Arrow</button>
          <button type="button">Text</button>
        </FloatingChromeToolbar>
      );
    });

    const toolbar = toolbarRef.current;
    const buttons = Array.from(container?.querySelectorAll<HTMLButtonElement>('button') ?? []);

    expect(toolbar).not.toBeNull();
    expect(toolbar?.getAttribute('role')).toBe('toolbar');
    expect(toolbar?.getAttribute('aria-orientation')).toBe('horizontal');
    expect(toolbar?.className).toContain('sniptale-toolbar-root');
    expect(toolbar?.className).toContain('flex items-center');
    expect(buttons.map((button) => button.tabIndex)).toEqual([0, -1, -1]);

    act(() => {
      buttons[0]?.focus();
      buttons[0]?.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowRight' })
      );
    });

    expect(document.activeElement).toBe(buttons[1]);
    expect(buttons.map((button) => button.tabIndex)).toEqual([-1, 0, -1]);
  });

  it('respects vertical orientation and explicit menu trigger open handler', () => {
    const onOpenTriggerMenu = vi.fn();

    act(() => {
      root?.render(
        <FloatingChromeToolbar keyboardNavigation={{ orientation: 'vertical', onOpenTriggerMenu }}>
          <button type="button" aria-haspopup="menu" aria-expanded="false">
            Shape
          </button>
          <button type="button">Crop</button>
        </FloatingChromeToolbar>
      );
    });

    const toolbar = container?.querySelector<HTMLElement>(
      '[data-ui="shared.ui.floating-chrome.toolbar"]'
    );
    const buttons = Array.from(container?.querySelectorAll<HTMLButtonElement>('button') ?? []);

    expect(toolbar?.getAttribute('role')).toBe('toolbar');
    expect(toolbar?.getAttribute('aria-orientation')).toBe('vertical');

    act(() => {
      buttons[0]?.focus();
      buttons[0]?.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowRight' })
      );
    });

    expect(onOpenTriggerMenu).toHaveBeenCalledTimes(1);
    expect(onOpenTriggerMenu.mock.calls[0]?.[0]).toBe(buttons[0]);
  });
});
