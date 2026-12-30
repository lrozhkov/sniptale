// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { ReviewCursorHistoryCapability } from '../../features/video/review/advanced/cursor-appearance';
import type { QuickEditCursorAppearance } from '../../features/video/review/advanced/types';
import { InspectorLayout } from '../../ui/compact-inspector-controls/layout';
import { ReviewCursorAppearanceEditor } from './cursor-appearance-editor';

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: vi.fn((key: string) => key),
}));

vi.mock('../../features/video/project/cursor-motion/paint', () => ({
  appleCursorDataUrl: (shape: string) => `data:image/png;base64,${shape}`,
}));

function mountEditor(args: {
  initial?: QuickEditCursorAppearance | undefined;
  capability: ReviewCursorHistoryCapability;
  onChange?: (next: QuickEditCursorAppearance) => void;
  onRetry?: () => void;
}) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let latest = args.initial;
  const onChange = vi.fn((next: QuickEditCursorAppearance) => {
    latest = next;
    args.onChange?.(next);
  });

  function Harness({ capability }: { capability: ReviewCursorHistoryCapability }) {
    const [value, setValue] = useState<QuickEditCursorAppearance | undefined>(args.initial);
    return (
      <InspectorLayout>
        <ReviewCursorAppearanceEditor
          value={value}
          capability={capability}
          onChange={(next) => {
            setValue(next);
            onChange(next);
          }}
          onRetry={args.onRetry}
        />
      </InspectorLayout>
    );
  }

  act(() => root.render(<Harness capability={args.capability} />));
  return {
    host,
    onChange,
    latest: () => latest,
    rerender: (capability: ReviewCursorHistoryCapability) =>
      act(() => root.render(<Harness capability={capability} />)),
    button: (label: string) => {
      const match = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
        (node) => node.getAttribute('aria-label') === label || node.textContent === label
      );
      if (!match) throw new Error(`Missing button: ${label}`);
      return match;
    },
    cleanup: () => {
      act(() => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    },
  };
}

it('shows recorded, dynamic, and fixed modes on separable history without writing defaults on mount', () => {
  const ready: ReviewCursorHistoryCapability = {
    status: 'ready',
    hasRecordedTrack: true,
    embeddedFallback: false,
    canRenderRecordedOverlay: true,
  };
  const view = mountEditor({ capability: ready });
  try {
    expect(view.onChange).not.toHaveBeenCalled();
    const root = view.host.querySelector('[data-ui="gallery.videoReview.cursorAppearanceEditor"]')!;
    expect(root.closest('details')).toBeNull();
    const preview = () =>
      view.host.querySelector('[data-ui="gallery.videoReview.cursorAppearancePreview"] img');
    expect(preview()).toBeNull();
    expect(root.getAttribute('data-cursor-history-status')).toBe('ready');
    expect(root.getAttribute('data-cursor-recorded-supported')).toBe('true');
    expect(
      view.host.querySelector('[data-ui="gallery.videoReview.cursorAppearanceMode"]')
    ).not.toBeNull();
    expect(view.host.querySelector('[data-ui="gallery.videoReview.cursorStyleFields"]')).toBeNull();

    act(() => view.button('gallery.videoReview.cursorAppearanceDynamic').click());
    expect(view.latest()).toEqual({
      mode: 'dynamic',
      set: 'apple',
      shape: 'arrow',
      size: 48,
      color: '#000000',
      outline: '#ffffff',
      shadow: true,
    });
    expect(
      view.host.querySelector('[data-ui="gallery.videoReview.cursorAppearanceDynamicHint"]')
    ).not.toBeNull();
    expect(
      view.host.querySelector('[aria-label="gallery.videoReview.cursorShapePointer"]')
    ).toBeNull();

    act(() => view.button('gallery.videoReview.cursorAppearanceFixed').click());
    expect(view.latest()?.mode).toBe('fixed');
    act(() => view.button('gallery.videoReview.cursorShapePointer').click());
    expect(view.latest()?.shape).toBe('pointer');
    expect(preview()?.getAttribute('src')).toBe('data:image/png;base64,pointer');
    act(() => view.button('gallery.videoReview.cursorAppearanceDynamic').click());
    expect(preview()?.getAttribute('src')).toBe('data:image/png;base64,arrow');
    act(() => view.button('gallery.videoReview.cursorAppearanceRecorded').click());
    expect(preview()).toBeNull();
    act(() => view.button('gallery.videoReview.cursorAppearanceFixed').click());
    expect(view.latest()?.shape).toBe('pointer');
    expect(preview()?.getAttribute('src')).toBe('data:image/png;base64,pointer');
  } finally {
    view.cleanup();
  }
});

it('shows only fixed style controls on imported video without unavailable recorded modes', () => {
  const imported: ReviewCursorHistoryCapability = {
    status: 'none',
    hasRecordedTrack: false,
    embeddedFallback: false,
    canRenderRecordedOverlay: false,
  };
  const view = mountEditor({ capability: imported });
  try {
    expect(view.onChange).not.toHaveBeenCalled();
    expect(
      view.host.querySelector('[data-ui="gallery.videoReview.cursorAppearanceMode"]')
    ).toBeNull();
    expect(
      view.host.querySelector('[data-ui="gallery.videoReview.cursorAppearanceEmbeddedNotice"]')
    ).toBeNull();
    expect(
      view.host.querySelector('[data-ui="gallery.videoReview.cursorStyleFields"]')
    ).not.toBeNull();

    act(() => view.button('gallery.videoReview.cursorShapeGrab').click());
    expect(view.latest()).toMatchObject({ mode: 'fixed', shape: 'grab', set: 'apple' });
  } finally {
    view.cleanup();
  }
});

it('explains embedded-fallback and permits fixed style for manual clips without recorded modes', () => {
  const embedded: ReviewCursorHistoryCapability = {
    status: 'none',
    hasRecordedTrack: false,
    embeddedFallback: true,
    canRenderRecordedOverlay: false,
  };
  const view = mountEditor({ capability: embedded });
  try {
    expect(view.onChange).not.toHaveBeenCalled();
    const root = view.host.querySelector('[data-ui="gallery.videoReview.cursorAppearanceEditor"]')!;
    expect(root.getAttribute('data-cursor-history-status')).toBe('embedded-fallback');
    expect(
      view.host.querySelector('[data-ui="gallery.videoReview.cursorAppearanceMode"]')
    ).toBeNull();
    expect(
      view.host.querySelector('[data-ui="gallery.videoReview.cursorAppearanceEmbeddedNotice"]')
    ).not.toBeNull();

    act(() => view.button('gallery.videoReview.cursorShapeText').click());
    expect(view.latest()).toMatchObject({ mode: 'fixed', shape: 'text' });
  } finally {
    view.cleanup();
  }
});

it('preserves chosen mode across loading, partial, and unavailable history states with retry', () => {
  const retry = vi.fn();
  const initial: QuickEditCursorAppearance = {
    mode: 'dynamic',
    set: 'apple',
    shape: 'arrow',
    size: 56,
    color: '#112233',
    outline: '#ffffff',
    shadow: false,
  };
  const view = mountEditor({
    initial,
    capability: {
      status: 'loading',
      hasRecordedTrack: true,
      embeddedFallback: false,
      canRenderRecordedOverlay: true,
    },
    onRetry: retry,
  });
  try {
    expect(view.onChange).not.toHaveBeenCalled();
    expect(
      view.button('gallery.videoReview.cursorAppearanceDynamic').getAttribute('aria-pressed')
    ).toBe('true');
    expect(
      view.host.querySelector('[data-ui="gallery.videoReview.cursorAppearanceHistoryNotice"]')
        ?.textContent
    ).toContain('gallery.videoReview.cursorAppearanceHistoryLoading');

    view.rerender({
      status: 'partial',
      hasRecordedTrack: true,
      embeddedFallback: false,
      canRenderRecordedOverlay: true,
    });
    expect(view.onChange).not.toHaveBeenCalled();
    expect(
      view.host.querySelector('[data-ui="gallery.videoReview.cursorAppearanceHistoryNotice"]')
        ?.textContent
    ).toContain('gallery.videoReview.cursorAppearanceHistoryPartial');

    view.rerender({
      status: 'unavailable',
      hasRecordedTrack: true,
      embeddedFallback: false,
      canRenderRecordedOverlay: true,
    });
    expect(view.onChange).not.toHaveBeenCalled();
    expect(
      view.button('gallery.videoReview.cursorAppearanceDynamic').getAttribute('aria-pressed')
    ).toBe('true');
    act(() => view.button('gallery.videoReview.retry').click());
    expect(retry).toHaveBeenCalledTimes(1);
  } finally {
    view.cleanup();
  }
});

it('shows incomplete history and retry with recorded controls disabled', () => {
  const retry = vi.fn();
  const view = mountEditor({
    capability: {
      status: 'partial',
      hasRecordedTrack: false,
      embeddedFallback: false,
      canRenderRecordedOverlay: false,
    },
    onRetry: retry,
  });
  try {
    const root = view.host.querySelector('[data-ui="gallery.videoReview.cursorAppearanceEditor"]')!;
    expect(view.onChange).not.toHaveBeenCalled();
    expect(root.getAttribute('data-cursor-history-status')).toBe('partial');
    expect(root.getAttribute('data-cursor-recorded-supported')).toBe('false');
    expect(
      view.host.querySelector('[data-ui="gallery.videoReview.cursorAppearanceMode"]')
    ).toBeNull();
    expect(
      view.host.querySelector('[data-ui="gallery.videoReview.cursorAppearanceHistoryNotice"]')
        ?.textContent
    ).toContain('gallery.videoReview.cursorAppearanceHistoryPartial');
    expect(
      view.host.querySelector('[data-ui="gallery.videoReview.cursorStyleFields"]')
    ).not.toBeNull();

    view.rerender({
      status: 'unavailable',
      hasRecordedTrack: false,
      embeddedFallback: false,
      canRenderRecordedOverlay: false,
    });
    expect(view.onChange).not.toHaveBeenCalled();
    expect(root.getAttribute('data-cursor-history-status')).toBe('unavailable');
    expect(
      view.host.querySelector('[data-ui="gallery.videoReview.cursorAppearanceMode"]')
    ).toBeNull();
    expect(
      view.host.querySelector('[data-ui="gallery.videoReview.cursorAppearanceHistoryNotice"]')
        ?.textContent
    ).toContain('gallery.videoReview.cursorAppearanceHistoryUnavailable');
    act(() => view.button('gallery.videoReview.retry').click());
    expect(retry).toHaveBeenCalledTimes(1);
  } finally {
    view.cleanup();
  }
});
