// @vitest-environment jsdom
import {
  loadScenarioCatalogFixture,
  prepareScenarioBilingualTranslations,
} from './test-support/translations.test-support';
vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadScenarioCatalogFixture>[0]) =>
    loadScenarioCatalogFixture(locale),
}));
beforeAll(prepareScenarioBilingualTranslations);

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createTranslator } from '../../platform/i18n';
import { GuideShortcutDialog } from './shortcut-dialog';

let container: HTMLDivElement;
let root: Root;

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

it('opens an accessible bounded dialog in both locales, traps Tab and closes on Escape', () => {
  const onClose = vi.fn();
  act(() => root.render(<GuideShortcutDialog t={createTranslator('en')} onClose={onClose} />));
  const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
  expect(dialog).not.toBeNull();
  expect(container.contains(dialog)).toBe(false);
  expect(dialog.getAttribute('aria-modal')).toBe('true');
  const title = document.getElementById(dialog.getAttribute('aria-labelledby')!);
  expect(title?.textContent).toBe('Keyboard commands');
  expect(dialog.textContent).toContain('Ctrl+Z');
  expect(dialog.textContent).toContain('Ctrl+Shift+Z');
  expect(dialog.textContent).toContain('Ctrl+P');
  expect(dialog.textContent).toContain('F2');

  const close = dialog.querySelector<HTMLButtonElement>('button')!;
  expect(close.getAttribute('aria-label')).toBe('Close');
  expect(document.activeElement).toBe(close);

  const copy = dialog.querySelector<HTMLButtonElement>('footer button')!;
  copy.focus();
  const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
  act(() => copy.dispatchEvent(tab));
  expect(tab.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(close);

  const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  act(() => close.dispatchEvent(escape));
  expect(escape.defaultPrevented).toBe(true);
  expect(onClose).toHaveBeenCalledOnce();

  act(() => root.render(<GuideShortcutDialog t={createTranslator('ru')} onClose={onClose} />));
  const ruDialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
  expect(ruDialog.textContent).toContain('Клавиатурные команды');
  expect(ruDialog.textContent).toContain('Редактирование и история');
  expect(ruDialog.textContent).toContain('Копировать');
});

it('ignores composing and repeated Escape and formats Mac shortcuts', () => {
  vi.stubGlobal('navigator', { platform: 'MacIntel' });
  const onClose = vi.fn();
  act(() => root.render(<GuideShortcutDialog t={createTranslator('en')} onClose={onClose} />));
  const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
  const close = dialog.querySelector<HTMLButtonElement>('button')!;
  expect(dialog.textContent).toContain('⌘Z');
  expect(dialog.textContent).toContain('⌘⇧Z');
  const redo = [...dialog.querySelectorAll('dd')].find((cell) => cell.textContent === '⌘⇧Z');
  expect([...redo!.querySelectorAll('kbd')].map((key) => key.textContent)).toEqual(['⌘', '⇧', 'Z']);
  expect(dialog.textContent).toContain('⌘P');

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
  expect(onClose).not.toHaveBeenCalled();
});

it('copies full shortcut text and retries in place after clipboard refusal', async () => {
  const writeText = vi
    .fn()
    .mockRejectedValueOnce(new Error('Denied'))
    .mockResolvedValueOnce(undefined);
  vi.stubGlobal('navigator', { platform: 'MacIntel', clipboard: { writeText } });
  act(() => root.render(<GuideShortcutDialog t={createTranslator('ru')} onClose={vi.fn()} />));
  const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
  const copy = dialog.querySelector<HTMLButtonElement>('footer button')!;

  await act(async () => copy.click());
  expect(dialog.querySelector('textarea')).toBeNull();
  const text = writeText.mock.calls[0]![0];
  expect(text).toContain('Клавиатурные команды');
  expect(text).toContain('⌘Z');
  expect(text).toContain('⌘P');
  expect(dialog.querySelector('[role="status"]')?.textContent).toContain('Не удалось скопировать');
  await act(async () => copy.click());
  expect(writeText).toHaveBeenLastCalledWith(text);
  expect(dialog.querySelector('textarea')).toBeNull();
  expect(dialog.querySelector('[role="status"]')?.textContent).toContain('Скопировано');
});

it('portals out while preserving active light and dark themes', () => {
  for (const theme of ['dark', 'light'] as const) {
    container.setAttribute('data-theme', theme);
    act(() => root.render(<GuideShortcutDialog t={createTranslator('en')} onClose={vi.fn()} />));
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
    const portalHost = dialog.parentElement as HTMLElement | null;
    expect(portalHost?.getAttribute('data-theme')).toBe(theme);
    expect(portalHost?.style.colorScheme).toBe(theme);
    act(() => root.render(null));
  }
});
