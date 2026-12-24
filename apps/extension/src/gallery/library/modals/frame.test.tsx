// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { GalleryModalFrame } from './frame';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  vi.clearAllMocks();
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
  vi.unstubAllGlobals();
});

it('renders a canonical product modal with title, description, children, and close wiring', () => {
  const onClose = vi.fn();

  act(() => {
    root?.render(
      <GalleryModalFrame
        title="Modal title"
        description="Modal description"
        maxWidthClassName="max-w-lg"
        panelClassName="panel-class"
        onClose={onClose}
      >
        <div data-ui="test.child">child</div>
      </GalleryModalFrame>
    );
  });

  const dialog = container?.querySelector<HTMLElement>('[role="dialog"]');
  const labelledBy = dialog?.getAttribute('aria-labelledby');
  const closeButton = container?.querySelector('button');
  if (!closeButton) {
    throw new Error('Expected modal close button');
  }

  act(() => {
    closeButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });

  expect(labelledBy).toBeTruthy();
  expect(labelledBy ? document.getElementById(labelledBy)?.textContent : null).toBe('Modal title');
  expect(closeButton.getAttribute('aria-label')).toBe(closeButton.getAttribute('title'));
  expect(closeButton.getAttribute('aria-label')).toBeTruthy();
  expect(container?.textContent).toContain('Modal title');
  expect(container?.textContent).toContain('Modal description');
  expect(container?.querySelector('svg')).toBeTruthy();
  expect(container?.querySelector('[data-ui="test.child"]')?.textContent).toBe('child');
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('forwards modal sizing to the canonical product modal', () => {
  const onKeyDown = vi.fn();
  act(() => {
    root?.render(
      <GalleryModalFrame
        title="Default title"
        description="Default description"
        maxWidthClassName="max-w-md"
        labelledBy="modal-title"
        onKeyDown={onKeyDown}
        onClose={vi.fn()}
      >
        <div>body</div>
      </GalleryModalFrame>
    );
  });

  const panel = container?.querySelector('.max-w-md');
  expect(panel?.className).toContain('sniptale-modal');
  expect(panel?.className).toContain('sniptale-compact-workspace');
  expect(panel?.className).not.toContain('rounded-[16px]');
  expect(panel?.getAttribute('aria-labelledby')).toBe('modal-title');
  act(() => panel?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })));
  expect(onKeyDown).toHaveBeenCalledOnce();
  expect(container?.querySelector('.sniptale-modal-title-sm')?.textContent).toBe('Default title');
});

it('cycles keyboard focus and returns it to the opener after Escape', () => {
  const opener = document.createElement('button');
  document.body.append(opener);
  try {
    opener.focus();
    const onClose = vi.fn();
    act(() =>
      root?.render(
        <GalleryModalFrame
          title="Import"
          description=""
          maxWidthClassName="max-w-md"
          onClose={onClose}
        >
          <button type="button">Import</button>
        </GalleryModalFrame>
      )
    );
    const controls = container!.querySelectorAll('button');
    const first = controls[0]!;
    const last = controls[controls.length - 1]!;
    const press = (key: string, shiftKey = false) =>
      act(() => {
        document.activeElement?.dispatchEvent(
          new KeyboardEvent('keydown', { key, shiftKey, bubbles: true })
        );
      });
    last.focus();
    press('Tab');
    expect(document.activeElement).toBe(first);
    press('Tab', true);
    expect(document.activeElement).toBe(last);
    press('Escape');
    expect(onClose).toHaveBeenCalledOnce();
    act(() => root?.render(null));
    expect(document.activeElement).toBe(opener);
  } finally {
    opener.remove();
  }
});
