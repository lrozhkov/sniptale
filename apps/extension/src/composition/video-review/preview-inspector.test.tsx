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
    expect(host.querySelector('[role="status"].review-inspector-notice')?.textContent).toBe(
      'editor.scene.previewRendererUnavailable'
    );
    expect(host.textContent).toContain('405 × 720');
    const actual = host.querySelector('[aria-label="gallery.videoReview.previewActualRaster"]')!;
    const resolution = host.querySelector('[aria-label="gallery.videoReview.previewResolution"]')!;
    expect(
      resolution.compareDocumentPosition(actual) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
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
      'button[data-ui="gallery.videoReview.previewShowFrameRate"]'
    )!;
    expect(showFrameRate).not.toBeNull();
    expect(showFrameRate.getAttribute('data-command-surface')).toBe('field');
    expect(showFrameRate.getAttribute('aria-label')).toBe(
      'gallery.videoReview.previewShowFrameRate'
    );
    expect(showFrameRate.getAttribute('aria-pressed')).toBe('false');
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

  function Preview() {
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
        value: '#F3F0EC',
        style: {},
        preview: vi.fn(),
        cancel: vi.fn(),
        change: vi.fn(),
        reset: resetWorkspaceColor,
      },
      projectFailed: false,
      retryProject: vi.fn(async () => {}),
    });
    publishRaster = binding.setRaster;
    return binding.inspector;
  }

  try {
    act(() => root.render(<Preview />));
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
  const recorder = createReviewPreviewPerformance({ save, autoSample: false });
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
  try {
    render();
    expect(control().textContent).toBe('gallery.videoReview.previewDiagnosticStart');
    act(() => control().click());
    expect(control().textContent).toBe('gallery.videoReview.previewDiagnosticStop');
    expect(onChange).not.toHaveBeenCalled();
    expect(readPosition).toHaveBeenCalledOnce();
    act(() => root.render(null));
    expect(recorder.readStatus()).toBe('recording');
    render();
    expect(control().textContent).toBe('gallery.videoReview.previewDiagnosticStop');
    save.mockRejectedValueOnce(new Error('Failed ZIP'));
    await act(async () => control().click());
    expect(control().textContent).toBe('gallery.videoReview.previewDiagnosticRetry');
    await act(async () => control().click());
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[0]![0]).toBe(save.mock.calls[1]![0]);
    expect(save.mock.calls[0]![0].events[0]).toMatchObject({
      kind: 'start',
      context: { resultTime: 7.5, sourceTime: 4.2 },
    });
    expect(readPosition).toHaveBeenCalledOnce();
    expect(control().textContent).toBe('gallery.videoReview.previewDiagnosticStart');
    expect(onChange).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    recorder.dispose();
    rootNode.remove();
    vi.unstubAllGlobals();
  }
});
