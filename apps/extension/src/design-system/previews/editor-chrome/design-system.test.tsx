// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildEditorChromeSharedPreviews } from './design-system';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

function clickButton(title: string) {
  const button = container?.querySelector<HTMLButtonElement>(`button[title="${title}"]`);
  expect(button).not.toBeNull();
  act(() => {
    button?.click();
  });
  return button!;
}

describe('buildEditorChromeSharedPreviews', () => {
  it('builds the live editor toolbar preview with working tool selection and history', () => {
    const previews = buildEditorChromeSharedPreviews('en');

    expect(previews.map((item) => item.previewId)).toEqual([
      'shared.ui.editor-chrome.toolbar',
      'shared.ui.editor-chrome.layer-actions',
      'shared.ui.editor-chrome.autosave',
      'shared.ui.editor-chrome.back',
    ]);

    act(() => {
      root?.render(previews[0]!.preview);
    });

    const status = () =>
      container?.querySelector('[data-ui="design-system.editor-chrome.toolbar-status"]')
        ?.textContent;
    const undoBtn = () => container?.querySelector<HTMLButtonElement>('button[title="Undo"]');
    const redoBtn = () => container?.querySelector<HTMLButtonElement>('button[title="Redo"]');
    const resetBtn = () =>
      container?.querySelector<HTMLButtonElement>('button[title="Reset to original"]');

    expect(status()).toContain('Select');
    expect(status()).toContain('Step 1/1');
    expect(undoBtn()?.disabled).toBe(true);
    expect(redoBtn()?.disabled).toBe(true);
    expect(resetBtn()?.disabled).toBe(true);

    clickButton('Arrow');
    expect(container?.querySelector('button[title="Arrow"]')?.getAttribute('aria-pressed')).toBe(
      'true'
    );
    expect(status()).toContain('Arrow');
    expect(status()).toContain('Step 2/2');
    expect(undoBtn()?.disabled).toBe(false);
    expect(resetBtn()?.disabled).toBe(false);

    clickButton('Text');
    expect(status()).toContain('Text');
    expect(status()).toContain('Step 3/3');

    clickButton('Undo');
    expect(status()).toContain('Arrow');
    expect(status()).toContain('Step 2/3');
    expect(redoBtn()?.disabled).toBe(false);

    clickButton('Redo');
    expect(status()).toContain('Text');
    expect(status()).toContain('Step 3/3');

    clickButton('Reset to original');
    expect(status()).toContain('Select');
    expect(status()).toContain('Step 1/1');
    expect(undoBtn()?.disabled).toBe(true);
  });

  it('builds the live layer actions preview with visibility, lock protection, delete, and restore', () => {
    const previews = buildEditorChromeSharedPreviews('ru');

    act(() => {
      root?.render(previews[1]!.preview);
    });

    const calloutRow = () =>
      container?.querySelector('[data-ui="design-system.editor-chrome.layer-row.callout"]');
    const frameRow = () =>
      container?.querySelector('[data-ui="design-system.editor-chrome.layer-row.frame"]');

    expect(calloutRow()?.textContent).toContain('Видим');
    expect(frameRow()?.textContent).toContain('Заблокирован');
    expect(
      frameRow()?.querySelector<HTMLButtonElement>('button[title="Удалить слой: Фон и рамка"]')
        ?.disabled
    ).toBe(true);

    clickButton('Скрыть слой: Выноска #1');
    expect(calloutRow()?.textContent).toContain('Скрыт');

    clickButton('Показать слой: Выноска #1');
    expect(calloutRow()?.textContent).toContain('Видим');

    clickButton('Заблокировать слой: Выноска #1');
    expect(calloutRow()?.textContent).toContain('Заблокирован');
    expect(
      calloutRow()?.querySelector<HTMLButtonElement>('button[title="Скрыть слой: Выноска #1"]')
        ?.disabled
    ).toBe(true);
    expect(
      calloutRow()?.querySelector<HTMLButtonElement>('button[title="Удалить слой: Выноска #1"]')
        ?.disabled
    ).toBe(true);

    clickButton('Разблокировать слой: Выноска #1');
    expect(calloutRow()?.textContent).toContain('Видим');

    clickButton('Удалить слой: Выноска #1');
    expect(calloutRow()).toBeNull();

    clickButton('Восстановить слои');
    expect(calloutRow()).not.toBeNull();
  });
});

it('returns from a nested panel using the shared back button', () => {
  const preview = buildEditorChromeSharedPreviews('en').find((item) =>
    item.previewId.endsWith('.back')
  );
  act(() => {
    root?.render(preview?.preview);
  });
  expect(clickButton('Back to layers').dataset['commandSurface']).toBeUndefined();
  expect(container?.querySelector('[data-command-icon="back"]')).toBeNull();
  act(() => container?.querySelector('button')?.click());
  expect(container?.querySelector('[data-command-icon="back"]')).not.toBeNull();
});
