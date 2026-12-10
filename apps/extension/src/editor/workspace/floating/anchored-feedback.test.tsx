// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getDocumentFloatingEscapeStack } from '@sniptale/ui/floating-interactions/dismissal';
import {
  FLOATING_FOCUS_RESTORATION_ATTRIBUTE,
  FLOATING_INPUT_MODALITY_ATTRIBUTE,
} from '@sniptale/ui/floating-interactions/focus-owner';
import { EditorFocusOwnerScope } from '../../shell/focus-owner';
import {
  EditorAnchoredAlert,
  EditorAnchoredConfirmPopover,
  EditorAnchoredHistoryChoices,
} from './anchored-feedback';

let host: HTMLDivElement;
let root: Root;
let anchor: HTMLButtonElement;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  anchor = document.createElement('button');
  document.body.append(host, anchor);
  vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue({
    bottom: 52,
    height: 32,
    left: 20,
    right: 52,
    top: 20,
    width: 32,
    x: 20,
    y: 20,
    toJSON: () => ({}),
  });
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  anchor.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderConfirm(
  overrides: {
    onCancel?: () => void;
    onConfirm?: () => Promise<void> | void;
  } = {}
) {
  const onCancel = overrides.onCancel ?? vi.fn();
  const onConfirm = overrides.onConfirm ?? vi.fn();
  act(() => {
    root.render(
      <EditorAnchoredConfirmPopover
        anchorEl={anchor}
        cancelText="Cancel"
        confirmText="Delete"
        dataUi="test.confirm"
        message="This cannot be undone."
        onCancel={onCancel}
        onConfirm={onConfirm}
        title="Delete item?"
      />
    );
  });
  return { onCancel, onConfirm };
}

it('renders a compact anchored destructive dialog and confirms once while pending', async () => {
  let resolve: () => void = () => undefined;
  const pending = new Promise<void>((done) => {
    resolve = done;
  });
  const onConfirm = vi.fn(() => pending);
  renderConfirm({ onConfirm });
  const dialog = document.querySelector<HTMLElement>('[data-ui="test.confirm"]');
  const confirm = document.querySelector<HTMLButtonElement>('[data-confirm-action="true"]');

  expect(dialog?.querySelector('[role="alertdialog"]')).not.toBeNull();
  expect(document.querySelector('[data-cancel-action="true"]')).toBe(document.activeElement);
  await act(async () => {
    confirm?.click();
    confirm?.click();
    await Promise.resolve();
  });
  expect(onConfirm).toHaveBeenCalledOnce();
  expect(confirm?.disabled).toBe(true);
  await act(async () => resolve());
  expect(confirm?.disabled).toBe(false);
});

it('opens history feedback above a toolbar anchored near the bottom of an HD viewport', () => {
  vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue({
    bottom: 688,
    height: 32,
    left: 24,
    right: 56,
    top: 656,
    width: 32,
    x: 24,
    y: 656,
    toJSON: () => ({}),
  });
  vi.stubGlobal('innerHeight', 720);
  renderConfirm();
  const positioner = document.querySelector('[data-ui="test.confirm"]')?.parentElement;
  expect(positioner?.style.top).toBe('650px');
  expect(positioner?.getAttribute('style')).toContain('translateY(-100%)');
});

it('uses a hand cursor and rounded hover surface for both history choices', () => {
  act(() => {
    root.render(
      <EditorAnchoredHistoryChoices
        anchorEl={anchor}
        canReturnToStart={false}
        dataUi="test.history"
        onClose={vi.fn()}
        onRestoreOriginal={vi.fn()}
        onReturnToStart={vi.fn()}
        restoreDescription="Discard edits"
        restoreLabel="Restore original"
        returnDescription="Go to first action"
        returnLabel="Return to start"
        title="History"
      />
    );
  });

  for (const button of document.querySelectorAll<HTMLButtonElement>(
    '[data-ui="test.history"] button'
  )) {
    expect(button.className).toContain('cursor-pointer');
    expect(button.className).toContain('rounded-[4px]');
  }
  expect(document.querySelector<HTMLButtonElement>('[data-history-start="true"]')?.disabled).toBe(
    true
  );
});

it.each([
  ['reset', 'en', 'light', 'Reset to original?', 'Discard all edits?'],
  ['reset', 'ru', 'dark', 'Сбросить?', 'Удалить все изменения?'],
  ['close', 'en', 'dark', 'Close document?', 'Close this document?'],
  ['close', 'ru', 'light', 'Закрыть документ?', 'Закрыть этот документ?'],
])('spaces the %s confirmation in %s with %s theme', (consumer, locale, theme, title, message) => {
  const toolbar = document.createElement('div');
  toolbar.className = 'sniptale-toolbar-root';
  toolbar.dataset['theme'] = theme;
  toolbar.append(anchor);
  document.body.append(toolbar);
  vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue({
    bottom: 60,
    height: 40,
    left: 12,
    right: 300,
    top: 20,
    width: 288,
    x: 12,
    y: 20,
    toJSON: () => ({}),
  });

  act(() => {
    root.render(
      <EditorAnchoredConfirmPopover
        anchorEl={anchor}
        cancelText={locale === 'ru' ? 'Отмена' : 'Cancel'}
        confirmText={locale === 'ru' ? 'Подтвердить' : 'Confirm'}
        dataUi={`${consumer}.confirm`}
        message={message}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
        title={title}
      />
    );
  });

  const surface = document.querySelector<HTMLElement>(`[data-ui="${consumer}.confirm"]`);
  const positioner = surface?.parentElement;
  const dialog = surface?.querySelector<HTMLElement>('[role="alertdialog"]');
  expect(positioner?.style.top).toBe('66px');
  expect(dialog?.className).toContain('p-2');
  expect(dialog?.className).toContain('space-y-3');
  expect(dialog?.querySelector('p')?.className).toContain('mt-2');
  expect(dialog?.textContent).toContain(title);
  expect(dialog?.textContent).toContain(message);
  expect(surface?.getAttribute('data-theme')).toBe(theme);

  toolbar.remove();
});

it('dismisses on Escape or an outside pointer without dismissing from its own anchor', () => {
  const onCancel = vi.fn();
  renderConfirm({ onCancel });

  act(() => {
    anchor.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, composed: true }));
  });
  expect(onCancel).not.toHaveBeenCalled();
  act(() => {
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, composed: true }));
  });
  expect(onCancel).toHaveBeenCalledOnce();
  act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
  expect(onCancel).toHaveBeenCalledTimes(2);
});

it('restores focus to its trigger when the dialog closes', () => {
  renderConfirm();
  expect(document.activeElement).not.toBe(anchor);

  act(() => root.render(null));

  expect(document.activeElement).toBe(anchor);
});

it('traps forward and reverse Tab navigation inside the anchored dialog', () => {
  const { onCancel } = renderConfirm();
  const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]')!;
  const buttons = [...dialog.querySelectorAll<HTMLButtonElement>('button')];
  const cancel = buttons[0]!;
  const confirm = buttons[1]!;

  confirm.focus();
  act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' })));
  expect(document.activeElement).toBe(cancel);

  act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true })));
  expect(document.activeElement).toBe(confirm);

  act(() => {
    dialog.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, composed: true }));
  });
  expect(onCancel).not.toHaveBeenCalled();
});

it('renders non-layout-breaking alert feedback below its anchor', () => {
  act(() => {
    root.render(
      <EditorAnchoredAlert anchorEl={anchor} dataUi="test.alert">
        Save failed
      </EditorAnchoredAlert>
    );
  });

  const alert = document.querySelector<HTMLElement>('[data-ui="test.alert"]');
  expect(alert?.textContent).toContain('Save failed');
  expect(alert?.parentElement?.style.position).toBe('fixed');
});

it('dismisses topmost Escape layers first and restores portal trigger focus with owner modality', () => {
  const onCancel = vi.fn();
  act(() => {
    root.render(
      <EditorFocusOwnerScope>
        <EditorAnchoredConfirmPopover
          anchorEl={anchor}
          cancelText="Cancel"
          confirmText="Delete"
          dataUi="test.portal-modality"
          message="This cannot be undone."
          onCancel={onCancel}
          onConfirm={vi.fn()}
          title="Delete item?"
        />
      </EditorFocusOwnerScope>
    );
  });

  // Topmost nested layer consumes Escape before the anchored dialog closes.
  const nestedEscape = vi.fn(() => true);
  const popNested = getDocumentFloatingEscapeStack(document).push({ onEscape: nestedEscape });
  try {
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(nestedEscape).toHaveBeenCalledOnce();
    expect(onCancel).not.toHaveBeenCalled();
  } finally {
    popNested();
  }

  // Pointer modality: Escape restores focus to anchor with pointer suppression attribute.
  const dialog = document.querySelector('[data-ui="test.portal-modality"]');
  expect(dialog).not.toBeNull();
  act(() => {
    dialog?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, composed: true }));
  });
  expect(onCancel).not.toHaveBeenCalled();
  expect(document.documentElement.getAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE)).toBe('pointer');
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(onCancel).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(anchor);
  expect(anchor.getAttribute(FLOATING_FOCUS_RESTORATION_ATTRIBUTE)).toBe('pointer');

  // Keyboard modality: Escape restores focus to anchor without pointer suppression.
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
  expect(document.documentElement.getAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE)).toBe('keyboard');
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(onCancel).toHaveBeenCalledTimes(2);
  expect(document.activeElement).toBe(anchor);
  expect(anchor.hasAttribute(FLOATING_FOCUS_RESTORATION_ATTRIBUTE)).toBe(false);
});

it('keeps anchored confirm buttons inside the editor focus scope without transition-all outline flashes', () => {
  renderConfirm();
  const surface = document.querySelector<HTMLElement>('[data-ui="test.confirm"]');
  expect(surface?.className).toContain('sniptale-image-workspace');
  expect(surface?.className).toContain('sniptale-content-popover');

  const buttons = surface?.querySelectorAll<HTMLButtonElement>('button') ?? [];
  expect(buttons).toHaveLength(2);
  for (const button of buttons) {
    expect(button.className).not.toContain('transition-all');
  }
});
