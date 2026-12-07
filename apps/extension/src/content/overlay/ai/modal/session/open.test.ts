// @vitest-environment jsdom

import { act, createElement, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAIModalOpenBootstrapEffect } from './open';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function OpenBootstrapHarness({
  initialPrompt = '',
  isOpen,
  lastPrompt = '',
}: {
  initialPrompt?: string;
  isOpen: boolean;
  lastPrompt?: string;
}) {
  const bootedWhileOpenRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [prompt, setPrompt] = useState(initialPrompt);

  useAIModalOpenBootstrapEffect({
    bootedWhileOpenRef,
    isOpen,
    lastPrompt,
    prompt,
    setPrompt,
    textareaRef,
  });

  return createElement('textarea', {
    ref: textareaRef,
    value: prompt,
    onChange: (event: { target: { value: string } }) => setPrompt(event.target.value),
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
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

describe('useAIModalOpenBootstrapEffect', () => {
  it('restores lastPrompt and still focuses the textarea after 100ms', () => {
    act(() => {
      root?.render(
        createElement(OpenBootstrapHarness, { isOpen: true, lastPrompt: 'Restored prompt' })
      );
    });

    const textarea = container?.querySelector('textarea');
    expect(textarea).not.toBeNull();
    expect(textarea?.value).toBe('Restored prompt');

    act(() => {
      vi.advanceTimersByTime(100);
    });

    expect(document.activeElement).toBe(textarea);
  });

  it('cancels the pending focus timeout when closed before 100ms', () => {
    act(() => {
      root?.render(
        createElement(OpenBootstrapHarness, { isOpen: true, lastPrompt: 'Restored prompt' })
      );
    });

    const textarea = container?.querySelector('textarea');
    expect(textarea).not.toBeNull();

    act(() => {
      root?.render(
        createElement(OpenBootstrapHarness, { isOpen: false, lastPrompt: 'Restored prompt' })
      );
    });

    act(() => {
      vi.advanceTimersByTime(100);
    });

    expect(document.activeElement).not.toBe(textarea);
  });

  it('does not steal focus when the user has already focused another control in the AI drawer', () => {
    function DrawerFocusHarness() {
      const bootedWhileOpenRef = useRef(false);
      const textareaRef = useRef<HTMLTextAreaElement | null>(null);
      const [prompt, setPrompt] = useState('');

      useAIModalOpenBootstrapEffect({
        bootedWhileOpenRef,
        isOpen: true,
        lastPrompt: '',
        prompt,
        setPrompt,
        textareaRef,
      });

      return createElement(
        'aside',
        { 'data-ui': 'content.ai-drawer' },
        createElement('textarea', {
          ref: textareaRef,
          value: prompt,
          onChange: (event: { target: { value: string } }) => setPrompt(event.target.value),
        }),
        createElement('button', { type: 'button', 'data-ui': 'ai-modal.template-picker' }, 'Pick')
      );
    }

    act(() => {
      root?.render(createElement(DrawerFocusHarness));
    });

    const picker = container?.querySelector<HTMLButtonElement>(
      '[data-ui="ai-modal.template-picker"]'
    );
    expect(picker).not.toBeNull();
    picker?.focus();
    expect(document.activeElement).toBe(picker);

    act(() => {
      vi.advanceTimersByTime(100);
    });

    expect(document.activeElement).toBe(picker);
  });
});
