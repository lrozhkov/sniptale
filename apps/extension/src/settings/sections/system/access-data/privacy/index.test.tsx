// @vitest-environment jsdom

import { CommandPressScope } from '@sniptale/ui/control-language/press';

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { requestErasureMock } = vi.hoisted(() => ({ requestErasureMock: vi.fn() }));

vi.mock('../../../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

vi.mock('../../../../runtime/privacy-erasure-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../runtime/privacy-erasure-client')>()),
  requestLocalExtensionDataErasure: requestErasureMock,
}));
import { PrivacySection } from '.';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

async function renderSection() {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  await act(async () => {
    root?.render(
      <CommandPressScope value={true}>
        <PrivacySection />
      </CommandPressScope>
    );
  });
}

function findButton(label: string): HTMLButtonElement {
  const button = Array.from(container?.querySelectorAll<HTMLButtonElement>('button') ?? []).find(
    (candidate) => candidate.textContent === label
  );
  expect(button).toBeDefined();
  return button!;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  requestErasureMock.mockResolvedValue({
    failedRequiredParticipantIds: [],
    indexedDbStoresCleared: 19,
    localStorageKeysRemoved: [],
    participants: [],
    success: true,
    sessionStorageKeysRemoved: [],
    syncStorageKeysRemoved: [],
  });
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('requires alertdialog confirmation before deleting local data and supports cancel/Escape', async () => {
  await renderSection();

  await act(async () => {
    findButton('settings.privacy.startDelete').click();
  });
  expect(requestErasureMock).not.toHaveBeenCalled();
  const confirmDialog = container?.querySelector('[role="alertdialog"]');
  expect(confirmDialog).not.toBeNull();
  expect(confirmDialog?.textContent).toContain(
    'settings.privacy.dataClasses settings.privacy.deleteLocalDataDescription'
  );
  expect(document.activeElement?.textContent).toBe('common.actions.cancel');

  await act(async () => {
    findButton('common.actions.cancel').click();
  });
  expect(container?.querySelector('[role="alertdialog"]')).toBeNull();
  expect(requestErasureMock).not.toHaveBeenCalled();

  await act(async () => {
    findButton('settings.privacy.startDelete').click();
  });
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(container?.querySelector('[role="alertdialog"]')).toBeNull();

  await act(async () => {
    findButton('settings.privacy.startDelete').click();
  });
  await act(async () => {
    findButton('settings.privacy.confirmDelete').click();
  });

  expect(requestErasureMock).toHaveBeenCalledWith({
    includeAiProviderSecrets: false,
    preservePreferences: true,
  });
  expect(container?.textContent).toContain('settings.privacy.success');
});

it('shows working label only on the running action while disabling both rows', async () => {
  let finish!: () => void;
  requestErasureMock.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = () =>
        resolve({
          failedRequiredParticipantIds: [],
          indexedDbStoresCleared: 19,
          localStorageKeysRemoved: [],
          participants: [],
          success: true,
          sessionStorageKeysRemoved: [],
          syncStorageKeysRemoved: [],
        });
    })
  );
  await renderSection();
  expect(container?.querySelector('.max-w-\\[720px\\]')).not.toBeNull();
  expect(container?.querySelectorAll('.grid').length).toBe(2);
  for (const button of container!.querySelectorAll('button')) {
    expect(button.getAttribute('data-command-tone')).toBe('danger');
  }
  await act(async () => findButton('settings.privacy.startFactoryReset').click());
  expect(container?.querySelector('[role="alertdialog"]')).not.toBeNull();
  expect(requestErasureMock).not.toHaveBeenCalled();

  act(() => {
    findButton('settings.privacy.confirmFactoryReset').click();
  });
  const rowButtons = Array.from(
    container?.querySelectorAll<HTMLButtonElement>('.grid button') ?? []
  );
  expect(rowButtons).toHaveLength(2);
  expect(rowButtons[0]?.textContent).toBe('settings.privacy.startDelete');
  expect(rowButtons[0]?.disabled).toBe(true);
  expect(rowButtons[1]?.textContent).toBe('settings.privacy.working');
  expect(rowButtons[1]?.disabled).toBe(true);

  await act(async () => {
    finish();
  });
  expect(container?.textContent).toContain('settings.privacy.success');
});

it('runs factory reset with preferences and AI provider secrets included', async () => {
  await renderSection();

  await act(async () => {
    findButton('settings.privacy.startFactoryReset').click();
  });
  await act(async () => {
    findButton('settings.privacy.confirmFactoryReset').click();
  });

  expect(requestErasureMock).toHaveBeenCalledWith({
    includeAiProviderSecrets: true,
    preservePreferences: false,
  });
});

it('shows a localized erasure failure without exposing the background error', async () => {
  requestErasureMock.mockRejectedValueOnce(new Error('transaction verification failed'));
  await renderSection();

  await act(async () => {
    findButton('settings.privacy.startFactoryReset').click();
  });
  await act(async () => {
    findButton('settings.privacy.confirmFactoryReset').click();
  });

  expect(container?.textContent).toContain('settings.privacy.error. common.errors.storageDetail');
  expect(container?.textContent).not.toContain('transaction verification failed');
  expect(container?.textContent).not.toContain('settings.privacy.success');
});
