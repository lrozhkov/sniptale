// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createBridgedMouseEvent } from '../../platform/trusted-events/synthetic-mouse';
import { InlineFeedbackDeleteConfirmation } from './delete-confirmation';

vi.mock('../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/i18n')>()),
  translate: (key: string) =>
    key === 'content.designReview.deleteConfirmMarker' ? 'Delete #{number}?' : key,
}));

it('focuses Cancel, does not create a modal, and requires a trusted explicit deletion', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onCancel = vi.fn();
  const onConfirm = vi.fn();
  const render = (disabled = false) =>
    root.render(
      <InlineFeedbackDeleteConfirmation
        marker={9}
        disabled={disabled}
        onCancel={onCancel}
        onConfirm={onConfirm}
      />
    );
  try {
    act(() => render());
    const group = host.querySelector('[role="group"]');
    const cancel = host.querySelector<HTMLButtonElement>(
      '[data-ui="content.design-review.inline-delete-cancel"]'
    )!;
    const confirm = host.querySelector<HTMLButtonElement>(
      '[data-ui="content.design-review.inline-delete-confirm"]'
    )!;
    expect(group?.textContent).toContain('Delete #9?');
    expect(group?.getAttribute('aria-describedby')).toBeTruthy();
    expect(document.querySelector('[role="alertdialog"], [aria-modal="true"]')).toBeNull();
    expect(document.activeElement).toBe(cancel);
    expect(onConfirm).not.toHaveBeenCalled();
    act(() => confirm.click());
    expect(onConfirm).not.toHaveBeenCalled();
    act(() => confirm.dispatchEvent(createBridgedMouseEvent('click', new MouseEvent('mouseup'))));
    expect(onConfirm).toHaveBeenCalledOnce();
    act(() =>
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      )
    );
    expect(onCancel).toHaveBeenCalledOnce();
    act(() => render(true));
    expect(confirm.disabled).toBe(true);
    expect(cancel.disabled).toBe(false);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
