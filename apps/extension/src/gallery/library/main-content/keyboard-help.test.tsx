// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi, beforeAll } from 'vitest';
import {
  loadGalleryCatalogFixture,
  prepareGalleryTranslations,
} from '../../test-support/translations.test-support';

vi.mock('../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadGalleryCatalogFixture>[0]) =>
    loadGalleryCatalogFixture(locale),
}));

beforeAll(() => prepareGalleryTranslations('ru'));
import { GalleryHeaderStorage } from './header';
let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root.render(
      <GalleryHeaderStorage
        trashMode
        isBusy={false}
        activeStorageBarClass=""
        storageInfo={null}
        importTriggerRef={{ current: null }}
        mediaImportTriggerRef={{ current: null }}
        onDeleteAll={vi.fn()}
        onExportBackup={vi.fn()}
        onImportBackupClick={vi.fn()}
        onImportMediaClick={vi.fn()}
      />
    )
  );
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
it('opens an accessible bounded help dialog, traps Tab and restores its trigger on Escape', () => {
  const trigger = container.querySelector<HTMLButtonElement>('button')!;
  act(() => {
    trigger.focus();
    trigger.click();
  });
  const command = container.querySelector<HTMLButtonElement>('[role="menuitem"]')!;
  act(() => command.click());
  const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
  expect(dialog).not.toBeNull();
  expect(container.contains(dialog)).toBe(false);
  expect(dialog.getAttribute('aria-modal')).toBe('true');
  const title = document.getElementById(dialog.getAttribute('aria-labelledby')!);
  expect(title?.textContent).toBe(command.textContent);
  expect(dialog.textContent).toContain('Space');
  expect(dialog.textContent).toContain('Видео:');
  expect(dialog.textContent).toContain('Ctrl+A');
  const selectAll = [...dialog.querySelectorAll('dd')].find(
    (cell) => cell.textContent === 'Ctrl+A'
  );
  expect([...selectAll!.querySelectorAll('kbd')].map((key) => key.textContent)).toEqual([
    'Ctrl',
    'A',
  ]);
  const close = dialog.querySelector<HTMLButtonElement>('button')!;
  expect(close.getAttribute('aria-label')).toBeTruthy();
  expect(document.activeElement).toBe(close);
  const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
  const copy = dialog.querySelector<HTMLButtonElement>('footer button')!;
  copy.focus();
  act(() => copy.dispatchEvent(tab));
  expect(tab.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(close);
  const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  act(() => close.dispatchEvent(escape));
  expect(escape.defaultPrevented).toBe(true);
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});
it('does not close on composing or repeated Escape and displays Mac labels', () => {
  vi.stubGlobal('navigator', { platform: 'MacIntel' });
  act(() => container.querySelector<HTMLButtonElement>('button')?.click());
  act(() => container.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click());
  const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
  const close = dialog.querySelector<HTMLButtonElement>('button')!;
  expect(dialog.textContent).toContain('⌘A');
  expect(dialog.textContent).toContain('⌘F');
  act(() =>
    close.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true })
    )
  );
  act(() =>
    close.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', repeat: true, bubbles: true })
    )
  );
  expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
  act(() => close.click());
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
});

it('offers the full shortcut text after clipboard refusal and allows retry', async () => {
  const writeText = vi
    .fn()
    .mockRejectedValueOnce(new Error('Denied'))
    .mockResolvedValueOnce(undefined);
  vi.stubGlobal('navigator', { platform: 'MacIntel', clipboard: { writeText } });
  act(() => container.querySelector<HTMLButtonElement>('button')!.click());
  act(() => container.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click());
  const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
  const copy = dialog.querySelector<HTMLButtonElement>('footer button')!;
  await act(async () => copy.click());
  const field = dialog.querySelector('textarea')!;
  expect(field.value).toContain('⌘F');
  expect(field.value).toContain('F2');
  expect(field.selectionStart).toBe(0);
  expect(field.selectionEnd).toBe(field.value.length);
  await act(async () => copy.click());
  expect(writeText).toHaveBeenLastCalledWith(field.value);
  expect(dialog.querySelector('textarea')).toBeNull();
  expect(dialog.querySelector('[role="status"]')?.textContent).toContain('Скопировано');
});

it('portals out of the header stacking context while preserving active light and dark themes', () => {
  for (const theme of ['dark', 'light'] as const) {
    container.setAttribute('data-theme', theme);
    act(() => container.querySelector<HTMLButtonElement>('button')!.click());
    act(() => container.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click());

    expect(container.querySelector('[role="dialog"]')).toBeNull();
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    const portalHost = dialog.parentElement as HTMLElement | null;
    expect(portalHost?.getAttribute('data-theme')).toBe(theme);
    expect(portalHost?.style.colorScheme).toBe(theme);

    act(() => dialog.querySelector<HTMLButtonElement>('button')!.click());
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  }
});
