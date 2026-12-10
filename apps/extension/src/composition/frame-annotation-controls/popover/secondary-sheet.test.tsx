// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FLOATING_INTERACTION_OWNED_BY_ATTRIBUTE,
  FLOATING_INTERACTION_OWNER_ID_ATTRIBUTE,
} from '@sniptale/ui/floating-interactions/ownership';
import {
  createFloatingFocusOwner,
  FLOATING_FOCUS_RESTORATION_ATTRIBUTE,
} from '@sniptale/ui/floating-interactions/focus-owner';
import { FloatingFocusOwnerProvider, usePopoverEscapeClose } from './hooks';
import { AnchoredSecondarySheet, resolveAnchoredSecondarySheetLayout } from './secondary-sheet';

function createRect(rect: { left: number; top: number; width: number; height: number }): DOMRect {
  return {
    ...rect,
    bottom: rect.top + rect.height,
    right: rect.left + rect.width,
    x: rect.left,
    y: rect.top,
    toJSON: () => rect,
  };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('resolveAnchoredSecondarySheetLayout', () => {
  it('always resolves to in-place inline sheet even on wide viewports', () => {
    expect(
      resolveAnchoredSecondarySheetLayout({
        parentRect: createRect({ left: 100, top: 80, width: 400, height: 340 }),
        viewportWidth: 1280,
        viewportHeight: 720,
      })
    ).toEqual({ mode: 'inline' });

    expect(
      resolveAnchoredSecondarySheetLayout({
        parentRect: createRect({ left: 820, top: 90, width: 400, height: 400 }),
        viewportWidth: 2560,
        viewportHeight: 1305,
      })
    ).toEqual({ mode: 'inline' });
  });
});

describe('AnchoredSecondarySheet', () => {
  it('opens in-place inside parent popover, preserves live state, and handles LIFO Escape', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('innerWidth', 1280);
    vi.stubGlobal('innerHeight', 720);

    const onParentClose = vi.fn();
    const onNestedLayerChange = vi.fn();
    const onToggleHeight = vi.fn();
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    function Harness() {
      const popoverRef = useRef<HTMLDivElement | null>(null);
      const triggerRef = useRef<HTMLButtonElement | null>(null);
      const [sheetOpen, setSheetOpen] = useState(false);
      const [childOpen, setChildOpen] = useState(false);
      const [titleValue, setTitleValue] = useState('Initial');

      usePopoverEscapeClose({
        isOpen: true,
        onClose: onParentClose,
        popoverRef,
      });

      return (
        <div
          ref={(node) => {
            popoverRef.current = node;
            if (node) {
              vi.spyOn(node, 'getBoundingClientRect').mockReturnValue(
                createRect({ left: 100, top: 80, width: 400, height: 340 })
              );
            }
          }}
          data-testid="parent-popover"
        >
          <button ref={triggerRef} onClick={() => setSheetOpen(true)} type="button">
            Open sheet
          </button>
          <span data-testid="live-value">{titleValue}</span>
          <AnchoredSecondarySheet
            backLabel="Elements"
            closeLabel="Close"
            heightAction={{
              canStretch: true,
              expandLabel: 'Expand panel height',
              isStretched: false,
              onToggle: onToggleHeight,
              restoreLabel: 'Restore panel height',
            }}
            isOpen={sheetOpen}
            onClose={() => setSheetOpen(false)}
            onNestedLayerChange={onNestedLayerChange}
            parentPopoverRef={popoverRef}
            returnFocusRef={triggerRef}
            title="Title"
          >
            <input
              data-testid="sheet-input"
              onChange={(event) => setTitleValue(event.target.value)}
              value={titleValue}
            />
            <button
              data-testid="open-child"
              onClick={() => setChildOpen(true)}
              type="button"
              {...{ [FLOATING_INTERACTION_OWNER_ID_ATTRIBUTE]: 'child-owner' }}
            >
              Child
            </button>
          </AnchoredSecondarySheet>
          {childOpen ? (
            <div
              data-testid="child-layer"
              {...{ [FLOATING_INTERACTION_OWNED_BY_ATTRIBUTE]: 'child-owner' }}
            />
          ) : null}
        </div>
      );
    }

    act(() => root.render(<Harness />));

    const parentEl = host.querySelector<HTMLElement>('[data-testid="parent-popover"]')!;
    const triggerBtn = parentEl.querySelector<HTMLButtonElement>('button')!;
    act(() => triggerBtn.click());

    const sheetEl = parentEl.querySelector<HTMLElement>(
      '[data-ui="shared.annotation-secondary-sheet"]'
    );
    expect(sheetEl).not.toBeNull();
    expect(parentEl.contains(sheetEl)).toBe(true);
    expect(sheetEl?.dataset['sheetMode']).toBe('inline');
    expect(sheetEl?.dataset['sheetSide']).toBeUndefined();
    expect(onNestedLayerChange).toHaveBeenCalledWith(true);

    // Height toggle inside the sheet uses the gallery 16px ChevronsUpDown icon and triggers parent.
    const heightBtn = sheetEl!.querySelector<HTMLButtonElement>(
      '[data-settings-action="toggle-height"]'
    );
    expect(heightBtn).not.toBeNull();
    expect(heightBtn?.querySelector('svg')?.getAttribute('width')).toBe('16');
    act(() => heightBtn!.click());
    expect(onToggleHeight).toHaveBeenCalledOnce();

    // Editing inside the sheet updates live parent state without accidental discard on close.
    const input = sheetEl!.querySelector<HTMLInputElement>('[data-testid="sheet-input"]')!;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, 'Updated title');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelector('[data-testid="live-value"]')?.textContent).toBe('Updated title');

    // When a nested child layer is open inside the sheet, Escape defers to the child layer.
    act(() => {
      sheetEl!.querySelector<HTMLButtonElement>('[data-testid="open-child"]')!.click();
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('[data-ui="shared.annotation-secondary-sheet"]')).not.toBeNull();
    expect(onParentClose).not.toHaveBeenCalled();

    // Remove nested child layer, then Escape closes ONLY the secondary sheet (parent stays open).
    act(() => {
      document.querySelector('[data-testid="child-layer"]')?.remove();
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('[data-ui="shared.annotation-secondary-sheet"]')).toBeNull();
    expect(document.activeElement).toBe(triggerBtn);
    expect(onParentClose).not.toHaveBeenCalled();
    expect(onNestedLayerChange).toHaveBeenLastCalledWith(false);
    expect(host.querySelector('[data-testid="live-value"]')?.textContent).toBe('Updated title');

    // A second Escape now closes the parent popover.
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onParentClose).toHaveBeenCalledOnce();

    act(() => root.unmount());
  });

  it('renders clear back and close buttons inside the in-place sheet', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('innerWidth', 1280);
    vi.stubGlobal('innerHeight', 720);

    const onClose = vi.fn();
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    function Harness() {
      const popoverRef = useRef<HTMLDivElement | null>(null);
      return (
        <div ref={popoverRef} data-testid="parent-popover">
          <AnchoredSecondarySheet
            backLabel="Elements"
            closeLabel="Close"
            isOpen
            onClose={onClose}
            parentPopoverRef={popoverRef}
            title="Badge"
          >
            <span>Badge controls</span>
          </AnchoredSecondarySheet>
        </div>
      );
    }

    act(() => root.render(<Harness />));
    const sheetEl = host.querySelector<HTMLElement>(
      '[data-ui="shared.annotation-secondary-sheet"]'
    );
    expect(sheetEl?.dataset['sheetMode']).toBe('inline');
    const backBtn = sheetEl?.querySelector<HTMLButtonElement>(
      '[data-settings-action="secondary-sheet-back"]'
    );
    const closeBtn = sheetEl?.querySelector<HTMLButtonElement>(
      '[data-settings-action="secondary-sheet-close"]'
    );
    expect(backBtn?.textContent?.trim()).toBe('');
    expect(backBtn?.getAttribute('aria-label')).toBe('Elements');
    expect(backBtn?.getAttribute('title')).toBe('Elements');
    expect(backBtn?.classList.contains('sniptale-settings-popover-icon-action')).toBe(true);
    expect(closeBtn).not.toBeNull();
    act(() => backBtn!.click());
    act(() => closeBtn!.click());
    expect(onClose).toHaveBeenCalledTimes(2);

    act(() => root.unmount());
  });

  it('restores focus via FloatingFocusOwnerProvider without pointer ring flash on Escape', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('innerWidth', 1280);
    vi.stubGlobal('innerHeight', 800);

    const onClose = vi.fn();
    const focusOwner = createFloatingFocusOwner({
      getModalityRoot: () => document.documentElement,
    });
    const unbind = focusOwner.bind();
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    function Harness() {
      const popoverRef = useRef<HTMLDivElement | null>(null);
      const triggerRef = useRef<HTMLButtonElement | null>(null);
      return (
        <FloatingFocusOwnerProvider focusOwner={focusOwner}>
          <div ref={popoverRef}>
            <button ref={triggerRef} data-ui="sheet-trigger" type="button">
              Edit
            </button>
            <AnchoredSecondarySheet
              backLabel="Elements"
              closeLabel="Close"
              isOpen
              onClose={onClose}
              parentPopoverRef={popoverRef}
              returnFocusRef={triggerRef}
              title="Badge"
            >
              <span>Badge controls</span>
            </AnchoredSecondarySheet>
          </div>
        </FloatingFocusOwnerProvider>
      );
    }

    act(() => root.render(<Harness />));
    const trigger = host.querySelector<HTMLButtonElement>('[data-ui="sheet-trigger"]')!;
    document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute(FLOATING_FOCUS_RESTORATION_ATTRIBUTE)).toBe('pointer');

    act(() => root.unmount());
    unbind();
  });

  it('marks obscured parent inert, contains initial focus and Tab/Shift+Tab, restores on Back', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

    const onParentClose = vi.fn();
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    function Harness() {
      const popoverRef = useRef<HTMLDivElement | null>(null);
      const triggerRef = useRef<HTMLButtonElement | null>(null);
      const [sheetOpen, setSheetOpen] = useState(false);

      usePopoverEscapeClose({
        isOpen: true,
        onClose: onParentClose,
        popoverRef,
      });

      return (
        <div ref={popoverRef} data-testid="parent-popover">
          <div className="sniptale-content-popover-body">
            <div data-testid="parent-header">
              <button data-testid="parent-header-btn" type="button">
                Header
              </button>
            </div>
            <div data-testid="parent-body">
              <button
                ref={triggerRef}
                data-testid="open-sheet"
                onClick={() => setSheetOpen(true)}
                type="button"
              >
                Open sheet
              </button>
            </div>
            <AnchoredSecondarySheet
              backLabel="Elements"
              closeLabel="Close"
              isOpen={sheetOpen}
              onClose={() => setSheetOpen(false)}
              parentPopoverRef={popoverRef}
              returnFocusRef={triggerRef}
              title="Title"
            >
              <input data-testid="sheet-input" type="text" />
              <button data-testid="sheet-action" type="button">
                Action
              </button>
            </AnchoredSecondarySheet>
            <div data-testid="parent-footer">
              <button data-testid="parent-footer-btn" type="button">
                Footer
              </button>
            </div>
          </div>
        </div>
      );
    }

    act(() => root.render(<Harness />));

    const header = host.querySelector<HTMLElement>('[data-testid="parent-header"]')!;
    const body = host.querySelector<HTMLElement>('[data-testid="parent-body"]')!;
    const footer = host.querySelector<HTMLElement>('[data-testid="parent-footer"]')!;
    const triggerBtn = host.querySelector<HTMLButtonElement>('[data-testid="open-sheet"]')!;

    act(() => triggerBtn.click());

    const sheetEl = host.querySelector<HTMLElement>(
      '[data-ui="shared.annotation-secondary-sheet"]'
    )!;
    const backBtn = sheetEl.querySelector<HTMLButtonElement>(
      '[data-settings-action="secondary-sheet-back"]'
    )!;
    const closeBtn = sheetEl.querySelector<HTMLButtonElement>(
      '[data-settings-action="secondary-sheet-close"]'
    )!;
    const input = sheetEl.querySelector<HTMLInputElement>('[data-testid="sheet-input"]')!;
    const actionBtn = sheetEl.querySelector<HTMLButtonElement>('[data-testid="sheet-action"]')!;

    expect(sheetEl.getAttribute('aria-modal')).toBe('true');
    expect(header.hasAttribute('inert')).toBe(true);
    expect(body.hasAttribute('inert')).toBe(true);
    expect(footer.hasAttribute('inert')).toBe(true);
    expect(header.getAttribute('aria-hidden')).toBe('true');
    expect(sheetEl.hasAttribute('inert')).toBe(false);

    // Initial focus moves inside the sheet.
    expect(document.activeElement).toBe(backBtn);

    // Tab cycles forward and wraps from last back to first inside the sheet.
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })));
    expect(document.activeElement).toBe(closeBtn);
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })));
    expect(document.activeElement).toBe(input);
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })));
    expect(document.activeElement).toBe(actionBtn);
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })));
    expect(document.activeElement).toBe(backBtn);

    // Shift+Tab wraps from first to last inside the sheet.
    act(() =>
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true })
      )
    );
    expect(document.activeElement).toBe(actionBtn);

    // Clicking Back closes only the sheet, releases inert, and restores focus to trigger.
    act(() => backBtn.click());
    expect(host.querySelector('[data-ui="shared.annotation-secondary-sheet"]')).toBeNull();
    expect(header.hasAttribute('inert')).toBe(false);
    expect(body.hasAttribute('inert')).toBe(false);
    expect(footer.hasAttribute('inert')).toBe(false);
    expect(header.getAttribute('aria-hidden')).toBeNull();
    expect(document.activeElement).toBe(triggerBtn);
    expect(onParentClose).not.toHaveBeenCalled();

    act(() => root.unmount());
  });

  it('contains initial focus and Tab/Shift+Tab inside a ShadowRoot and restores trigger on Escape', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

    const onParentClose = vi.fn();
    const shadowHost = document.createElement('div');
    document.body.append(shadowHost);
    const shadowRoot = shadowHost.attachShadow({ mode: 'open' });
    const mount = document.createElement('div');
    shadowRoot.append(mount);
    const root = createRoot(mount);

    function ShadowHarness() {
      const popoverRef = useRef<HTMLDivElement | null>(null);
      const triggerRef = useRef<HTMLButtonElement | null>(null);
      const [sheetOpen, setSheetOpen] = useState(false);

      usePopoverEscapeClose({
        isOpen: true,
        onClose: onParentClose,
        popoverRef,
      });

      return (
        <div ref={popoverRef}>
          <button
            ref={triggerRef}
            data-testid="shadow-trigger"
            onClick={() => setSheetOpen(true)}
            type="button"
          >
            Edit Title
          </button>
          <AnchoredSecondarySheet
            backLabel="Elements"
            closeLabel="Close"
            isOpen={sheetOpen}
            onClose={() => setSheetOpen(false)}
            parentPopoverRef={popoverRef}
            returnFocusRef={triggerRef}
            title="Title"
          >
            <input data-testid="shadow-sheet-input" type="text" />
          </AnchoredSecondarySheet>
        </div>
      );
    }

    act(() => root.render(<ShadowHarness />));
    const triggerBtn = shadowRoot.querySelector<HTMLButtonElement>(
      '[data-testid="shadow-trigger"]'
    )!;
    act(() => triggerBtn.click());

    const sheetEl = shadowRoot.querySelector<HTMLElement>(
      '[data-ui="shared.annotation-secondary-sheet"]'
    )!;
    const backBtn = sheetEl.querySelector<HTMLButtonElement>(
      '[data-settings-action="secondary-sheet-back"]'
    )!;
    const closeBtn = sheetEl.querySelector<HTMLButtonElement>(
      '[data-settings-action="secondary-sheet-close"]'
    )!;
    const input = sheetEl.querySelector<HTMLInputElement>('[data-testid="shadow-sheet-input"]')!;

    expect(triggerBtn.hasAttribute('inert')).toBe(true);
    expect(shadowRoot.activeElement).toBe(backBtn);

    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })));
    expect(shadowRoot.activeElement).toBe(closeBtn);
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })));
    expect(shadowRoot.activeElement).toBe(input);
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })));
    expect(shadowRoot.activeElement).toBe(backBtn);

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(shadowRoot.querySelector('[data-ui="shared.annotation-secondary-sheet"]')).toBeNull();
    expect(triggerBtn.hasAttribute('inert')).toBe(false);
    expect(shadowRoot.activeElement).toBe(triggerBtn);
    expect(onParentClose).not.toHaveBeenCalled();

    act(() => root.unmount());
  });

  it('keeps inline sheet surface fully opaque in popover styles', () => {
    const css = readFileSync(
      resolve(
        process.cwd(),
        'apps/extension/src/composition/frame-annotation-controls/popover/styles.css'
      ),
      'utf8'
    );
    expect(css).toContain('.sniptale-annotation-secondary-sheet--inline');
    expect(css).toContain('background: rgb(from var(--sniptale-color-surface-panel) r g b / 1);');
    expect(css).toContain('isolation: isolate;');
  });
});
