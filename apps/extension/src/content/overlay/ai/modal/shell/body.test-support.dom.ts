import { act } from 'react';

import { clickBodyElement, getBodyHarnessContainer } from './body.test-support.harness';

export function readTokenCounter() {
  return (
    getBodyHarnessContainer()?.querySelector('.sniptale-ai-modal-token-text')?.textContent ?? ''
  );
}

export async function expandBodyDataPanel() {
  await clickBodyElement('.sniptale-ai-spoiler-toggle');
}

export async function unsetBodyModel() {
  await clickBodyElement('#clear-model');
}

export async function selectFirstBodyModel() {
  await clickBodyElement('[data-ui="ai-model-selector.trigger"]');
}

export async function dispatchBodyTextareaSubmitShortcut() {
  await act(async () => {
    getBodyHarnessContainer()
      ?.querySelector('textarea')
      ?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ctrlKey: true, key: 'Enter' }));
  });
}

export async function dispatchBodyModalEscape() {
  await act(async () => {
    getBodyHarnessContainer()
      ?.querySelector<HTMLElement>('[data-ui="content.ai-drawer"]')
      ?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
  });
}
