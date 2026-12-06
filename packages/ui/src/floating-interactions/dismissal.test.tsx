// @vitest-environment jsdom

import { act, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FLOATING_INTERACTION_OWNED_BY_ATTRIBUTE,
  FLOATING_INTERACTION_OWNER_ID_ATTRIBUTE,
} from './ownership';
import {
  createFloatingFocusOwner,
  FLOATING_FOCUS_RESTORATION_ATTRIBUTE,
  FLOATING_INPUT_MODALITY_ATTRIBUTE,
} from './focus-owner';
import {
  createFloatingEscapeStack,
  useFloatingEscapeLayer,
  useFloatingLayerDismissal,
} from './dismissal';

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE);
  vi.restoreAllMocks();
});

describe('useFloatingLayerDismissal', () => {
  it('closes on outside pointerdown/mousedown but ignores surface, anchor, nested owned layers, and mousemove', () => {
    const anchor = document.createElement('button');
    const outside = document.createElement('div');
    const ownedLayer = document.createElement('div');
    ownedLayer.setAttribute(FLOATING_INTERACTION_OWNED_BY_ATTRIBUTE, 'color-picker');
    const ownedButton = document.createElement('button');
    ownedLayer.append(ownedButton);
    document.body.append(anchor, outside, ownedLayer);

    const onClose = vi.fn();
    function Harness() {
      const surfaceRef = useRef<HTMLDivElement | null>(null);
      useFloatingLayerDismissal({ anchorEl: anchor, isOpen: true, onClose, surfaceRef });
      return (
        <div ref={surfaceRef} data-testid="surface">
          <div {...{ [FLOATING_INTERACTION_OWNER_ID_ATTRIBUTE]: 'color-picker' }}>
            <button type="button">inside</button>
          </div>
        </div>
      );
    }

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    act(() => root.render(<Harness />));

    // Cursor movement far away must never dismiss.
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 9999, clientY: 9999 }));
    expect(onClose).not.toHaveBeenCalled();

    // Anchor and nested owned layer clicks must not dismiss.
    anchor.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    ownedButton.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(onClose).not.toHaveBeenCalled();

    // Outside click dismisses once.
    outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(onClose).toHaveBeenCalledTimes(1);

    act(() => root.unmount());
  });

  it('dismisses stacked layers deepest-first on Escape and restores focus to anchor', () => {
    const anchorA = document.createElement('button');
    const anchorB = document.createElement('button');
    document.body.append(anchorA, anchorB);
    const stack = createFloatingEscapeStack(window);
    const onCloseA = vi.fn();
    const onCloseB = vi.fn();

    function Layer(props: { anchorEl: HTMLElement; open: boolean; onClose: () => void }) {
      const surfaceRef = useRef<HTMLDivElement | null>(null);
      useFloatingLayerDismissal({
        anchorEl: props.anchorEl,
        escapeStack: stack,
        isOpen: props.open,
        onClose: props.onClose,
        surfaceRef,
      });
      return <div ref={surfaceRef} />;
    }

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    act(() =>
      root.render(
        <>
          <Layer anchorEl={anchorA} open onClose={onCloseA} />
          <Layer anchorEl={anchorB} open onClose={onCloseB} />
        </>
      )
    );

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onCloseB).toHaveBeenCalledTimes(1);
    expect(onCloseA).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(anchorB);

    act(() =>
      root.render(
        <>
          <Layer anchorEl={anchorA} open onClose={onCloseA} />
          <Layer anchorEl={anchorB} open={false} onClose={onCloseB} />
        </>
      )
    );

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onCloseA).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(anchorA);

    act(() => root.unmount());
  });

  it('skips Escape dismissal when an inspector numeric spinbutton is active', () => {
    const numeric = document.createElement('div');
    numeric.className = 'sniptale-inspector-numeric';
    const input = document.createElement('input');
    input.type = 'text';
    input.setAttribute('role', 'spinbutton');
    numeric.append(input);
    document.body.append(numeric);

    const onClose = vi.fn();
    function Harness() {
      const surfaceRef = useRef<HTMLDivElement | null>(null);
      useFloatingLayerDismissal({ isOpen: true, onClose, surfaceRef });
      return <div ref={surfaceRef} />;
    }

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    act(() => root.render(<Harness />));

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onClose).not.toHaveBeenCalled();

    act(() => root.unmount());
  });

  it('routes Escape focus restoration through focusOwner so subsequent keyboard nav clears pointer marker', () => {
    const anchor = document.createElement('button');
    document.body.append(anchor);
    const focusOwner = createFloatingFocusOwner();
    const unbind = focusOwner.bind();
    const onClose = vi.fn();

    function Harness() {
      const surfaceRef = useRef<HTMLDivElement | null>(null);
      useFloatingLayerDismissal({
        anchorEl: anchor,
        focusOwner,
        isOpen: true,
        onClose,
        surfaceRef,
      });
      return <div ref={surfaceRef} />;
    }

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    act(() => root.render(<Harness />));

    anchor.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(anchor);
    expect(anchor.getAttribute(FLOATING_FOCUS_RESTORATION_ATTRIBUTE)).toBe('pointer');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(anchor.hasAttribute(FLOATING_FOCUS_RESTORATION_ATTRIBUTE)).toBe(false);

    act(() => root.unmount());
    unbind();
  });

  it('dismisses Shadow DOM surfaces on non-composed outside mousedown and supports useFloatingEscapeLayer', () => {
    const shadowHost = document.createElement('div');
    const shadowRoot = shadowHost.attachShadow({ mode: 'open' });
    const outside = document.createElement('button');
    const mount = document.createElement('div');
    shadowRoot.append(outside, mount);
    document.body.append(shadowHost);

    const stack = createFloatingEscapeStack(window);
    const onClose = vi.fn();
    const onNestedEscape = vi.fn(() => true);

    function Harness() {
      const surfaceRef = useRef<HTMLDivElement | null>(null);
      useFloatingLayerDismissal({ escapeStack: stack, isOpen: true, onClose, surfaceRef });
      useFloatingEscapeLayer({ enabled: true, escapeStack: stack, onEscape: onNestedEscape });
      return <div ref={surfaceRef} />;
    }

    const root = createRoot(mount);
    act(() => root.render(<Harness />));

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onNestedEscape).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: false }));
    expect(onClose).toHaveBeenCalledTimes(1);

    act(() => root.unmount());
  });
});

it('does not dismiss floating layers while Escape belongs to IME composition', () => {
  const stack = createFloatingEscapeStack(window);
  const onEscape = vi.fn(() => true);
  const unregister = stack.push({ onEscape });
  try {
    for (const extra of [{ isComposing: true }, { keyCode: 229 }]) {
      const event = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
        ...extra,
      });
      window.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(onEscape).not.toHaveBeenCalled();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onEscape).toHaveBeenCalledOnce();
  } finally {
    unregister();
  }
});
