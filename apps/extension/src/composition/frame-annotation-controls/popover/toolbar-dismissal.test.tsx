// @vitest-environment jsdom

import { act, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createFloatingFocusOwner,
  FLOATING_FOCUS_RESTORATION_ATTRIBUTE,
} from '@sniptale/ui/floating-interactions/focus-owner';
import {
  FLOATING_INTERACTION_OWNED_BY_ATTRIBUTE,
  FLOATING_INTERACTION_OWNER_ID_ATTRIBUTE,
} from '@sniptale/ui/floating-interactions/ownership';
import { FloatingFocusOwnerProvider } from './hooks';
import { useToolbarSettingsPopoverDismissal } from './toolbar-dismissal';

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('useToolbarSettingsPopoverDismissal', () => {
  it('never closes on pointer distance movement and respects nested owned floating layers', () => {
    const anchor = document.createElement('button');
    const outside = document.createElement('div');
    const nestedLayer = document.createElement('div');
    nestedLayer.setAttribute(FLOATING_INTERACTION_OWNED_BY_ATTRIBUTE, 'bound-select');
    const nestedOption = document.createElement('button');
    nestedLayer.append(nestedOption);
    document.body.append(anchor, outside, nestedLayer);

    const onClose = vi.fn();
    function Harness() {
      const popoverRef = useRef<HTMLDivElement | null>(null);
      useToolbarSettingsPopoverDismissal({
        anchorEl: anchor,
        enabled: true,
        onClose,
        popoverRef,
      });
      return (
        <div ref={popoverRef}>
          <div {...{ [FLOATING_INTERACTION_OWNER_ID_ATTRIBUTE]: 'bound-select' }} />
        </div>
      );
    }

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    act(() => root.render(<Harness />));

    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 1200, clientY: 700 }));
    expect(onClose).not.toHaveBeenCalled();

    nestedOption.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    anchor.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(onClose).not.toHaveBeenCalled();

    outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(onClose).toHaveBeenCalledTimes(1);

    act(() => root.unmount());
  });

  it('closes on Escape and restores focus to the anchor button', () => {
    const anchor = document.createElement('button');
    document.body.append(anchor);
    const onClose = vi.fn();

    function Harness() {
      const popoverRef = useRef<HTMLDivElement | null>(null);
      useToolbarSettingsPopoverDismissal({
        anchorEl: anchor,
        enabled: true,
        onClose,
        popoverRef,
      });
      return <div ref={popoverRef} />;
    }

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    act(() => root.render(<Harness />));

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(anchor);

    act(() => root.unmount());
  });

  it('routes Escape focus restoration through FloatingFocusOwnerProvider with pointer modality', () => {
    const anchor = document.createElement('button');
    document.body.append(anchor);
    const onClose = vi.fn();
    const focusOwner = createFloatingFocusOwner({
      getModalityRoot: () => document.documentElement,
    });
    const unbind = focusOwner.bind();

    function Harness() {
      const popoverRef = useRef<HTMLDivElement | null>(null);
      useToolbarSettingsPopoverDismissal({
        anchorEl: anchor,
        enabled: true,
        onClose,
        popoverRef,
      });
      return <div ref={popoverRef} />;
    }

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    act(() =>
      root.render(
        <FloatingFocusOwnerProvider focusOwner={focusOwner}>
          <Harness />
        </FloatingFocusOwnerProvider>
      )
    );

    anchor.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(anchor);
    expect(anchor.getAttribute(FLOATING_FOCUS_RESTORATION_ATTRIBUTE)).toBe('pointer');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(anchor.hasAttribute(FLOATING_FOCUS_RESTORATION_ATTRIBUTE)).toBe(false);

    act(() => root.unmount());
    unbind();
  });
});
