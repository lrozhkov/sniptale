// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi, beforeAll } from 'vitest';
import {
  loadContentCatalogFixture,
  prepareContentTranslations,
} from '../../../test-support/translations.test-support';

vi.mock('../../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadContentCatalogFixture>[0]) =>
    loadContentCatalogFixture(locale),
}));

beforeAll(() => prepareContentTranslations('ru'));
import { DesignReviewElementBar } from './element-bar';

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const selection = {
  element: document.createElement('h1'),
  domPath: 'h1',
  kind: 'text' as const,
  patch: { declarations: [] },
  selectorLabel: 'h1',
  tagName: 'h1',
  textPreview: 'Heading',
};
const base = {
  navigation: { parent: null, child: null },
  deleteRequested: false,
  hasFeedback: true,
  onCopyPath: vi.fn(),
  onNavigateElement: vi.fn(),
  onDeleteRequest: vi.fn(),
  onOpenInspect: vi.fn(),
  onEditText: vi.fn(),
  onResetText: vi.fn(),
  text: { editable: true, modified: false, preview: 'Heading', resettable: false },
  selection,
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
function copyButton() {
  return container.querySelector<HTMLButtonElement>(
    'button[aria-label="Копировать данные элемента"]'
  )!;
}

it('uses the neighboring utility shell for delete without losing its danger cue or action', () => {
  act(() => root.render(<DesignReviewElementBar {...base} onCopyElement={async () => true} />));
  const remove = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Удалить замечание"]'
  )!;
  expect(remove.className).toContain('sniptale-btn-utility');
  expect(remove.className).not.toContain('sniptale-btn-danger');
  expect(remove.classList.contains('ml-1')).toBe(false);
  expect(remove.className).toContain('text-[var(--sniptale-color-text-secondary)]');
  expect(remove.className).toContain('hover:text-[var(--sniptale-color-danger)]');
  act(() => remove.click());
  expect(base.onDeleteRequest).toHaveBeenCalledOnce();
});

it('offers targeted text editing and a compact reset only for modified text', () => {
  const copy = vi.fn(async () => true);
  act(() => root.render(<DesignReviewElementBar {...base} onCopyElement={copy} />));
  const edit = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Изменить текст элемента"]'
  )!;
  expect(edit.disabled).toBe(false);
  act(() => edit.click());
  expect(base.onEditText).toHaveBeenCalledOnce();
  expect(container.querySelector('[data-ui="content.design-review.reset-text"]')).toBeNull();
  act(() =>
    root.render(
      <DesignReviewElementBar
        {...base}
        onCopyElement={copy}
        text={{ editable: false, modified: true, preview: 'Changed heading', resettable: true }}
      />
    )
  );
  expect(container.querySelector('[data-ui="content.design-review.element-text"]')).toBeNull();
  expect(edit.disabled).toBe(true);
  const reset = container.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.reset-text"]'
  )!;
  expect(reset.previousElementSibling).toBe(
    container.querySelector('[data-ui="content.design-review.element-selector"]')?.closest('button')
  );
  act(() => reset.click());
  expect(base.onResetText).toHaveBeenCalledOnce();
  act(() =>
    root.render(
      <DesignReviewElementBar
        {...base}
        onCopyElement={copy}
        text={{ editable: false, modified: true, preview: 'Changed heading', resettable: false }}
      />
    )
  );
  expect(reset.disabled).toBe(true);
});

it('confirms only successful copying on the icon and clears transient feedback', async () => {
  const copy = vi.fn(async () => true);
  act(() => root.render(<DesignReviewElementBar {...base} onCopyElement={copy} />));
  await act(async () => copyButton().click());
  expect(copyButton().querySelector('.lucide-check')).not.toBeNull();
  expect(container.querySelector('[role="status"]')?.textContent).toBeTruthy();
  act(() => vi.advanceTimersByTime(2000));
  expect(copyButton().querySelector('.lucide-check')).toBeNull();
  copy.mockResolvedValue(false);
  await act(async () => copyButton().click());
  expect(copyButton().querySelector('.lucide-check')).toBeNull();
});

it('blocks duplicate copying and ignores completion after selection replacement', async () => {
  let complete = (_value: boolean) => {};
  const copy = vi.fn(
    () =>
      new Promise<boolean>((resolve) => {
        complete = resolve;
      })
  );
  act(() => root.render(<DesignReviewElementBar {...base} onCopyElement={copy} />));
  act(() => {
    copyButton().click();
    copyButton().click();
  });
  expect(copy).toHaveBeenCalledTimes(1);
  expect(copyButton().disabled).toBe(true);
  act(() =>
    root.render(
      <DesignReviewElementBar
        {...base}
        selection={{ ...selection, element: document.createElement('p') }}
        onCopyElement={copy}
      />
    )
  );
  await act(async () => complete(true));
  expect(copyButton().querySelector('.lucide-check')).toBeNull();
  expect(copyButton().disabled).toBe(false);
});

it('hands off to the Inspect tool from the compact Styles button with neutral focus', () => {
  const copy = async () => true;
  const onOpenInspect = vi.fn();
  act(() =>
    root.render(
      <DesignReviewElementBar {...base} onOpenInspect={onOpenInspect} onCopyElement={copy} />
    )
  );
  const stylesButton = container.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.open-inspect"]'
  );
  expect(stylesButton?.textContent).toBe('Стили');
  expect(stylesButton?.getAttribute('aria-label')).toBe('Открыть стили элемента в инспекторе');
  expect(stylesButton?.className).toContain('!w-auto');
  expect(stylesButton?.className).toContain('!min-w-fit');
  expect(stylesButton?.className).toContain('!h-7');
  expect(container.querySelector('[data-ui="content.design-review.feedback-actions"] button')).toBe(
    container.querySelector('button[aria-label="Удалить замечание"]')
  );
  expect(stylesButton?.className).toContain(
    'focus-visible:ring-[var(--sniptale-color-border-strong)]'
  );
  expect(stylesButton?.className).not.toContain(
    'focus-visible:ring-[var(--sniptale-color-accent)]'
  );
  act(() => stylesButton?.click());
  expect(onOpenInspect).toHaveBeenCalledOnce();
});

it('shows the full DOM path only when the visible selector is clipped', () => {
  let measure: ResizeObserverCallback | undefined;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        measure = callback;
      }
      observe() {}
      disconnect() {}
    }
  );
  act(() =>
    root.render(
      <DesignReviewElementBar
        {...base}
        selection={{ ...selection, domPath: 'main > section > h1', selectorLabel: 'section > h1' }}
        onCopyElement={async () => true}
      />
    )
  );
  const selector = container.querySelector<HTMLSpanElement>(
    '[data-ui="content.design-review.element-selector"]'
  )!;
  expect(selector.closest('button')?.hasAttribute('title')).toBe(false);
  expect(selector.hasAttribute('title')).toBe(false);
  Object.defineProperty(selector, 'clientWidth', { configurable: true, value: 50 });
  Object.defineProperty(selector, 'scrollWidth', { configurable: true, value: 120 });
  act(() => measure?.([], {} as ResizeObserver));
  expect(selector.title).toBe('main > section > h1');
  Object.defineProperty(selector, 'scrollWidth', { configurable: true, value: 40 });
  act(() => measure?.([], {} as ResizeObserver));
  expect(selector.hasAttribute('title')).toBe(false);
});
