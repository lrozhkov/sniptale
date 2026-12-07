// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createFloatingEscapeStack,
  getDocumentFloatingEscapeStack,
  type FloatingEscapeStack,
} from '../floating-interactions/dismissal';
import { useGlassSelectDismiss } from './dismiss';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function DismissHarness(props: {
  isOpen: boolean;
  setIsOpen: (value: boolean) => void;
  escapeStack?: FloatingEscapeStack | null;
}) {
  const containerRef = { current: document.getElementById('select-root') as HTMLDivElement | null };
  const menuRef = { current: document.getElementById('menu-root') as HTMLDivElement | null };

  useGlassSelectDismiss({
    isOpen: props.isOpen,
    setIsOpen: props.setIsOpen,
    containerRef,
    menuRef,
    ...(props.escapeStack === undefined ? {} : { escapeStack: props.escapeStack }),
  });

  return null;
}

function renderHarness(
  isOpen: boolean,
  setIsOpen: (value: boolean) => void,
  escapeStack?: FloatingEscapeStack | null
) {
  container = document.createElement('div');
  container.innerHTML =
    '<div id="select-root"></div><div id="menu-root"></div><div id="outside"></div>';
  document.body.appendChild(container);
  root = createRoot(container);

  act(() => {
    root?.render(
      <DismissHarness
        isOpen={isOpen}
        setIsOpen={setIsOpen}
        {...(escapeStack === undefined ? {} : { escapeStack })}
      />
    );
  });

  return {
    selectRoot: container.querySelector<HTMLElement>('#select-root'),
    menuRoot: container.querySelector<HTMLElement>('#menu-root'),
    outside: container.querySelector<HTMLElement>('#outside'),
  };
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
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

describe('useGlassSelectDismiss', () => {
  it('ignores mousedown events that stay within the select or menu owners', () => {
    const setIsOpen = vi.fn();
    const { menuRoot, selectRoot } = renderHarness(true, setIsOpen);

    act(() => {
      selectRoot?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      menuRoot?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });

    expect(setIsOpen).not.toHaveBeenCalled();
  });

  it('closes on outside mousedown', () => {
    const setIsOpen = vi.fn();
    renderHarness(true, setIsOpen);

    act(() => {
      document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });

    expect(setIsOpen).toHaveBeenCalledOnce();
    expect(setIsOpen).toHaveBeenCalledWith(false);
  });
});

describe('useGlassSelectDismiss keyboard handling', () => {
  it('closes on Escape while open', () => {
    const setIsOpen = vi.fn();
    renderHarness(true, setIsOpen);

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
    });

    expect(setIsOpen).toHaveBeenCalledOnce();
    expect(setIsOpen).toHaveBeenCalledWith(false);
  });

  it('dismisses LIFO on the shared document Escape stack without closing parent layers', () => {
    const parentEscape = vi.fn(() => true);
    const unregisterParent = getDocumentFloatingEscapeStack(document).push({
      onEscape: parentEscape,
    });
    const setIsOpen = vi.fn();

    try {
      renderHarness(true, setIsOpen);

      const event = new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'Escape',
      });
      act(() => {
        document.dispatchEvent(event);
      });

      expect(setIsOpen).toHaveBeenCalledOnce();
      expect(setIsOpen).toHaveBeenCalledWith(false);
      expect(parentEscape).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(true);
    } finally {
      unregisterParent();
    }
  });

  it('registers on an explicit escapeStack when provided', () => {
    const customStack = createFloatingEscapeStack(window);
    const parentEscape = vi.fn(() => true);
    const unregisterParent = customStack.push({ onEscape: parentEscape });
    const setIsOpen = vi.fn();

    try {
      renderHarness(true, setIsOpen, customStack);
      expect(customStack.size()).toBe(2);

      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
      });

      expect(setIsOpen).toHaveBeenCalledOnce();
      expect(parentEscape).not.toHaveBeenCalled();
    } finally {
      unregisterParent();
    }
  });
});

describe('useGlassSelectDismiss closed state', () => {
  it('does not react to document events while closed', () => {
    const setIsOpen = vi.fn();
    const { outside } = renderHarness(false, setIsOpen);

    act(() => {
      outside?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
    });

    expect(setIsOpen).not.toHaveBeenCalled();
  });
});
