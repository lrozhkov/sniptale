// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReviewSessionEntry } from '../../../application/design-review-session/runtime';
import type {
  BrowserDesignReviewAction,
  BrowserDomAnnotationRecord,
} from '../../../parser/page-preparation/annotations';

vi.mock('../../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

import { FEEDBACK_PREVIEW_DELAY_MS, FEEDBACK_ROW_HEIGHT, FeedbackList } from './list';
import { createBridgedMouseEvent } from '../../../platform/trusted-events/synthetic-mouse';

function confirmDelete() {
  const confirm = container.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.inline-delete-confirm"]'
  );
  if (!confirm) throw new Error('Missing inline delete confirmation');
  act(() => confirm.dispatchEvent(createBridgedMouseEvent('click', new MouseEvent('mouseup'))));
}

const ACTIONS: readonly BrowserDesignReviewAction[] = [
  'refine',
  'fix',
  'simplify',
  'verify',
  'explain',
];

let container: HTMLDivElement;
let root: Root;

function createRecord(
  index: number,
  options: {
    action?: BrowserDesignReviewAction;
    comment?: string;
    pageUrl?: string;
    cssCount?: number;
  } = {}
): BrowserDomAnnotationRecord {
  const num = index + 1;
  const action = options.action ?? ACTIONS[index % ACTIONS.length]!;
  return {
    annotationId: num,
    creationOrder: num,
    markerNumber: num,
    comment: options.comment ?? `Feedback item #${num} details`,
    designReview: { action },
    evidence: {
      fileLabel: 'Fixture',
      frame: { kind: 'top-document' },
      locator: `[data-review-target="item-${num}"]`,
      nodePosition: { x: 10, y: num * 40 },
      pageUrl: options.pageUrl ?? location.href,
      targetPath: `html > body > div.item-${num}`,
      targetSelector: `div.item-${num}`,
      targetText: `Target ${num}`,
      viewport: { width: 1280, height: 720 },
    },
    propertyChanges: Array.from({ length: options.cssCount ?? 0 }, (_unused, changeIndex) => ({
      order: changeIndex + 1,
      property: changeIndex === 0 ? 'color' : 'padding-top',
      before: { value: '0px', priority: '' },
      after: { value: '8px', priority: '' },
    })),
  };
}

function createEntries(count: number): ReviewSessionEntry[] {
  return Array.from({ length: count }, (_unused, index) => {
    const isOtherPage = index === count - 2;
    const isUnavailable = index === count - 1;
    const record = createRecord(index, {
      cssCount: index % 5 === 0 ? 2 : 0,
      ...(isOtherPage ? { pageUrl: new URL('/other-page', location.href).href } : {}),
    });
    return {
      id: `entry-${index + 1}`,
      record,
      unavailable: isOtherPage || isUnavailable,
    };
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('virtualizes 50 records into <= 25 DOM rows with compact metadata and updates on scroll', () => {
  const entries = createEntries(50);
  act(() => {
    root.render(
      <FeedbackList
        filter="all"
        query=""
        records={entries.map((entry) => entry.record)}
        entries={entries}
        onOpenRecord={vi.fn(() => true)}
      />
    );
  });

  const list = container.querySelector<HTMLElement>(
    '[data-ui="content.design-review.feedback-list"]'
  )!;
  const initialRows = container.querySelectorAll('[data-ui="content.design-review.feedback-item"]');
  expect(initialRows.length).toBeGreaterThan(0);
  expect(initialRows.length).toBeLessThanOrEqual(25);
  expect(initialRows[0]?.querySelector('strong')).toBeNull();
  expect(initialRows[0]?.textContent).toContain('#1 · content.designReview.actionRefine');
  expect(
    initialRows[0]?.querySelector('[data-ui="content.design-review.feedback-meta-css"]')
      ?.textContent
  ).toBe('CSS 2');

  // Scroll near the end of the 50-item list to verify windowing advances and shows status chips.
  Object.defineProperty(list, 'clientHeight', { configurable: true, value: 448 });
  list.scrollTop = 42 * FEEDBACK_ROW_HEIGHT;
  act(() => {
    list.dispatchEvent(new Event('scroll'));
  });

  const scrolledRows = container.querySelectorAll(
    '[data-ui="content.design-review.feedback-item"]'
  );
  expect(scrolledRows.length).toBeGreaterThan(0);
  expect(scrolledRows.length).toBeLessThanOrEqual(25);
  expect(list.textContent).toContain('#50 · content.designReview.actionExplain');
  expect(
    list.querySelector('[data-ui="content.design-review.feedback-meta-other-page"]')?.textContent
  ).toBe('content.designReview.feedbackBadgeOtherPage');
  expect(
    list.querySelector('[data-ui="content.design-review.feedback-meta-unavailable"]')?.textContent
  ).toBe('content.designReview.feedbackBadgeUnavailable');
});

it('filters by action, status, and marker/text query and offers a reset action on empty matches', () => {
  const entries = createEntries(10);
  const onResetFilters = vi.fn();

  act(() => {
    root.render(
      <FeedbackList
        filter="all"
        statusFilter="unavailable"
        query=""
        records={entries.map((entry) => entry.record)}
        entries={entries}
        onOpenRecord={vi.fn(() => true)}
      />
    );
  });
  expect(
    container.querySelectorAll('[data-ui="content.design-review.feedback-item"]')
  ).toHaveLength(2);

  act(() => {
    root.render(
      <FeedbackList
        filter="all"
        statusFilter="current-page"
        query="#4"
        records={entries.map((entry) => entry.record)}
        entries={entries}
        onOpenRecord={vi.fn(() => true)}
      />
    );
  });
  const matched = container.querySelectorAll('[data-ui="content.design-review.feedback-item"]');
  expect(matched).toHaveLength(1);
  expect(matched[0]?.getAttribute('data-annotation-id')).toBe('4');

  act(() => {
    root.render(
      <FeedbackList
        filter="fix"
        statusFilter="unavailable"
        query="no-such-comment"
        records={entries.map((entry) => entry.record)}
        entries={entries}
        onOpenRecord={vi.fn(() => true)}
        onResetFilters={onResetFilters}
      />
    );
  });
  expect(container.textContent).toContain('content.designReview.panelNoResults');
  act(() => {
    container
      .querySelector<HTMLButtonElement>('[data-ui="content.design-review.feedback-reset-filters"]')
      ?.click();
  });
  expect(onResetFilters).toHaveBeenCalledOnce();
});

it('delays hover preview and cancels it on mouseleave or scroll', () => {
  vi.useFakeTimers();
  const entries = createEntries(30);
  act(() => {
    root.render(
      <FeedbackList
        filter="all"
        query=""
        records={entries.map((entry) => entry.record)}
        entries={entries}
        onOpenRecord={vi.fn(() => true)}
      />
    );
  });

  const list = container.querySelector<HTMLElement>(
    '[data-ui="content.design-review.feedback-list"]'
  )!;
  const row = container.querySelector<HTMLElement>(
    '[data-ui="content.design-review.feedback-item"]'
  )!;

  act(() => row.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })));
  expect(document.querySelector('[data-ui="content.design-review.feedback-preview"]')).toBeNull();

  // Leaving before delay expires cancels the preview.
  act(() => vi.advanceTimersByTime(FEEDBACK_PREVIEW_DELAY_MS - 20));
  act(() => row.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })));
  act(() => vi.advanceTimersByTime(100));
  expect(document.querySelector('[data-ui="content.design-review.feedback-preview"]')).toBeNull();

  // Hovering for the full delay mounts a single preview; scrolling dismisses it.
  act(() => row.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })));
  act(() => vi.advanceTimersByTime(FEEDBACK_PREVIEW_DELAY_MS));
  expect(
    document.querySelectorAll('[data-ui="content.design-review.feedback-preview"]')
  ).toHaveLength(1);

  list.scrollTop = FEEDBACK_ROW_HEIGHT * 2;
  act(() => list.dispatchEvent(new Event('scroll')));
  expect(document.querySelector('[data-ui="content.design-review.feedback-preview"]')).toBeNull();
});

it('preserves scroll position and moves focus cleanly across delete, Undo restore, and Arrow navigation', () => {
  const initialEntries = createEntries(30);
  let currentEntries = [...initialEntries];
  const onDeleteEntry = vi.fn((id: string) => {
    currentEntries = currentEntries.filter((entry) => entry.id !== id);
  });
  const renderList = () =>
    root.render(
      <FeedbackList
        filter="all"
        query=""
        records={currentEntries.map((entry) => entry.record)}
        entries={currentEntries}
        onOpenRecord={vi.fn(() => true)}
        onDeleteEntry={onDeleteEntry}
      />
    );

  act(renderList);
  const list = container.querySelector<HTMLElement>(
    '[data-ui="content.design-review.feedback-list"]'
  )!;
  Object.defineProperty(list, 'clientHeight', { configurable: true, value: 448 });
  list.scrollTop = 10 * FEEDBACK_ROW_HEIGHT;
  act(() => list.dispatchEvent(new Event('scroll')));

  // Keyboard ArrowDown moves focus to the next row button.
  const firstVisibleButton = list.querySelector<HTMLButtonElement>(
    '[data-index="10"] [data-feedback-row-open="true"]'
  )!;
  act(() => firstVisibleButton.focus());
  act(() => {
    firstVisibleButton.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })
    );
  });
  expect(document.activeElement).toBe(
    list.querySelector('[data-index="11"] [data-feedback-row-open="true"]')
  );

  // Deleting index 11 keeps scrollTop stable and focuses the replacement row at index 11.
  const deleteBtn = list.querySelector<HTMLButtonElement>(
    '[data-index="11"] [aria-label="content.designReview.panelDelete"]'
  )!;
  act(() => deleteBtn.click());
  confirmDelete();
  expect(onDeleteEntry).toHaveBeenCalledWith('entry-12');
  act(renderList);
  expect(list.scrollTop).toBe(10 * FEEDBACK_ROW_HEIGHT);
  expect(document.activeElement).toBe(
    list.querySelector('[data-index="11"] [data-feedback-row-open="true"]')
  );

  // Restoring via Undo keeps scrollTop stable without jumping back to top.
  currentEntries = [...initialEntries];
  act(renderList);
  expect(list.scrollTop).toBe(10 * FEEDBACK_ROW_HEIGHT);
});

it('preserves delete focus across pending rerenders, restores on failure, and falls back when empty', async () => {
  const initialEntries = createEntries(3);
  let currentEntries = [...initialEntries];
  let pending = false;
  const deleteControl: { settle: ((ok: boolean) => void) | null } = { settle: null };
  const onDeleteEntry = vi.fn(
    () =>
      new Promise<boolean>((resolve) => {
        deleteControl.settle = resolve;
      })
  );

  const renderInPanel = (withFooterButton: boolean) =>
    root.render(
      <aside data-ui="content.design-review.feedback-panel">
        <FeedbackList
          filter="all"
          query=""
          records={currentEntries.map((entry) => entry.record)}
          entries={currentEntries}
          pending={pending}
          onOpenRecord={vi.fn(() => true)}
          onDeleteEntry={onDeleteEntry}
        />
        <footer data-ui="content.design-review.feedback-footer">
          {withFooterButton ? (
            <button type="button" data-ui="content.design-review.feedback-undo">
              Undo
            </button>
          ) : null}
        </footer>
      </aside>
    );

  act(() => renderInPanel(true));

  // 1. Async delete succeeds after an intermediate pending rerender where rows are disabled.
  const firstDelete = container.querySelector<HTMLButtonElement>(
    '[data-index="0"] [aria-label="content.designReview.panelDelete"]'
  )!;
  act(() => firstDelete.click());
  confirmDelete();
  currentEntries = initialEntries.slice(1);
  pending = true;
  act(() => renderInPanel(true));
  expect(
    container.querySelector<HTMLButtonElement>('[data-index="0"] [data-feedback-row-open="true"]')
      ?.disabled
  ).toBe(true);

  pending = false;
  await act(async () => {
    deleteControl.settle?.(true);
    renderInPanel(true);
  });
  expect(document.activeElement).toBe(
    container.querySelector('[data-index="0"] [data-feedback-row-open="true"]')
  );
  expect(container.querySelector('[data-index="0"]')?.getAttribute('data-annotation-id')).toBe('2');

  // 2. Async delete fails/rolls back: old row stays in list and regains focus once settled.
  const failedDelete = container.querySelector<HTMLButtonElement>(
    '[data-index="0"] [aria-label="content.designReview.panelDelete"]'
  )!;
  act(() => failedDelete.click());
  confirmDelete();
  pending = true;
  act(() => renderInPanel(true));
  pending = false;
  await act(async () => {
    deleteControl.settle?.(false);
    renderInPanel(true);
  });
  expect(document.activeElement).toBe(
    container.querySelector('[data-index="0"] [data-feedback-row-open="true"]')
  );
  expect(container.querySelector('[data-index="0"]')?.getAttribute('data-annotation-id')).toBe('2');

  // 3. Deleting the last remaining row focuses an enabled footer control when present.
  currentEntries = [initialEntries[2]!];
  act(() => renderInPanel(true));
  const lastDelete = container.querySelector<HTMLButtonElement>(
    '[data-index="0"] [aria-label="content.designReview.panelDelete"]'
  )!;
  act(() => lastDelete.click());
  confirmDelete();
  currentEntries = [];
  pending = true;
  act(() => renderInPanel(true));
  pending = false;
  await act(async () => {
    deleteControl.settle?.(true);
    renderInPanel(true);
  });
  expect(document.activeElement).toBe(
    container.querySelector('[data-ui="content.design-review.feedback-undo"]')
  );

  // 4. When no enabled footer button exists, empty delete falls back to the list container.
  currentEntries = [initialEntries[2]!];
  act(() => renderInPanel(false));
  const emptyListDelete = container.querySelector<HTMLButtonElement>(
    '[data-index="0"] [aria-label="content.designReview.panelDelete"]'
  )!;
  act(() => emptyListDelete.click());
  confirmDelete();
  currentEntries = [];
  pending = false;
  await act(async () => {
    deleteControl.settle?.(true);
    renderInPanel(false);
  });
  expect(document.activeElement).toBe(
    container.querySelector('[data-ui="content.design-review.feedback-list"]')
  );
});

it('only marks a row active after open succeeds and honors controlled activeKey sync', async () => {
  const entries = createEntries(2);
  const openControl: { resolve: ((opened: boolean) => void) | null } = { resolve: null };
  const onOpenEntry = vi.fn(
    () =>
      new Promise<boolean>((resolve) => {
        openControl.resolve = resolve;
      })
  );

  const renderList = (activeKey?: string | null) =>
    root.render(
      <FeedbackList
        filter="all"
        query=""
        records={entries.map((entry) => entry.record)}
        entries={entries}
        {...(activeKey !== undefined ? { activeKey } : {})}
        onOpenRecord={vi.fn(() => false)}
        onOpenEntry={onOpenEntry}
      />
    );

  act(() => renderList());
  const firstOpen = container.querySelector<HTMLButtonElement>(
    '[data-index="0"] [data-feedback-row-open="true"]'
  )!;
  act(() => firstOpen.click());
  // Pending open must not optimistically claim aria-current.
  expect(firstOpen.getAttribute('aria-current')).toBeNull();

  await act(async () => {
    openControl.resolve?.(false);
  });
  expect(firstOpen.getAttribute('aria-current')).toBeNull();

  act(() => firstOpen.click());
  await act(async () => {
    openControl.resolve?.(true);
  });
  expect(firstOpen.getAttribute('aria-current')).toBe('true');

  // Controlled activeKey overrides internal state and clears when popover closes.
  act(() => renderList('entry-2'));
  expect(firstOpen.getAttribute('aria-current')).toBeNull();
  expect(
    container
      .querySelector('[data-index="1"] [data-feedback-row-open="true"]')
      ?.getAttribute('aria-current')
  ).toBe('true');
  act(() => renderList(null));
  expect(container.querySelector('[aria-current="true"]')).toBeNull();
});

it('keeps focus inside the list when mouse scroll unmounts a focused row and resets scroll on filter changes', () => {
  const entries = createEntries(50);
  const renderList = (filter: 'all' | 'fix' = 'all', query = '') =>
    root.render(
      <FeedbackList
        filter={filter}
        query={query}
        records={entries.map((entry) => entry.record)}
        entries={entries}
        onOpenRecord={vi.fn(() => true)}
      />
    );

  act(() => renderList());
  const list = container.querySelector<HTMLElement>(
    '[data-ui="content.design-review.feedback-list"]'
  )!;
  Object.defineProperty(list, 'clientHeight', { configurable: true, value: 448 });

  const firstButton = list.querySelector<HTMLButtonElement>(
    '[data-index="0"] [data-feedback-row-open="true"]'
  )!;
  act(() => firstButton.focus());
  expect(document.activeElement).toBe(firstButton);

  // Mouse scroll unmounts row 0: focus moves safely to the list container instead of document.body.
  list.scrollTop = 40 * FEEDBACK_ROW_HEIGHT;
  act(() => list.dispatchEvent(new Event('scroll')));
  expect(list.querySelector('[data-index="0"]')).toBeNull();
  expect(document.activeElement).toBe(list);
  expect(document.activeElement).not.toBe(document.body);

  // ArrowDown from the focused list container resumes keyboard navigation at the first visible row.
  act(() => {
    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  });
  expect(document.activeElement).toBe(
    list.querySelector('[data-index="40"] [data-feedback-row-open="true"]')
  );

  // Changing filter resets scroll to the first match.
  act(() => renderList('fix', ''));
  expect(list.scrollTop).toBe(0);
  expect(list.querySelector('[data-index="0"]')).not.toBeNull();
});

it('omits CSS change counts from plain DOM for foreign-origin records', () => {
  const foreignRecord = createRecord(0, {
    cssCount: 3,
    pageUrl: 'https://foreign.example.test/private-page',
  });
  const foreignEntry: ReviewSessionEntry = {
    id: 'foreign-1',
    record: foreignRecord,
    unavailable: true,
  };
  act(() => {
    root.render(
      <FeedbackList
        filter="all"
        query=""
        records={[foreignRecord]}
        entries={[foreignEntry]}
        onOpenRecord={vi.fn(() => true)}
      />
    );
  });

  const row = container.querySelector<HTMLElement>(
    '[data-ui="content.design-review.feedback-item"]'
  )!;
  expect(row.querySelector('[data-ui="content.design-review.feedback-meta-css"]')).toBeNull();
  expect(row.textContent).not.toContain('CSS');
  expect((row.cloneNode(true) as HTMLElement).textContent).not.toContain('CSS');
});

it('does not steal focus after delayed delete when focus moves to search or leaves the list', async () => {
  const initialEntries = createEntries(4);
  let currentEntries = [...initialEntries];
  let pending = false;
  const deleteControl: { settle: ((ok: boolean) => void) | null } = { settle: null };
  const onDeleteEntry = vi.fn(
    () =>
      new Promise<boolean>((resolve) => {
        deleteControl.settle = resolve;
      })
  );

  const renderInPanel = () =>
    root.render(
      <aside data-ui="content.design-review.feedback-panel">
        <input aria-label="feedback search" />
        <FeedbackList
          filter="all"
          query=""
          records={currentEntries.map((entry) => entry.record)}
          entries={currentEntries}
          pending={pending}
          onOpenRecord={vi.fn(() => true)}
          onDeleteEntry={onDeleteEntry}
        />
      </aside>
    );

  act(renderInPanel);
  const searchInput = container.querySelector<HTMLInputElement>(
    'input[aria-label="feedback search"]'
  )!;

  // 1. Delayed delete -> user moves focus to search -> delete settles without stealing focus.
  const firstDelete = container.querySelector<HTMLButtonElement>(
    '[data-index="0"] [aria-label="content.designReview.panelDelete"]'
  )!;
  act(() => {
    firstDelete.focus();
    firstDelete.click();
  });
  confirmDelete();
  currentEntries = currentEntries.slice(1);
  pending = true;
  act(renderInPanel);

  act(() => searchInput.focus());
  expect(document.activeElement).toBe(searchInput);

  pending = false;
  await act(async () => {
    deleteControl.settle?.(true);
    renderInPanel();
  });
  expect(document.activeElement).toBe(searchInput);

  // 2. Delayed delete -> intentional focus leave to search -> blur to body -> settle does not hijack focus back.
  const secondDelete = container.querySelector<HTMLButtonElement>(
    '[data-index="0"] [aria-label="content.designReview.panelDelete"]'
  )!;
  act(() => {
    secondDelete.focus();
    secondDelete.click();
  });
  confirmDelete();
  currentEntries = currentEntries.slice(1);
  pending = true;
  act(renderInPanel);

  act(() => {
    searchInput.focus();
    searchInput.blur();
  });
  expect(document.activeElement).toBe(document.body);

  pending = false;
  await act(async () => {
    deleteControl.settle?.(true);
    renderInPanel();
  });
  expect(document.activeElement).toBe(document.body);
});
