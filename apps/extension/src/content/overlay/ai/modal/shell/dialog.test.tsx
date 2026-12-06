// @vitest-environment jsdom

import type React from 'react';
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ParsedDOMTree } from '@sniptale/runtime-contracts/dom-tree';

vi.mock('@sniptale/ui/product-modal/actions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/ui/product-modal/actions')>()),
  ProductActionButton: (
    props: React.PropsWithChildren<React.ButtonHTMLAttributes<HTMLButtonElement>>
  ) => (
    <button type={props.type ?? 'button'} onClick={props.onClick} disabled={props.disabled}>
      {props.children}
    </button>
  ),
}));

vi.mock('../../data-panel', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../data-panel')>()),
  AIModalDataPanel: (_props: unknown) => <div data-ui="ai-modal.data-panel" />,
}));

import { translate } from '../../../../../platform/i18n';
import { AIModalDialog } from './dialog';
import { AI_DRAWER_EDGE_GAP, resolveAIDrawerDockInsets } from './dock';
import { AIModalPromptTemplatePicker } from './prompt-template-picker';
import {
  resetAIDrawerWidthForTests,
  resolveAIDrawerAvailableWidth,
  useAIDrawerResize,
} from './resize';
import type { useAIModalState } from '../session';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function createState(): ReturnType<typeof useAIModalState> {
  return {
    availableModels: [],
    modelSelection: {
      configuration: null,
      modelId: null,
      selectionPending: false,
      selectionUnavailable: false,
      unavailableModelName: null,
      selectionFailed: false,
      configurationFailed: false,
      chooseModel: vi.fn(),
      prepareModelSelection: vi.fn(),
      retryConfiguration: vi.fn(),
    },
    editingTemplate: undefined,
    handleAddTemplate: vi.fn(),
    handleDeleteTemplate: vi.fn(async () => undefined),
    handleEditTemplate: vi.fn(),
    handleModelSelect: vi.fn(),
    handleResizeStart: vi.fn(),
    handleSaveTemplate: vi.fn(async () => undefined),
    handleSelectTemplate: vi.fn(async () => undefined),
    isEditorOpen: false,
    isResizing: false,
    prompt: '',
    providers: [],
    resizerRef: { current: null },
    selectedData: '',
    selectedModelId: null,
    setIsEditorOpen: vi.fn(),
    setPrompt: vi.fn(),
    setSelectedData: vi.fn(),
    templateSubmitError: null,
    textareaRef: { current: null },
    templates: [],
    templatesLoading: false,
    totalTokens: 0,
    voice: {
      actions: { start: vi.fn(), stop: vi.fn(), cancel: vi.fn() },
      state: {
        active: false,
        pending: false,
        audioLevel: 0,
        caretPosition: null,
        errorCode: null,
        phase: 'idle',
      },
    },
  };
}

function createDialogTreeData(): ParsedDOMTree {
  return {
    context: '',
    title: 'Dialog tree',
    structure: [
      {
        children: [],
        id: 'section-1',
        selected: true,
        title: 'Section',
        type: 'section',
      },
    ],
  };
}

async function renderDialog(props: Partial<React.ComponentProps<typeof AIModalDialog>> = {}) {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  await act(async () => {
    root?.render(
      <AIModalDialog
        isLoading={false}
        onClose={vi.fn()}
        onStopVoice={vi.fn()}
        promptField={<div data-ui="ai-modal.prompt-field" />}
        state={createState()}
        title="AI"
        treeData={null}
        voiceActive={false}
        {...props}
      >
        <div data-ui="ai-modal.footer" />
      </AIModalDialog>
    );
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  resetAIDrawerWidthForTests();
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  resetAIDrawerWidthForTests();
  vi.unstubAllGlobals();
});

describe('AIModalDialog', () => {
  it('renders a non-modal right-side drawer with prompt before structure and empty-data fallback', async () => {
    await renderDialog();

    const drawer = container?.querySelector<HTMLElement>('[data-ui="content.ai-drawer"]');
    expect(drawer).not.toBeNull();
    expect(drawer?.getAttribute('role')).toBe('dialog');
    expect(drawer?.getAttribute('aria-modal')).toBe('false');
    expect(document.body.style.overflow).toBe('');

    const dataRegion = container?.querySelector('[data-ui="content.ai-drawer.data-region"]');
    const composerRegion = container?.querySelector(
      '[data-ui="content.ai-drawer.composer-region"]'
    );
    expect(dataRegion).not.toBeNull();
    expect(composerRegion).not.toBeNull();
    expect(
      Boolean(
        dataRegion &&
        composerRegion &&
        composerRegion.compareDocumentPosition(dataRegion) & Node.DOCUMENT_POSITION_FOLLOWING
      )
    ).toBe(true);

    expect(container?.querySelector('[data-ui="ai-modal.data-panel"]')).not.toBeNull();
    expect(container?.querySelector('[data-ui="content.ai-drawer.empty-data"]')).not.toBeNull();
    expect(container?.querySelector('[data-ui="ai-modal.prompt-field"]')).not.toBeNull();
    expect(container?.querySelector('[data-ui="ai-modal.footer"]')).not.toBeNull();
    expect(container?.querySelector('[data-ui="ai-modal.loading-state"]')).toBeNull();
  });

  it('supports keyboard horizontal resizing via the left-edge separator', async () => {
    await renderDialog({ treeData: createDialogTreeData() });

    const drawer = container?.querySelector<HTMLElement>('[data-ui="content.ai-drawer"]');
    const separator = container?.querySelector<HTMLElement>('[data-ui="content.ai-drawer.resize"]');
    expect(separator?.getAttribute('role')).toBe('separator');
    expect(separator?.getAttribute('aria-orientation')).toBe('vertical');

    const initialWidth = Number.parseInt(drawer?.style.width ?? '0', 10);
    act(() => {
      separator?.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowLeft' })
      );
    });
    const widerWidth = Number.parseInt(drawer?.style.width ?? '0', 10);
    expect(widerWidth).toBeGreaterThan(initialWidth);

    act(() => {
      separator?.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowRight' })
      );
    });
    expect(Number.parseInt(drawer?.style.width ?? '0', 10)).toBeLessThan(widerWidth);
  });

  it('shows inline waiting status without unmounting the footer while loading', async () => {
    await renderDialog({
      isLoading: true,
      treeData: createDialogTreeData(),
    });

    const loadingBar = container?.querySelector('[data-ui="ai-modal.loading-state"]');
    expect(loadingBar?.getAttribute('role')).toBe('status');
    expect(loadingBar?.textContent).toContain(translate('aiModal.waitingTitle'));
    expect(loadingBar?.textContent).toContain(translate('aiModal.waitingDescription'));
    expect(loadingBar?.querySelector('[role="timer"]')).not.toBeNull();
    expect(container?.querySelector('[data-ui="ai-modal.footer"]')).not.toBeNull();
    expect(container?.querySelector('[data-ui="content.ai-drawer.empty-data"]')).toBeNull();
  });

  it('closes on Escape from the drawer surface while idle', async () => {
    const onClose = vi.fn();

    await renderDialog({ onClose });

    act(() => {
      container
        ?.querySelector('[data-ui="content.ai-drawer"]')
        ?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
    });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('stops active voice input on the first Escape without closing', async () => {
    const onClose = vi.fn();
    const onStopVoice = vi.fn();

    await renderDialog({ onClose, onStopVoice, voiceActive: true });

    act(() => {
      container
        ?.querySelector('[data-ui="content.ai-drawer"]')
        ?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
    });

    expect(onStopVoice).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('consumes Escape without closing while loading', async () => {
    const onClose = vi.fn();

    await renderDialog({ isLoading: true, onClose });

    act(() => {
      container
        ?.querySelector('[data-ui="content.ai-drawer"]')
        ?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
    });

    expect(onClose).not.toHaveBeenCalled();
  });

  it('clears an overlapping top floating toolbar at 1280x720 while staying full-height at 1920x1080', async () => {
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    const toolbar = document.createElement('div');
    toolbar.setAttribute('data-ui', 'content.toolbar.root');
    document.body.appendChild(toolbar);

    try {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: 720 });
      vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue({
        x: 327,
        y: 8,
        left: 327,
        top: 8,
        right: 953,
        bottom: 58,
        width: 626,
        height: 50,
        toJSON: () => ({}),
      });

      await renderDialog({ treeData: createDialogTreeData() });

      const drawer = container?.querySelector<HTMLElement>('[data-ui="content.ai-drawer"]');
      expect(drawer?.style.top).toBe('66px');
      expect(drawer?.style.right).toBe('8px');
      expect(drawer?.style.bottom).toBe('8px');
      expect(document.body.style.overflow).toBe('');

      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1920 });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: 1080 });
      vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue({
        x: 647,
        y: 8,
        left: 647,
        top: 8,
        right: 1273,
        bottom: 58,
        width: 626,
        height: 50,
        toJSON: () => ({}),
      });

      act(() => {
        window.dispatchEvent(new Event('resize'));
      });
      await act(async () => {
        await new Promise((resolve) => window.requestAnimationFrame(() => resolve(undefined)));
      });

      expect(drawer?.style.top).toBe('8px');
      expect(drawer?.style.right).toBe('8px');
      expect(drawer?.style.bottom).toBe('8px');
    } finally {
      toolbar.remove();
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: originalHeight });
      vi.restoreAllMocks();
    }
  });

  it('computes safe dock insets for top, bottom, and right-vertical toolbars', () => {
    expect(
      resolveAIDrawerDockInsets({
        drawerWidth: 460,
        viewportWidth: 1280,
        viewportHeight: 720,
        toolbarRects: [{ left: 327, top: 8, right: 953, bottom: 58, width: 626, height: 50 }],
      })
    ).toEqual({ top: 66, right: 8, bottom: 8 });

    expect(
      resolveAIDrawerDockInsets({
        drawerWidth: 460,
        viewportWidth: 1280,
        viewportHeight: 720,
        toolbarRects: [{ left: 327, top: 662, right: 953, bottom: 712, width: 626, height: 50 }],
      })
    ).toEqual({ top: 8, right: 8, bottom: 66 });

    expect(
      resolveAIDrawerDockInsets({
        drawerWidth: 460,
        viewportWidth: 1280,
        viewportHeight: 720,
        toolbarRects: [{ left: 1222, top: 120, right: 1272, bottom: 560, width: 50, height: 440 }],
      })
    ).toEqual({ top: 8, right: 66, bottom: 8 });
  });

  it('clamps drawer width and ARIA max to viewport - dock.right - EDGE_GAP beside a vertical toolbar', async () => {
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    const toolbar = document.createElement('div');
    toolbar.setAttribute('data-ui', 'content.toolbar.root');
    document.body.appendChild(toolbar);

    try {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 800 });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: 720 });
      vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue({
        x: 742,
        y: 120,
        left: 742,
        top: 120,
        right: 792,
        bottom: 560,
        width: 50,
        height: 440,
        toJSON: () => ({}),
      });

      await renderDialog({ treeData: createDialogTreeData() });

      const drawer = container?.querySelector<HTMLElement>('[data-ui="content.ai-drawer"]');
      const separator = container?.querySelector<HTMLElement>(
        '[data-ui="content.ai-drawer.resize"]'
      );
      const expectedRight = 66;
      const expectedMax = 800 - expectedRight - AI_DRAWER_EDGE_GAP;

      expect(drawer?.style.right).toBe(`${expectedRight}px`);
      expect(drawer?.style.getPropertyValue('--sniptale-ai-drawer-right')).toBe(
        `${expectedRight}px`
      );
      expect(separator?.getAttribute('aria-valuemax')).toBe(String(expectedMax));

      act(() => {
        separator?.dispatchEvent(
          new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'End' })
        );
      });

      expect(drawer?.style.width).toBe(`${expectedMax}px`);
      expect(separator?.getAttribute('aria-valuenow')).toBe(String(expectedMax));
      expect(separator?.getAttribute('aria-valuemax')).toBe(String(expectedMax));

      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 600 });
      vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue({
        x: 542,
        y: 120,
        left: 542,
        top: 120,
        right: 592,
        bottom: 560,
        width: 50,
        height: 440,
        toJSON: () => ({}),
      });

      act(() => {
        window.dispatchEvent(new Event('resize'));
      });
      await act(async () => {
        await new Promise((resolve) => window.requestAnimationFrame(() => resolve(undefined)));
      });

      const narrowedMax = 600 - expectedRight - AI_DRAWER_EDGE_GAP;
      expect(drawer?.style.width).toBe(`${narrowedMax}px`);
      expect(separator?.getAttribute('aria-valuenow')).toBe(String(narrowedMax));
      expect(separator?.getAttribute('aria-valuemax')).toBe(String(narrowedMax));
    } finally {
      toolbar.remove();
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: originalHeight });
      vi.restoreAllMocks();
    }
  });

  it('computes available drawer width accounting for right inset and UI scale', () => {
    expect(resolveAIDrawerAvailableWidth({ viewportWidth: 800, rightInset: 66, uiScale: 1 })).toBe(
      726
    );
    expect(
      resolveAIDrawerAvailableWidth({ viewportWidth: 1000, rightInset: 66, uiScale: 1.25 })
    ).toBe(726);
    expect(resolveAIDrawerAvailableWidth({ viewportWidth: 1280, rightInset: 8, uiScale: 1 })).toBe(
      760
    );
  });

  it('keeps pointer resize active across the vertical toolbar dock threshold and clears data-resizing', async () => {
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    const toolbar = document.createElement('div');
    toolbar.setAttribute('data-ui', 'content.toolbar.root');
    document.body.appendChild(toolbar);

    const createPointerEvent = (
      type: 'pointerdown' | 'pointermove' | 'pointerup' | 'lostpointercapture',
      init: { pointerId: number; button?: number; clientX?: number }
    ) => {
      const event = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        button: init.button ?? 0,
        clientX: init.clientX ?? 0,
      });
      Object.defineProperty(event, 'pointerId', {
        configurable: true,
        value: init.pointerId,
      });
      return event;
    };

    try {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: 720 });
      vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue({
        x: 700,
        y: 120,
        left: 700,
        top: 120,
        right: 750,
        bottom: 560,
        width: 50,
        height: 440,
        toJSON: () => ({}),
      });

      await renderDialog({ treeData: createDialogTreeData() });

      const drawer = container?.querySelector<HTMLElement>('[data-ui="content.ai-drawer"]');
      const separator = container?.querySelector<HTMLElement>(
        '[data-ui="content.ai-drawer.resize"]'
      );
      expect(drawer).not.toBeNull();
      expect(separator).not.toBeNull();

      const captured = new Set<number>();
      const setPointerCapture = vi.fn((pointerId: number) => {
        captured.add(pointerId);
      });
      const hasPointerCapture = vi.fn((pointerId: number) => captured.has(pointerId));
      const releasePointerCapture = vi.fn((pointerId: number) => {
        if (!captured.delete(pointerId)) return;
        separator?.dispatchEvent(createPointerEvent('lostpointercapture', { pointerId }));
      });
      Object.defineProperties(separator!, {
        setPointerCapture: { configurable: true, value: setPointerCapture },
        hasPointerCapture: { configurable: true, value: hasPointerCapture },
        releasePointerCapture: { configurable: true, value: releasePointerCapture },
      });

      expect(drawer?.style.right).toBe(`${AI_DRAWER_EDGE_GAP}px`);
      expect(drawer?.style.width).toBe('460px');
      expect(drawer?.getAttribute('data-resizing')).toBeNull();

      act(() => {
        separator?.dispatchEvent(
          createPointerEvent('pointerdown', { pointerId: 7, button: 0, clientX: 812 })
        );
      });
      expect(setPointerCapture).toHaveBeenCalledWith(7);
      expect(drawer?.getAttribute('data-resizing')).toBe('true');

      // Drag left across the floating vertical toolbar overlap threshold so dock.right shifts.
      act(() => {
        separator?.dispatchEvent(createPointerEvent('pointermove', { pointerId: 7, clientX: 712 }));
      });
      expect(drawer?.style.right).toBe('588px');
      expect(drawer?.style.width).toBe('560px');
      expect(drawer?.getAttribute('data-resizing')).toBe('true');
      expect(releasePointerCapture).not.toHaveBeenCalled();

      // Continue dragging in the same gesture after the dock shift.
      act(() => {
        separator?.dispatchEvent(createPointerEvent('pointermove', { pointerId: 7, clientX: 672 }));
      });
      expect(drawer?.style.width).toBe('600px');
      expect(drawer?.getAttribute('data-resizing')).toBe('true');

      act(() => {
        separator?.dispatchEvent(createPointerEvent('pointerup', { pointerId: 7, clientX: 672 }));
      });
      expect(releasePointerCapture).toHaveBeenCalledTimes(1);
      expect(releasePointerCapture).toHaveBeenCalledWith(7);
      expect(drawer?.getAttribute('data-resizing')).toBeNull();
      expect(drawer?.style.width).toBe('600px');
      expect(drawer?.style.right).toBe('588px');
      expect(separator?.getAttribute('aria-valuenow')).toBe('600');
      expect(separator?.getAttribute('aria-valuemax')).toBe('684');
    } finally {
      toolbar.remove();
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: originalHeight });
      vi.restoreAllMocks();
    }
  });

  it('resets resizing state on open gate close while preserving valid width', async () => {
    const originalWidth = window.innerWidth;
    const createPointerEvent = (
      type: 'pointerdown' | 'pointermove' | 'pointerup' | 'lostpointercapture',
      init: { pointerId: number; button?: number; clientX?: number }
    ) => {
      const event = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        button: init.button ?? 0,
        clientX: init.clientX ?? 0,
      });
      Object.defineProperty(event, 'pointerId', {
        configurable: true,
        value: init.pointerId,
      });
      return event;
    };

    function ResizeGateHarness({ open }: { open: boolean }) {
      const drawerRef = useRef<HTMLDivElement | null>(null);
      const resize = useAIDrawerResize(drawerRef, open, 1, AI_DRAWER_EDGE_GAP);
      return (
        <div
          ref={drawerRef}
          data-ui="test.ai-drawer"
          data-resizing={resize.isResizing ? 'true' : undefined}
          style={{ width: `${resize.width}px` }}
        >
          <div
            data-ui="test.ai-drawer.resize"
            onPointerDown={resize.onPointerDown}
            onPointerMove={resize.onPointerMove}
            onPointerUp={resize.onPointerUp}
            onPointerCancel={resize.onPointerCancel}
            onLostPointerCapture={resize.onLostPointerCapture}
          />
        </div>
      );
    }

    try {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);

      await act(async () => {
        root?.render(<ResizeGateHarness open />);
      });

      const drawer = container.querySelector<HTMLElement>('[data-ui="test.ai-drawer"]');
      const separator = container.querySelector<HTMLElement>('[data-ui="test.ai-drawer.resize"]');
      expect(drawer).not.toBeNull();
      expect(separator).not.toBeNull();

      const captured = new Set<number>();
      const setPointerCapture = vi.fn((pointerId: number) => {
        captured.add(pointerId);
      });
      const hasPointerCapture = vi.fn((pointerId: number) => captured.has(pointerId));
      const releasePointerCapture = vi.fn((pointerId: number) => {
        if (!captured.delete(pointerId)) return;
        separator?.dispatchEvent(createPointerEvent('lostpointercapture', { pointerId }));
      });
      Object.defineProperties(separator!, {
        setPointerCapture: { configurable: true, value: setPointerCapture },
        hasPointerCapture: { configurable: true, value: hasPointerCapture },
        releasePointerCapture: { configurable: true, value: releasePointerCapture },
      });

      // Closing while a gesture is active resets data-resizing, releases capture, and restores origin width.
      act(() => {
        separator?.dispatchEvent(
          createPointerEvent('pointerdown', { pointerId: 3, button: 0, clientX: 800 })
        );
        separator?.dispatchEvent(createPointerEvent('pointermove', { pointerId: 3, clientX: 720 }));
      });
      expect(drawer?.getAttribute('data-resizing')).toBe('true');
      expect(drawer?.style.width).toBe('540px');

      await act(async () => {
        root?.render(<ResizeGateHarness open={false} />);
      });
      expect(drawer?.getAttribute('data-resizing')).toBeNull();
      expect(releasePointerCapture).toHaveBeenCalledWith(3);
      expect(drawer?.style.width).toBe('460px');

      // Reopen, commit a valid width, then close idle: valid width is preserved.
      await act(async () => {
        root?.render(<ResizeGateHarness open />);
      });
      act(() => {
        separator?.dispatchEvent(
          createPointerEvent('pointerdown', { pointerId: 4, button: 0, clientX: 800 })
        );
        separator?.dispatchEvent(createPointerEvent('pointermove', { pointerId: 4, clientX: 740 }));
        separator?.dispatchEvent(createPointerEvent('pointerup', { pointerId: 4, clientX: 740 }));
      });
      expect(drawer?.getAttribute('data-resizing')).toBeNull();
      expect(drawer?.style.width).toBe('520px');

      await act(async () => {
        root?.render(<ResizeGateHarness open={false} />);
      });
      expect(drawer?.getAttribute('data-resizing')).toBeNull();
      expect(drawer?.style.width).toBe('520px');
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth });
      vi.restoreAllMocks();
    }
  });

  it('ignores Escape during IME composition without closing, stopping voice, or discarding review', async () => {
    const onClose = vi.fn();
    const onStopVoice = vi.fn();
    const onDiscardReview = vi.fn();

    await renderDialog({ onClose, onStopVoice, onDiscardReview, voiceActive: true });

    const composingEscape = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Escape',
      isComposing: true,
    });

    act(() => {
      container?.querySelector('[data-ui="content.ai-drawer"]')?.dispatchEvent(composingEscape);
    });

    expect(composingEscape.defaultPrevented).toBe(false);
    expect(onStopVoice).not.toHaveBeenCalled();
    expect(onDiscardReview).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});

it('keeps the parent and voice session when the template list consumes Escape', async () => {
  const onClose = vi.fn();
  const onStopVoice = vi.fn();
  await renderDialog({
    onClose,
    onStopVoice,
    voiceActive: true,
    promptField: (
      <AIModalPromptTemplatePicker
        disabled={false}
        isLoading={false}
        onSelectTemplate={vi.fn(async () => undefined)}
        templates={[{ id: 'template-1', name: 'Rewrite', content: 'Rewrite', enabled: true }]}
      />
    ),
  });
  const trigger = container?.querySelector<HTMLButtonElement>(
    '[data-ui="ai-modal.template-picker"] button[aria-haspopup="listbox"]'
  );
  expect(trigger).not.toBeNull();
  await act(async () => trigger?.click());
  const option = document.querySelector<HTMLElement>('[role="option"]');
  expect(option).not.toBeNull();
  const search = document.querySelector<HTMLInputElement>('[role="combobox"]');
  expect(document.activeElement).toBe(search);
  await act(async () => {
    search?.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' })
    );
  });
  expect(document.querySelector('[role="option"]')).toBeNull();
  expect(trigger?.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(trigger);
  expect(onStopVoice).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  act(() =>
    trigger?.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' })
    )
  );
  expect(onStopVoice).toHaveBeenCalledTimes(1);
  expect(onClose).not.toHaveBeenCalled();
});
