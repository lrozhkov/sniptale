// @vitest-environment jsdom

import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_LOCAL_STORAGE_POLICY } from '../../../../composition/persistence/library-lifecycle';
import { translate } from '../../../../platform/i18n';
import { StorageDraftsContent } from './content';

const navigation = vi.hoisted(() => ({ openGalleryPage: vi.fn(), openSettingsPage: vi.fn() }));
vi.mock('../../../../platform/navigation/extension-pages', () => navigation);

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let props: ComponentProps<typeof StorageDraftsContent>;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.clearAllMocks();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  props = {
    busy: false,
    onDeleteAllRequest: vi.fn(),
    onDeleteExpiredRequest: vi.fn(),
    onDeleteLocalDataRequest: vi.fn(),
    policy: { ...DEFAULT_LOCAL_STORAGE_POLICY, cleanupEnabled: true, trashCleanupEnabled: true },
    policyLoaded: true,
    retryTrashPolicy: vi.fn(),
    trashPolicyFeedback: null,
    updatePolicy: vi.fn(async () => undefined),
    usage: null,
    view: 'drafts',
  };
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function render() {
  act(() => root.render(<StorageDraftsContent {...props} />));
}

function button(label: string) {
  const found = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
    (node) => node.getAttribute('aria-label') === label || node.textContent === label
  );
  expect(found).toBeDefined();
  return found!;
}

function stateChoiceOption(label: string, checked: boolean) {
  const labelNode = Array.from(container.querySelectorAll('.sniptale-parameter-name')).find(
    (node) => node.textContent === label
  );
  expect(labelNode?.id).toBeTruthy();
  const group = container.querySelector<HTMLElement>(
    `[role="radiogroup"][aria-labelledby="${labelNode?.id}"]`
  );
  expect(group).not.toBeNull();
  const optionLabel = translate(checked ? 'shared.ui.stateChoice.on' : 'shared.ui.stateChoice.off');
  const radio = group?.querySelector<HTMLButtonElement>(
    `button[role="radio"][aria-label="${optionLabel}"]`
  );
  expect(radio).not.toBeNull();
  return radio!;
}

async function select(label: string, optionLabel: string) {
  act(() => button(label).click());
  const option = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="option"]')).find(
    (node) => node.textContent?.includes(optionLabel)
  );
  expect(option).toBeDefined();
  await act(async () => option!.click());
}

it('omits noisy retention hints and redundant explanations in the drafts form', () => {
  render();
  expect(container.textContent).not.toContain(
    translate('settings.storageDrafts.destinationDescription')
  );
  expect(container.textContent).not.toContain(
    translate('settings.storageDrafts.cleanupEnabledDescription')
  );
  expect(container.textContent).not.toContain(
    translate('settings.storageDrafts.trashCleanupDescription')
  );
  expect(container.textContent).not.toContain(
    translate('settings.storageDrafts.retentionConsequence')
  );
  expect(container.textContent).not.toContain(
    translate('settings.storageDrafts.trashRetentionConsequence')
  );
});

it('routes destination, cleanup, and numeric retention selections to their policy fields', async () => {
  render();
  for (const [label, key] of [
    ['destinationLabel', 'defaultDestination'],
    ['recordingDestination', 'recordingDestination'],
    ['webSnapshotDestination', 'webSnapshotDestination'],
  ] as const) {
    const value = key === 'webSnapshotDestination' ? 'temporary' : 'library';
    await select(
      translate(`settings.storageDrafts.${label}`),
      translate(
        value === 'library'
          ? 'settings.storageDrafts.destinationLibrary'
          : 'settings.storageDrafts.destinationTemporary'
      )
    );
    expect(props.updatePolicy).toHaveBeenLastCalledWith({ [key]: value });
  }
  for (const [label, key] of [
    ['ordinaryRetention', 'draftRetentionDays'],
    ['videoRetention', 'videoDraftRetentionDays'],
    ['trashRetention', 'trashRetentionDays'],
  ] as const) {
    await select(
      translate(`settings.storageDrafts.${label}`),
      `7 ${translate('settings.storageDrafts.daySuffix')}`
    );
    expect(props.updatePolicy).toHaveBeenLastCalledWith({ [key]: 7 });
  }
  act(() => stateChoiceOption(translate('settings.storageDrafts.cleanupEnabled'), false).click());
  expect(props.updatePolicy).toHaveBeenLastCalledWith({ cleanupEnabled: false });
  act(() =>
    stateChoiceOption(translate('settings.storageDrafts.trashCleanupEnabled'), false).click()
  );
  expect(props.updatePolicy).toHaveBeenLastCalledWith({ trashCleanupEnabled: false });
});

it('omits the repeated Details explanation and static retention hints', () => {
  render();
  expect(container.querySelector('details:not([data-ui="settings.group.disclosure"])')).toBeNull();
  expect(container.textContent).not.toContain(
    translate('settings.storageDrafts.newItemsDescription')
  );
  for (const message of ['retentionConsequence', 'trashRetentionConsequence'] as const) {
    expect(container.textContent).not.toContain(translate(`settings.storageDrafts.${message}`));
  }
});

it('reports trash save progress and retries only when the failed policy is editable', () => {
  props.trashPolicyFeedback = 'error';
  props.busy = true;
  render();
  const retryLabel = translate('settings.storageDrafts.retry');
  expect(container.textContent).toContain(translate('settings.storageDrafts.trashSaveFailed'));
  expect(button(retryLabel).disabled).toBe(true);
  act(() => button(retryLabel).click());
  expect(props.retryTrashPolicy).not.toHaveBeenCalled();
  expect(
    Array.from(
      container.querySelectorAll<HTMLButtonElement>(
        'button[aria-haspopup="listbox"], button[role="radio"]'
      )
    ).every((node) => node.disabled)
  ).toBe(true);
  props.busy = false;
  render();
  act(() => button(retryLabel).click());
  expect(props.retryTrashPolicy).toHaveBeenCalledOnce();
  for (const [feedback, label] of [
    ['saving', 'trashSaving'],
    ['saved', 'trashSaved'],
  ] as const) {
    props.trashPolicyFeedback = feedback;
    render();
    expect(container.textContent).not.toContain(translate(`settings.storageDrafts.${label}`));
    expect(container.textContent).not.toContain(retryLabel);
  }
});

it('keeps management in Library, preserves cleanup warnings, and uses a danger confirmation trigger', () => {
  props.policy.cleanupEnabled = false;
  props.policy.trashCleanupEnabled = false;
  render();
  const all = translate('settings.storageDrafts.deleteAll');
  expect(container.textContent).not.toContain(all);
  expect(container.textContent).not.toContain(
    translate('settings.storageDrafts.draftActionsTitle')
  );
  expect(button(translate('settings.storageDrafts.ordinaryRetention')).disabled).toBe(true);
  expect(button(translate('settings.storageDrafts.trashRetention')).disabled).toBe(true);
  expect(container.textContent).not.toContain(
    translate('settings.storageDrafts.trashCleanupDisabled')
  );
  expect(container.textContent).toContain(
    translate('settings.storageDrafts.cleanupDisabledWarning')
  );
  expect(props.onDeleteAllRequest).not.toHaveBeenCalled();
  expect(props.onDeleteExpiredRequest).not.toHaveBeenCalled();
  props.view = 'storage';
  render();
  expect(container.textContent).toContain(translate('settings.storageDrafts.loading'));
  expect(container.textContent).not.toContain(all);
  const deleteButton = button(translate('settings.storageDrafts.privacyLink'));
  expect(deleteButton.className).toContain('danger');
  act(() => deleteButton.click());
  expect(props.onDeleteLocalDataRequest).toHaveBeenCalledOnce();
  expect(navigation.openSettingsPage).not.toHaveBeenCalled();
  props.usage = { available: 70, drafts: 10, library: 20, total: 30 };
  render();
  expect(container.querySelectorAll('dl dd')).toHaveLength(4);
  expect(container.textContent).not.toContain(translate('settings.storageDrafts.loading'));
});

it('shows usage error with retry on measurement failure and returns to usage grid after recovery', () => {
  const retryUsage = vi.fn();
  props.view = 'storage';
  props.usage = null;
  props.usageLoadFailed = true;
  props.usageLoading = false;
  props.retryUsage = retryUsage;
  render();

  expect(container.textContent).not.toContain(translate('settings.storageDrafts.loading'));
  const alert = container.querySelector('[role="alert"]');
  expect(alert?.textContent).toContain(translate('settings.storageDrafts.error'));
  const retryButton = button(translate('settings.storageDrafts.retry'));
  expect(retryButton.disabled).toBe(false);
  act(() => retryButton.click());
  expect(retryUsage).toHaveBeenCalledOnce();

  props.usageLoading = true;
  render();
  expect(button(translate('settings.storageDrafts.retry')).disabled).toBe(true);

  props.usageLoading = false;
  props.usageLoadFailed = false;
  props.usage = { available: 70, drafts: 10, library: 20, total: 30 };
  render();
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(container.querySelectorAll('dl dd')).toHaveLength(4);
});
