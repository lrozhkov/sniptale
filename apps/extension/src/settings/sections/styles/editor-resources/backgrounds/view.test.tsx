// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { SettingsCollectionProps } from '../../../../section-surface/collection/types';
const io = vi.hoisted(() => ({
  edit: vi.fn(),
  add: vi.fn(),
  props: null as SettingsCollectionProps | null,
  realCollection: false,
}));
vi.mock('../../../../../composition/background-resources/catalog', () => ({
  useBackgroundCatalog: () => ({
    status: 'ready',
    edit: io.edit,
    add: io.add,
    presets: [
      {
        id: 'builtin:one',
        name: 'Built-in',
        enabled: true,
        bundled: true,
        available: true,
        url: '/one.webp',
      },
      {
        id: 'user:one',
        name: 'Custom',
        enabled: true,
        bundled: false,
        available: false,
        mediaId: 'gone',
      },
    ],
  }),
}));
vi.mock('../../../../../composition/background-resources/library', () => ({
  BackgroundLibraryThumbnail: () => null,
}));
vi.mock('../../../../../composition/background-resources/picker', () => ({
  BackgroundImagePicker: (props: { onSelect(image: { file: File }): Promise<void> }) => (
    <button onClick={() => void props.onSelect({ file: new File(['x'], 'bg.png') })}>
      pick-upload
    </button>
  ),
}));
vi.mock('../../../../section-surface', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../section-surface')>();
  return {
    ...actual,
    settingsModalClassName: '',
    SettingsCollection: (props: SettingsCollectionProps) => {
      io.props = props;
      return io.realCollection ? <actual.SettingsCollection {...props} /> : null;
    },
  };
});
import { BackgroundPresetsSettings } from './view';
import { translate } from '../../../../../platform/i18n';

it.each(['success', 'failure'])(
  'keeps background handle focus during pending %s',
  async (outcome) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    io.realCollection = true;
    let settle!: () => void;
    io.edit.mockImplementationOnce(
      () =>
        new Promise<void>((resolve, reject) => {
          settle = outcome === 'success' ? resolve : () => reject(new Error('Failed write'));
        })
    );
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(<BackgroundPresetsSettings />));
      const source = host.querySelector<HTMLButtonElement>(
        `[aria-label="${translate('settings.collection.dragHandle')}"]`
      )!;
      act(() => source.focus());
      let completion: unknown;
      act(() => {
        completion = io.props!.onMove!({
          itemId: 'user:one',
          beforeItemId: 'builtin:one',
          groupId: null,
          source: 'drag',
        });
      });
      expect(source.matches(':disabled')).toBe(false);
      expect(source.getAttribute('aria-disabled')).toBe('true');
      expect(document.activeElement).toBe(source);
      expect(io.props!.addAction!.disabled).toBe(true);
      expect(io.props!.items.every((item) => item.busy)).toBe(true);
      await act(async () => {
        settle();
        await completion;
      });
      expect(document.activeElement).toBe(source);
      expect(source.isConnected).toBe(true);
      expect(source.getAttribute('aria-disabled')).not.toBe('true');
      expect(Boolean(host.querySelector('[role=alert]'))).toBe(outcome === 'failure');
    } finally {
      await act(async () => root.unmount());
      host.remove();
      io.realCollection = false;
      vi.unstubAllGlobals();
    }
  }
);
it('marks bundled entries and offers custom editing without exposing built-in editing', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => root.render(<BackgroundPresetsSettings />));
    expect(host.textContent).not.toContain(translate('settings.editor.backgrounds.libraryNote'));
    expect(io.props!.items[0]).toMatchObject({
      isBuiltIn: true,
      capabilities: { edit: false, delete: false, toggle: true, reorder: true },
    });
    expect(io.props!.items[1]).toMatchObject({
      isBuiltIn: false,
      capabilities: { edit: true, delete: true },
    });
    await act(async () =>
      io.props!.onAction?.({ type: 'toggle', itemId: 'builtin:one', nextChecked: false })
    );
    expect(io.edit).toHaveBeenCalledWith({ type: 'toggle', id: 'builtin:one' });
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('renames, reorders, removes and adds custom presets, reporting failed writes', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  io.edit.mockResolvedValue(undefined);
  io.add.mockResolvedValue(undefined);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<BackgroundPresetsSettings />));
    await act(async () =>
      io.props!.onMove?.({
        groupId: null,
        source: 'keyboard',
        itemId: 'user:one',
        beforeItemId: 'builtin:one',
      })
    );
    expect(io.edit).toHaveBeenLastCalledWith({ type: 'reorder', ids: ['user:one', 'builtin:one'] });
    await act(async () =>
      io.props!.onMove?.({
        groupId: null,
        source: 'keyboard',
        itemId: 'builtin:one',
        beforeItemId: null,
      })
    );
    await act(async () => io.props!.onAction?.({ type: 'edit', itemId: 'user:one' }));
    const input = host.querySelector('input')!;
    expect(input.classList.contains('sniptale-input')).toBe(true);
    expect(input.placeholder).toBe(translate('settings.editor.backgrounds.name'));
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        input,
        'Renamed'
      );
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () =>
      Array.from(host.querySelectorAll('button'))
        .find((button) => button.textContent === translate('common.actions.save'))
        ?.click()
    );
    expect(io.edit).toHaveBeenLastCalledWith({ type: 'rename', id: 'user:one', name: 'Renamed' });
    await act(async () => io.props!.addAction?.onInvoke());
    const backgroundName = host.querySelector<HTMLInputElement>('input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        backgroundName,
        'My background'
      );
      backgroundName.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () =>
      Array.from(host.querySelectorAll('button'))
        .find((button) => button.textContent === 'pick-upload')
        ?.click()
    );
    expect(io.add).toHaveBeenCalledWith(
      expect.objectContaining({ file: expect.any(File) }),
      'My background'
    );
    io.edit.mockRejectedValueOnce(new Error('failed'));
    await act(async () => io.props!.onAction?.({ type: 'delete', itemId: 'user:one' }));
    const confirmDelete = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')
    ).find((button) => button.textContent?.trim() === translate('common.actions.delete'));
    await act(async () => confirmDelete?.click());
    expect(io.edit).toHaveBeenLastCalledWith({ type: 'remove', id: 'user:one' });
    expect(host.querySelector('[role=alert]')).not.toBeNull();
    const cancelDelete = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')
    ).find((button) => button.textContent?.trim() === translate('common.actions.cancel'));
    await act(async () => cancelDelete?.click());
    await act(async () => io.props!.addAction?.onInvoke());
    expect(host.textContent).toContain(translate('settings.editor.backgrounds.formats'));
    const addCancel = Array.from(host.querySelectorAll('button')).find(
      (button) => button.textContent === translate('common.actions.cancel')
    );
    expect(addCancel).toBeDefined();
    io.add.mockRejectedValueOnce(new Error('add failed'));
    await act(async () =>
      Array.from(host.querySelectorAll('button'))
        .find((button) => button.textContent === 'pick-upload')
        ?.click()
    );
    expect(host.querySelector('.sniptale-modal')).not.toBeNull();
    expect(host.querySelector('[role=alert]')).not.toBeNull();
    await act(async () => addCancel?.click());
    expect(host.querySelector('.sniptale-modal')).toBeNull();
    expect(host.querySelector('[role=alert]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
