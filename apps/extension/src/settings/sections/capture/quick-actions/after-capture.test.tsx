// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CaptureActionType } from '../../../../contracts/settings';

const { toastErrorSpy, useSettingsStoreSpy } = vi.hoisted(() => ({
  toastErrorSpy: vi.fn(),
  useSettingsStoreSpy: vi.fn(),
}));

vi.mock('../../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

vi.mock('@sniptale/ui/product-feedback/toast-service', () => ({
  toast: {
    error: toastErrorSpy,
  },
}));

vi.mock('@sniptale/ui/product-form-controls', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/ui/product-form-controls')>()),
  ProductSelect: (props: {
    'aria-label'?: string;
    disabled?: boolean;
    onChange: (value: string) => void | Promise<void>;
    options: Array<{ label: string; value: string }>;
    value: string;
  }) => (
    <select
      aria-label={props['aria-label']}
      disabled={Boolean(props.disabled)}
      value={props.value}
      onChange={(event) => void props.onChange(event.currentTarget.value)}
    >
      {props.options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
}));

vi.mock('../../../runtime/store/useSettingsStore', () => ({
  useSettingsStore: () => useSettingsStoreSpy(),
}));

import { QuickActionsAfterCaptureGroup } from './after-capture';

let container: HTMLDivElement;
let root: Root;

async function renderGroup() {
  await act(async () => {
    root.render(<QuickActionsAfterCaptureGroup />);
  });
}

describe('QuickActionsAfterCaptureGroup', () => {
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    toastErrorSpy.mockReset();
    useSettingsStoreSpy.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it('gates on load, exposes all post-capture options, and persists updates', async () => {
    const updateSettings = vi.fn(async () => undefined);
    const store = {
      settings: { captureAction: undefined as CaptureActionType | undefined },
      hasLoaded: false,
      isLoading: false,
      updateSettings,
    };
    useSettingsStoreSpy.mockReturnValue(store);

    await renderGroup();
    const select = container.querySelector<HTMLSelectElement>('select')!;
    expect(select.disabled).toBe(true);
    expect(select.value).toBe('download_default');
    expect(Array.from(select.options).map((option) => option.value)).toEqual([
      'download_default',
      'ask_preset',
      'ask_system',
      'edit',
      'copy',
      'save_to_library',
    ]);
    expect(container.textContent).toContain('savePresets.section.afterCaptureTitle');
    const explanation = 'savePresets.section.captureActionDescription';
    expect(
      container
        .querySelector('[data-parameter-label-accessory] [role="img"]')
        ?.getAttribute('title')
    ).toBe(explanation);
    expect(container.textContent).not.toContain(explanation);

    store.hasLoaded = true;
    await renderGroup();
    expect(select.disabled).toBe(false);

    await act(async () => {
      select.value = 'copy';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(updateSettings).toHaveBeenCalledWith({ captureAction: 'copy' });
  });

  it('rolls back optimistic value and reports error toast on write failure', async () => {
    const updateSettings = vi.fn(async () => {
      throw new Error('storage write failed');
    });
    useSettingsStoreSpy.mockReturnValue({
      settings: { captureAction: 'edit' as CaptureActionType },
      hasLoaded: true,
      isLoading: false,
      updateSettings,
    });

    await renderGroup();
    const select = container.querySelector<HTMLSelectElement>('select')!;
    expect(select.value).toBe('edit');

    await act(async () => {
      select.value = 'save_to_library';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });

    expect(updateSettings).toHaveBeenCalledWith({ captureAction: 'save_to_library' });
    expect(toastErrorSpy).toHaveBeenCalledWith('common.states.error');
    expect(select.value).toBe('edit');
  });
});
