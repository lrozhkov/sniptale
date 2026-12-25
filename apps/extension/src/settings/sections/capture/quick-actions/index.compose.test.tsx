// @vitest-environment jsdom

import type React from 'react';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';

function renderProductSelect(props: {
  disabled?: boolean;
  onChange: (value: string) => void;
  options: Array<{ label: string; value: string }>;
  value: string;
}) {
  return (
    <select
      data-testid="product-select"
      disabled={Boolean(props.disabled)}
      value={props.value}
      onChange={(event) => props.onChange(event.currentTarget.value)}
    >
      {props.options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

vi.mock('@sniptale/ui/product-form-controls', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/ui/product-form-controls')>()),
  ProductInput: (props: React.InputHTMLAttributes<HTMLInputElement>) => <input {...props} />,
  ProductSelect: renderProductSelect,
}));

vi.mock('@sniptale/ui/product-modal/actions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/ui/product-modal/actions')>()),
  ProductActionButton: (props: {
    children: React.ReactNode;
    onClick: () => void | Promise<void>;
  }) => <button onClick={() => void props.onClick()}>{props.children}</button>,
}));

vi.mock('@sniptale/ui/product-modal', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/ui/product-modal')>()),
  ProductModal: (props: { children: React.ReactNode; isOpen: boolean }) =>
    props.isOpen ? <div data-testid="product-modal">{props.children}</div> : null,
  ProductModalBody: (props: { children: React.ReactNode }) => <div>{props.children}</div>,
  ProductModalFooter: (props: { children: React.ReactNode }) => <div>{props.children}</div>,
  ProductModalHeader: (props: { onClose: () => void; title: string }) => (
    <div>
      <div>{props.title}</div>
      <button data-action="close-modal" onClick={props.onClose}>
        close
      </button>
    </div>
  ),
}));

vi.mock('@sniptale/ui/product-feedback/confirm-dialog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/ui/product-feedback/confirm-dialog')>()),
  ProductConfirmDialog: (props: {
    cancelText: string;
    confirmText: string;
    isOpen: boolean;
    message: string;
    onCancel: () => void;
    onConfirm: () => void | Promise<void>;
    title: string;
  }) =>
    props.isOpen ? (
      <div data-testid="confirm-dialog">
        <div>{props.title}</div>
        <div>{props.message}</div>
        <button data-action="confirm" onClick={() => void props.onConfirm()}>
          {props.confirmText}
        </button>
        <button data-action="cancel" onClick={props.onCancel}>
          {props.cancelText}
        </button>
      </div>
    ) : null,
}));

import {
  createSectionState,
  getQuickActionsContainer,
  renderQuickActionsSection,
  setSelectValue,
  useQuickActionsControllerSpy,
  useSettingsStoreSpy,
} from './test-helpers';

function updateEditorSelections(
  container: HTMLDivElement,
  state: ReturnType<typeof createSectionState>
) {
  const modal = container.querySelector<HTMLElement>('[data-testid="product-modal"]')!;
  const navigate = (label: string) =>
    act(() => modal.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click());
  setSelectValue(modal.querySelector<HTMLSelectElement>('select')!, 'copy');
  navigate('settings.quickActions.appearanceCapture');
  const selects = Array.from(modal.querySelectorAll<HTMLSelectElement>('select'));
  setSelectValue(selects[0]!, 'selection');
  setSelectValue(selects[1]!, 'desktop-1440');
  setSelectValue(selects[2]!, '5');
  setSelectValue(selects[3]!, 'jpeg');
  setSelectValue(selects[4]!, '90');
  navigate('settings.quickActions.appearanceAction');

  expect(state.updateFormField).toHaveBeenCalledWith('screenshotMode', 'selection');
  expect(state.updateFormField).toHaveBeenCalledWith('afterCapture', 'copy');
  expect(state.updateFormField).toHaveBeenCalledWith('viewportPresetId', 'desktop-1440');
  expect(state.updateFormField).toHaveBeenCalledWith('delay', 5);
  expect(state.updateFormField).toHaveBeenCalledWith('imageFormat', 'jpeg');
  expect(state.updateFormField).toHaveBeenCalledWith('imageQuality', 90);
}

function invokeCollectionMenuAction(
  container: HTMLDivElement,
  itemId: string,
  actionId: 'move-up' | 'move-down' | 'reset' | 'delete',
  expectedLabel: string
) {
  const row = container.querySelector<HTMLElement>(`[data-settings-collection-item="${itemId}"]`);
  expect(row).not.toBeNull();
  expect(row?.querySelector('[role="menu"]')).toBeNull();
  const trigger = row?.querySelector<HTMLButtonElement>(
    'button[aria-haspopup="menu"][aria-label="settings.collection.actions.menu"]'
  );
  expect(trigger).not.toBeNull();
  expect(trigger?.getAttribute('aria-expanded')).toBe('false');

  act(() => trigger?.click());
  expect(trigger?.getAttribute('aria-expanded')).toBe('true');
  const menu = row?.querySelector<HTMLElement>('[role="menu"]');
  expect(menu).not.toBeNull();
  const menuItem = menu?.querySelector<HTMLButtonElement>(
    `[role="menuitem"][data-ui="settings.collection.${actionId}"]`
  );
  expect(menuItem).not.toBeNull();
  expect(menuItem?.textContent).toBe(expectedLabel);
  expect(menuItem?.disabled).toBe(false);

  act(() => menuItem?.click());
  expect(row?.querySelector('[role="menu"]')).toBeNull();
  expect(trigger?.getAttribute('aria-expanded')).toBe('false');
}

function triggerQuickActionsButtons(container: HTMLDivElement) {
  act(() => {
    container
      .querySelector<HTMLButtonElement>('button[aria-label="settings.collection.actions.edit"]')
      ?.click();
    container.querySelectorAll<HTMLButtonElement>('[data-testid="settings-switch"]')[0]?.click();
    container
      .querySelector<HTMLButtonElement>(
        '[aria-label="settings.quickActions.exitAfterCaptureLabel"] button[aria-label="shared.ui.stateChoice.on"]'
      )
      ?.click();
    container
      .querySelector<HTMLButtonElement>('button[title="settings.hotkeyInput.clearTitle"]')
      ?.click();
    container.querySelector<HTMLButtonElement>('button[data-action="close-modal"]')?.click();
    Array.from(container.querySelectorAll<HTMLButtonElement>('button')).forEach((button) => {
      if (
        button.textContent === 'settings.quickActions.addButton' ||
        button.textContent === 'common.actions.save' ||
        button.textContent === 'common.actions.cancel'
      ) {
        button.click();
      }
    });
  });
  invokeCollectionMenuAction(
    container,
    'user-action',
    'delete',
    'settings.collection.actions.delete'
  );
}

function triggerQuickActionsDragInteractions(container: HTMLDivElement) {
  invokeCollectionMenuAction(
    container,
    'user-action',
    'move-down',
    'settings.collection.actions.moveDown'
  );
}

async function triggerConfirmDialog(container: HTMLDivElement) {
  await act(async () => {
    container
      .querySelector<HTMLButtonElement>(
        '[data-testid="confirm-dialog"] button[data-action="confirm"]'
      )
      ?.click();
    await Promise.resolve();
  });

  act(() => {
    container
      .querySelector<HTMLButtonElement>(
        '[data-testid="confirm-dialog"] button[data-action="cancel"]'
      )
      ?.click();
  });
}

function expectComposeHandlers(state: ReturnType<typeof createSectionState>) {
  expect(state.handleEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 'user-action' }));
  expect(state.setConfirmDelete).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'user-action' })
  );
  expect(state.handleToggleStatus).toHaveBeenCalledWith('user-action');
  expect(state.updateFormField).not.toHaveBeenCalledWith('status', false);
  expect(state.updateFormField).toHaveBeenCalledWith('exitAfterCapture', true);
  expect(state.handleCancelEdit).toHaveBeenCalled();
  expect(state.handleAdd).toHaveBeenCalled();
  expect(state.handleSaveEdit).toHaveBeenCalled();
  expect(state.handleDelete).toHaveBeenCalledWith('user-action');
  expect(state.handleMoveBefore).toHaveBeenCalledWith('user-action', null);
}

describe('QuickActionsSection compose tree', () => {
  it('renders the real compose tree and wires interaction seams', async () => {
    const state = createSectionState();
    useQuickActionsControllerSpy.mockReturnValue(state);

    await renderQuickActionsSection();

    const container = getQuickActionsContainer()!;
    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(container.textContent).toContain('savePresets.section.afterCaptureTitle');
    expect(container.textContent).toContain('settings.collection.builtInBadge');
    expect(container.textContent).toContain('settings.quickActions.editTitle');
    expect(container.textContent).toContain('settings.quickActions.deleteActionTitle');
    expect(
      Array.from(container.querySelectorAll<HTMLButtonElement>('button')).filter(
        (button) => button.textContent === 'common.actions.save'
      )
    ).toHaveLength(1);

    updateEditorSelections(container, state);
    triggerQuickActionsButtons(container);
    triggerQuickActionsDragInteractions(container);
    await triggerConfirmDialog(container);

    expectComposeHandlers(state);
  });

  it('offers per-row restore for customized factory actions without deletion', async () => {
    const baseState = createSectionState();
    const bundledAction = {
      ...baseState.actions[1]!,
      bundledId: 'default-selection-download' as const,
      customized: true,
      id: 'default-selection-download',
    };
    const state = createSectionState({
      actions: [bundledAction],
      confirmDelete: null,
      editForm: null,
      editingId: null,
    });
    useQuickActionsControllerSpy.mockReturnValue(state);
    await renderQuickActionsSection();
    const container = getQuickActionsContainer()!;

    const row = container.querySelector<HTMLElement>(
      '[data-settings-collection-item="default-selection-download"]'
    );
    expect(row).not.toBeNull();
    expect(row?.querySelector('[role="menu"]')).toBeNull();
    const trigger = row?.querySelector<HTMLButtonElement>(
      'button[aria-haspopup="menu"][aria-label="settings.collection.actions.menu"]'
    );
    expect(trigger).not.toBeNull();
    expect(trigger?.getAttribute('aria-expanded')).toBe('false');

    act(() => {
      trigger?.click();
    });
    expect(trigger?.getAttribute('aria-expanded')).toBe('true');
    const menu = row?.querySelector<HTMLElement>('[role="menu"]');
    expect(menu).not.toBeNull();
    const reset = menu?.querySelector<HTMLButtonElement>(
      '[role="menuitem"][data-ui="settings.collection.reset"]'
    );
    expect(reset).not.toBeNull();
    expect(reset?.textContent).toBe('settings.quickActions.resetAction');
    expect(reset?.disabled).toBe(false);
    expect(
      menu?.querySelector('[role="menuitem"][data-ui="settings.collection.delete"]')
    ).toBeNull();
    expect(
      container.querySelector(
        '[data-ui="settings.collection.delete"], [data-collection-direct-action="delete"]'
      )
    ).toBeNull();

    act(() => reset?.click());
    expect(row?.querySelector('[role="menu"]')).toBeNull();
    expect(trigger?.getAttribute('aria-expanded')).toBe('false');
    expect(state.handleReset).toHaveBeenCalledWith('default-selection-download');
  });
});

it('gates placement controls on load, keeps siblings active, and retries serialized writes', async () => {
  const state = createSectionState();
  useQuickActionsControllerSpy.mockReturnValue(state);
  const updateSettings = vi.fn();
  const store = {
    settings: { viewportPresets: [], pageLaunch: {} as Record<string, boolean> },
    hasLoaded: false,
    updateSettings,
  };
  useSettingsStoreSpy.mockReturnValue(store);
  await renderQuickActionsSection();
  const container = getQuickActionsContainer();
  if (!container) throw new Error('Missing quick-actions section harness');
  const placementGroup = (label: string) => {
    const group = container.querySelector<HTMLElement>(
      `[role="radiogroup"][aria-label="${label}"]`
    );
    if (!group) throw new Error(`Missing placement group ${label}`);
    return group;
  };
  const placementChoice = (label: string, checked: boolean) => {
    const radio = placementGroup(label).querySelector<HTMLButtonElement>(
      `button[role="radio"][aria-label="${
        checked ? 'shared.ui.stateChoice.on' : 'shared.ui.stateChoice.off'
      }"]`
    );
    if (!radio) throw new Error(`Missing placement option ${label}:${String(checked)}`);
    return radio;
  };
  const placementRadios = () => [
    ...placementGroup('settings.quickActions.placementPopup').querySelectorAll<HTMLButtonElement>(
      'button[role="radio"]'
    ),
    ...placementGroup('settings.quickActions.placementCorner').querySelectorAll<HTMLButtonElement>(
      'button[role="radio"]'
    ),
  ];
  expect(placementRadios().every((control) => control.disabled)).toBe(true);
  store.hasLoaded = true;
  await renderQuickActionsSection();
  expect([
    placementChoice('settings.quickActions.placementPopup', true).getAttribute('aria-checked'),
    placementChoice('settings.quickActions.placementCorner', true).getAttribute('aria-checked'),
  ]).toEqual(['true', 'false']);

  // While corner is saving, neither corner nor sibling popup disables/flickers;
  // toggling popup queues cleanly after the in-flight corner write.
  let rejectCorner!: (error: Error) => void;
  let resolvePopup!: () => void;
  updateSettings
    .mockImplementationOnce(
      () =>
        new Promise<void>((_, fail) => {
          rejectCorner = fail;
        })
    )
    .mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolvePopup = () => {
            store.settings.pageLaunch = { ...store.settings.pageLaunch, quickActionsPopup: false };
            resolve();
          };
        })
    );

  await act(async () => placementChoice('settings.quickActions.placementCorner', true).click());
  expect(placementRadios().some((control) => control.disabled)).toBe(false);
  expect(
    placementChoice('settings.quickActions.placementCorner', true).getAttribute('aria-checked')
  ).toBe('true');

  // Toggle sibling control while first write is in flight: serialized, not dropped.
  await act(async () => placementChoice('settings.quickActions.placementPopup', false).click());
  expect(placementRadios().some((control) => control.disabled)).toBe(false);
  expect(updateSettings).toHaveBeenCalledTimes(1);
  expect(
    placementChoice('settings.quickActions.placementPopup', false).getAttribute('aria-checked')
  ).toBe('true');

  // First write fails -> corner reverts & shows alert, while queued popup write starts and succeeds.
  await act(async () => {
    rejectCorner(new Error('write refused'));
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(container.querySelector('[role="alert"]')).not.toBeNull();
  expect(
    placementChoice('settings.quickActions.placementCorner', true).getAttribute('aria-checked')
  ).toBe('false');
  expect(updateSettings).toHaveBeenCalledTimes(2);
  expect(updateSettings).toHaveBeenNthCalledWith(2, { pageLaunch: { quickActionsPopup: false } });

  await act(async () => {
    resolvePopup();
    await Promise.resolve();
  });
  await renderQuickActionsSection();
  expect(
    placementChoice('settings.quickActions.placementPopup', false).getAttribute('aria-checked')
  ).toBe('true');

  // Explicit retry of corner succeeds and clears alert.
  updateSettings.mockImplementation(async (patch: { pageLaunch?: Record<string, boolean> }) => {
    store.settings.pageLaunch = { ...store.settings.pageLaunch, ...patch.pageLaunch };
  });
  await act(async () => placementChoice('settings.quickActions.placementCorner', true).click());
  expect(updateSettings).toHaveBeenLastCalledWith({ pageLaunch: { quickActionsCorner: true } });
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(container.textContent).not.toContain('settings.quickActions.placementToolbar');
});
