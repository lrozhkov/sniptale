// @vitest-environment jsdom

import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { translate } from '../../../../platform/i18n';
import { StorageDraftsDialogs } from './dialogs';

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

const createProps = (
  overrides: Partial<ComponentProps<typeof StorageDraftsDialogs>> = {}
): ComponentProps<typeof StorageDraftsDialogs> => ({
  busy: false,
  confirmation: null,
  onCancel: vi.fn(),
  onDeleteAll: vi.fn(async () => undefined),
  onDeleteExpired: vi.fn(async () => undefined),
  onDeleteLocalData: vi.fn(async () => undefined),
  onReset: vi.fn(async () => undefined),
  ...overrides,
});

const renderDialogs = (props: ComponentProps<typeof StorageDraftsDialogs>) =>
  act(() => root.render(<StorageDraftsDialogs {...props} />));

const dialogButton = (label: string) => {
  const button = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
    (candidate) => candidate.textContent === label
  );
  expect(button).toBeDefined();
  return button!;
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it('renders nothing when confirmation is null', () => {
  renderDialogs(createProps());
  expect(container.querySelector('[role="alertdialog"]')).toBeNull();
});

it('routes delete-local-data warning, busy state, cancel, and confirm', async () => {
  const props = createProps({ confirmation: 'delete-local-data' });
  renderDialogs(props);
  expect(container.textContent).toContain(translate('settings.privacy.deleteLocalDataTitle'));
  expect(container.textContent).toContain(translate('settings.privacy.dataClasses'));
  expect(container.textContent).toContain(translate('settings.privacy.deleteLocalDataDescription'));

  act(() => dialogButton(translate('common.actions.cancel')).click());
  expect(props.onCancel).toHaveBeenCalledOnce();
  expect(props.onDeleteLocalData).not.toHaveBeenCalled();

  await act(async () => dialogButton(translate('settings.privacy.confirmDelete')).click());
  expect(props.onDeleteLocalData).toHaveBeenCalledOnce();

  renderDialogs({ ...props, busy: true });
  expect(dialogButton(translate('settings.privacy.working')).disabled).toBe(true);
  expect(dialogButton(translate('common.actions.cancel')).disabled).toBe(true);
});

it.each([
  ['reset', 'resetDefaults', 'resetDefaultsConfirm', 'resetDefaults', 'onReset'],
  ['delete-expired', 'deleteExpired', 'deleteExpiredConfirm', 'moveToTrash', 'onDeleteExpired'],
  ['delete-all', 'deleteAll', 'deleteAllConfirm', 'moveToTrash', 'onDeleteAll'],
] as const)(
  'routes %s dialog copy, cancel, and confirm',
  async (confirmation, titleKey, messageKey, confirmKey, handlerKey) => {
    const props = createProps({ confirmation });
    renderDialogs(props);
    expect(container.textContent).toContain(translate(`settings.storageDrafts.${titleKey}`));
    expect(container.textContent).toContain(translate(`settings.storageDrafts.${messageKey}`));

    act(() => dialogButton(translate('common.actions.cancel')).click());
    expect(props.onCancel).toHaveBeenCalledOnce();
    expect(props[handlerKey]).not.toHaveBeenCalled();

    await act(async () => dialogButton(translate(`settings.storageDrafts.${confirmKey}`)).click());
    expect(props[handlerKey]).toHaveBeenCalledOnce();
  }
);
