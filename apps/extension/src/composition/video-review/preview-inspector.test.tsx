// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ReviewPreviewInspector, useReviewPreviewInspector } from './preview-inspector';
import {
  createReviewPreviewPerformance,
  type PreviewDiagnosticReport,
} from './preview-performance';
import { DEFAULT_QUICK_PREVIEW_PREFERENCES } from '../../features/video/preview/quick-preferences';
import en from '../../platform/i18n/catalogs/en.json';
import ru from '../../platform/i18n/catalogs/ru.json';

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

it('shows 30 FPS by default and actual raster, commits local settings and offers session-only retry', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onChange = vi.fn(),
    onReset = vi.fn(),
    onRetry = vi.fn();
  const render = (disabled = false) =>
    act(() =>
      root.render(
        <ReviewPreviewInspector
          preferences={{ ...DEFAULT_QUICK_PREVIEW_PREFERENCES }}
          status="session-only"
          rendererStatus={{ backend: 'legacy', fallback: 'unavailable' }}
          actualRaster={{ width: 405, height: 720 }}
          disabled={disabled}
          onChange={onChange}
          onReset={onReset}
          onRetry={onRetry}
        />
      )
    );
  try {
    render();
    const help = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.previewHelp"] button'
    )!;
    const details = help.closest('details')!;
    expect(details.open).toBe(false);
    act(() => details.querySelector('summary')!.click());
    const expanded = (visible: boolean) => {
      expect(help.getAttribute('aria-expanded')).toBe(String(visible));
      const id = help.getAttribute('aria-describedby');
      expect(Boolean(id && document.getElementById(id))).toBe(visible);
    };
    const hover = (type: string, pointerType = 'mouse') => {
      act(() => {
        help.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { pointerType }));
      });
    };
    hover('pointerover', 'touch');
    expanded(false);
    hover('pointerover');
    expanded(true);
    hover('pointerout');
    expanded(false);
    act(() => help.click());
    hover('pointerout');
    expanded(true);
    act(() => {
      help.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expanded(false);
    act(() => help.focus());
    expanded(true);
    act(() => help.blur());
    expanded(false);
    expect(details.querySelector('summary')?.textContent).toBe(
      'gallery.videoReview.previewRendererDiagnostics'
    );
    expect(details.open).toBe(true);
    const fallback = host.querySelector('[role="status"].review-inspector-notice')!;
    expect(fallback.textContent).toBe('editor.scene.previewRendererUnavailable');
    expect(fallback.closest('details')).toBeNull();
    expect(host.textContent).toContain('405 × 720');
    const actual = host.querySelector('[aria-label="gallery.videoReview.previewActualRaster"]')!;
    const resolution = host.querySelector('[aria-label="gallery.videoReview.previewResolution"]')!;
    expect(
      resolution.compareDocumentPosition(actual) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    const frameRate = host.querySelector('[aria-label="gallery.videoReview.previewFrameRate"]')!;
    const paused = host.querySelector('[aria-label="gallery.videoReview.previewPaused"]')!;
    for (const [before, after] of [
      [actual, frameRate],
      [frameRate, paused],
      [paused, details],
    ] as const) {
      expect(before.closest('details')).toBeNull();
      expect(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(actual.closest('.sniptale-parameter-row')?.textContent).toContain(
      'gallery.videoReview.previewActualRaster'
    );
    expect(actual.closest('.sniptale-parameter-row')?.querySelector('[aria-haspopup]')).toBeNull();
    expect(host.textContent?.match(/gallery.videoReview.previewCurrent/g)).toHaveLength(1);
    expect(host.textContent).toContain('≤ 30 FPS');
    const select = host.querySelector<HTMLButtonElement>(
      'button[aria-haspopup="listbox"][aria-label="gallery.videoReview.previewResolution"]'
    )!;
    act(() => select.click());
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((node) =>
      node.textContent?.includes('720p')
    )!;
    expect(option).toBeDefined();
    await act(async () => {
      option.click();
      await Promise.resolve();
    });
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ rasterPreset: '720p' });
    const chooseSelect = async (ariaLabel: string, label: string) => {
      act(() =>
        host
          .querySelector<HTMLButtonElement>(
            `button[aria-haspopup="listbox"][aria-label="${ariaLabel}"]`
          )!
          .click()
      );
      const choice = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
        (node) => node.textContent === label
      )!;
      expect(choice).toBeDefined();
      await act(async () => {
        choice.click();
        await Promise.resolve();
      });
    };
    const chooseSegment = (groupLabel: string, optionLabel: string) => {
      const group = host.querySelector<HTMLElement>(`[role="group"][aria-label="${groupLabel}"]`)!;
      expect(group).not.toBeNull();
      const choice = group.querySelector<HTMLButtonElement>(`button[aria-label="${optionLabel}"]`)!;
      expect(choice).not.toBeNull();
      act(() => choice.click());
    };
    chooseSegment('editor.scene.previewRenderer', 'editor.scene.previewRendererLegacy');
    expect(onChange).toHaveBeenLastCalledWith({ renderer: 'legacy' });
    await chooseSelect('gallery.videoReview.previewFrameRate', '≤ 15 FPS');
    expect(onChange).toHaveBeenLastCalledWith({ frameRate: '15' });
    chooseSegment('gallery.videoReview.previewPaused', 'gallery.videoReview.previewPausedDetailed');
    expect(onChange).toHaveBeenLastCalledWith({ pausedQuality: 'detailed' });
    const showFrameRate = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.previewShowFrameRate"] button[role="switch"]'
    )!;
    expect(showFrameRate).not.toBeNull();
    expect(showFrameRate.getAttribute('aria-label')).toBe(
      'gallery.videoReview.previewShowFrameRate'
    );
    expect(showFrameRate.getAttribute('aria-checked')).toBe('false');
    act(() => showFrameRate.click());
    expect(onChange).toHaveBeenLastCalledWith({ showFrameRate: true });

    const button = (key: string) =>
      host.querySelector<HTMLButtonElement>(`[aria-label="gallery.videoReview.${key}"]`)!;
    act(() => {
      button('previewReset').click();
      button('retry').click();
    });
    expect(onReset).toHaveBeenCalledOnce();
    expect(onRetry).toHaveBeenCalledOnce();
    render(true);
    expect([...host.querySelectorAll('button')].every((node) => node.disabled)).toBe(true);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('shows the raster as frames arrive and resets both preview preferences and workspace color', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  const host = document.createElement('div');
  const root = createRoot(host);
  const resetPreferences = vi.fn(async () => {});
  const resetWorkspaceColor = vi.fn();
  let publishRaster: ReturnType<typeof useReviewPreviewInspector>['setRaster'];

  function Preview({ canReset }: { canReset: boolean }) {
    const binding = useReviewPreviewInspector({
      preferences: {
        preferences: DEFAULT_QUICK_PREVIEW_PREFERENCES,
        status: 'ready',
        change: vi.fn(async () => {}),
        reset: resetPreferences,
        retry: vi.fn(async () => {}),
      },
      rendererStatus: null,
      workspaceColor: {
        theme: 'light',
        canReset,
        value: '#F3F0EC',
        style: {},
        preview: vi.fn(),
        cancel: vi.fn(),
        change: vi.fn(),
        reset: resetWorkspaceColor,
      },
    });
    publishRaster = binding.setRaster;
    return binding.inspector;
  }

  try {
    act(() => root.render(<Preview canReset={false} />));
    const automaticSelector = '[aria-label="gallery.videoReview.workspaceColorAutomatic"]';
    expect(host.querySelector(automaticSelector)).toBeNull();
    expect(host.querySelector('[data-ui="gallery.videoReview.previewActions"]')).toBeNull();
    const reset = host.querySelector<HTMLButtonElement>(
      '[aria-label="gallery.videoReview.previewReset"]'
    )!;
    const diagnostics = reset.closest('details')!;
    expect(diagnostics.open).toBe(false);
    expect(diagnostics.querySelector('summary')?.textContent).toContain(
      'gallery.videoReview.previewRendererDiagnostics'
    );
    expect(resetWorkspaceColor).not.toHaveBeenCalled();
    act(() => root.render(<Preview canReset />));
    const automatic = host.querySelector<HTMLButtonElement>(automaticSelector)!;
    expect(automatic.closest('[data-ui="shared.ui.compact-inspector.color-field"]')).not.toBeNull();
    expect(automatic.disabled).toBe(false);
    act(() => automatic.click());
    expect(resetWorkspaceColor).toHaveBeenCalledOnce();
    expect(resetPreferences).not.toHaveBeenCalled();
    resetWorkspaceColor.mockClear();
    const raster = host.querySelector(
      'output[aria-label="gallery.videoReview.previewActualRaster"]'
    );
    expect(raster?.textContent).toBe('—');
    act(() => publishRaster({ width: 640, height: 360 }));
    expect(raster?.textContent).toBe('640 × 360');
    act(() =>
      host
        .querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.previewReset"]')!
        .click()
    );
    expect(resetPreferences).toHaveBeenCalledOnce();
    expect(resetWorkspaceColor).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('provides both shipped translations for each preview label', () => {
  for (const locale of ['en', 'ru'] as const) {
    const messages = { en, ru }[locale].gallery.videoReview;
    for (const [key, message] of Object.entries(messages)) {
      if (
        key.startsWith('preview') ||
        key.startsWith('recordingHistory') ||
        key === 'recordingCursorArchived' ||
        key.startsWith('workspaceColor')
      ) {
        expect(message).toMatch(/\S/);
      }
    }
  }
});

it('starts and stops the same diagnostic recording from the preview inspector after navigation', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  const rootNode = document.createElement('div');
  document.body.append(rootNode);
  const root = createRoot(rootNode);
  const save = vi.fn(
    async (_report: PreviewDiagnosticReport, onState: (state: 'complete') => void) =>
      onState('complete')
  );
  let now = 0;
  const recorder = createReviewPreviewPerformance({
    save,
    autoSample: false,
    now: () => now,
    limits: { durationMs: 1000, samples: 2, events: 10 },
  });
  const onChange = vi.fn();
  const readPosition = vi.fn(() => ({ resultTime: 7.5, sourceTime: 4.2 }));
  const render = () =>
    act(() =>
      root.render(
        <ReviewPreviewInspector
          preferences={{ ...DEFAULT_QUICK_PREVIEW_PREFERENCES, showFrameRate: false }}
          status="ready"
          actualRaster={{ width: 1447, height: 810 }}
          diagnostics={recorder}
          readDiagnosticPosition={readPosition}
          onChange={onChange}
          onReset={vi.fn()}
          onRetry={vi.fn()}
        />
      )
    );
  const control = () =>
    rootNode.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.previewDiagnosticRecordingButton"]'
    )!;
  const notice = () => rootNode.querySelector('[role="status"].review-inspector-notice');
  try {
    render();
    expect(control().textContent).toBe('gallery.videoReview.previewDiagnosticStart');
    expect(control().closest('.sniptale-parameter-row')).toBeNull();
    const details = control().closest('details')!;
    expect(details.open).toBe(false);
    act(() => details.querySelector('summary')!.click());
    expect(details.querySelector('[aria-label="editor.scene.previewRenderer"]')).not.toBeNull();
    const button = control();
    act(() => control().click());
    expect(control()).toBe(button);
    expect(control().textContent).toBe('gallery.videoReview.previewDiagnosticStop');
    act(() => details.querySelector('summary')!.click());
    expect(details.open).toBe(false);
    expect(notice()?.textContent).toBe('gallery.videoReview.previewDiagnosticActive');
    expect(notice()?.closest('details')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    expect(readPosition).toHaveBeenCalledOnce();
    act(() => root.render(null));
    expect(recorder.readStatus()).toBe('recording');
    render();
    expect(control().textContent).toBe('gallery.videoReview.previewDiagnosticStop');
    save.mockRejectedValueOnce(new Error('Failed ZIP'));
    await act(async () => control().click());
    expect(control().textContent).toBe('gallery.videoReview.previewDiagnosticRetry');
    expect(notice()?.textContent).toBe('gallery.videoReview.previewDiagnosticFailed');
    expect(notice()?.closest('details')).toBeNull();
    save.mockResolvedValueOnce(undefined);
    await act(async () => control().click());
    expect(control().disabled).toBe(true);
    expect(control().textContent).toBe('gallery.videoReview.previewDiagnosticSaving');
    expect(notice()?.textContent).toBe('gallery.videoReview.previewDiagnosticSaving');
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[0]![0]).toBe(save.mock.calls[1]![0]);
    expect(save.mock.calls[0]![0].events[0]).toMatchObject({
      kind: 'start',
      context: { resultTime: 7.5, sourceTime: 4.2 },
    });
    expect(readPosition).toHaveBeenCalledOnce();
    act(() => save.mock.calls[1]![1]('complete'));
    expect(control().textContent).toBe('gallery.videoReview.previewDiagnosticStart');
    expect(notice()).toBeNull();
    act(() => control().click());
    now = 1000;
    act(() => recorder.sample());
    expect(notice()?.textContent).toBe('gallery.videoReview.previewDiagnosticLimit');
    expect(notice()?.closest('details')).toBeNull();
    expect(control().textContent).toBe('gallery.videoReview.previewDiagnosticStop');
    await act(async () => control().click());
    expect(notice()).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    recorder.dispose();
    rootNode.remove();
    vi.unstubAllGlobals();
  }
});
