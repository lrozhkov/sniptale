// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi, beforeAll } from 'vitest';
import {
  loadContentCatalogFixture,
  prepareContentTranslations,
} from '../../../test-support/translations.test-support';

vi.mock('../../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadContentCatalogFixture>[0]) =>
    loadContentCatalogFixture(locale),
}));

beforeAll(() => prepareContentTranslations('ru'));

const {
  appendToContentOverlayRootMock,
  applyIsolatedContentRootStyleMock,
  applyContentRuntimeThemeMock,
} = vi.hoisted(() => ({
  appendToContentOverlayRootMock: vi.fn(),
  applyIsolatedContentRootStyleMock: vi.fn(),
  applyContentRuntimeThemeMock: vi.fn(),
}));

vi.mock('../../../platform/dom-host', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/dom-host')>()),
  appendToContentOverlayRoot: appendToContentOverlayRootMock,
}));

vi.mock('../../../platform/dom-host/isolated', () => ({
  applyIsolatedContentRootStyle: applyIsolatedContentRootStyleMock,
}));

vi.mock('../../../platform/page-context/dom', () => ({
  applyContentRuntimeTheme: applyContentRuntimeThemeMock,
}));

const theme = vi.hoisted(() => ({ subscribe: vi.fn((_notify: () => void) => () => {}) }));
vi.mock('../../../../ui/theme', () => ({ subscribeAppTheme: theme.subscribe }));

import { createOverlayContainer, createSelectionModeDom } from './container';

beforeEach(() => {
  vi.clearAllMocks();
  document.body.replaceChildren();
  applyContentRuntimeThemeMock.mockReset();
  appendToContentOverlayRootMock.mockImplementation((node: HTMLElement) => {
    document.body.appendChild(node);
    return node;
  });
});

function registerDomShellTest() {
  it('creates the DOM state shell with null-owned elements', () => {
    expect(createSelectionModeDom()).toEqual({
      overlayContainer: null,
      hoverFrame: null,
      scissorsIcon: null,
      hoverSizeLabel: null,
      dragFrame: null,
      dragOverlay: null,
      dragMaskBackground: null,
      dragFrameRafId: null,
      pendingDragRect: null,
      finalFrameRafId: null,
      pendingFinalRect: null,
      finalFrame: null,
      finalOverlay: null,
      sizePanel: null,
      sizeTooltip: null,
      widthInput: null,
      heightInput: null,
      aspectRatioButton: null,
      cancelButton: null,
      dragEventCatcher: null,
    });
  });
}

function registerOverlayContainerTest() {
  it('creates the overlay container once and applies the runtime theme helper', () => {
    const dom = createSelectionModeDom();
    applyContentRuntimeThemeMock.mockImplementation((container: HTMLElement) => {
      container.dataset['theme'] = 'dark';
      container.style.colorScheme = 'dark';
    });

    createOverlayContainer(dom, {
      cancelSelection: vi.fn(),
      overlayBackground: 'rgba(9, 9, 11, 0.656)',
      zIndexBase: 700,
    });
    createOverlayContainer(dom, {
      cancelSelection: vi.fn(),
      overlayBackground: 'rgba(9, 9, 11, 0.656)',
      zIndexBase: 900,
    });

    expect(appendToContentOverlayRootMock).toHaveBeenCalledTimes(1);
    expect(applyIsolatedContentRootStyleMock).toHaveBeenCalledTimes(1);
    expect(applyContentRuntimeThemeMock).toHaveBeenCalledTimes(1);
    expect(applyIsolatedContentRootStyleMock.mock.calls[0]?.[0]).toBe(dom.overlayContainer);
    expect(applyIsolatedContentRootStyleMock.mock.calls[0]?.[1]).toContain('z-index: 700;');
    expect(dom.overlayContainer?.classList.contains('sniptale-extension-surface')).toBe(true);
    expect(dom.overlayContainer?.dataset['theme']).toBe('dark');
    expect(dom.overlayContainer?.style.colorScheme).toBe('dark');
    // The CSSOM resolves 0.656 to the nearest alpha byte, 167 of 255.
    const expected = document.createElement('span').style;
    expected.backgroundColor = '#09090ba7';
    expect(dom.dragMaskBackground).toBe(expected.backgroundColor);
    expect(theme.subscribe).toHaveBeenCalledOnce();
    dom.dragOverlay = document.createElement('canvas');
    const ctx = { clearRect: vi.fn(), fillRect: vi.fn(), fillStyle: '' };
    Object.defineProperty(dom.dragOverlay, 'getContext', { value: () => ctx });
    dom.paintedDragRect = { x: 11, y: 17, width: 140, height: 85 };
    const previous = dom.overlayContainer;
    const style = vi
      .spyOn(window, 'getComputedStyle')
      .mockReturnValueOnce(
        Object.assign(document.createElement('span').style, { backgroundColor: 'rgb(9, 23, 45)' })
      );
    try {
      theme.subscribe.mock.calls[0]![0]();
      expect(dom.overlayContainer).toBe(previous);
      expect(ctx.fillStyle).toBe('rgb(9, 23, 45)');
      expect(ctx.fillRect).toHaveBeenCalledWith(0, 17, 11, 85);
    } finally {
      style.mockRestore();
    }
    expect(dom.overlayContainer?.querySelector('style')?.textContent).toContain(
      '.sniptale-selection-size-panel'
    );
  });
}

function registerCancelButtonTest() {
  it('creates an idempotent floating cancel button that owns pointer cancellation', () => {
    const dom = createSelectionModeDom();
    const cancelSelection = vi.fn();
    const overlayPointerListener = vi.fn();

    createOverlayContainer(dom, {
      cancelSelection,
      overlayBackground: 'rgba(0, 0, 0, 0.45)',
      zIndexBase: 700,
    });
    dom.overlayContainer?.addEventListener('click', overlayPointerListener);
    dom.overlayContainer?.addEventListener('mousedown', overlayPointerListener);
    createOverlayContainer(dom, {
      cancelSelection,
      overlayBackground: 'rgba(0, 0, 0, 0.45)',
      zIndexBase: 900,
    });

    const button = dom.overlayContainer?.querySelector<HTMLButtonElement>(
      '.sniptale-selection-cancel-button'
    );

    expect(button).toBe(dom.cancelButton);
    expect(
      dom.overlayContainer?.querySelectorAll('.sniptale-selection-cancel-button')
    ).toHaveLength(1);
    expect(button?.getAttribute('aria-label')).toBe('Отменить скриншот');
    expect(button?.title).toBe('Отменить скриншот');
    expect(button?.style.position).toBe('fixed');
    expect(button?.style.pointerEvents).toBe('auto');
    expect(button?.style.boxSizing).toBe('border-box');
    expect(button?.style.lineHeight).toBe('1');
    expect(button?.style.appearance).toBe('none');
    expect(button?.style.display).toBe('grid');
    expect(button?.style.placeItems).toBe('center');
    expect(button?.querySelector('svg')).toBeNull();
    expect(button?.querySelector('.sniptale-selection-cancel-icon')).not.toBeNull();

    button?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    button?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    expect(cancelSelection).toHaveBeenCalledTimes(1);
    expect(overlayPointerListener).not.toHaveBeenCalled();
  });
}

function registerThemeFallbackTest() {
  it('preserves runtime helper decisions when no theme is applied', () => {
    const dom = createSelectionModeDom();

    createOverlayContainer(dom, {
      cancelSelection: vi.fn(),
      overlayBackground: 'rgba(0, 0, 0, 0.45)',
      zIndexBase: 500,
    });

    expect(dom.overlayContainer?.hasAttribute('data-theme')).toBe(false);
    expect(dom.overlayContainer?.style.colorScheme).toBe('');
  });
}

function runContainerSuite() {
  registerDomShellTest();
  registerOverlayContainerTest();
  registerCancelButtonTest();
  registerThemeFallbackTest();
}

describe('selection-mode ui container', runContainerSuite);
