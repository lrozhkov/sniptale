// @vitest-environment jsdom

import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { initializeContentUiRoots } from '../../../platform/dom-host';
import { SessionFeedbackActions } from './session-actions';

vi.mock('../../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

it('opens clear confirmation in the owned focus layer and restores the trigger on cancel', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const shadow = host.attachShadow({ mode: 'open' });
  const { appContainer, overlayRoot } = initializeContentUiRoots(shadow);
  const root = createRoot(appContainer);
  function FeedbackActions() {
    const [open, setOpen] = useState(false);
    return (
      <SessionFeedbackActions
        runtime={null}
        session={null}
        confirmClear={open}
        onConfirmClearChange={setOpen}
        recordCount={1}
      >
        <span>Feedback</span>
      </SessionFeedbackActions>
    );
  }
  try {
    act(() => root.render(<FeedbackActions />));
    const trigger = appContainer.querySelector<HTMLButtonElement>(
      '[data-ui="content.design-review.feedback-clear"]'
    )!;
    trigger.focus();
    act(() => trigger.click());
    const dialog = overlayRoot.querySelector<HTMLElement>('[role="alertdialog"]')!;
    expect(dialog.classList.contains('sniptale-design-review-focus-layer')).toBe(true);
    expect(dialog.contains(shadow.activeElement)).toBe(true);
    expect(appContainer.querySelector('[role="alertdialog"]')).toBeNull();
    const cancel = [...dialog.querySelectorAll('button')].find(
      (button) => button.textContent === 'common.actions.cancel'
    )!;
    act(() => cancel.click());
    expect(overlayRoot.querySelector('[role="alertdialog"]')).toBeNull();
    expect(shadow.activeElement).toBe(trigger);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
