// @vitest-environment jsdom

import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../voice-input/button', () => ({
  ContentVoiceInputButton: (props: { appearance?: string; disabled: boolean; onStart(): void }) => (
    <button
      data-appearance={props.appearance ?? 'default'}
      data-ui="content.ai-modal.prompt-voice-input"
      disabled={props.disabled}
      onClick={props.onStart}
      type="button"
    >
      voice
    </button>
  ),
}));

import { translate } from '../../../../../platform/i18n';
import { AIModalPromptField } from './prompt-field';

let container: HTMLDivElement;
let root: Root;
const setPrompt = vi.fn();
const start = vi.fn();
const stop = vi.fn();
const cancel = vi.fn();
const submit = vi.fn();
const textareaRef: { current: HTMLTextAreaElement | null } = { current: null };

function createState(
  args: { active?: boolean; pending?: boolean; caretPosition?: number | null; error?: boolean } = {}
): ComponentProps<typeof AIModalPromptField> {
  return {
    disabled: false,
    handleKeyDown: vi.fn(),
    handleResizeStart: vi.fn(),
    isResizing: false,
    onSelectTemplate: vi.fn(async () => undefined),
    prompt: 'Keep suffix',
    setPrompt,
    textareaRef,
    templates: [],
    templatesLoading: false,
    voice: {
      actions: { start, stop, cancel },
      state: {
        active: args.active ?? false,
        pending: args.pending ?? false,
        audioLevel: 0,
        caretPosition: args.caretPosition ?? null,
        errorCode: args.error ? 'runtime' : null,
        phase: args.active ? 'listening' : 'idle',
      },
    },
  };
}

function renderField(state = createState(), disabled = false) {
  act(() => {
    root.render(<AIModalPromptField {...state} disabled={disabled} />);
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  setPrompt.mockClear();
  start.mockClear();
  stop.mockClear();
  cancel.mockClear();
  submit.mockClear();
  textareaRef.current = null;
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('AI Modal prompt voice control', () => {
  it('starts at the current caret without moving it on microphone interaction', () => {
    renderField();
    const textarea = container.querySelector<HTMLTextAreaElement>('#ai-prompt');
    textarea?.setSelectionRange(4, 4);

    act(() => {
      container
        .querySelector<HTMLButtonElement>('[data-ui="content.ai-modal.prompt-voice-input"]')
        ?.click();
    });

    expect(start).toHaveBeenCalledWith('Keep suffix', 4);
    expect(
      container
        .querySelector('[data-ui="content.ai-modal.prompt-voice-input"]')
        ?.getAttribute('data-appearance')
    ).toBe('default');
  });

  it.each([{ active: true }, { pending: true }])(
    'cancels recognition before manual input (%j)',
    (state) => {
      renderField(createState(state));
      const textarea = container.querySelector<HTMLTextAreaElement>('#ai-prompt');

      act(() => {
        const valueSetter = Object.getOwnPropertyDescriptor(
          HTMLTextAreaElement.prototype,
          'value'
        )?.set;
        valueSetter?.call(textarea, 'Manual value');
        textarea?.dispatchEvent(new Event('input', { bubbles: true }));
      });

      expect(cancel).toHaveBeenCalledTimes(1);
      expect(setPrompt).toHaveBeenCalledWith('Manual value');
    }
  );

  it('restores the streamed caret and exposes errors accessibly', () => {
    renderField(createState({ caretPosition: 6, error: true }));
    const textarea = container.querySelector<HTMLTextAreaElement>('#ai-prompt');

    expect(textarea?.selectionStart).toBe(6);
    expect(textarea?.classList.contains('sniptale-ai-modal-prompt-textarea')).toBe(true);
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(textarea?.getAttribute('aria-describedby')).toContain(
      container.querySelector('[role="alert"]')?.id
    );
  });

  it('removes composer actions while the prompt is disabled', () => {
    renderField(createState(), true);

    expect(
      container.querySelector<HTMLButtonElement>('[data-ui="content.ai-modal.prompt-voice-input"]')
    ).toBeNull();
    expect(container.querySelector('.sniptale-ai-modal-prompt-submit')).toBeNull();
  });

  it('renders a passive Enter hint next to voice input without a composer submit button', () => {
    renderField();
    expect(container.querySelector('.sniptale-ai-modal-prompt-submit-hint')).not.toBeNull();
    expect(container.querySelector('.sniptale-ai-modal-prompt-submit')).toBeNull();
    expect(submit).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain('Ctrl+Enter');
  });

  it('grows the prompt until five compact lines and then enables internal scrolling', () => {
    renderField();
    const textarea = container.querySelector<HTMLTextAreaElement>('#ai-prompt');
    if (!textarea) throw new Error('Expected prompt textarea');
    Object.defineProperty(textarea, 'scrollHeight', { configurable: true, value: 180 });

    act(() => {
      const valueSetter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value'
      )?.set;
      valueSetter?.call(textarea, 'A long prompt');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });

    expect(textarea.style.height).toBe('120px');
    expect(textarea.style.overflowY).toBe('auto');
  });

  it('resizes on drawer-only width changes without height feedback loops', async () => {
    let resizeCallback: ResizeObserverCallback | null = null;
    let observerInstance: ResizeObserver | null = null;
    const observedElements = new Set<Element>();

    function MockResizeObserver(callback: ResizeObserverCallback): ResizeObserver {
      resizeCallback = callback;
      const instance: ResizeObserver = {
        observe(target: Element): void {
          observedElements.add(target);
        },
        unobserve(target: Element): void {
          observedElements.delete(target);
        },
        disconnect(): void {
          observedElements.clear();
        },
      };
      observerInstance = instance;
      return instance;
    }

    vi.stubGlobal('ResizeObserver', MockResizeObserver);

    let drawerWidth = 760;
    container.className = 'sniptale-ai-drawer';
    Object.defineProperty(container, 'clientWidth', {
      configurable: true,
      get: () => drawerWidth,
    });
    Object.defineProperty(container, 'clientHeight', {
      configurable: true,
      value: 720,
    });
    vi.spyOn(container, 'getBoundingClientRect').mockImplementation(() => ({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: drawerWidth,
      bottom: 720,
      width: drawerWidth,
      height: 720,
      toJSON: () => ({}),
    }));

    const flushFrame = async () => {
      await act(async () => {
        await new Promise((resolve) => window.requestAnimationFrame(() => resolve(undefined)));
      });
    };

    const emitResize = (entries: Array<{ target: Element; width: number; height: number }>) => {
      if (!resizeCallback || !observerInstance) {
        throw new Error('Expected ResizeObserver to be registered');
      }
      const mapped = entries.map(
        ({ target, width, height }) =>
          ({
            target,
            borderBoxSize: [{ inlineSize: width, blockSize: height }],
            contentBoxSize: [{ inlineSize: width, blockSize: height }],
            contentRect: {
              x: 0,
              y: 0,
              top: 0,
              left: 0,
              right: width,
              bottom: height,
              width,
              height,
              toJSON: () => ({}),
            },
            devicePixelContentBoxSize: [],
          }) as unknown as ResizeObserverEntry
      );
      resizeCallback(mapped, observerInstance);
    };

    renderField();
    const textarea = container.querySelector<HTMLTextAreaElement>('#ai-prompt');
    const composerBox = container.querySelector<HTMLElement>('.sniptale-ai-drawer-composer-box');
    if (!textarea || !composerBox) {
      throw new Error('Expected prompt textarea and composer box');
    }

    expect(observedElements.has(container)).toBe(true);
    expect(observedElements.has(composerBox)).toBe(true);
    expect(textarea.style.height).toBe('60px');
    expect(textarea.style.overflowY).toBe('hidden');

    let scrollHeightReads = 0;
    Object.defineProperty(textarea, 'scrollHeight', {
      configurable: true,
      get: () => {
        scrollHeightReads += 1;
        if (drawerWidth <= 360) return 168;
        if (drawerWidth <= 480) return 92;
        return 42;
      },
    });

    // Narrow drawer 760 -> 360 without window resize or prompt changes.
    drawerWidth = 360;
    emitResize([
      { target: container, width: 360, height: 720 },
      { target: composerBox, width: 336, height: 96 },
    ]);
    await flushFrame();

    expect(textarea.style.height).toBe('120px');
    expect(textarea.style.overflowY).toBe('auto');

    // Height-only changes on the composer box must not trigger a ResizeObserver feedback loop.
    const readsAfterNarrow = scrollHeightReads;
    emitResize([{ target: composerBox, width: 336, height: 156 }]);
    await flushFrame();
    expect(scrollHeightReads).toBe(readsAfterNarrow);

    // Intermediate width preserves 60-120px autosize without a scrollbar when content fits.
    drawerWidth = 480;
    emitResize([{ target: container, width: 480, height: 720 }]);
    await flushFrame();
    expect(textarea.style.height).toBe('92px');
    expect(textarea.style.overflowY).toBe('hidden');

    // Widening back to 760 shrinks back to 60px with overflow hidden.
    drawerWidth = 760;
    emitResize([{ target: container, width: 760, height: 720 }]);
    await flushFrame();
    expect(textarea.style.height).toBe('60px');
    expect(textarea.style.overflowY).toBe('hidden');
  });

  it('keeps a screen-reader instruction label associated with the prompt textarea', () => {
    renderField();
    const label = container.querySelector<HTMLLabelElement>(
      '[data-ui="content.ai-drawer.prompt-label"]'
    );
    const textarea = container.querySelector<HTMLTextAreaElement>('#ai-prompt');

    expect(label).not.toBeNull();
    expect(label?.classList.contains('sr-only')).toBe(true);
    expect(label?.htmlFor).toBe(textarea?.id);
    expect(label?.textContent).toBe(translate('aiModal.promptLabel'));
  });
});
