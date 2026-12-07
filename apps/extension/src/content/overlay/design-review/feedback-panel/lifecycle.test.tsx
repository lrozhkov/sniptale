// @vitest-environment jsdom

import { act, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { useFeedbackPanelLifecycle } from './lifecycle';

function LifecycleHarness(props: {
  onClose: () => void;
  filterOpen?: boolean;
  searchOpen?: boolean;
  onSearchClose?: () => void;
  onFilterOpenChange?: (open: boolean) => void;
}) {
  const filterRootRef = useRef<HTMLDivElement>(null);
  const filterTriggerRef = useRef<HTMLButtonElement>(null);
  useFeedbackPanelLifecycle({
    filterOpen: props.filterOpen ?? false,
    searchOpen: props.searchOpen ?? false,
    onSearchClose: props.onSearchClose ?? vi.fn(),
    filterRootRef,
    filterTriggerRef,
    onClose: props.onClose,
    onFilterOpenChange: props.onFilterOpenChange ?? vi.fn(),
    open: true,
  });
  return <input aria-label="feedback search" />;
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

it('owns Escape at window capture before a hostile document guard', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onClose = vi.fn();
  const hostGuard = vi.fn((event: KeyboardEvent) => event.stopImmediatePropagation());
  document.addEventListener('keydown', hostGuard, { capture: true });
  act(() => root.render(<LifecycleHarness onClose={onClose} />));
  const input = host.querySelector('input');

  act(() =>
    input?.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' })
    )
  );

  expect(onClose).toHaveBeenCalledOnce();
  expect(hostGuard).not.toHaveBeenCalled();
  document.removeEventListener('keydown', hostGuard, { capture: true });
  act(() => root.unmount());
});

it('dismisses the filter before search and search before the panel', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onClose = vi.fn();
  const onSearchClose = vi.fn();
  const onFilterOpenChange = vi.fn();
  const render = (filterOpen: boolean, searchOpen: boolean) =>
    root.render(
      <LifecycleHarness
        onClose={onClose}
        onSearchClose={onSearchClose}
        onFilterOpenChange={onFilterOpenChange}
        filterOpen={filterOpen}
        searchOpen={searchOpen}
      />
    );
  const escape = () =>
    host
      .querySelector('input')
      ?.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' })
      );
  act(() => render(true, true));
  act(escape);
  expect(onFilterOpenChange).toHaveBeenCalledWith(false);
  expect(onSearchClose).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  act(() => render(false, true));
  act(escape);
  expect(onSearchClose).toHaveBeenCalledOnce();
  expect(onClose).not.toHaveBeenCalled();
  act(() => render(false, false));
  act(escape);
  expect(onClose).toHaveBeenCalledOnce();
  act(() => root.unmount());
});

it('defers panel Escape to visible tool overlays and dismisses nested controls first', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onClose = vi.fn();
  const onSearchClose = vi.fn();
  const onFilterOpenChange = vi.fn();
  const render = (props: {
    filterOpen?: boolean;
    searchOpen?: boolean;
    toolPanelOpen?: boolean;
    showMoveHud?: boolean;
    showChecks?: boolean;
    showPopover?: boolean;
  }) =>
    root.render(
      <>
        <LifecycleHarness
          onClose={onClose}
          onSearchClose={onSearchClose}
          onFilterOpenChange={onFilterOpenChange}
          {...(props.filterOpen !== undefined ? { filterOpen: props.filterOpen } : {})}
          {...(props.searchOpen !== undefined ? { searchOpen: props.searchOpen } : {})}
        />
        <aside
          data-ui="content.design-review.tool-panel"
          hidden={!props.toolPanelOpen}
          style={{ display: props.toolPanelOpen ? undefined : 'none' }}
        />
        {props.showMoveHud ? <div data-ui="content.design-review.move-hud" /> : null}
        {props.showChecks ? <div data-ui="content.design-review.checks" /> : null}
        {props.showPopover ? <aside data-ui="content.design-review.popover" /> : null}
      </>
    );
  const dispatchEscape = () => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' });
    act(() => {
      host.querySelector('input')?.dispatchEvent(event);
    });
    return event;
  };

  // Nested filter -> search dismiss before visible tool-panel, then panel defers to visible tool-panel.
  act(() => render({ filterOpen: true, searchOpen: true, toolPanelOpen: true }));
  let event = dispatchEscape();
  expect(event.defaultPrevented).toBe(true);
  expect(onFilterOpenChange).toHaveBeenCalledWith(false);
  expect(onSearchClose).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();

  act(() => render({ filterOpen: false, searchOpen: true, toolPanelOpen: true }));
  event = dispatchEscape();
  expect(event.defaultPrevented).toBe(true);
  expect(onSearchClose).toHaveBeenCalledOnce();
  expect(onClose).not.toHaveBeenCalled();

  act(() => render({ filterOpen: false, searchOpen: false, toolPanelOpen: true }));
  event = dispatchEscape();
  expect(event.defaultPrevented).toBe(false);
  expect(onClose).not.toHaveBeenCalled();

  // Visible move HUD, checks, and comment popover each defer panel Escape.
  act(() => render({ toolPanelOpen: false, showMoveHud: true }));
  expect(dispatchEscape().defaultPrevented).toBe(false);
  expect(onClose).not.toHaveBeenCalled();

  act(() => render({ toolPanelOpen: false, showChecks: true }));
  expect(dispatchEscape().defaultPrevented).toBe(false);
  expect(onClose).not.toHaveBeenCalled();

  act(() => render({ toolPanelOpen: false, showPopover: true }));
  expect(dispatchEscape().defaultPrevented).toBe(false);
  expect(onClose).not.toHaveBeenCalled();

  // Hidden mounted tool-panel does not block panel Escape.
  act(() => render({ toolPanelOpen: false }));
  expect(dispatchEscape().defaultPrevented).toBe(true);
  expect(onClose).toHaveBeenCalledOnce();
  act(() => root.unmount());
});

it('defers nested filter, search, and panel Escape to a visible confirm alertdialog or modal backdrop', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onClose = vi.fn();
  const onSearchClose = vi.fn();
  const onFilterOpenChange = vi.fn();
  const render = (props: {
    filterOpen?: boolean;
    searchOpen?: boolean;
    modal?: 'alertdialog' | 'backdrop' | 'hidden-alertdialog' | null;
  }) =>
    root.render(
      <>
        <LifecycleHarness
          onClose={onClose}
          onSearchClose={onSearchClose}
          onFilterOpenChange={onFilterOpenChange}
          {...(props.filterOpen !== undefined ? { filterOpen: props.filterOpen } : {})}
          {...(props.searchOpen !== undefined ? { searchOpen: props.searchOpen } : {})}
        />
        {props.modal === 'alertdialog' ? <div role="alertdialog" /> : null}
        {props.modal === 'backdrop' ? <div className="sniptale-modal-backdrop" /> : null}
        {props.modal === 'hidden-alertdialog' ? (
          <div role="alertdialog" hidden style={{ display: 'none' }} />
        ) : null}
      </>
    );
  const dispatchEscape = () => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' });
    act(() => {
      host.querySelector('input')?.dispatchEvent(event);
    });
    return event;
  };

  for (const modal of ['alertdialog', 'backdrop'] as const) {
    act(() => render({ filterOpen: true, searchOpen: true, modal }));
    expect(dispatchEscape().defaultPrevented).toBe(false);
    act(() => render({ filterOpen: false, searchOpen: true, modal }));
    expect(dispatchEscape().defaultPrevented).toBe(false);
    act(() => render({ filterOpen: false, searchOpen: false, modal }));
    expect(dispatchEscape().defaultPrevented).toBe(false);
  }
  expect(onFilterOpenChange).not.toHaveBeenCalled();
  expect(onSearchClose).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();

  // Hidden alertdialog does not block nested Escape dismissal.
  act(() => render({ filterOpen: true, searchOpen: true, modal: 'hidden-alertdialog' }));
  expect(dispatchEscape().defaultPrevented).toBe(true);
  expect(onFilterOpenChange).toHaveBeenCalledWith(false);
  act(() => root.unmount());
});

it('guards composing Escape across filter, search, and panel layers', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onClose = vi.fn();
  const onSearchClose = vi.fn();
  const onFilterOpenChange = vi.fn();
  const render = (filterOpen: boolean, searchOpen: boolean) =>
    root.render(
      <LifecycleHarness
        onClose={onClose}
        onSearchClose={onSearchClose}
        onFilterOpenChange={onFilterOpenChange}
        filterOpen={filterOpen}
        searchOpen={searchOpen}
      />
    );
  const dispatchComposingEscape = (mode: 'isComposing' | 'keyCode') => {
    const event = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Escape',
      isComposing: mode === 'isComposing',
    });
    if (mode === 'keyCode') {
      Object.defineProperty(event, 'keyCode', { value: 229 });
    }
    act(() => {
      host.querySelector('input')?.dispatchEvent(event);
    });
    return event;
  };

  for (const [filterOpen, searchOpen] of [
    [true, true],
    [false, true],
    [false, false],
  ] as const) {
    act(() => render(filterOpen, searchOpen));
    expect(dispatchComposingEscape('isComposing').defaultPrevented).toBe(false);
    expect(dispatchComposingEscape('keyCode').defaultPrevented).toBe(false);
  }

  expect(onFilterOpenChange).not.toHaveBeenCalled();
  expect(onSearchClose).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  act(() => root.unmount());
});
