// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import {
  ReviewFeedbackProvider,
  ReviewFeedbackHost,
  ReviewIssue,
  useReviewToast,
  ReviewLoadStatus,
  reviewPlaybackFailureMessage,
} from './feedback';
import { VideoReviewLoadError } from '../../workflows/video-review/source';

vi.mock('../../platform/i18n', () => ({ translate: (key: string) => key }));

it('keeps audio failures distinct from native video failures in preview feedback', () => {
  expect(reviewPlaybackFailureMessage({ kind: 'audio' })).toBe(
    'gallery.videoReview.audioPlaybackFailed'
  );
  expect(reviewPlaybackFailureMessage({ kind: 'audio', reason: 'voice-limit' })).toBe(
    'gallery.videoReview.actionAudioLimit'
  );
  expect(reviewPlaybackFailureMessage({ kind: 'media', code: 3 })).toBe(
    'gallery.videoReview.playbackFailed'
  );
  expect(reviewPlaybackFailureMessage({ kind: 'play' })).toBe('gallery.videoReview.playbackFailed');
});

it('shows only loading feedback until a failure makes recovery actions available', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const onBack = vi.fn(),
    onRetry = vi.fn();
  try {
    await act(async () =>
      root.render(<ReviewLoadStatus failure={null} onBack={onBack} onRetry={onRetry} />)
    );
    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      'gallery.videoReview.loading'
    );
    expect(host.querySelectorAll('button')).toHaveLength(0);
    await act(async () =>
      root.render(
        <ReviewLoadStatus
          failure={new VideoReviewLoadError('workspace', 'storage')}
          onBack={onBack}
          onRetry={onRetry}
        />
      )
    );
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'gallery.videoReview.workspaceLoadFailed'
    );
    act(() =>
      host
        .querySelector<HTMLButtonElement>('button[aria-label="gallery.videoReview.back"]')!
        .click()
    );
    expect(onBack).toHaveBeenCalledOnce();
    act(() =>
      host
        .querySelector<HTMLButtonElement>('button[aria-label="gallery.videoReview.retry"]')!
        .click()
    );
    expect(onRetry).toHaveBeenCalledOnce();
    await act(async () =>
      root.render(
        <ReviewLoadStatus
          failure={new VideoReviewLoadError('source', 'unavailable')}
          onBack={onBack}
          onRetry={onRetry}
        />
      )
    );
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'gallery.videoReview.loadFailed'
    );
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('restarts identical events, drops stale work after a project switch and leaves focus on the command', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let emit!: ReturnType<typeof useReviewToast>;
  function Command() {
    emit = useReviewToast();
    return <button onClick={() => emit('success', 'Copied')}>Copy</button>;
  }
  const view = (project: string) =>
    act(() =>
      root.render(
        <ReviewFeedbackProvider key={project}>
          <Command />
          <ReviewFeedbackHost />
        </ReviewFeedbackProvider>
      )
    );
  const tick = (ms: number) =>
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  try {
    view('first');
    const copy = host.querySelector('button')!;
    copy.focus();
    act(() => copy.click());
    tick(3000);
    expect(host.querySelector('.sniptale-toast-exiting')).not.toBeNull();
    act(() => copy.click());
    tick(300);
    expect(host.querySelectorAll('.sniptale-toast-success')).toHaveLength(1);
    expect(document.activeElement).toBe(copy);
    act(() => emit('warning', 'Blocked'));
    tick(4999);
    expect(host.querySelector('.sniptale-toast-exiting')).toBeNull();
    expect(host.querySelector('[role=status]')?.textContent).toBe('Blocked');
    tick(301);
    expect(host.querySelector('[role=status]')).toBeNull();
    const previous = emit;
    act(() => previous('info', 'Old'));
    view('second');
    expect(host.querySelector('[role=status]')).toBeNull();
    act(() => {
      emit('info', 'New');
      previous('warning', 'Stale');
    });
    expect(host.querySelector('[role=status]')?.textContent).toBe('New');
    tick(3300);
    expect(host.querySelector('[role=status]')).toBeNull();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it('prioritizes saving and keeps one retry for duplicate camera views', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const first = vi.fn(),
    second = vi.fn();
  function Command() {
    const toast = useReviewToast();
    return (
      <button id="copy" onClick={() => toast('success', 'Copied')}>
        Copy
      </button>
    );
  }
  const view = (camera: boolean, save: boolean, duplicate = false) =>
    act(() =>
      root.render(
        <ReviewFeedbackProvider>
          <Command />
          {camera && (
            <ReviewIssue id="camera" tone="error" actions={<button onClick={first}>Retry</button>}>
              Camera
            </ReviewIssue>
          )}
          {duplicate && (
            <ReviewIssue id="camera" tone="error" actions={<button onClick={second}>Retry</button>}>
              Stream
            </ReviewIssue>
          )}
          {save && (
            <ReviewIssue id="save" tone="error" priority="save">
              Save
            </ReviewIssue>
          )}
          <ReviewFeedbackHost />
        </ReviewFeedbackProvider>
      )
    );
  const active = () => host.querySelector('[role=alert]');
  const command = (name: string) =>
    host.querySelector<HTMLButtonElement>(`[aria-label="gallery.videoReview.${name}"]`)!;
  try {
    view(false, false);
    const copy = host.querySelector<HTMLButtonElement>('#copy')!;
    copy.focus();
    act(() => copy.click());
    view(true, false);
    expect(host.querySelector('[role=status]')).toBeNull();
    view(true, true, true);
    expect(host.querySelectorAll('[role=alert]')).toHaveLength(1);
    expect(active()?.textContent).toContain('Save');
    expect(command('nextIssue').textContent).toBe('1/2');
    act(() => copy.click());
    expect(host.querySelector('[role=status]')).toBeNull();
    act(() => command('dismissFeedback').click());
    expect(active()?.textContent).toContain('Camera');
    view(false, true, true);
    expect(active()?.textContent).toContain('Stream');
    act(() => active()!.querySelector('button')!.click());
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
    act(() => command('dismissFeedback').click());
    expect(active()).toBeNull();
    expect(host.querySelector('[role=status]')).toBeNull();
    act(() => command('showIssues').click());
    expect(active()?.textContent).toContain('Save');
    expect(active()?.contains(document.activeElement)).toBe(true);
    view(false, false);
    expect(command('showIssues')).toBeNull();
    expect(active()).toBeNull();
    expect(host.querySelector('[role=status]')).toBeNull();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
