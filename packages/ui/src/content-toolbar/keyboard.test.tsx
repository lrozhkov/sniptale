// @vitest-environment jsdom

import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContentToolbarButton, ContentToolbarShell } from './index';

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

describe('ContentToolbarShell opt-in keyboard semantics', () => {
  it('leaves role, aria-orientation, and button tabIndex untouched when not opted in', () => {
    act(() => {
      root?.render(
        <ContentToolbarShell>
          <ContentToolbarButton type="button" title="First">
            First
          </ContentToolbarButton>
          <ContentToolbarButton type="button" title="Second">
            Second
          </ContentToolbarButton>
        </ContentToolbarShell>
      );
    });

    const shell = container?.querySelector<HTMLElement>('[data-ui="shared.ui.content-toolbar"]');
    const buttons = container?.querySelectorAll<HTMLButtonElement>('button') ?? [];

    expect(shell?.getAttribute('role')).toBeNull();
    expect(shell?.getAttribute('aria-orientation')).toBeNull();
    expect(buttons[0]?.getAttribute('tabindex')).toBeNull();
    expect(buttons[1]?.getAttribute('tabindex')).toBeNull();
  });

  it('enables toolbar semantics, roving tabindex, and arrow navigation when opted in', () => {
    const shellRef = createRef<HTMLDivElement>();

    act(() => {
      root?.render(
        <ContentToolbarShell ref={shellRef} keyboardNavigation>
          <ContentToolbarButton type="button" title="First">
            First
          </ContentToolbarButton>
          <ContentToolbarButton type="button" title="Second">
            Second
          </ContentToolbarButton>
          <ContentToolbarButton type="button" title="Third">
            Third
          </ContentToolbarButton>
        </ContentToolbarShell>
      );
    });

    const shell = shellRef.current;
    const buttons = Array.from(container?.querySelectorAll<HTMLButtonElement>('button') ?? []);

    expect(shell).not.toBeNull();
    expect(shell?.getAttribute('role')).toBe('toolbar');
    expect(shell?.getAttribute('aria-orientation')).toBe('horizontal');
    expect(buttons.map((button) => button.tabIndex)).toEqual([0, -1, -1]);

    act(() => {
      buttons[0]?.focus();
      buttons[0]?.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowRight' })
      );
    });

    expect(document.activeElement).toBe(buttons[1]);
    expect(buttons.map((button) => button.tabIndex)).toEqual([-1, 0, -1]);

    act(() => {
      buttons[1]?.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'End' })
      );
    });

    expect(document.activeElement).toBe(buttons[2]);
    expect(buttons.map((button) => button.tabIndex)).toEqual([-1, -1, 0]);
  });

  it('supports vertical orientation and callback refs without changing shell classes', () => {
    const callbackRef = vi.fn();

    act(() => {
      root?.render(
        <ContentToolbarShell
          ref={callbackRef}
          keyboardNavigation={{ orientation: 'vertical' }}
          className="custom-shell"
        >
          <ContentToolbarButton type="button" title="Top">
            Top
          </ContentToolbarButton>
          <ContentToolbarButton type="button" title="Bottom">
            Bottom
          </ContentToolbarButton>
        </ContentToolbarShell>
      );
    });

    const shell = container?.querySelector<HTMLElement>('[data-ui="shared.ui.content-toolbar"]');
    const buttons = Array.from(container?.querySelectorAll<HTMLButtonElement>('button') ?? []);

    expect(callbackRef).toHaveBeenCalledWith(shell);
    expect(shell?.getAttribute('role')).toBe('toolbar');
    expect(shell?.getAttribute('aria-orientation')).toBe('vertical');
    expect(shell?.className).toContain('sniptale-toolbar-root');
    expect(shell?.className).toContain('custom-shell');

    act(() => {
      buttons[0]?.focus();
      buttons[0]?.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowDown' })
      );
    });

    expect(document.activeElement).toBe(buttons[1]);
  });
});
