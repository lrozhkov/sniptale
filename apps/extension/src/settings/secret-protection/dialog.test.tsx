// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { SecretProtectionDialogMode } from './controller';
import { SecretProtectionDialog } from './dialog';
import { createMockSecretProtectionState } from './test-support';

vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const TITLE_BY_MODE: Record<SecretProtectionDialogMode, string> = {
  change: 'settings.secretProtection.changeTitle',
  disable: 'settings.secretProtection.disableTitle',
  enable: 'settings.secretProtection.enableTitle',
  reset: 'settings.secretProtection.resetTitle',
  unlock: 'settings.secretProtection.unlockTitle',
};

function createState(
  mode: SecretProtectionDialogMode,
  overrides: { error?: string | null; isSubmitting?: boolean } = {}
) {
  return {
    ...createMockSecretProtectionState(),
    dialog: {
      id: 1,
      createsProfile: true,
      requiresPassphrase: true,
      error: overrides.error ?? null,
      isSubmitting: overrides.isSubmitting ?? false,
      mode,
    },
  };
}

function renderDialog(state: ReturnType<typeof createState>): void {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(<SecretProtectionDialog state={state} />));
}

function setInputValues(values: string[]): void {
  const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  const inputs = Array.from(container?.querySelectorAll('input') ?? []);
  act(() => {
    inputs.forEach((input, index) => {
      valueSetter?.call(input, values[index] ?? '');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  });
}

async function submitDialog(mode: SecretProtectionDialogMode): Promise<void> {
  if (mode === 'reset') {
    const confirmButton = Array.from(container?.querySelectorAll('button') ?? []).find((button) =>
      button.textContent?.includes('settings.secretProtection.resetAction')
    );
    await act(async () => {
      confirmButton?.click();
    });
    return;
  }
  await act(async () => {
    container
      ?.querySelector('form')
      ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

function expectModeSubmission(
  mode: SecretProtectionDialogMode,
  state: ReturnType<typeof createState>
): void {
  if (mode === 'enable') {
    expect(state.handleEnableSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        confirmPassphrase: 'confirm',
        passphrase: 'passphrase',
      })
    );
  } else if (mode === 'unlock') {
    expect(state.handleUnlockSubmit).toHaveBeenCalledWith('passphrase');
  } else if (mode === 'disable') {
    expect(state.handleDisableSubmit).toHaveBeenCalledWith('passphrase');
  } else if (mode === 'change') {
    expect(state.handleChangeSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        confirmPassphrase: 'confirm',
        currentPassphrase: 'current',
        nextPassphrase: 'next',
      })
    );
  } else {
    expect(state.handleResetConfirm).toHaveBeenCalledOnce();
  }
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

const SUBMIT_LABEL_BY_MODE: Record<Exclude<SecretProtectionDialogMode, 'reset'>, string> = {
  change: 'settings.secretProtection.changeAction',
  disable: 'settings.secretProtection.disableAction',
  enable: 'settings.secretProtection.enableAction',
  unlock: 'settings.secretProtection.unlockAction',
};

it.each([
  { mode: 'enable' as const, values: ['passphrase', 'confirm'] },
  { mode: 'unlock' as const, values: ['passphrase'] },
  { mode: 'disable' as const, values: ['passphrase'] },
  { mode: 'change' as const, values: ['current', 'next', 'confirm'] },
  { mode: 'reset' as const, values: [] },
])('renders and submits the $mode dialog', async ({ mode, values }) => {
  const state = createState(mode);
  renderDialog(state);

  expect(container?.textContent).toContain(TITLE_BY_MODE[mode]);
  const names =
    mode === 'enable'
      ? [
          'settings.secretProtection.passphraseLabel',
          'settings.secretProtection.confirmPassphraseLabel',
        ]
      : mode === 'change'
        ? [
            'settings.secretProtection.currentPassphraseLabel',
            'settings.secretProtection.newPassphraseLabel',
            'settings.secretProtection.confirmPassphraseLabel',
          ]
        : mode === 'reset'
          ? []
          : ['settings.secretProtection.passphraseLabel'];
  expect(
    Array.from(
      container?.querySelectorAll('input') ?? [],
      (input) => input.getAttribute('aria-label') ?? input.labels?.item(0)?.textContent
    )
  ).toEqual(names);
  if (mode !== 'reset') {
    expect(container?.querySelector('.sniptale-settings-drawer')).not.toBeNull();
    const body = container?.querySelector('.sniptale-modal-body-sm');
    const footer = container?.querySelector('.sniptale-modal-footer-sm');
    expect(body).not.toBeNull();
    expect(footer).not.toBeNull();
    expect(body?.contains(footer!)).toBe(false);
    expect(footer?.textContent).toContain(SUBMIT_LABEL_BY_MODE[mode]);
  } else {
    expect(container?.querySelector('[role="alertdialog"]')).not.toBeNull();
  }
  setInputValues(values);
  await submitDialog(mode);
  expectModeSubmission(mode, state);
});

it('returns no dialog without state and locks error dialog actions while submitting', () => {
  const hiddenState = createMockSecretProtectionState();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(<SecretProtectionDialog state={hiddenState} />));
  expect(container.innerHTML).toBe('');

  const state = createState('reset', { error: 'Reset failed', isSubmitting: true });
  act(() => root?.render(<SecretProtectionDialog state={state} />));

  expect(container.textContent).toContain('settings.secretProtection.resetDescription');
  expect(container.querySelector('[role="alert"]')?.textContent).toBe('Reset failed');
  expect(Array.from(container.querySelectorAll('button')).every((button) => button.disabled)).toBe(
    true
  );
  act(() => container?.querySelector<HTMLElement>('.sniptale-modal-backdrop')?.click());
  expect(state.handleCloseDialog).not.toHaveBeenCalled();
});

it('keeps passphrase drawers open on backdrop click and guards dirty inputs on cancel and Escape', () => {
  const state = createState('unlock', { error: 'Invalid passphrase' });
  renderDialog(state);

  expect(container?.querySelector('[role="alert"]')?.textContent).toBe('Invalid passphrase');

  act(() => {
    container?.querySelector<HTMLElement>('.sniptale-modal-backdrop')?.click();
  });
  expect(state.handleCloseDialog).not.toHaveBeenCalled();

  const cancelButton = Array.from(container?.querySelectorAll('button') ?? []).find((button) =>
    button.textContent?.includes('common.actions.cancel')
  );
  setInputValues(['typed-secret']);
  act(() => {
    cancelButton?.click();
  });
  expect(state.handleCloseDialog).not.toHaveBeenCalled();
  expect(
    container?.querySelector('[data-ui="settings.editor-dialog.discard-confirm"]')
  ).not.toBeNull();

  const keepEditing = container?.querySelector<HTMLButtonElement>('[data-discard-return="true"]');
  act(() => {
    keepEditing?.click();
  });
  expect(container?.querySelector('[data-ui="settings.editor-dialog.discard-confirm"]')).toBeNull();

  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(
    container?.querySelector('[data-ui="settings.editor-dialog.discard-confirm"]')
  ).not.toBeNull();

  const discardButton = Array.from(
    container?.querySelectorAll<HTMLButtonElement>(
      '[data-ui="settings.editor-dialog.discard-confirm"] button'
    ) ?? []
  ).find((button) => button.textContent?.includes('settings.editorDialog.discardAction'));
  act(() => {
    discardButton?.click();
  });
  expect(state.handleCloseDialog).toHaveBeenCalledTimes(1);
});

it.each(['enable', 'unlock', 'change', 'disable', 'reset'] as const)(
  'names the %s dialog from its visible heading',
  (mode) => {
    renderDialog(createState(mode));
    const role = mode === 'reset' ? 'alertdialog' : 'dialog';
    const dialog = container?.querySelector(`[role="${role}"]`);
    expect(dialog).not.toBeNull();
    const titleId = dialog?.getAttribute('aria-labelledby');
    expect(titleId).toBeTruthy();
    const title = [...(container?.querySelectorAll('[id]') ?? [])].find(
      (node) => node.id === titleId
    );
    expect(title?.textContent).toBe(TITLE_BY_MODE[mode]);
  }
);

it('disables passphrase inputs while submitting', () => {
  renderDialog(createState('change', { isSubmitting: true }));
  const inputs = Array.from(container?.querySelectorAll<HTMLInputElement>('input') ?? []);
  expect(inputs).toHaveLength(3);
  expect(inputs.every((input) => input.disabled)).toBe(true);
});

it.each([
  { mode: 'enable' as const, detailKey: 'settings.secretProtection.joinDescription' },
  { mode: 'disable' as const, detailKey: 'settings.secretProtection.offStatus' },
])(
  'explains the unlocked $mode action instead of repeating the session badge',
  ({ mode, detailKey }) => {
    const state = createState(mode);
    state.status = {
      isEnabled: true,
      isUnlocked: true,
      mode: 'passphrase',
      participants: { ai: true, webdav: false },
    };
    state.dialog = {
      ...state.dialog,
      createsProfile: false,
      requiresPassphrase: false,
    };
    renderDialog(state);

    expect(container?.textContent).toContain(detailKey);
    expect(container?.textContent).toContain('settings.secretProtection.unlockedStatus');
    expect(container?.textContent).not.toContain('settings.secretProtection.sessionUnlocked');
  }
);
