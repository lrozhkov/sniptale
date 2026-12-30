// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareTranslations, type AppLocale } from '../../../../platform/i18n';
import { catalogFixtureMessages } from '../../../../platform/i18n/catalog-fixture.test-support';
import { buildProductToastPreviews } from './design-system';

vi.mock('../../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: async (locale: AppLocale) => catalogFixtureMessages(locale),
}));

beforeAll(async () => {
  await prepareTranslations('design-system', 'ru');
});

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
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('buildProductToastPreviews', () => {
  it('builds the canonical toast preview set', () => {
    const previews = buildProductToastPreviews('en');

    act(() => {
      root?.render(previews[0]!.preview);
    });

    expect(previews).toHaveLength(6);
    expect(previews[0]).toEqual(
      expect.objectContaining({
        componentId: 'product.ui.toast',
        variantId: 'info',
        previewId: 'product.ui.toast.info',
      })
    );
    expect(previews.map((preview) => preview.variantId)).toEqual([
      'info',
      'success',
      'warning',
      'error',
      'countdown',
      'video-review',
    ]);
    expect(container?.textContent).toContain('Informational message');
  });
});

function openVideoExample(locale: AppLocale) {
  const example = buildProductToastPreviews(locale).find(
    (item) => item.variantId === 'video-review'
  );
  act(() => root?.render(example?.preview));
}

function click(label: string) {
  const button = Array.from(container!.querySelectorAll('button')).find(
    (item) => (item.getAttribute('aria-label') || item.title || item.textContent) === label
  );
  expect(button, label).toBeDefined();
  act(() => button!.click());
}

describe('video editor feedback example', () => {
  it.each(['ru', 'en'] as const)('replaces a toast in the preview frame (%s)', (locale) => {
    vi.useFakeTimers();
    openVideoExample(locale);
    const frame = container!.querySelector('[data-ui="design-system.preview-frame"]')!;
    click(locale === 'ru' ? 'Успех' : 'Success');
    expect(frame.querySelector('.sniptale-toast-success')?.textContent).toBe(
      locale === 'ru' ? 'Настройки скопированы' : 'Settings copied'
    );
    click(locale === 'ru' ? 'Подсказка' : 'Info');
    expect(frame.querySelector('.sniptale-toast-info')).not.toBeNull();
    click(locale === 'ru' ? 'Ограничение' : 'Warning');
    expect(frame.querySelectorAll('.sniptale-toast')).toHaveLength(1);
    act(() => {
      vi.advanceTimersByTime(3300);
    });
    expect(frame.querySelector('.sniptale-toast-warning')).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(frame.querySelector('.sniptale-toast')).toBeNull();
  });

  it.each(['ru', 'en'] as const)('keeps both recovery actions available (%s)', (locale) => {
    openVideoExample(locale);
    const isRu = locale === 'ru';
    const issues = () => container!.querySelectorAll('[data-ui="gallery.videoReview.issue"]');
    const active = () => container!.querySelectorAll('button[aria-pressed="true"]');
    click(isRu ? 'Сбой камеры' : 'Camera failure');
    click(isRu ? 'Сбой воспроизведения' : 'Playback failure');
    expect(issues()).toHaveLength(1);
    const first = issues()[0]!.textContent;
    click(isRu ? 'Следующая проблема' : 'Next issue');
    expect(issues()[0]!.textContent).not.toBe(first);
    click(isRu ? 'Закрыть сообщение' : 'Dismiss message');
    expect(issues()).toHaveLength(1);
    click(isRu ? 'Закрыть сообщение' : 'Dismiss message');
    expect(issues()).toHaveLength(0);
    expect(active()).toHaveLength(2);
    click(isRu ? 'Показать проблемы' : 'Show issues');
    click(isRu ? 'Повторить' : 'Retry');
    expect(active()).toHaveLength(1);
    click(isRu ? 'Повторить' : 'Retry');
    expect(active()).toHaveLength(0);
    expect(issues()).toHaveLength(0);
  });
});
