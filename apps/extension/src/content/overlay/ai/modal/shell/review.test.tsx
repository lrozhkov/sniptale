// @vitest-environment jsdom
import en from '../../../../../platform/i18n/catalogs/en.json';
import ru from '../../../../../platform/i18n/catalogs/ru.json';
import {
  prepareTranslations,
  setLocalePreference,
} from '../../../../../platform/i18n/locale/state';
import type { AppLocale } from '@sniptale/platform/i18n/config';

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiReviewView } from '../../pick/controller/submit/review';
import {
  createIntegrationBootstrapPayload,
  createIntegrationTemplatesState,
  integrationTreeData,
} from './index.test-support';

vi.mock('../../../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (language: AppLocale) => Promise.resolve(catalogFixtureMessages(language)),
}));

function catalogFixtureMessages(language: AppLocale): Record<string, string> {
  const messages: Record<string, string> = {};
  function visit(value: unknown, prefix: string) {
    if (typeof value === 'string') {
      messages[prefix] = value;
      return;
    }
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('Invalid authored catalog fixture');
    }
    for (const [key, child] of Object.entries(value)) {
      visit(child, prefix ? `${prefix}.${key}` : key);
    }
  }
  visit({ en, ru }[language], '');
  return messages;
}

const {
  rememberAIScenarioModelSelectionMock,
  requestAIScenarioModelSelectionMock,
  setLastPromptMock,
  usePromptTemplatesMock,
} = vi.hoisted(() => ({
  rememberAIScenarioModelSelectionMock: vi.fn(),
  requestAIScenarioModelSelectionMock: vi.fn(),
  setLastPromptMock: vi.fn(),
  usePromptTemplatesMock: vi.fn(),
}));

vi.mock('../../../../../workflows/ai-settings/query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../workflows/ai-settings/query')>()),
  requestAIScenarioModelSelection: requestAIScenarioModelSelectionMock,
  rememberAIScenarioModelSelection: rememberAIScenarioModelSelectionMock,
}));

vi.mock(
  '../../../../../features/prompt-templates/hooks/use-prompt-templates',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('../../../../../features/prompt-templates/hooks/use-prompt-templates')
    >()),
    usePromptTemplates: usePromptTemplatesMock,
  })
);

vi.mock('../../../state/ai-modal.store', () => ({
  selectLastPrompt: (state: { lastPrompt: string }) => state.lastPrompt,
  useAIModalStore: (
    selector: (state: { lastPrompt: string; setLastPrompt: typeof setLastPromptMock }) => unknown
  ) =>
    selector({
      lastPrompt: 'Stored prompt',
      setLastPrompt: setLastPromptMock,
    }),
}));

vi.mock('@sniptale/platform/observability/logger', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/platform/observability/logger')>()),
  createLogger: () => ({
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  }),
}));

const trusted = vi.hoisted(() => new WeakSet<Event>());
vi.mock('../../../../platform/trusted-events', () => ({
  isTrustedDomEvent: (event: Event) => event.isTrusted || trusted.has(event),
  isTrustedKeyboardEvent: (event: Event) => event.isTrusted || trusted.has(event),
}));

vi.mock('../../../../../features/prompt-templates/editor', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../features/prompt-templates/editor')>()),
  PromptTemplateEditor: () => null,
}));

import { dispatchBridgedMouseEvent } from '../../../../platform/trusted-events/synthetic-mouse';
import AIModal from '.';
import type { AIModalProps } from './types';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

async function setLocale(locale: AppLocale) {
  await prepareTranslations('content', locale);
  await setLocalePreference(locale);
}

async function flushModalEffects() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function renderModal(overrides: Partial<AIModalProps> = {}) {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  await act(async () => {
    root?.render(
      <AIModal
        isOpen={true}
        isLoading={false}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
        treeData={integrationTreeData}
        {...overrides}
      />
    );
  });

  await flushModalEffects();
}

async function dispatchClick(element: Element | null | undefined, admitted = true) {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true });
  if (admitted) trusted.add(event);
  await act(async () => {
    element?.dispatchEvent(event);
  });
}

function createSampleReview(overrides: Partial<AiReviewView> = {}): AiReviewView {
  return {
    items: [
      { id: 0, label: 'Customer Name', before: 'Alice Example', after: 'Alice Updated' },
      { id: 1, label: 'Team · Role', before: 'Engineer', after: 'Staff Engineer' },
    ],
    issueCount: 0,
    ...overrides,
  };
}

beforeAll(async () => {
  await setLocale('en');
});

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  await setLocale('en');
  usePromptTemplatesMock.mockReturnValue(createIntegrationTemplatesState());
  requestAIScenarioModelSelectionMock.mockResolvedValue(createIntegrationBootstrapPayload());
  rememberAIScenarioModelSelectionMock.mockResolvedValue(undefined);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('AIModal review panel', () => {
  it('renders review items with diff, default full selection, counter, and neutral primary Apply (N)', async () => {
    await renderModal({
      pendingReview: createSampleReview(),
      onApplyReview: vi.fn(),
      onDiscardReview: vi.fn(),
    });

    const reviewPanel = container?.querySelector<HTMLElement>(
      '[data-ui="content.ai-drawer.review"]'
    );
    expect(reviewPanel).not.toBeNull();
    expect(document.activeElement).toBe(reviewPanel);

    const checkboxes = Array.from(
      container?.querySelectorAll<HTMLInputElement>(
        '[data-ui="content.ai-drawer.review-item"] input[type="checkbox"]'
      ) ?? []
    );
    expect(checkboxes).toHaveLength(2);
    expect(checkboxes.every((input) => input.checked)).toBe(true);
    expect(checkboxes[0]?.getAttribute('aria-label')).toBe('Include change for Customer Name');
    expect(checkboxes[1]?.getAttribute('aria-label')).toBe('Include change for Team · Role');

    expect(
      container?.querySelector('[data-ui="content.ai-drawer.review-count"]')?.textContent
    ).toBe('Selected 2 of 2');
    expect(reviewPanel?.textContent).toContain('Customer Name');
    expect(reviewPanel?.textContent).toContain('Alice Example');
    expect(reviewPanel?.textContent).toContain('Alice Updated');
    expect(reviewPanel?.textContent).toContain('Team · Role');
    expect(reviewPanel?.textContent).toContain('Engineer');
    expect(reviewPanel?.textContent).toContain('Staff Engineer');

    const applyButton = container?.querySelector<HTMLButtonElement>(
      '[data-ui="content.ai-drawer.review-apply"]'
    );
    expect(applyButton?.disabled).toBe(false);
    expect(applyButton?.dataset['commandTone']).toBe('primary');
    expect(applyButton?.textContent?.trim()).toBe('Apply (2)');

    expect(
      container?.querySelector<HTMLElement>('[data-ui="content.ai-drawer.data-region"]')?.hidden
    ).toBe(true);
    expect(
      container?.querySelector<HTMLElement>('[data-ui="content.ai-drawer.composer-region"]')?.hidden
    ).toBe(true);
  });

  it('toggles individual items, updates counter and Apply (N), and applies only selected ids', async () => {
    const onApplyReview = vi.fn(async () => undefined);
    await renderModal({
      pendingReview: createSampleReview(),
      onApplyReview,
      onDiscardReview: vi.fn(),
    });

    const checkboxes = container?.querySelectorAll<HTMLInputElement>(
      '[data-ui="content.ai-drawer.review-item"] input[type="checkbox"]'
    );
    await act(async () => {
      checkboxes?.[0]?.click();
    });

    expect(
      container?.querySelector('[data-ui="content.ai-drawer.review-count"]')?.textContent
    ).toBe('Selected 1 of 2');
    const applyButton = container?.querySelector<HTMLButtonElement>(
      '[data-ui="content.ai-drawer.review-apply"]'
    );
    expect(applyButton?.textContent?.trim()).toBe('Apply (1)');

    await dispatchClick(applyButton);
    expect(onApplyReview).toHaveBeenCalledTimes(1);
    expect(onApplyReview).toHaveBeenCalledWith([1]);
  });

  it('supports Select all / Clear all and disables Apply (0) when 0 items are selected', async () => {
    const onApplyReview = vi.fn(async () => undefined);
    await renderModal({
      pendingReview: createSampleReview(),
      onApplyReview,
      onDiscardReview: vi.fn(),
    });

    const selectAll = container?.querySelector<HTMLButtonElement>(
      '[data-ui="content.ai-drawer.review-select-all"]'
    );
    const selectNone = container?.querySelector<HTMLButtonElement>(
      '[data-ui="content.ai-drawer.review-select-none"]'
    );
    const applyButton = container?.querySelector<HTMLButtonElement>(
      '[data-ui="content.ai-drawer.review-apply"]'
    );

    expect(selectAll?.disabled).toBe(true);
    expect(selectNone?.disabled).toBe(false);

    await act(async () => {
      selectNone?.click();
    });

    expect(
      container?.querySelector('[data-ui="content.ai-drawer.review-count"]')?.textContent
    ).toBe('Selected 0 of 2');
    expect(applyButton?.textContent?.trim()).toBe('Apply (0)');
    expect(applyButton?.disabled).toBe(true);
    expect(selectAll?.disabled).toBe(false);
    expect(selectNone?.disabled).toBe(true);

    await dispatchClick(applyButton);
    expect(onApplyReview).not.toHaveBeenCalled();

    await act(async () => {
      selectAll?.click();
    });

    expect(
      container?.querySelector('[data-ui="content.ai-drawer.review-count"]')?.textContent
    ).toBe('Selected 2 of 2');
    expect(applyButton?.disabled).toBe(false);
    expect(applyButton?.textContent?.trim()).toBe('Apply (2)');
  });

  it('rejects untrusted synthetic Apply clicks and accepts activation-bridged Apply clicks', async () => {
    const onApplyReview = vi.fn(async () => undefined);
    await renderModal({
      pendingReview: createSampleReview(),
      onApplyReview,
      onDiscardReview: vi.fn(),
    });

    const applyButton = container?.querySelector<HTMLButtonElement>(
      '[data-ui="content.ai-drawer.review-apply"]'
    );
    await dispatchClick(applyButton, false);
    expect(onApplyReview).not.toHaveBeenCalled();

    await act(async () => {
      dispatchBridgedMouseEvent(applyButton!, 'click', new MouseEvent('pointerdown'));
    });
    expect(onApplyReview).toHaveBeenCalledTimes(1);
    expect(onApplyReview).toHaveBeenCalledWith([0, 1]);
  });

  it('renders an issue count warning without raw errors', async () => {
    await renderModal({
      pendingReview: createSampleReview({ issueCount: 3 }),
      onApplyReview: vi.fn(),
      onDiscardReview: vi.fn(),
    });

    const notice = container?.querySelector('[data-ui="content.ai-drawer.review-issues"]');
    expect(notice).not.toBeNull();
    expect(notice?.getAttribute('role')).toBe('status');
    expect(notice?.textContent).toContain('Skipped invalid or unsupported suggestions: 3.');
  });

  it('renders empty state when there are no review items and keeps Apply (0) disabled', async () => {
    await renderModal({
      pendingReview: { items: [], issueCount: 2 },
      onApplyReview: vi.fn(),
      onDiscardReview: vi.fn(),
    });

    expect(
      container?.querySelector('[data-ui="content.ai-drawer.review-empty"]')?.textContent
    ).toContain('No proposed changes');
    expect(
      container?.querySelector('[data-ui="content.ai-drawer.review-issues"]')?.textContent
    ).toContain('2');
    const applyButton = container?.querySelector<HTMLButtonElement>(
      '[data-ui="content.ai-drawer.review-apply"]'
    );
    expect(applyButton?.disabled).toBe(true);
    expect(applyButton?.textContent?.trim()).toBe('Apply (0)');
  });

  it('preserves prompt draft and data selection when returning from review and restores textarea focus', async () => {
    const onDiscardReview = vi.fn();
    await renderModal({ pendingReview: null, onDiscardReview });

    const textarea = container?.querySelector<HTMLTextAreaElement>('#ai-prompt');
    expect(textarea).not.toBeNull();
    const nativeSetter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value'
    )?.set;
    await act(async () => {
      nativeSetter?.call(textarea, 'Custom draft instruction');
      textarea?.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const bobRow = Array.from(
      container?.querySelectorAll<HTMLDivElement>('.sniptale-ai-table-row-content') ?? []
    ).find((element) => element.textContent?.includes('Bob Example'));
    const bobCheckbox = bobRow?.previousElementSibling as HTMLInputElement | null;
    expect(bobCheckbox?.checked).toBe(true);
    await act(async () => {
      bobCheckbox?.click();
    });
    expect(bobCheckbox?.checked).toBe(false);

    await renderModal({
      pendingReview: createSampleReview(),
      onApplyReview: vi.fn(),
      onDiscardReview,
    });

    const backButton = container?.querySelector<HTMLButtonElement>(
      '[data-ui="content.ai-drawer.review-back"]'
    );
    await act(async () => {
      backButton?.click();
    });
    expect(onDiscardReview).toHaveBeenCalledTimes(1);

    await renderModal({ pendingReview: null, onDiscardReview });

    const restoredTextarea = container?.querySelector<HTMLTextAreaElement>('#ai-prompt');
    expect(restoredTextarea?.value).toBe('Custom draft instruction');
    expect(document.activeElement).toBe(restoredTextarea);

    const restoredBobRow = Array.from(
      container?.querySelectorAll<HTMLDivElement>('.sniptale-ai-table-row-content') ?? []
    ).find((element) => element.textContent?.includes('Bob Example'));
    const restoredBobCheckbox = restoredBobRow?.previousElementSibling as HTMLInputElement | null;
    expect(restoredBobCheckbox?.checked).toBe(false);
  });

  it('discards review on Escape, consumes Escape while loading, and closes on Escape after returning', async () => {
    const onClose = vi.fn();
    const onDiscardReview = vi.fn();
    await renderModal({
      pendingReview: createSampleReview(),
      onClose,
      onDiscardReview,
      onApplyReview: vi.fn(),
    });

    act(() => {
      container
        ?.querySelector('[data-ui="content.ai-drawer"]')
        ?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
    });
    expect(onDiscardReview).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    await renderModal({
      isLoading: true,
      pendingReview: createSampleReview(),
      onClose,
      onDiscardReview,
      onApplyReview: vi.fn(),
    });
    act(() => {
      container
        ?.querySelector('[data-ui="content.ai-drawer"]')
        ?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
    });
    expect(onDiscardReview).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    await renderModal({
      isLoading: false,
      pendingReview: null,
      onClose,
      onDiscardReview,
    });
    act(() => {
      container
        ?.querySelector('[data-ui="content.ai-drawer"]')
        ?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('disables review controls and shows cancel waiting action while loading', async () => {
    const onCancelLoading = vi.fn();
    await renderModal({
      isLoading: true,
      pendingReview: createSampleReview(),
      onApplyReview: vi.fn(),
      onDiscardReview: vi.fn(),
      onCancelLoading,
    });

    expect(container?.querySelector('[data-ui="ai-modal.loading-state"]')).not.toBeNull();
    const checkboxes = Array.from(
      container?.querySelectorAll<HTMLInputElement>(
        '[data-ui="content.ai-drawer.review-item"] input[type="checkbox"]'
      ) ?? []
    );
    expect(checkboxes.every((input) => input.disabled)).toBe(true);
    expect(
      container?.querySelector<HTMLButtonElement>('[data-ui="content.ai-drawer.review-back"]')
        ?.disabled
    ).toBe(true);

    const stopButton = container?.querySelector<HTMLButtonElement>(
      '[data-ui="content.ai-drawer.review-footer"] [data-ui="content.ai-drawer.stop"]'
    );
    expect(stopButton).not.toBeNull();
    await act(async () => {
      stopButton?.click();
    });
    expect(onCancelLoading).toHaveBeenCalledTimes(1);
  });

  it('renders HTML-like payloads strictly as React text without injecting DOM nodes', async () => {
    await renderModal({
      pendingReview: {
        items: [
          {
            id: 0,
            label: '<img src=x onerror=alert(1)>',
            before: '<script>alert("before")</script>',
            after: '<b>bold</b> & <svg onload=alert(2)>',
          },
        ],
        issueCount: 0,
      },
      onApplyReview: vi.fn(),
      onDiscardReview: vi.fn(),
    });

    const reviewPanel = container?.querySelector('[data-ui="content.ai-drawer.review"]');
    expect(reviewPanel?.querySelector('img, script, b, svg[onload]')).toBeNull();
    expect(reviewPanel?.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(reviewPanel?.textContent).toContain('<script>alert("before")</script>');
    expect(reviewPanel?.textContent).toContain('<b>bold</b> & <svg onload=alert(2)>');
  });

  it('localizes review UI strings in Russian', async () => {
    await setLocale('ru');
    await renderModal({
      pendingReview: createSampleReview({ issueCount: 1 }),
      onApplyReview: vi.fn(),
      onDiscardReview: vi.fn(),
    });

    const reviewPanel = container?.querySelector('[data-ui="content.ai-drawer.review"]');
    expect(reviewPanel?.textContent).toContain('Проверка изменений');
    expect(reviewPanel?.textContent).toContain('Выбрано 2 из 2');
    expect(reviewPanel?.textContent).toContain(
      'Пропущено некорректных или неподдерживаемых предложений: 1.'
    );
    expect(
      container?.querySelector('[data-ui="content.ai-drawer.review-back"]')?.textContent?.trim()
    ).toBe('Назад к инструкции');
    expect(
      container?.querySelector('[data-ui="content.ai-drawer.review-apply"]')?.textContent?.trim()
    ).toBe('Применить (2)');
  });
});

it('retains unchecked proposals across applying and failure, and expands long changes explicitly', async () => {
  const review = createSampleReview({
    items: [
      { id: 0, label: 'Title', before: 'Old title', after: 'New title' },
      { id: 1, label: 'Description', before: 'Before '.repeat(30), after: 'After '.repeat(40) },
    ],
  });
  const onApplyReview = vi.fn();
  const onDiscardReview = vi.fn();
  await renderModal({ pendingReview: review, onApplyReview, onDiscardReview });
  const checks = () =>
    container?.querySelectorAll<HTMLInputElement>(
      '[data-ui="content.ai-drawer.review-item"] input[type="checkbox"]'
    );
  await act(async () => checks()?.[0]?.click());
  await renderModal({ pendingReview: review, isLoading: true, onApplyReview, onDiscardReview });
  expect(checks()?.[0]?.checked).toBe(false);
  expect(checks()?.[1]?.checked).toBe(true);
  await renderModal({
    pendingReview: review,
    failure: { phase: 'apply', message: 'Apply failed' },
    onApplyReview,
    onDiscardReview,
  });
  expect(checks()?.[0]?.checked).toBe(false);
  expect(container?.querySelector('[data-ui="content.ai-drawer.apply-error"]')?.textContent).toBe(
    'Apply failed'
  );
  const expand = container?.querySelector<HTMLButtonElement>('.sniptale-ai-drawer-review-expand');
  expect(expand?.getAttribute('aria-expanded')).toBe('false');
  await act(async () => expand?.click());
  expect(expand?.getAttribute('aria-expanded')).toBe('true');
  await dispatchClick(container?.querySelector('[data-ui="content.ai-drawer.review-apply"]'));
  expect(onApplyReview).toHaveBeenCalledWith([1]);
});

it('shows inline request failure with a retry action and preserves the existing prompt', async () => {
  const onSubmit = vi.fn();
  await renderModal({
    failure: { phase: 'request', message: 'Context window exceeded' },
    onSubmit,
  });
  expect(container?.querySelector('[data-ui="content.ai-drawer.request-error"]')?.textContent).toBe(
    'Context window exceeded'
  );
  expect(container?.querySelector<HTMLTextAreaElement>('#ai-prompt')?.value).toBe('Stored prompt');
  const retry = [...(container?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
    (button) => button.textContent?.trim() === 'Retry request'
  );
  expect(retry?.disabled).toBe(false);
  await dispatchClick(retry);
  expect(onSubmit).toHaveBeenCalledWith('Stored prompt', expect.any(String), expect.any(String));
});
