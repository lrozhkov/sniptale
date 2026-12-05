// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDocumentFloatingEscapeStack } from '@sniptale/ui/floating-interactions/dismissal';
import { useToolbarMenuState, type ToolbarMenuState } from './menu';

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let currentState: ToolbarMenuState | null = null;

function ToolbarMenuStateHarness() {
  currentState = useToolbarMenuState();
  return null;
}

function renderHarness() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  act(() => {
    root?.render(<ToolbarMenuStateHarness />);
  });
}

function getCurrentState(): ToolbarMenuState {
  if (!currentState) {
    throw new Error('Toolbar menu state did not render');
  }

  return currentState;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  renderHarness();
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  currentState = null;
  vi.unstubAllGlobals();
});

describe('useToolbarMenuState', () => {
  it('keeps only one toolbar popover active across capture and preparation menus', () => {
    act(() => getCurrentState().setShowCaptureMenu(true));

    expect(getCurrentState().activeMenuType).toBe('capture');
    expect(getCurrentState().showCaptureMenu).toBe(true);

    act(() => getCurrentState().toggleMenu('mode'));

    expect(getCurrentState().activeMenuType).toBe('mode');
    expect(getCurrentState().showCaptureMenu).toBe(false);
  });

  it('closes timer and viewport menus when toolbar settings opens', () => {
    act(() => getCurrentState().setShowTimerMenu(true));
    expect(getCurrentState().showTimerMenu).toBe(true);

    act(() => getCurrentState().toggleMenu('settings'));

    expect(getCurrentState().activeMenuType).toBe('settings');
    expect(getCurrentState().showTimerMenu).toBe(false);

    act(() => getCurrentState().setViewportMenuOpen(true));
    expect(getCurrentState().viewportMenuOpen).toBe(true);

    act(() => getCurrentState().toggleMenu('settings'));

    expect(getCurrentState().activeMenuType).toBe('settings');
    expect(getCurrentState().viewportMenuOpen).toBe(false);
  });

  it('consumes the first Escape for any active menu and leaves the next Escape to the mode', () => {
    const modeEscapeHandler = vi.fn();
    const handleModeEscape = (event: KeyboardEvent) => {
      if (!event.defaultPrevented) {
        modeEscapeHandler();
      }
    };
    window.addEventListener('keydown', handleModeEscape, { capture: true });
    act(() => getCurrentState().toggleMenu('timer'));

    const menuEscape = new KeyboardEvent('keydown', { cancelable: true, key: 'Escape' });
    act(() => window.dispatchEvent(menuEscape));

    expect(getCurrentState().activeMenuType).toBeNull();
    expect(menuEscape.defaultPrevented).toBe(true);
    expect(modeEscapeHandler).not.toHaveBeenCalled();

    const modeEscape = new KeyboardEvent('keydown', { cancelable: true, key: 'Escape' });
    act(() => window.dispatchEvent(modeEscape));

    expect(modeEscapeHandler).toHaveBeenCalledOnce();
    window.removeEventListener('keydown', handleModeEscape, { capture: true });
  });

  it('closes a nested layer on the shared escape stack before closing the parent toolbar menu or mode', () => {
    const modeEscapeHandler = vi.fn();
    const handleModeEscape = (event: KeyboardEvent) => {
      if (!event.defaultPrevented) {
        modeEscapeHandler();
      }
    };
    window.addEventListener('keydown', handleModeEscape, { capture: true });

    let nestedOpen = true;
    const closeNested = vi.fn(() => {
      nestedOpen = false;
    });
    const unregisterNested = getDocumentFloatingEscapeStack(document).push({
      onEscape: () => {
        if (!nestedOpen) return false;
        closeNested();
        return true;
      },
    });

    try {
      act(() => getCurrentState().toggleMenu('frame-style'));

      const firstEscape = new KeyboardEvent('keydown', { cancelable: true, key: 'Escape' });
      act(() => window.dispatchEvent(firstEscape));

      expect(closeNested).toHaveBeenCalledOnce();
      expect(getCurrentState().activeMenuType).toBe('frame-style');
      expect(firstEscape.defaultPrevented).toBe(true);
      expect(modeEscapeHandler).not.toHaveBeenCalled();

      const secondEscape = new KeyboardEvent('keydown', { cancelable: true, key: 'Escape' });
      act(() => window.dispatchEvent(secondEscape));

      expect(getCurrentState().activeMenuType).toBeNull();
      expect(secondEscape.defaultPrevented).toBe(true);
      expect(modeEscapeHandler).not.toHaveBeenCalled();

      const thirdEscape = new KeyboardEvent('keydown', { cancelable: true, key: 'Escape' });
      act(() => window.dispatchEvent(thirdEscape));

      expect(modeEscapeHandler).toHaveBeenCalledOnce();
    } finally {
      unregisterNested();
      window.removeEventListener('keydown', handleModeEscape, { capture: true });
    }
  });
});
