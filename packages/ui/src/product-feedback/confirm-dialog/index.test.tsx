// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProductConfirmDialog } from './index';

let container: HTMLDivElement | null = null;
let root: Root | null = null;
let frame: HTMLIFrameElement | null = null;

function renderDialog() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  act(() => {
    root?.render(
      <ProductConfirmDialog
        title="Delete"
        message="Delete template?"
        confirmText="Delete"
        cancelText="Cancel"
      />
    );
  });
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
  frame?.remove();
  frame = null;
  vi.unstubAllGlobals();
});

function runProductConfirmDialogSuite() {
  it('returns null when the dialog is closed', verifyClosedDialogState);
  it(
    'keeps the backdrop and dialog pointer-interactive inside content-script hosts',
    verifyPointerInteractionContract
  );
  it(
    'renders inside the shared modal shell and wires close and action buttons',
    verifyDialogWiring
  );
  it(
    'keeps the dialog pending while an async confirm action is in flight',
    verifyAsyncPendingState
  );
  it(
    'recovers from rejected async confirms without leaving the dialog stuck pending',
    verifyRejectedAsyncConfirmRecovery
  );
}

describe('ProductConfirmDialog', runProductConfirmDialogSuite);

it.each(['owner', 'adopted'] as const)(
  'handles keyboard and restores a %s trigger in another document',
  (triggerOrigin) => {
    frame = document.createElement('iframe');
    document.body.append(frame);
    const ownerDocument = frame.contentDocument!;
    const ownerWindow = frame.contentWindow!;
    const trigger = (triggerOrigin === 'adopted' ? document : ownerDocument).createElement(
      'button'
    );
    ownerDocument.body.append(trigger);
    trigger.focus();
    container = ownerDocument.createElement('div');
    ownerDocument.body.append(container);
    root = createRoot(container);
    const onCancel = vi.fn();
    act(() =>
      root?.render(
        <ProductConfirmDialog
          title="Delete"
          message="Delete recording?"
          confirmText="Delete"
          cancelText="Cancel"
          onCancel={onCancel}
        />
      )
    );
    const cancel = container.querySelector<HTMLButtonElement>('.sniptale-confirm-actions button')!;
    const confirm = container.querySelector<HTMLButtonElement>(
      '.sniptale-confirm-actions button:last-child'
    )!;
    expect(ownerDocument.activeElement).toBe(cancel);
    act(() => cancel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })));
    expect(ownerDocument.activeElement).toBe(confirm);
    act(() =>
      confirm.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    );
    expect(onCancel).toHaveBeenCalledOnce();
    act(() => root?.unmount());
    root = null;
    expect(ownerDocument.activeElement).toBe(trigger);
    expect(ownerWindow.document).toBe(ownerDocument);
  }
);

function verifyClosedDialogState() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  act(() => {
    root?.render(
      <ProductConfirmDialog
        title="Delete"
        message="Delete template?"
        confirmText="Delete"
        cancelText="Cancel"
        isOpen={false}
      />
    );
  });

  expect(container?.innerHTML).toBe('');
}

function verifyPointerInteractionContract() {
  renderDialog();

  const backdrop = container?.querySelector<HTMLDivElement>('.sniptale-modal-backdrop');
  const dialog = container?.querySelector<HTMLDivElement>('.sniptale-confirm-dialog');

  expect(backdrop?.style.pointerEvents).toBe('auto');
  expect(dialog?.style.pointerEvents).toBe('auto');
  expect(
    backdrop?.className.split(/\s+/).filter((token) => token === 'sniptale-modal-backdrop')
  ).toHaveLength(1);
}

function verifyDialogWiring() {
  const onCancel = vi.fn();
  const onConfirm = vi.fn();

  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  act(() => {
    root?.render(
      <ProductConfirmDialog
        title="Delete"
        message="Delete template?"
        confirmText="Delete"
        cancelText="Cancel"
        onCancel={onCancel}
        onConfirm={onConfirm}
      />
    );
  });

  const dialog = container?.querySelector<HTMLElement>('[role="alertdialog"]');
  const closeButton = container?.querySelector<HTMLButtonElement>('.sniptale-modal-close');
  const buttons = Array.from(container?.querySelectorAll<HTMLButtonElement>('button') ?? []);
  const cancelButton = buttons.find((button) => button.textContent?.includes('Cancel'));
  const confirmButton = buttons.find((button) => button.textContent?.includes('Delete'));

  expect(dialog).not.toBeNull();
  expect(dialog?.textContent).toContain('Delete template?');
  expect(cancelButton?.getAttribute('data-confirm-action')).toBe('cancel');
  expect(confirmButton?.getAttribute('data-confirm-action')).toBe('confirm');
  expect(confirmButton?.getAttribute('data-confirm-tone')).toBe('danger');
  expect(cancelButton?.className).toContain('rounded-[12px]');
  expect(confirmButton?.className).toContain('border-none');
  expect(confirmButton?.className).toContain('var(--sniptale-color-danger-soft)_34%');

  act(() => {
    closeButton?.click();
    cancelButton?.click();
    confirmButton?.click();
  });

  expect(onCancel).toHaveBeenCalledTimes(2);
  expect(onConfirm).toHaveBeenCalledTimes(1);
}

async function verifyAsyncPendingState() {
  const onConfirm = vi.fn(() => new Promise<void>((resolve) => window.setTimeout(resolve, 50)));

  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  act(() => {
    root?.render(
      <ProductConfirmDialog
        title="Delete"
        message="Delete template?"
        confirmText="Delete"
        cancelText="Cancel"
        onConfirm={onConfirm}
      />
    );
  });

  const buttons = Array.from(container?.querySelectorAll<HTMLButtonElement>('button') ?? []);
  const cancelButton = buttons.find((button) => button.textContent?.includes('Cancel'));
  const confirmButton = buttons.find((button) => button.textContent?.includes('Delete'));

  act(() => {
    confirmButton?.click();
  });

  expect(onConfirm).toHaveBeenCalledTimes(1);
  expect(confirmButton?.disabled).toBe(true);
  expect(cancelButton?.disabled).toBe(true);

  await act(async () => {
    await new Promise((resolve) => window.setTimeout(resolve, 60));
  });

  expect(confirmButton?.disabled).toBe(false);
  expect(cancelButton?.disabled).toBe(false);
}

async function verifyRejectedAsyncConfirmRecovery() {
  const onConfirm = vi.fn(
    () => new Promise<void>((_, reject) => window.setTimeout(() => reject(new Error('failed')), 10))
  );

  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  act(() => {
    root?.render(
      <ProductConfirmDialog
        title="Delete"
        message="Delete template?"
        confirmText="Delete"
        cancelText="Cancel"
        onConfirm={onConfirm}
      />
    );
  });

  const buttons = Array.from(container?.querySelectorAll<HTMLButtonElement>('button') ?? []);
  const cancelButton = buttons.find((button) => button.textContent?.includes('Cancel'));
  const confirmButton = buttons.find((button) => button.textContent?.includes('Delete'));

  act(() => {
    confirmButton?.click();
  });

  expect(confirmButton?.disabled).toBe(true);
  expect(cancelButton?.disabled).toBe(true);

  await act(async () => {
    await new Promise((resolve) => window.setTimeout(resolve, 20));
  });

  expect(confirmButton?.disabled).toBe(false);
  expect(cancelButton?.disabled).toBe(false);
}

it('owns keyboard focus, Escape and focus restoration for a confirmation', () => {
  const trigger = document.createElement('button');
  document.body.append(trigger);
  trigger.focus();
  const onCancel = vi.fn();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root?.render(
      <ProductConfirmDialog
        title="Delete"
        message="Delete item?"
        confirmText="Delete"
        cancelText="Cancel"
        onCancel={onCancel}
      />
    )
  );
  const dialog = container.querySelector('[role="alertdialog"]');
  expect(dialog?.getAttribute('aria-modal')).toBe('true');
  expect(dialog?.getAttribute('aria-labelledby')).toBeTruthy();
  expect(document.activeElement?.textContent).toBe('Cancel');
  act(() =>
    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })
    )
  );
  expect(document.activeElement?.textContent).toBe('Delete');
  act(() =>
    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    )
  );
  expect(onCancel).toHaveBeenCalledTimes(1);
  act(() => root?.render(null));
  expect(document.activeElement).toBe(trigger);
  trigger.remove();
});

it('restores focus inside a ShadowRoot and traps reverse keyboard navigation', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const shadow = host.attachShadow({ mode: 'open' });
  const trigger = document.createElement('button');
  shadow.append(trigger);
  trigger.focus();
  container = document.createElement('div');
  shadow.append(container);
  root = createRoot(container);
  act(() =>
    root?.render(
      <ProductConfirmDialog
        title="Delete"
        message="Delete item?"
        confirmText="Delete"
        cancelText="Cancel"
      />
    )
  );
  const buttons = [...container.querySelectorAll<HTMLButtonElement>('button')];
  expect(shadow.activeElement?.textContent).toBe('Cancel');
  act(() => buttons[0]?.focus());
  act(() =>
    shadow.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Tab',
        shiftKey: true,
        bubbles: true,
        composed: true,
      })
    )
  );
  expect(shadow.activeElement?.textContent).toBe('Delete');
  act(() => root?.render(null));
  expect(shadow.activeElement).toBe(trigger);
  host.remove();
});

it('can disable confirmation while cancellation and Escape remain available', () => {
  renderDialog();
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  act(() =>
    root?.render(
      <ProductConfirmDialog
        title="Delete"
        message="Checking"
        confirmText="Confirm"
        cancelText="Cancel"
        confirmDisabled
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    )
  );
  const confirm = container?.querySelector<HTMLButtonElement>(
    '.sniptale-confirm-actions button:last-child'
  );
  const cancel = container?.querySelector<HTMLButtonElement>(
    '.sniptale-confirm-actions button:first-child'
  );
  expect(confirm?.disabled).toBe(true);
  expect(cancel?.disabled).toBe(false);
  act(() => confirm?.click());
  expect(onConfirm).not.toHaveBeenCalled();
  act(() => cancel?.click());
  expect(onCancel).toHaveBeenCalledOnce();
  act(() => {
    cancel?.focus();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
  });
  expect(onCancel).toHaveBeenCalledTimes(2);
});

it('supports a primary confirmation tone for non-destructive confirmations', () => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  act(() => {
    root?.render(
      <ProductConfirmDialog
        title="Apply changes"
        message="Apply updated settings?"
        confirmText="Continue"
        confirmTone="primary"
        cancelText="Cancel"
      />
    );
  });

  const confirmButton = container.querySelector<HTMLButtonElement>(
    '[data-confirm-action="confirm"]'
  );
  expect(confirmButton?.getAttribute('data-confirm-tone')).toBe('primary');
  expect(confirmButton?.textContent).toBe('Continue');
});
