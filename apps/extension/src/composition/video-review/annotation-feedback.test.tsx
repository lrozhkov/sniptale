// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ReviewAnnotationIssue } from './annotation-feedback';
import { ReviewFeedbackHost, ReviewFeedbackProvider } from './feedback';

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

type Editor = ComponentProps<typeof ReviewAnnotationIssue>['editor'];

it('keeps only recoverable graphics failures above the preview and retries a retained draft directly', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const admit = vi.fn<(action: () => void) => void>();
  const retry = vi.fn(() => undefined);
  const panel = () => host.querySelector('[data-review-issue]');
  const command = () =>
    panel()?.querySelector<HTMLButtonElement>('button[aria-label="gallery.videoReview.retry"]');
  const render = (failure: Editor['failure'], gestureId: string | null = null, pending = false) => {
    const editor: Editor = {
      failure,
      gestureId,
      pending,
      hasPending: () => gestureId !== null,
      retry,
    };
    act(() =>
      root.render(
        <ReviewFeedbackProvider>
          <ReviewAnnotationIssue editor={editor} busy={false} admit={admit} />
          <ReviewFeedbackHost />
        </ReviewFeedbackProvider>
      )
    );
  };
  try {
    for (const reason of [
      null,
      'unsupported',
      'groupOverlap',
      'groupRange',
      'invalid',
      'stale',
    ] as const) {
      render(reason);
      expect(panel()).toBeNull();
    }
    render('invalid', 'draft', true);
    expect(panel()?.getAttribute('role')).toBe('alert');
    expect(command()?.disabled).toBe(true);
    render('stale', 'draft');
    expect(panel()?.textContent).toContain('gallery.videoReview.annotationStale');
    act(() => command()!.click());
    expect(retry).toHaveBeenCalledOnce();
    expect(admit).not.toHaveBeenCalled();
    render(null);
    expect(panel()).toBeNull();
    for (const reason of ['save', 'acquisition', 'edit'] as const) {
      retry.mockClear();
      admit.mockClear();
      render(reason);
      expect(host.querySelectorAll('[role=alert]')).toHaveLength(1);
      act(() => command()!.click());
      expect(retry).not.toHaveBeenCalled();
      expect(admit).toHaveBeenCalledOnce();
      admit.mock.calls[0]![0]();
      expect(retry).toHaveBeenCalledOnce();
      render(null);
      expect(panel()).toBeNull();
    }
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
