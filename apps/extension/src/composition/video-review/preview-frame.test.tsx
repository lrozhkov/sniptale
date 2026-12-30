// @vitest-environment jsdom
import { act, Profiler } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StructureOpen } from './project-structure';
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
  onOpenPreviewSettings?: (trigger: HTMLButtonElement) => void,
  dismissStructure?: (value: null) => void
) {
  const onPlay = vi.fn(),
    onSeek = vi.fn();
  act(() =>
    root.render(
      <StructureOpen value={dismissStructure}>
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
      </StructureOpen>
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
  const exitButton = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.preview.player.controls"] [data-ui="gallery.videoReview.fullscreen"]'
  )!;
  expect(host.querySelectorAll('[data-ui="gallery.videoReview.fullscreen"]')).toHaveLength(1);
  expect(document.activeElement).toBe(exitButton);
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
    exitButton.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )
  );
  expect(active).toBeNull();
  const restoredToggle = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.fullscreen"]'
  )!;
  expect(document.activeElement).toBe(restoredToggle);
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
  const exitButton = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.fullscreen"]'
  )!;
  expect(exitButton.disabled).toBe(false);
  await act(async () => exitButton.click());
  expect(active).toBeNull();
});

it('reveals project settings when the structure inspector covers the workspace', () => {
  const close = vi.fn();
  const open = vi.fn();
  render(false, false, 10, open, close);
  const gear = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.previewSettings"]'
  )!;
  act(() => gear.click());
  expect(close).toHaveBeenCalledExactlyOnceWith(null);
  expect(open).toHaveBeenCalledExactlyOnceWith(gear);
});

it('hides redundant preview settings and top fullscreen chrome while in fullscreen', async () => {
  const open = vi.fn();
  const controls = render(false, true, 10, open);
  const gear = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.previewSettings"]'
  )!;
  expect(gear.parentElement).toBe(controls.toggle.parentElement);
  await act(async () => controls.toggle.click());
  expect(host.querySelector('[data-ui="gallery.videoReview.previewSettings"]')).toBeNull();
  expect(host.querySelectorAll('[data-ui="gallery.videoReview.fullscreen"]')).toHaveLength(1);
  const exitButton = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.preview.player.controls"] [data-ui="gallery.videoReview.fullscreen"]'
  )!;
  await act(async () => exitButton.click());
  expect(active).toBeNull();
  const restoredGear = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.previewSettings"]'
  )!;
  expect(restoredGear).not.toBeNull();
  act(() => restoredGear.click());
  expect(open).toHaveBeenCalledExactlyOnceWith(restoredGear);
});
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
    const rail = host.querySelector('[data-ui="gallery.preview.player.controls"]')!;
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
    expect(seek().getAttribute('aria-valuetext')).toBe('5.0 / 10.0');
    expect(rail.textContent).toContain('5.0 / 10.0');
    expect(commits).not.toHaveBeenCalled();
    expect(children).toHaveBeenCalledTimes(count);
    vi.spyOn(seek(), 'getBoundingClientRect').mockReturnValue({
      left: 100,
      width: 200,
      top: 0,
      bottom: 24,
      right: 300,
      height: 24,
      x: 100,
      y: 0,
      toJSON: () => ({}),
    });
    act(() => {
      seek().dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 250 }));
    });
    expect(seek().style.getPropertyValue('--sniptale-seek-hover-ratio')).toBe('75%');
    act(() => {
      seek().dispatchEvent(new MouseEvent('pointerout', { bubbles: true }));
    });
    expect(seek().style.getPropertyValue('--sniptale-seek-hover-ratio')).toBe('0%');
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
    expect(seek().getAttribute('aria-valuetext')).toBe('7.0 / 10.0');
    expect(rail.textContent).toContain('7.0 / 10.0');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(seek(), '2');
      seek().dispatchEvent(new Event('input', { bubbles: true }));
      resultTime = 2;
      for (const listener of listeners) listener();
    });
    expect(onSeek).toHaveBeenCalledWith(2);
    expect(rail.textContent).toContain('2.0 / 10.0');
    expect(seek().getAttribute('aria-valuetext')).toBe('2.0 / 10.0');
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

it(
  'renders the neutral floating fullscreen deck layout and auto-hides during playback ' +
    'without rerendering stage children',
  async () => {
    vi.useFakeTimers();
    try {
      const children = vi.fn(() => <video data-testid="retained-video" />);
      const onPlay = vi.fn();
      const onSeek = vi.fn();
      const mountFrame = async (playing: boolean, disabled = false) => {
        await act(async () =>
          root.render(
            <ReviewPreviewFrame
              time={2}
              duration={10}
              playing={playing}
              disabled={disabled}
              onPlay={onPlay}
              onSeek={onSeek}
            >
              {children}
            </ReviewPreviewFrame>
          )
        );
      };
      await mountFrame(false);
      const frame = host.querySelector<HTMLDivElement>(
        '[data-ui="gallery.videoReview.previewFrame"]'
      )!;
      expect(frame.getAttribute('data-fullscreen')).toBe('false');
      const toggle = host.querySelector<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.fullscreen"]'
      )!;
      await act(async () => {
        toggle.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
        toggle.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
        toggle.click();
      });
      expect(frame.getAttribute('data-fullscreen')).toBe('true');

      const transport = host.querySelector<HTMLDivElement>(
        '[data-ui="gallery.preview.player.controls"]'
      )!;
      expect(frame.getAttribute('data-theme')).toBe('dark');
      expect(transport.getAttribute('data-surface')).toBe('editor-fullscreen');
      expect(transport.className).not.toContain('border-t');
      expect(transport.getAttribute('data-fullscreen')).toBe('true');
      expect(transport.getAttribute('data-visible')).toBe('true');

      const seekRow = transport.querySelector('[data-ui="gallery.preview.player.seek-row"]')!;
      const controlsRow = transport.querySelector(
        '[data-ui="gallery.preview.player.controls-row"]'
      )!;
      expect(seekRow).not.toBeNull();
      expect(controlsRow).not.toBeNull();
      expect(transport.firstElementChild).toBe(seekRow);
      expect(transport.lastElementChild).toBe(controlsRow);

      const seek = seekRow.querySelector<HTMLInputElement>('input[type="range"]')!;
      expect(seek.className).toContain('sniptale-video-seek');
      expect(seek.getAttribute('aria-valuetext')).toBe('2.0 / 10.0');

      const timeReadout = controlsRow.querySelector('[data-ui="gallery.preview.player.time"]')!;
      expect(timeReadout.textContent).toBe('2.0 / 10.0');

      // Editor fullscreen omits unsupported global audio/speed controls and shows shared scale + skip step.
      expect(controlsRow.querySelector('[aria-label="gallery.preview.player.volume"]')).toBeNull();
      expect(controlsRow.querySelector('[aria-label="gallery.preview.player.speed"]')).toBeNull();
      expect(
        controlsRow.querySelector('[aria-label="gallery.preview.player.scale"]')
      ).not.toBeNull();

      const seekBack = controlsRow.querySelector<HTMLButtonElement>(
        '[data-ui="gallery.preview.player.seekBack"]'
      )!;
      const seekForward = controlsRow.querySelector<HTMLButtonElement>(
        '[data-ui="gallery.preview.player.seekForward"]'
      )!;
      expect(seekBack.textContent).toContain('5');
      expect(seekForward.textContent).toContain('5');
      act(() => seekBack.click());
      expect(onSeek).toHaveBeenLastCalledWith(0);
      act(() => seekForward.click());
      expect(onSeek).toHaveBeenLastCalledWith(7);

      const exitButton = controlsRow.querySelector<HTMLButtonElement>(
        '[aria-label="videoEditor.stage.exitFullscreen"]'
      )!;
      expect(exitButton).not.toBeNull();

      // Paused fullscreen stays visible indefinitely.
      act(() => vi.advanceTimersByTime(3000));
      expect(transport.getAttribute('data-visible')).toBe('true');

      // Playing fullscreen stays visible while the pointer remains over the controls,
      // then auto-hides after moving to the stage without rerendering stage children.
      await mountFrame(true);
      act(() => {
        transport.dispatchEvent(new MouseEvent('pointermove', { bubbles: true }));
      });
      const stageCount = children.mock.calls.length;
      expect(transport.getAttribute('data-visible')).toBe('true');
      act(() => vi.advanceTimersByTime(2100));
      expect(transport.getAttribute('data-visible')).toBe('true');
      act(() => {
        frame.dispatchEvent(new MouseEvent('pointermove', { bubbles: true }));
      });
      act(() => vi.advanceTimersByTime(1999));
      expect(transport.getAttribute('data-visible')).toBe('true');
      act(() => vi.advanceTimersByTime(1));
      expect(transport.getAttribute('data-visible')).toBe('false');
      expect(children).toHaveBeenCalledTimes(stageCount);

      // Pointer activity reveals the deck again without rerendering stage children.
      act(() => {
        frame.dispatchEvent(new MouseEvent('pointermove', { bubbles: true }));
      });
      expect(transport.getAttribute('data-visible')).toBe('true');
      expect(children).toHaveBeenCalledTimes(stageCount);

      // Keyboard focus inside the deck pins it visible until focus leaves.
      const pauseButton = controlsRow.querySelector<HTMLButtonElement>(
        '[aria-label="gallery.videoReview.pause"]'
      )!;
      act(() => {
        pauseButton.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
        pauseButton.focus();
      });
      act(() => vi.advanceTimersByTime(3000));
      expect(transport.getAttribute('data-visible')).toBe('true');

      // Exit button inside the floating deck exits fullscreen cleanly.
      await act(async () => {
        exitButton.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
        exitButton.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
        exitButton.click();
      });
      expect(active).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  }
);

it('auto-hides after pointer fullscreen entry while keeping keyboard fullscreen entry pinned', async () => {
  vi.useFakeTimers();
  try {
    const children = vi.fn(() => <video data-testid="retained-video" />);
    act(() =>
      root.render(
        <ReviewPreviewFrame
          time={2}
          duration={10}
          playing
          disabled={false}
          onPlay={vi.fn()}
          onSeek={vi.fn()}
        >
          {children}
        </ReviewPreviewFrame>
      )
    );
    const frame = host.querySelector<HTMLDivElement>(
      '[data-ui="gallery.videoReview.previewFrame"]'
    )!;
    const enterButton = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.fullscreen"]'
    )!;

    // Pointer entry focuses the fullscreen stage container and auto-hides after 2000ms
    // without rerendering stage children.
    await act(async () => {
      enterButton.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      enterButton.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
      enterButton.click();
    });
    const pointerTransport = host.querySelector<HTMLDivElement>(
      '[data-ui="gallery.preview.player.controls"]'
    )!;
    const pointerExit = pointerTransport.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.fullscreen"]'
    )!;
    expect(document.activeElement).toBe(frame);
    const stageAfterPointer = children.mock.calls.length;
    act(() => vi.advanceTimersByTime(1999));
    expect(pointerTransport.getAttribute('data-visible')).toBe('true');
    act(() => vi.advanceTimersByTime(1));
    expect(pointerTransport.getAttribute('data-visible')).toBe('false');
    expect(document.activeElement).not.toBe(pointerExit);
    expect(children).toHaveBeenCalledTimes(stageAfterPointer);

    await act(async () => {
      pointerExit.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      pointerExit.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
      pointerExit.click();
    });
    expect(active).toBeNull();

    // Keyboard entry keeps the fullscreen deck pinned while Exit Fullscreen has keyboard focus.
    const restoredEnter = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.fullscreen"]'
    )!;
    expect(document.activeElement).toBe(restoredEnter);
    await act(async () => {
      restoredEnter.focus();
      restoredEnter.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      restoredEnter.click();
    });
    const keyboardTransport = host.querySelector<HTMLDivElement>(
      '[data-ui="gallery.preview.player.controls"]'
    )!;
    const keyboardExit = keyboardTransport.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.fullscreen"]'
    )!;
    expect(document.activeElement).toBe(keyboardExit);
    const stageAfterKeyboard = children.mock.calls.length;
    act(() => vi.advanceTimersByTime(3000));
    expect(keyboardTransport.getAttribute('data-visible')).toBe('true');
    expect(children).toHaveBeenCalledTimes(stageAfterKeyboard);

    // A pointer click outside the controls unpins keyboard focus and resumes 2000ms auto-hide.
    await act(async () => {
      frame.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      frame.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    });
    expect(document.activeElement).toBe(frame);
    act(() => vi.advanceTimersByTime(1999));
    expect(keyboardTransport.getAttribute('data-visible')).toBe('true');
    act(() => vi.advanceTimersByTime(1));
    expect(keyboardTransport.getAttribute('data-visible')).toBe('false');
    expect(children).toHaveBeenCalledTimes(stageAfterKeyboard);
  } finally {
    vi.useRealTimers();
  }
});

it('toggles fullscreen scale, keeps menu Escape local, and uses live clock time for jumps', async () => {
  let resultTime: number | null = 6;
  const listeners = new Set<() => void>();
  const clock = {
    read: () => 6,
    isPlaying: () => false,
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
    source: { kind: 'freeze' as const, sourceTime: 6, mediaTime: 6, segmentId: 'hold' },
    media: { sourceId: 'source', time: 6 },
  });
  const onSeek = vi.fn();
  act(() =>
    root.render(
      <ReviewPreviewFrame
        time={1}
        clock={clock}
        readPosition={readPosition}
        duration={20}
        playing={false}
        disabled={false}
        onPlay={vi.fn()}
        onSeek={onSeek}
      >
        {() => <video />}
      </ReviewPreviewFrame>
    )
  );
  const toggle = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.fullscreen"]'
  )!;
  await act(async () => toggle.click());
  const frame = host.querySelector<HTMLDivElement>('[data-ui="gallery.videoReview.previewFrame"]')!;
  expect(frame.getAttribute('data-theme')).toBe('dark');

  // Jump buttons read live clock position (6s) rather than stale time prop (1s).
  act(() => {
    host
      .querySelector<HTMLButtonElement>('[data-ui="gallery.preview.player.seekForward"]')!
      .click();
  });
  expect(onSeek).toHaveBeenLastCalledWith(11);
  act(() => {
    resultTime = 8;
    for (const listener of listeners) listener();
  });
  act(() => {
    host.querySelector<HTMLButtonElement>('[data-ui="gallery.preview.player.seekBack"]')!.click();
  });
  expect(onSeek).toHaveBeenLastCalledWith(3);

  // Scale menu opens inside fullscreen, Escape closes only the menu, and selection switches to original.
  const scaleButton = host.querySelector<HTMLButtonElement>(
    '[aria-label="gallery.preview.player.scale"]'
  )!;
  act(() => scaleButton.click());
  const listbox = frame.querySelector<HTMLElement>('[role="listbox"]');
  expect(listbox).not.toBeNull();
  const option = listbox?.querySelector<HTMLButtonElement>('[role="option"]');
  const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  act(() => option?.dispatchEvent(escape));
  expect(escape.defaultPrevented).toBe(true);
  expect(active).toBe(frame);
  expect(frame.querySelector('[role="listbox"]')).toBeNull();

  act(() => scaleButton.click());
  const originalOption = [
    ...frame.querySelectorAll<HTMLButtonElement>('[role="listbox"] [role="option"]'),
  ].find((item) => item.textContent?.includes('gallery.preview.player.original'))!;
  act(() => originalOption.click());
  expect(scaleButton.textContent).toContain('gallery.preview.player.original');

  // Exiting fullscreen resets scale back to fit on the next fullscreen entry.
  await act(async () => document.exitFullscreen());
  expect(frame.getAttribute('data-theme')).toBeNull();
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.fullscreen"]')!.click()
  );
  expect(
    host.querySelector<HTMLButtonElement>('[aria-label="gallery.preview.player.scale"]')
      ?.textContent
  ).toContain('gallery.preview.player.fit');
});
