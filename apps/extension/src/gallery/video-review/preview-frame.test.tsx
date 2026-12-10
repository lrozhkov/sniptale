// @vitest-environment jsdom
import { act, Profiler } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ReviewPreviewFrame } from './preview-frame';

vi.mock('../../platform/i18n', () => ({ translate: (key: string) => key }));
let host: HTMLDivElement;
let root: Root;
let active: Element | null;
const request = vi.fn();
const exit = vi.fn();
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  active = null;
  Object.defineProperties(document, {
    fullscreenElement: { configurable: true, get: () => active },
    fullscreenEnabled: { configurable: true, value: true },
    exitFullscreen: { configurable: true, value: exit },
  });
  Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', {
    configurable: true,
    value: request,
  });
  request.mockImplementation(() => {
    active = host.querySelector('[data-ui="gallery.videoReview.previewFrame"]');
    document.dispatchEvent(new Event('fullscreenchange'));
    return Promise.resolve();
  });
  exit.mockImplementation(() => {
    active = null;
    document.dispatchEvent(new Event('fullscreenchange'));
    return Promise.resolve();
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  Reflect.deleteProperty(HTMLElement.prototype, 'requestFullscreen');
  for (const name of ['fullscreenElement', 'fullscreenEnabled', 'exitFullscreen'])
    Reflect.deleteProperty(document, name);
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});
function render(
  disabled = false,
  playing = false,
  duration = 10,
  onOpenPreviewSettings?: (trigger: HTMLButtonElement) => void
) {
  const onPlay = vi.fn(),
    onSeek = vi.fn();
  act(() =>
    root.render(
      <ReviewPreviewFrame
        onOpenPreviewSettings={onOpenPreviewSettings}
        time={2}
        duration={duration}
        playing={playing}
        disabled={disabled}
        onPlay={onPlay}
        onSeek={onSeek}
      >
        {() => <video data-testid="retained-video" />}
      </ReviewPreviewFrame>
    )
  );
  return {
    onPlay,
    onSeek,
    toggle: host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.fullscreen"]')!,
  };
}
it('keeps the original video, seeks/plays through callbacks, and restores trigger focus on exit', async () => {
  const controls = render();
  const video = host.querySelector('video');
  await act(async () => controls.toggle.click());
  expect(active).toBe(host.firstElementChild);
  expect(host.querySelector('video')).toBe(video);
  expect(document.activeElement).toBe(controls.toggle);
  const play = host.querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.play"]')!;
  act(() => play.click());
  expect(controls.onPlay).toHaveBeenCalledOnce();
  const globalKey = vi.fn();
  window.addEventListener('keydown', globalKey);
  act(() =>
    play.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))
  );
  expect(globalKey).toHaveBeenCalledOnce();
  act(() => play.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })));
  expect(globalKey).toHaveBeenCalledOnce();
  window.removeEventListener('keydown', globalKey);
  const range = host.querySelector<HTMLInputElement>('input[type="range"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(range, '4.5');
    range.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(controls.onSeek).toHaveBeenCalledWith(4.5);
  await act(async () =>
    controls.toggle.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )
  );
  expect(active).toBeNull();
  expect(document.activeElement).toBe(controls.toggle);
  expect(host.querySelector('video')).toBe(video);
});
it('reports request failure, dismisses it, and allows retry', async () => {
  request.mockRejectedValueOnce(new Error('denied'));
  const controls = render();
  await act(async () => controls.toggle.click());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    'gallery.videoReview.fullscreenFailed'
  );
  act(() =>
    host
      .querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.dismissFeedback"]')!
      .click()
  );
  expect(host.querySelector('[role="alert"]')).toBeNull();
  await act(async () => controls.toggle.click());
  expect(active).not.toBeNull();
});
it('keeps unavailable controls inert and removes the fullscreen listener on unmount', async () => {
  const controls = render(true);
  act(() => controls.toggle.click());
  expect(request).not.toHaveBeenCalled();
  const remove = vi.spyOn(document, 'removeEventListener');
  act(() => root.render(null));
  expect(remove).toHaveBeenCalledWith('fullscreenchange', expect.any(Function));
  remove.mockRestore();
});

it('keeps exit available while a fullscreen transport becomes busy', async () => {
  const controls = render();
  await act(async () => controls.toggle.click());
  render(true, true, 0);
  expect(
    host.querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.pause"]')!.disabled
  ).toBe(true);
  expect(host.querySelector<HTMLInputElement>('input')!.disabled).toBe(true);
  expect(controls.toggle.disabled).toBe(false);
  await act(async () => controls.toggle.click());
  expect(active).toBeNull();
});

it.each(['success', 'failure', 'unmount'] as const)(
  'awaits fullscreen exit before opening preferences: %s',
  async (outcome) => {
    const open = vi.fn();
    const controls = render(false, true, 10, open);
    const gear = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.previewSettings"]'
    )!;
    expect(gear.parentElement).toBe(controls.toggle.parentElement);
    await act(async () => controls.toggle.click());
    let resolve!: () => void;
    let reject!: (error: Error) => void;
    exit.mockImplementationOnce(
      () =>
        new Promise<void>((yes, no) => {
          resolve = yes;
          reject = no;
        })
    );
    act(() => {
      gear.click();
      gear.click();
    });
    expect(exit).toHaveBeenCalledOnce();
    expect(open).not.toHaveBeenCalled();
    if (outcome === 'unmount') act(() => root.render(null));
    await act(async () => {
      if (outcome === 'failure') reject(new Error('denied'));
      else {
        active = null;
        document.dispatchEvent(new Event('fullscreenchange'));
        resolve();
      }
    });
    if (outcome === 'success') expect(open).toHaveBeenCalledExactlyOnceWith(gear);
    else expect(open).not.toHaveBeenCalled();
    if (outcome === 'failure') expect(host.querySelector('[role="alert"]')).not.toBeNull();
    expect(controls.onPlay).not.toHaveBeenCalled();
    expect(controls.onSeek).not.toHaveBeenCalled();
  }
);
it('hides disconnected settings and opens connected settings without changing transport', () => {
  render();
  expect(host.querySelector('[data-ui="gallery.videoReview.previewSettings"]')).toBeNull();
  const open = vi.fn();
  render(false, false, 10, open);
  const gear = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.previewSettings"]'
  )!;
  act(() => gear.click());
  expect(open).toHaveBeenCalledWith(gear);
  render(true, false, 10, open);
  act(() => gear.click());
  expect(open).toHaveBeenCalledOnce();
});

it('updates the fullscreen rail without React commits and releases the clock', async () => {
  vi.useFakeTimers();
  try {
    let resultTime: number | null = 2;
    let running = true;
    const listeners = new Set<() => void>();
    const clock = {
      read: () => 4,
      isPlaying: () => running,
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    };
    const readPosition = () => ({
      epoch: 1,
      mapRevision: 1,
      resultTime,
      source: { kind: 'freeze' as const, sourceTime: 4, mediaTime: 3.98, segmentId: 'hold' },
      media: { sourceId: 'source', time: 3.98 },
    });
    const children = vi.fn(() => <video />);
    const commits = vi.fn();
    const onSeek = vi.fn();
    act(() =>
      root.render(
        <Profiler id="preview" onRender={commits}>
          <ReviewPreviewFrame
            time={2}
            clock={clock}
            readPosition={readPosition}
            duration={10}
            playing
            disabled={false}
            onPlay={vi.fn()}
            onSeek={onSeek}
          >
            {children}
          </ReviewPreviewFrame>
        </Profiler>
      )
    );
    expect(listeners.size).toBe(0);
    const toggle = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.fullscreen"]'
    )!;
    await act(async () => toggle.click());
    expect(listeners.size).toBe(1);
    const count = children.mock.calls.length;
    commits.mockClear();
    const rail = host.querySelector('[data-ui="gallery.videoReview.fullscreenTransport"]')!;
    const seek = () => host.querySelector<HTMLInputElement>('input[type="range"]')!;
    act(() => {
      resultTime = 5;
      for (const listener of listeners) listener();
    });
    act(() => vi.advanceTimersByTime(99));
    expect(seek().value).toBe('2');
    act(() => vi.advanceTimersByTime(1));
    expect(seek().value).toBe('5');
    expect(seek().style.getPropertyValue('--sniptale-range-fill-ratio')).toBe('50%');
    expect(rail.textContent).toContain('5.0 / 10.0');
    expect(commits).not.toHaveBeenCalled();
    expect(children).toHaveBeenCalledTimes(count);
    act(() => {
      resultTime = null;
      for (const listener of listeners) listener();
      vi.advanceTimersByTime(100);
    });
    expect(seek().value).toBe('5');
    act(() => {
      resultTime = 7;
      running = false;
      for (const listener of listeners) listener();
    });
    expect(seek().value).toBe('7');
    expect(rail.textContent).toContain('7.0 / 10.0');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(seek(), '2');
      seek().dispatchEvent(new Event('input', { bubbles: true }));
      resultTime = 2;
      for (const listener of listeners) listener();
    });
    expect(onSeek).toHaveBeenCalledWith(2);
    expect(rail.textContent).toContain('2.0 / 10.0');
    expect(seek().style.getPropertyValue('--sniptale-range-fill-ratio')).toBe('20%');
    expect(commits).not.toHaveBeenCalled();
    expect(children).toHaveBeenCalledTimes(count);
    await act(async () => document.exitFullscreen());
    expect(listeners.size).toBe(0);
    const exited = children.mock.calls.length;
    act(() => {
      resultTime = 9;
      for (const listener of listeners) listener();
      vi.advanceTimersByTime(100);
    });
    expect(children).toHaveBeenCalledTimes(exited);
  } finally {
    vi.useRealTimers();
  }
});
