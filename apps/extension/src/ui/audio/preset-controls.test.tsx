// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { AudioPresetControls } from './preset-controls';
import {
  listBuiltInAudioPresets,
  materializeAudioProcessingPreset,
} from '../../features/video/audio/effects/presets';
vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
  useAppLocale: () => 'en',
}));
let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  vi.unstubAllGlobals();
});
function render(overrides: Partial<ComponentProps<typeof AudioPresetControls>> = {}) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const value = materializeAudioProcessingPreset(listBuiltInAudioPresets()[0]!.preset)!;
  const props: ComponentProps<typeof AudioPresetControls> = {
    items: [
      {
        id: 'builtin:speech',
        label: 'Speech',
        enabled: true,
        unavailable: false,
        isUser: false,
        isDefault: false,
      },
      {
        id: 'user-1',
        label: 'Mine',
        enabled: true,
        unavailable: false,
        isUser: true,
        isDefault: false,
      },
    ],
    selectedId: '',
    modified: false,
    busy: false,
    canWrite: true,
    error: null,
    hasValue: true,
    select: vi.fn(() => value),
    onApply: vi.fn(),
    save: vi.fn(async () => true),
    rename: vi.fn(async () => true),
    remove: vi.fn(async () => true),
    importFile: vi.fn(async () => true),
    exportCurrent: vi.fn(),
    reload: vi.fn(async () => undefined),
    ...overrides,
  };
  act(() => root.render(<AudioPresetControls {...props} />));
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };
  const click = (label: string) => {
    const button = host.querySelector<HTMLButtonElement>(
      `button[aria-label="audioProcessing.presets.${label}"]`
    );
    if (!button) throw new Error('Missing preset control');
    act(() => button.click());
  };
  return {
    host,
    props,
    value,
    click,
    update: (next: Partial<ComponentProps<typeof AudioPresetControls>>) =>
      act(() => root.render(<AudioPresetControls {...props} {...next} />)),
  };
}
it('applies one explicitly selected preset through the caller command only', async () => {
  const { host, props, value } = render();
  await act(async () => {
    host.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]')!.click();
    await new Promise((resolve) => window.requestAnimationFrame(resolve));
  });
  const option = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((node) =>
    node.textContent?.includes('Speech')
  )!;
  expect(option).toBeDefined();
  await act(async () => option.click());
  expect(props.select).toHaveBeenCalledExactlyOnceWith('builtin:speech');
  expect(props.onApply).toHaveBeenCalledExactlyOnceWith(value);
});
it('keeps the name draft local and saves once on confirmation', async () => {
  const { host, props, click } = render();
  click('save');
  const input = host.querySelector<HTMLInputElement>(
    'input[aria-label="audioProcessing.presets.name"]'
  )!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      input,
      'My sound'
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(props.save).not.toHaveBeenCalled();
  await act(async () => click('confirm'));
  expect(props.save).toHaveBeenCalledExactlyOnceWith('My sound');
  expect(props.onApply).not.toHaveBeenCalled();
});
it('does not apply a replacement when catalogue entries are deleted or when an error arrives', () => {
  const { props, update } = render({ selectedId: 'user-1', modified: true });
  update({ items: [], error: 'load' });
  expect(props.onApply).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain('audioProcessing.presets.loadFailed');
});
it('keeps all actions disabled for a locked audio target and protects the current default', () => {
  const { host, props, click } = render({ disabled: true, selectedId: 'user-1' });
  for (const button of host.querySelectorAll<HTMLButtonElement>('button'))
    expect(button.disabled).toBe(true);
  click('save');
  click('remove');
  expect(props.save).not.toHaveBeenCalled();
  expect(props.remove).not.toHaveBeenCalled();
});
it('prevents deleting the default while retaining explicit rename and export', () => {
  const { host } = render({
    selectedId: 'user-1',
    items: [
      {
        id: 'user-1',
        label: 'Mine',
        enabled: true,
        unavailable: false,
        isUser: true,
        isDefault: true,
      },
    ],
  });
  expect(
    host.querySelector<HTMLButtonElement>('button[aria-label="audioProcessing.presets.remove"]')!
      .disabled
  ).toBe(true);
  expect(
    host.querySelector<HTMLButtonElement>('button[aria-label="audioProcessing.presets.rename"]')!
      .disabled
  ).toBe(false);
  expect(
    host.querySelector<HTMLButtonElement>('button[aria-label="audioProcessing.presets.export"]')!
      .disabled
  ).toBe(false);
});

it('retains the rename intent from the original catalogue snapshot across a resource replacement', async () => {
  const { host, props, click, update } = render({ selectedId: 'user-1' });
  click('rename');
  const replacement = vi.fn(async () => true);
  update({ rename: replacement });
  const input = host.querySelector<HTMLInputElement>(
    'input[aria-label="audioProcessing.presets.name"]'
  )!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      input,
      'Renamed'
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => click('confirm'));
  expect(props.rename).toHaveBeenCalledExactlyOnceWith('user-1', 'Renamed');
  expect(replacement).not.toHaveBeenCalled();
  expect(props.onApply).not.toHaveBeenCalled();
});
it('keeps rename local until confirmation and retains a rejected name for retry', async () => {
  const rename = vi.fn(async () => false);
  const { host, click } = render({ selectedId: 'user-1', rename });
  click('rename');
  const input = host.querySelector<HTMLInputElement>(
    'input[aria-label="audioProcessing.presets.name"]'
  )!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      input,
      'Renamed'
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => click('confirm'));
  expect(rename).toHaveBeenCalledExactlyOnceWith('user-1', 'Renamed');
  expect(
    host.querySelector<HTMLInputElement>('input[aria-label="audioProcessing.presets.name"]')?.value
  ).toBe('Renamed');
  act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(host.querySelector('input[aria-label="audioProcessing.presets.name"]')).toBeNull();
});
it('forwards file import, deletion, export and retry to their supplied owners', async () => {
  const { host, props, click } = render({ selectedId: 'user-1', error: 'load' });
  click('remove');
  click('export');
  expect(props.remove).toHaveBeenCalledExactlyOnceWith('user-1');
  expect(props.exportCurrent).toHaveBeenCalledOnce();
  const file = new File(['{}'], 'sound.json', { type: 'application/json' });
  const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { value: [file] });
  act(() => input.dispatchEvent(new Event('change', { bubbles: true })));
  expect(props.importFile).toHaveBeenCalledExactlyOnceWith(file);
  expect(input.value).toBe('');
  await act(async () =>
    [...host.querySelectorAll('button')]
      .find((button) => button.textContent === 'audioProcessing.presets.retry')!
      .click()
  );
  expect(props.reload).toHaveBeenCalledOnce();
});

it('hides inactive preset actions when empty and keeps import beside the selector', () => {
  const { host, props, click } = render({ hasValue: false, selectedId: '' });
  const importButton = host.querySelector<HTMLButtonElement>(
    'button[aria-label="audioProcessing.presets.import"]'
  );
  expect(importButton).not.toBeNull();
  expect(importButton!.disabled).toBe(false);
  expect(host.querySelector('button[aria-label="audioProcessing.presets.save"]')).toBeNull();
  expect(host.querySelector('button[aria-label="audioProcessing.presets.rename"]')).toBeNull();
  expect(host.querySelector('button[aria-label="audioProcessing.presets.remove"]')).toBeNull();
  expect(host.querySelector('button[aria-label="audioProcessing.presets.export"]')).toBeNull();

  const fileInput = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  const clickSpy = vi.spyOn(fileInput, 'click');
  click('import');
  expect(clickSpy).toHaveBeenCalledOnce();

  const file = new File(['{}'], 'empty-import.json', { type: 'application/json' });
  Object.defineProperty(fileInput, 'files', { value: [file] });
  act(() => fileInput.dispatchEvent(new Event('change', { bubbles: true })));
  expect(props.importFile).toHaveBeenCalledExactlyOnceWith(file);
  expect(fileInput.value).toBe('');
});

it('names the standalone preset import action and keeps export available without write access', () => {
  const { host, click, props, update } = render({ filesOnly: true, hasValue: false });
  const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  const chooseFile = vi.spyOn(input, 'click');
  const importButton = host.querySelector<HTMLButtonElement>(
    'button[aria-label="audioProcessing.presets.import"]'
  )!;
  expect(importButton.textContent).toBe('audioProcessing.presets.import');
  expect(importButton.hasAttribute('title')).toBe(false);
  expect(importButton.classList.contains('sniptale-btn-outline')).toBe(false);
  expect(input.tabIndex).toBe(-1);
  expect(importButton.closest('[role="group"]')?.getAttribute('aria-label')).toBe(
    'audioProcessing.presets.title'
  );
  expect(host.querySelectorAll('button')).toHaveLength(1);
  click('import');
  expect(chooseFile).toHaveBeenCalledOnce();
  update({ canWrite: false, hasValue: true });
  expect(importButton.disabled).toBe(true);
  expect(input.disabled).toBe(true);
  expect(
    importButton.parentElement?.querySelector('[aria-label="audioProcessing.presets.export"]')
  ).not.toBeNull();
  click('export');
  expect(props.exportCurrent).toHaveBeenCalledOnce();
  expect(props.onApply).not.toHaveBeenCalled();
});

it('shows only save and export alongside import for non-user presets with a value', () => {
  const { host } = render({ hasValue: true, selectedId: 'builtin:speech', error: 'write' });
  expect(host.querySelector('button[aria-label="audioProcessing.presets.import"]')).not.toBeNull();
  expect(host.querySelector('button[aria-label="audioProcessing.presets.save"]')).not.toBeNull();
  expect(host.querySelector('button[aria-label="audioProcessing.presets.export"]')).not.toBeNull();
  expect(host.querySelector('button[aria-label="audioProcessing.presets.rename"]')).toBeNull();
  expect(host.querySelector('button[aria-label="audioProcessing.presets.remove"]')).toBeNull();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    'audioProcessing.presets.writeFailed'
  );
  expect(
    [...host.querySelectorAll('button')].find(
      (button) => button.textContent === 'audioProcessing.presets.retry'
    )
  ).toBeUndefined();
});

it('restores focus to the opener when cancelling or confirming preset name editing', async () => {
  const { host, click } = render({ selectedId: 'user-1' });
  const saveButton = host.querySelector<HTMLButtonElement>(
    'button[aria-label="audioProcessing.presets.save"]'
  )!;
  click('save');
  const saveInput = host.querySelector<HTMLInputElement>(
    'input[aria-label="audioProcessing.presets.name"]'
  )!;
  act(() => saveInput.focus());
  act(() =>
    saveInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  );
  expect(document.activeElement).toBe(saveButton);

  const renameButton = host.querySelector<HTMLButtonElement>(
    'button[aria-label="audioProcessing.presets.rename"]'
  )!;
  click('rename');
  const renameInput = host.querySelector<HTMLInputElement>(
    'input[aria-label="audioProcessing.presets.name"]'
  )!;
  act(() => {
    renameInput.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      renameInput,
      'Updated'
    );
    renameInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => click('confirm'));
  expect(document.activeElement).toBe(renameButton);
});
