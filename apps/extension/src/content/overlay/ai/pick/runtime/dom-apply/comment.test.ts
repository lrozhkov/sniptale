// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { showToastMock } = vi.hoisted(() => ({
  showToastMock: vi.fn(),
}));

vi.mock('../../../../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

vi.mock('@sniptale/platform/observability/logger', () => ({
  createLogger: () => ({
    debug: vi.fn(),
    warn: vi.fn(),
  }),
}));

vi.mock('@sniptale/ui/product-feedback/toast-service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/ui/product-feedback/toast-service')>()),
  showToast: showToastMock,
}));

import { applyCommentEdit, resolveCommentHistoryTarget } from './comment';

function createCommentRow() {
  const rowElement = document.createElement('div');
  rowElement.id = 'comment$1';

  const textElement = document.createElement('div');
  textElement.className = 'Comment__text';
  rowElement.appendChild(textElement);
  document.body.appendChild(rowElement);

  return { rowElement, textElement };
}

beforeEach(() => {
  vi.clearAllMocks();
  document.body.replaceChildren();
});

describe('ai-pick comment edit helpers', () => {
  it('resolves the exact comment field for history rather than capturing the entire row', () => {
    const { rowElement, textElement } = createCommentRow();
    const author = document.createElement('div');
    author.className = 'Comment__author';
    rowElement.append(author);
    expect(resolveCommentHistoryTarget(rowElement, 'Автор')).toBe(author);
    expect(resolveCommentHistoryTarget(rowElement, 'Текст')).toBe(textElement);
    expect(resolveCommentHistoryTarget(rowElement, 'Дата')).toBeNull();
    expect(resolveCommentHistoryTarget(rowElement, 'Other')).toBeNull();
  });

  it('captures the accessible rich-text iframe body for the same edit target', () => {
    const { rowElement, textElement } = createCommentRow();
    const iframe = document.createElement('iframe');
    textElement.append(iframe);
    expect(resolveCommentHistoryTarget(rowElement, 'Текст')).toBe(iframe.contentDocument?.body);
  });

  it('captures the local editable fallback when an iframe body is unavailable', () => {
    const { rowElement, textElement } = createCommentRow();
    const iframe = document.createElement('iframe');
    textElement.append(iframe);
    Object.defineProperty(iframe, 'contentDocument', {
      configurable: true,
      get() {
        throw new Error('Frame unavailable');
      },
    });
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    rowElement.append(editable);
    expect(resolveCommentHistoryTarget(rowElement, 'Текст')).toBe(editable);
    editable.remove();
    expect(resolveCommentHistoryTarget(rowElement, 'Текст')).toBe(textElement);
  });

  it('updates rich-text iframe comments and emits the success toast', () => {
    const { rowElement, textElement } = createCommentRow();
    const iframe = document.createElement('iframe');
    textElement.appendChild(iframe);
    const iframeDoc = iframe.contentDocument;
    if (!iframeDoc?.body) {
      throw new Error('Expected iframe document');
    }

    applyCommentEdit(rowElement, 'Текст', 'Первая строка\nВторая строка', vi.fn());

    expect(iframeDoc.body.innerHTML).toBe('Первая строка<br>Вторая строка');
    expect(showToastMock).toHaveBeenCalledWith('content.runtime.commentTextUpdated', 'success');
  });

  it('falls back to the contenteditable comment body when iframe access fails', () => {
    const { rowElement, textElement } = createCommentRow();
    const iframe = document.createElement('iframe');
    textElement.appendChild(iframe);
    Object.defineProperty(iframe, 'contentDocument', {
      configurable: true,
      get() {
        throw new Error('cross-origin');
      },
    });
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    rowElement.appendChild(editable);

    applyCommentEdit(rowElement, 'Текст', 'Fallback comment', vi.fn());

    expect(editable.textContent).toBe('Fallback comment');
    expect(showToastMock).not.toHaveBeenCalled();
  });

  it('updates non-text comment columns through the provided text updater', () => {
    const rowElement = document.createElement('div');
    const author = document.createElement('div');
    author.className = 'Comment__author';
    author.textContent = 'Автор 1';
    rowElement.appendChild(author);
    const updateTextPreservingStructure = vi.fn();

    applyCommentEdit(rowElement, 'Автор', 'Автор 2', updateTextPreservingStructure);

    expect(updateTextPreservingStructure).toHaveBeenCalledWith(author, 'Автор 2');
  });
});
