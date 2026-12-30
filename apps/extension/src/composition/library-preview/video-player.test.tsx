// @vitest-environment jsdom
import { act, Profiler } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PreviewVideo } from './video-player';
import { VideoThumbnail } from './video-thumbnail';

vi.mock('../../platform/i18n', () => ({
  translate: (key: string) => key,
  useAppLocale: () => 'en',
}));
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
function mount() {
  act(() => root.render(<PreviewVideo src="blob:clip" />));
  const video = host.querySelector('video')!;
  Object.defineProperty(video, 'duration', { configurable: true, value: 30 });
  Object.defineProperty(video, 'volume', { configurable: true, writable: true, value: 1 });
  act(() => video.dispatchEvent(new Event('loadedmetadata')));
  act(() => video.dispatchEvent(new Event('volumechange')));
  return video;
}
function button(name: string) {
  return host.querySelector<HTMLButtonElement>(`[aria-label="gallery.preview.player.${name}"]`)!;
}

it('uses app menus for speed and size while retaining their current values', () => {
  mount();
  expect(host.querySelector('select[aria-label="gallery.preview.player.speed"]')).toBeNull();
  expect(host.querySelector('select[aria-label="gallery.preview.player.scale"]')).toBeNull();
  expect(button('speed').textContent).toContain('1×');
  expect(button('scale').textContent).toContain('gallery.preview.player.fit');
});

it('places a full-width neutral seek bar above a single compact control row', () => {
  mount();
  const controls = host.querySelector('[data-ui="gallery.preview.player.controls"]');
  const seekRow = host.querySelector('[data-ui="gallery.preview.player.seek-row"]');
  const row = host.querySelector('[data-ui="gallery.preview.player.controls-row"]');
  const seek = host.querySelector<HTMLInputElement>('[aria-label="gallery.preview.player.seek"]');
  const volume = host.querySelector<HTMLInputElement>(
    'input[aria-label="gallery.preview.player.volume"]'
  );
  expect(controls?.firstElementChild).toBe(seekRow);
  expect(controls?.lastElementChild).toBe(row);
  expect(seekRow?.contains(seek ?? null)).toBe(true);
  expect(row?.contains(button('play'))).toBe(true);
  expect(row?.querySelector('[data-ui="gallery.preview.player.transportGroup"]')).not.toBeNull();
  expect(row?.querySelector('[data-ui="gallery.preview.player.seekBack"]')).not.toBeNull();
  expect(row?.querySelector('[data-ui="gallery.preview.player.seekForward"]')).not.toBeNull();
  expect(row?.contains(button('speed'))).toBe(true);
  expect(row?.contains(button('scale'))).toBe(true);
  expect(row?.contains(button('fullscreen'))).toBe(true);
  expect(seek?.className).toContain('sniptale-video-seek');
  expect(volume?.className).toContain('sniptale-video-volume');
});

it('seeks backward and forward through the transport jump controls and clamps to duration', () => {
  const video = mount();
  const seekBack = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.preview.player.seekBack"]'
  )!;
  const seekForward = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.preview.player.seekForward"]'
  )!;
  act(() => seekForward.click());
  expect(video.currentTime).toBe(5);
  act(() => seekForward.click());
  expect(video.currentTime).toBe(10);
  act(() => seekBack.click());
  expect(video.currentTime).toBe(5);
  act(() => {
    video.currentTime = 2;
    video.dispatchEvent(new Event('timeupdate'));
  });
  act(() => seekBack.click());
  expect(video.currentTime).toBe(0);
  act(() => {
    video.currentTime = 28;
    video.dispatchEvent(new Event('timeupdate'));
  });
  act(() => seekForward.click());
  expect(video.currentTime).toBe(30);
});

it('keeps menus in fullscreen and lets menu Escape close only the menu', async () => {
  mount();
  const player = host.querySelector<HTMLElement>('[data-ui="gallery.preview.player"]')!;
  const exit = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: player });
  Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exit });
  act(() => button('speed').click());
  const menu = player.querySelector<HTMLElement>('[role="listbox"]');
  expect(menu).not.toBeNull();
  const option = menu?.querySelector<HTMLButtonElement>('[role="option"]');
  const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  act(() => option?.dispatchEvent(escape));
  expect(escape.defaultPrevented).toBe(true);
  expect(exit).not.toHaveBeenCalled();
  expect(player.querySelector('[role="listbox"]')).toBeNull();
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
});

it('suppresses browser video download affordances in Trash while keeping playback controls', () => {
  act(() => root.render(<PreviewVideo src="blob:clip" trashMode />));
  const video = host.querySelector('video')!;
  expect(video.getAttribute('controlslist')).toBe('nodownload');
  const contextMenu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  act(() => video.dispatchEvent(contextMenu));
  expect(contextMenu.defaultPrevented).toBe(true);
  expect(button('play')).not.toBeNull();
});

it('plays, reports rejection and retains usable controls for retry', async () => {
  mount();
  const play = vi
    .spyOn(HTMLMediaElement.prototype, 'play')
    .mockRejectedValueOnce(new Error('blocked'))
    .mockResolvedValueOnce();
  await act(async () => button('play').click());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('actionFailed');
  await act(async () => button('play').click());
  expect(play).toHaveBeenCalledTimes(2);
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it('keeps transport feedback and audio settings in sync with media events', () => {
  const video = mount();
  act(() => video.dispatchEvent(new Event('play')));
  expect(button('pause')).not.toBeNull();
  act(() => video.dispatchEvent(new Event('waiting')));
  expect(host.querySelector('[data-ui="gallery.preview.player"]')?.getAttribute('aria-busy')).toBe(
    'true'
  );
  act(() => video.dispatchEvent(new Event('playing')));
  expect(host.querySelector('[data-ui="gallery.preview.player"]')?.getAttribute('aria-busy')).toBe(
    'false'
  );
  act(() => video.dispatchEvent(new Event('ended')));
  expect(button('play')).not.toBeNull();

  act(() => button('mute').click());
  act(() => video.dispatchEvent(new Event('volumechange')));
  expect(video.muted).toBe(true);
  expect(button('unmute')).not.toBeNull();
  const volume = host.querySelector<HTMLInputElement>(
    'input[aria-label="gallery.preview.player.volume"]'
  )!;
  expect(Number(volume.value)).toBe(0);
  expect(volume.getAttribute('aria-valuetext')).toBe('0%');
  expect(
    host.querySelector('[data-ui="gallery.preview.player.volumeGroup"]')?.textContent
  ).not.toContain('%');
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(volume, '0.5');
    volume.dispatchEvent(new Event('input', { bubbles: true }));
    volume.dispatchEvent(new Event('change', { bubbles: true }));
    video.dispatchEvent(new Event('volumechange'));
  });
  expect(video.volume).toBe(0.5);
  expect(video.muted).toBe(false);
  expect(volume.getAttribute('aria-valuetext')).toBe('50%');
  expect(
    host.querySelector('[data-ui="gallery.preview.player.volumeGroup"]')?.textContent
  ).not.toContain('%');
  video.preservesPitch = false;
  const speed = button('speed');
  act(() => {
    speed.click();
  });
  const faster = [
    ...document.querySelectorAll<HTMLButtonElement>('[role="listbox"] [role="option"]'),
  ].find((option) => option.textContent?.includes('1.5×'));
  act(() => {
    faster?.click();
    video.dispatchEvent(new Event('ratechange'));
  });
  expect(video.playbackRate).toBe(1.5);
  expect(video.preservesPitch).toBe(true);
  expect(speed.textContent).toContain('1.5×');
});

it('distinguishes zero volume from mute and mirrors external volume changes', () => {
  const video = mount();
  const volume = host.querySelector<HTMLInputElement>(
    'input[aria-label="gallery.preview.player.volume"]'
  )!;
  act(() => {
    video.volume = 0;
    video.dispatchEvent(new Event('volumechange'));
  });
  expect(Number(volume.value)).toBe(0);
  expect(volume.getAttribute('aria-valuetext')).toBe('0%');
  expect(button('mute').querySelector('.lucide-volume')).not.toBeNull();

  act(() => {
    video.muted = true;
    video.dispatchEvent(new Event('volumechange'));
  });
  expect(button('unmute').querySelector('.lucide-volume-x')).not.toBeNull();
  expect(Number(volume.value)).toBe(0);

  act(() => {
    video.volume = 1;
    video.dispatchEvent(new Event('volumechange'));
  });
  expect(Number(volume.value)).toBe(0);
  expect(button('unmute')).not.toBeNull();
  expect(volume.getAttribute('aria-valuetext')).toBe('0%');
});

it('keeps hover decoding separate from playback and disables seeking after media errors', () => {
  const video = mount();
  video.currentTime = 7;
  const seek = host.querySelector<HTMLInputElement>('[aria-label="gallery.preview.player.seek"]')!;
  vi.spyOn(seek, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 10));
  act(() => seek.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 50 })));
  expect(host.querySelector('[data-ui="gallery.preview.player.framePopover"]')).not.toBeNull();
  expect(video.currentTime).toBe(7);
  act(() => video.dispatchEvent(new Event('error')));
  expect(seek.disabled).toBe(true);
  expect(host.querySelector('[data-ui="gallery.preview.player.framePopover"]')).toBeNull();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('player.failed');
});

it('switches fit to intrinsic size and seeks through the native range', () => {
  const video = mount();
  video.currentTime = 8;
  const select = button('scale');
  act(() => {
    select.click();
  });
  const original = [
    ...document.querySelectorAll<HTMLButtonElement>('[role="listbox"] [role="option"]'),
  ].find((option) => option.textContent?.includes('gallery.preview.player.original'));
  act(() => original?.click());
  expect(video.className).toContain('max-w-none');
  expect(host.querySelector('video')).toBe(video);
  expect(video.currentTime).toBe(8);
  expect(
    video.closest('[data-ui="gallery.preview.player"]')?.querySelector('[tabindex="0"]')?.className
  ).toContain('overflow-auto');
  expect(button('scale')).not.toBeNull();
  expect(button('fullscreen')).not.toBeNull();
  const seek = host.querySelector<HTMLInputElement>('[aria-label="gallery.preview.player.seek"]')!;
  act(() => {
    seek.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(seek, '12');
    seek.dispatchEvent(new Event('input', { bubbles: true }));
    seek.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(video.currentTime).toBe(12);
  expect(host.querySelector('[data-sample-time="12"]')).not.toBeNull();
  act(() => seek.blur());
  expect(host.querySelector('[data-ui="gallery.preview.player.framePopover"]')).toBeNull();
});

it('requests fullscreen on the controls container and handles failure', async () => {
  mount();
  const player = host.querySelector<HTMLElement>('[data-ui="gallery.preview.player"]')!;
  const request = vi.fn().mockRejectedValue(new Error('denied'));
  Object.defineProperty(player, 'requestFullscreen', { value: request });
  await act(async () => button('fullscreen').click());
  expect(request).toHaveBeenCalledOnce();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('actionFailed');
});

it('owns fullscreen Escape and restores focus after fullscreenchange', async () => {
  mount();
  const player = host.querySelector<HTMLElement>('[data-ui="gallery.preview.player"]')!;
  const exit = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exit });
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: player });
  act(() => document.dispatchEvent(new Event('fullscreenchange')));
  const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  await act(async () => button('exitFullscreen').dispatchEvent(event));
  expect(event.defaultPrevented).toBe(true);
  expect(exit).toHaveBeenCalledOnce();
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
  act(() => document.dispatchEvent(new Event('fullscreenchange')));
  expect(document.activeElement).toBe(button('fullscreen'));
});

function setupDeferredFullscreen() {
  const player = host.querySelector<HTMLElement>('[data-ui="gallery.preview.player"]')!;
  let activeFullscreen: Element | null = null;
  const pendingExits: Array<() => void> = [];
  const exit = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        pendingExits.push(resolve);
      })
  );
  Object.defineProperty(document, 'fullscreenElement', {
    configurable: true,
    get: () => activeFullscreen,
  });
  Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exit });
  return {
    exit,
    enter: () => {
      activeFullscreen = player;
      act(() => document.dispatchEvent(new Event('fullscreenchange')));
    },
    leave: (blurDisabled = false) => {
      act(() => {
        // jsdom ignores blur() on a disabled button; focus documentElement to model browser blur.
        if (blurDisabled) document.documentElement.focus();
        activeFullscreen = null;
        document.dispatchEvent(new Event('fullscreenchange'));
      });
    },
    resolveExit: () =>
      act(async () => {
        pendingExits.shift()?.();
      }),
    cleanup: () => {
      Reflect.deleteProperty(document, 'fullscreenElement');
      Reflect.deleteProperty(document, 'exitFullscreen');
    },
  };
}

it('restores fullscreen button focus after deferred exitFullscreen clears pending on Escape and click', async () => {
  const video = mount();
  const fs = setupDeferredFullscreen();
  try {
    // Escape path: fullscreenchange arrives while exitFullscreen is still pending (button disabled).
    fs.enter();
    act(() => button('exitFullscreen').focus());
    expect(document.activeElement).toBe(button('exitFullscreen'));
    const escape = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    act(() => button('exitFullscreen').dispatchEvent(escape));
    expect(escape.defaultPrevented).toBe(true);
    expect(fs.exit).toHaveBeenCalledTimes(1);
    expect(button('exitFullscreen').disabled).toBe(true);
    fs.leave(true);
    expect(button('fullscreen').disabled).toBe(true);
    expect(document.activeElement).toBe(document.body);
    await fs.resolveExit();
    expect(button('fullscreen').disabled).toBe(false);
    expect(document.activeElement).toBe(button('fullscreen'));

    // Subsequent focus moves and re-renders do not steal focus back.
    const mute = button('mute');
    act(() => {
      mute.focus();
      video.dispatchEvent(new Event('play'));
    });
    expect(document.activeElement).toBe(mute);

    // Click path: fullscreenchange arrives while exitFullscreen is still pending.
    fs.enter();
    act(() => button('exitFullscreen').focus());
    act(() => button('exitFullscreen').click());
    expect(fs.exit).toHaveBeenCalledTimes(2);
    expect(button('exitFullscreen').disabled).toBe(true);
    fs.leave(true);
    expect(button('fullscreen').disabled).toBe(true);
    expect(document.activeElement).toBe(document.body);
    await fs.resolveExit();
    expect(button('fullscreen').disabled).toBe(false);
    expect(document.activeElement).toBe(button('fullscreen'));
  } finally {
    fs.cleanup();
  }
});

it('restores focus on native fullscreenchange Escape and preserves user focus while exit is pending', async () => {
  mount();
  const fs = setupDeferredFullscreen();
  try {
    // Ordinary native Escape: browser exits fullscreen directly without calling toggleFullscreen.
    fs.enter();
    fs.leave();
    expect(fs.exit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button('fullscreen'));

    // User focus moved to another control while deferred exitFullscreen is pending is preserved.
    fs.enter();
    act(() => button('exitFullscreen').click());
    expect(fs.exit).toHaveBeenCalledOnce();
    fs.leave(true);
    expect(button('fullscreen').disabled).toBe(true);
    expect(document.activeElement).toBe(document.body);
    const mute = button('mute');
    act(() => mute.focus());
    expect(document.activeElement).toBe(mute);
    await fs.resolveExit();
    expect(button('fullscreen').disabled).toBe(false);
    expect(document.activeElement).toBe(mute);
  } finally {
    fs.cleanup();
  }
});

it('restores focus from ancestor dialog fallback without stealing other control or dialog focus', async () => {
  act(() =>
    root.render(
      <>
        <dialog open tabIndex={-1} data-ui="test.ownerDialog">
          <button type="button" data-ui="test.dialogClose">
            Close
          </button>
          <PreviewVideo src="blob:clip" surface="modal" />
        </dialog>
        <dialog open tabIndex={-1} data-ui="test.otherDialog" />
      </>
    )
  );
  const ownerDialog = host.querySelector<HTMLDialogElement>('[data-ui="test.ownerDialog"]')!;
  const dialogClose = host.querySelector<HTMLButtonElement>('[data-ui="test.dialogClose"]')!;
  const otherDialog = host.querySelector<HTMLDialogElement>('[data-ui="test.otherDialog"]')!;
  const fs = setupDeferredFullscreen();
  try {
    // Ancestor dialog fallback focus (including focusin during pending exit) restores to button.
    fs.enter();
    act(() => button('exitFullscreen').click());
    fs.leave();
    act(() => ownerDialog.focus());
    expect(document.activeElement).toBe(ownerDialog);
    await fs.resolveExit();
    expect(document.activeElement).toBe(button('fullscreen'));

    // Focus moved to a sibling control inside the same dialog is preserved.
    fs.enter();
    act(() => button('exitFullscreen').click());
    fs.leave(true);
    act(() => dialogClose.focus());
    expect(document.activeElement).toBe(dialogClose);
    await fs.resolveExit();
    expect(document.activeElement).toBe(dialogClose);

    // Focus on another dialog before native exit is preserved.
    fs.enter();
    act(() => otherDialog.focus());
    expect(document.activeElement).toBe(otherDialog);
    fs.leave();
    expect(document.activeElement).toBe(otherDialog);
  } finally {
    fs.cleanup();
  }
});

it('labels the displayed frame with its own sampled time and keeps feedback dimensions stable', () => {
  act(() => root.render(<VideoThumbnail snapshot={{ sampleTime: 4, status: 'loading' }} />));
  expect(host.querySelector('[data-sample-time="4"]')?.textContent).toContain('0:04');
  const frameBox = host.querySelector('[data-ui="gallery.preview.player.frame"] > div');
  expect(frameBox?.className).toContain('aspect-video');
  act(() =>
    root.render(
      <VideoThumbnail
        snapshot={{
          sampleTime: 9,
          status: 'ready',
          dataUrl: 'data:image/jpeg;base64,YQ==',
        }}
      />
    )
  );
  expect(host.querySelector('[data-sample-time="9"] img')?.getAttribute('src')).toContain(
    'data:image/jpeg'
  );
  expect(host.querySelector('[data-sample-time="9"]')?.textContent).toContain('0:09');
  act(() => root.render(<VideoThumbnail snapshot={{ sampleTime: 9, status: 'error' }} />));
  expect(host.querySelector('[role="status"]')?.textContent).toContain('frameFailed');
  expect(host.querySelector('[data-sample-time="9"] img')).toBeNull();
});

it('clamps the hover frame to the player at both timeline edges', () => {
  mount();
  const player = host.querySelector<HTMLElement>('[data-ui="gallery.preview.player"]')!;
  const timeline = host.querySelector<HTMLElement>('[data-ui="gallery.preview.player.timeline"]')!;
  const seek = host.querySelector<HTMLInputElement>('[aria-label="gallery.preview.player.seek"]')!;
  vi.spyOn(player, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 100, 300, 250));
  vi.spyOn(timeline, 'getBoundingClientRect').mockReturnValue(new DOMRect(110, 300, 280, 24));
  vi.spyOn(seek, 'getBoundingClientRect').mockReturnValue(new DOMRect(110, 300, 280, 24));
  const popupRect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect');
  popupRect.mockImplementation(function (this: HTMLElement) {
    return this.dataset['ui'] === 'gallery.preview.player.framePopover'
      ? new DOMRect(0, 0, 192, 130)
      : new DOMRect();
  });

  act(() => seek.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 112 })));
  const popup = host.querySelector<HTMLElement>('[data-ui="gallery.preview.player.framePopover"]')!;
  expect(popup.style.left).toBe('-10px');
  expect(popup.style.top).toBe('-138px');

  act(() => seek.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 388 })));
  expect(popup.style.left).toBe('98px');
  expect(popup.querySelector('[data-sample-time]')).not.toBeNull();

  act(() => timeline.dispatchEvent(new MouseEvent('pointerout', { bubbles: true })));
  expect(host.querySelector('[data-ui="gallery.preview.player.framePopover"]')).toBeNull();
  act(() => seek.focus());
  expect(host.querySelector('[data-ui="gallery.preview.player.framePopover"]')).not.toBeNull();
  act(() => timeline.dispatchEvent(new MouseEvent('pointerout', { bubbles: true })));
  expect(host.querySelector('[data-ui="gallery.preview.player.framePopover"]')).not.toBeNull();
});

it.each([0, 0.37, 1])(
  'restores volume %s after mute without visible percentages',
  (previousVolume) => {
    const video = mount();
    const range = host.querySelector<HTMLInputElement>(
      'input[aria-label="gallery.preview.player.volume"]'
    )!;
    act(() => {
      video.volume = previousVolume;
      video.dispatchEvent(new Event('volumechange'));
    });
    act(() => {
      button('mute').click();
      video.dispatchEvent(new Event('volumechange'));
    });
    expect(video.muted).toBe(true);
    expect(video.volume).toBe(previousVolume);
    expect(range.valueAsNumber).toBe(0);
    expect(range.getAttribute('aria-valuetext')).toBe('0%');
    act(() => {
      button('unmute').click();
      video.dispatchEvent(new Event('volumechange'));
    });
    expect(video.muted).toBe(false);
    expect(video.volume).toBe(previousVolume);
    expect(range.valueAsNumber).toBe(previousVolume);
    expect(range.getAttribute('aria-valuetext')).toBe(`${Math.round(previousVolume * 100)}%`);
    expect(
      host.querySelector('[data-ui="gallery.preview.player.volumeGroup"]')?.textContent
    ).not.toContain('%');
  }
);

function fullscreenPlayer() {
  const player = host.querySelector<HTMLElement>('[data-ui="gallery.preview.player"]')!;
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: player });
  act(() => document.dispatchEvent(new Event('fullscreenchange')));
  return player;
}
function controlsVisible() {
  return host
    .querySelector('[data-ui="gallery.preview.player.controls"]')
    ?.getAttribute('data-visible');
}
function advance(ms = 2100) {
  act(() => vi.advanceTimersByTime(ms));
}
function pointer(target: EventTarget, type: string) {
  act(() => target.dispatchEvent(new MouseEvent(type, { bubbles: true })));
}

function dragViewport(
  target: HTMLElement,
  [x, y]: [number, number],
  [clientX, clientY]: [number, number],
  end: 'pointerup' | 'pointercancel' = 'pointerup'
) {
  const mouse = { bubbles: true, pointerId: 1, pointerType: 'mouse', button: 0 };
  act(() => {
    target.dispatchEvent(
      new PointerEvent('pointerdown', { ...mouse, buttons: 1, clientX: x, clientY: y })
    );
    target.dispatchEvent(
      new PointerEvent('pointermove', { ...mouse, buttons: 1, clientX, clientY })
    );
    target.dispatchEvent(new PointerEvent(end, { ...mouse, clientX, clientY }));
  });
}

it('hides only idle playing fullscreen controls and reveals them on activity or pause', () => {
  vi.useFakeTimers();
  const video = mount();
  act(() => video.dispatchEvent(new Event('play')));
  advance();
  expect(controlsVisible()).toBe('true');
  fullscreenPlayer();
  advance(1000);
  act(() => video.dispatchEvent(new Event('timeupdate')));
  advance(1000);
  expect(controlsVisible()).toBe('false');
  pointer(video, 'pointermove');
  expect(controlsVisible()).toBe('true');
  advance();
  expect(controlsVisible()).toBe('false');
  act(() => video.dispatchEvent(new Event('pause')));
  advance();
  expect(controlsVisible()).toBe('true');
});

it('pins active hover and keyboard focus and starts a fresh interval when they leave', async () => {
  vi.useFakeTimers();
  const video = mount();
  const player = fullscreenPlayer();
  act(() => video.dispatchEvent(new Event('play')));
  const control = button('mute');
  pointer(control, 'pointermove');
  advance();
  expect(controlsVisible()).toBe('true');
  pointer(player, 'pointerleave');
  advance();
  expect(controlsVisible()).toBe('false');
  act(() => {
    control.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    control.focus();
  });
  advance();
  expect(controlsVisible()).toBe('true');
  const outside = document.createElement('button');
  document.body.append(outside);
  await act(async () => outside.focus());
  advance(1999);
  expect(controlsVisible()).toBe('true');
  advance(1);
  expect(controlsVisible()).toBe('false');
  outside.remove();
});

it('keeps a range gesture alive outside controls until release or cancellation', () => {
  vi.useFakeTimers();
  const video = mount();
  const player = fullscreenPlayer();
  act(() => video.dispatchEvent(new Event('play')));
  const seek = host.querySelector<HTMLInputElement>('[aria-label="gallery.preview.player.seek"]')!;
  for (const completion of ['pointerup', 'pointercancel']) {
    pointer(seek, 'pointerdown');
    pointer(player, 'pointerleave');
    advance();
    expect(controlsVisible()).toBe('true');
    pointer(window, completion);
    advance();
    expect(controlsVisible()).toBe('false');
  }
});

it('pins actual expanded settings and portal focus until pointer selection closes the menu', async () => {
  vi.useFakeTimers();
  const video = mount();
  const player = fullscreenPlayer();
  act(() => video.dispatchEvent(new Event('play')));
  const speed = button('speed');
  pointer(speed, 'pointerdown');
  pointer(window, 'pointerup');
  await act(async () => speed.click());
  expect(speed.getAttribute('aria-expanded')).toBe('true');
  const option = player.querySelector<HTMLButtonElement>('[role="listbox"] [role="option"]')!;
  await act(async () => option.focus());
  advance();
  expect(controlsVisible()).toBe('true');
  // jsdom always treats programmatic focus as keyboard focus; emulate this pointer restoration.
  const nativeMatches = speed.matches.bind(speed);
  vi.spyOn(speed, 'matches').mockImplementation((selector) =>
    selector === ':focus-visible' ? false : nativeMatches(selector)
  );
  await act(async () => option.click());
  expect(speed.getAttribute('aria-expanded')).toBe('false');
  pointer(video, 'pointermove');
  advance();
  expect(controlsVisible()).toBe('false');
});

it('disposes old fullscreen/source deadlines and retains intrinsic and fit video geometry', () => {
  vi.useFakeTimers();
  const oldVideo = mount();
  fullscreenPlayer();
  act(() => oldVideo.dispatchEvent(new Event('play')));
  advance(1500);
  act(() => root.render(<PreviewVideo src="blob:replacement" />));
  const video = host.querySelector('video')!;
  expect(video).not.toBe(oldVideo);
  expect(oldVideo.hasAttribute('src')).toBe(false);
  advance(2100);
  expect(controlsVisible()).toBe('true');
  expect(video.className).toContain('object-contain');
  expect(video.className).toContain('bg-transparent');
  expect(video.className).not.toContain('bg-black');
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
  act(() => document.dispatchEvent(new Event('fullscreenchange')));
  expect(
    host.querySelector('[data-ui="gallery.preview.player"]')?.getAttribute('data-fullscreen')
  ).toBe('false');
  act(() => root.render(null));
  advance();
  expect(host.querySelector('video')).toBeNull();
});

it('gates Gallery Space during transitions and keeps other PreviewVideo hosts with their keyboard owner', async () => {
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  const press = () => {
    const event = new KeyboardEvent('keydown', {
      code: 'Space',
      key: ' ',
      bubbles: true,
      cancelable: true,
    });
    act(() => button('scale').dispatchEvent(event));
    return event;
  };
  mount();
  expect(press().defaultPrevented).toBe(true);
  expect(play).not.toHaveBeenCalled();
  act(() => root.render(<PreviewVideo src="blob:clip" spacePlayback="blocked" />));
  const control = button('scale');
  act(() => control.focus());
  expect(press().defaultPrevented).toBe(true);
  expect(play).not.toHaveBeenCalled();
  act(() => root.render(<PreviewVideo src="blob:clip" spacePlayback="enabled" />));
  await act(async () => {
    press();
  });
  expect(play).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(control);
  expect(button('play').title).toContain('(Space)');
  act(() => root.render(<PreviewVideo src="blob:clip" prepare spacePlayback="enabled" />));
  const native = vi.fn();
  button('scale').addEventListener('keydown', native);
  press();
  expect(native).toHaveBeenCalledOnce();
  expect(play).toHaveBeenCalledOnce();
  act(() => root.render(null));
  const after = new KeyboardEvent('keydown', { code: 'Space', bubbles: true, cancelable: true });
  act(() => window.dispatchEvent(after));
  expect(after.defaultPrevented).toBe(false);
});

it('toggles the same Gallery video once per press, consumes holds and keeps rejected Play retryable', async () => {
  const video = mount();
  const play = vi
    .spyOn(HTMLMediaElement.prototype, 'play')
    .mockRejectedValueOnce(new Error('denied'))
    .mockImplementation(function (this: HTMLMediaElement) {
      Object.defineProperty(this, 'paused', { configurable: true, value: false });
      this.dispatchEvent(new Event('play'));
      return Promise.resolve();
    });
  const pause = vi.mocked(HTMLMediaElement.prototype.pause).mockImplementation(function (
    this: HTMLMediaElement
  ) {
    Object.defineProperty(this, 'paused', { configurable: true, value: true });
    this.dispatchEvent(new Event('pause'));
  });
  act(() => root.render(<PreviewVideo src="blob:clip" spacePlayback="enabled" />));
  const action = document.createElement('input');
  action.type = 'checkbox';
  host.append(action);
  action.focus();
  const press = (repeat = false) => {
    const event = new KeyboardEvent('keydown', {
      code: 'Space',
      key: ' ',
      repeat,
      bubbles: true,
      cancelable: true,
    });
    act(() => action.dispatchEvent(event));
    return event;
  };
  await act(async () => {
    press();
  });
  expect(play).toHaveBeenCalledOnce();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('actionFailed');
  await act(async () => {
    press();
  });
  expect(play).toHaveBeenCalledTimes(2);
  expect(video.paused).toBe(false);
  press(true);
  expect(play).toHaveBeenCalledTimes(2);
  expect(pause).not.toHaveBeenCalled();
  press();
  expect(pause).toHaveBeenCalledOnce();
  expect(video.paused).toBe(true);
  expect(action.checked).toBe(false);
  expect(document.activeElement).toBe(action);
});

it('tracks actual playback position between sparse timeupdate events', () => {
  vi.useFakeTimers();
  const video = mount();
  Object.defineProperty(video, 'paused', { configurable: true, writable: true, value: false });
  act(() => video.dispatchEvent(new Event('play')));
  video.currentTime = 0.12;
  act(() => vi.advanceTimersByTime(32));
  const range = host.querySelector<HTMLInputElement>('[aria-label="gallery.preview.player.seek"]')!;
  expect(range.valueAsNumber).toBeCloseTo(0.12, 3);
});

it('shows current and total time in the control row across play, seek and pause', () => {
  const video = mount();
  const clock = host.querySelector<HTMLElement>('[data-ui="gallery.preview.player.time"]')!;
  const row = host.querySelector<HTMLElement>('[data-ui="gallery.preview.player.controls-row"]')!;
  expect(row.contains(clock)).toBe(true);
  expect(clock.textContent).toBe('0:00 / 0:30');
  act(() => {
    video.currentTime = 12;
    video.dispatchEvent(new Event('timeupdate'));
    video.dispatchEvent(new Event('play'));
  });
  expect(clock.textContent).toBe('0:12 / 0:30');
  act(() => video.dispatchEvent(new Event('pause')));
  expect(clock.textContent).toBe('0:12 / 0:30');
  act(() => root.render(<PreviewVideo src="blob:unknown" />));
  expect(host.querySelector('[data-ui="gallery.preview.player.time"]')?.textContent).toBe('—');
});

it('supports modal surface sizing, intrinsic size reporting, and omitting the scale toggle', () => {
  const onIntrinsicSize = vi.fn();
  const onFullscreenChange = vi.fn();
  const onRegisterPlayback = vi.fn();
  act(() =>
    root.render(
      <PreviewVideo
        src="blob:fragment"
        surface="modal"
        showScaleToggle={false}
        videoSize={{ width: 320, height: 180 }}
        videoDataUi="gallery.videoReview.quickPreviewVideo"
        onIntrinsicSize={onIntrinsicSize}
        onFullscreenChange={onFullscreenChange}
        onRegisterPlayback={onRegisterPlayback}
      />
    )
  );
  const player = host.querySelector<HTMLElement>('[data-ui="gallery.preview.player"]')!;
  const video = host.querySelector<HTMLVideoElement>(
    '[data-ui="gallery.videoReview.quickPreviewVideo"]'
  )!;
  expect(player.getAttribute('data-surface')).toBe('modal');
  expect(host.querySelector('[aria-label="gallery.preview.player.scale"]')).toBeNull();
  expect(video.getAttribute('controlslist')).toBe('nodownload');
  expect([video.style.width, video.style.height]).toEqual(['320px', '180px']);
  expect(onRegisterPlayback).toHaveBeenCalledWith(
    expect.objectContaining({ pause: expect.any(Function), exitFullscreen: expect.any(Function) })
  );

  Object.defineProperty(video, 'videoWidth', { configurable: true, value: 640 });
  Object.defineProperty(video, 'videoHeight', { configurable: true, value: 360 });
  Object.defineProperty(video, 'duration', { configurable: true, value: 4 });
  act(() => video.dispatchEvent(new Event('loadedmetadata')));
  expect(onIntrinsicSize).toHaveBeenCalledWith('blob:fragment', 640, 360);
  // Modal surface keeps the frame unobstructed without a central play overlay.
  expect(host.querySelector('[data-ui="gallery.preview.player.centralPlay"]')).toBeNull();

  fullscreenPlayer();
  expect(onFullscreenChange).toHaveBeenLastCalledWith(true);
  expect([video.style.width, video.style.height]).toEqual(['', '']);
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
  act(() => document.dispatchEvent(new Event('fullscreenchange')));
  expect(onFullscreenChange).toHaveBeenLastCalledWith(false);
  expect([video.style.width, video.style.height]).toEqual(['320px', '180px']);
});

it('plays through the central keyboard control or fitted free area without bubbling twice', async () => {
  const video = mount();
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  const central = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.preview.player.centralPlay"]'
  )!;
  expect(central.getAttribute('aria-label')).toBe('gallery.preview.player.playVideo');
  central.focus();
  expect(document.activeElement).toBe(central);
  await act(async () => central.click());
  expect(play).toHaveBeenCalledTimes(1);
  await act(async () => video.click());
  expect(play).toHaveBeenCalledTimes(2);
  act(() => video.dispatchEvent(new Event('play')));
  expect(host.querySelector('[data-ui="gallery.preview.player.centralPlay"]')).toBeNull();
  act(() => video.dispatchEvent(new Event('pause')));
  expect(host.querySelector('[data-ui="gallery.preview.player.centralPlay"]')).not.toBeNull();
});

it('keeps the central play hidden after intrinsic navigation until a new source opens', async () => {
  const video = mount();
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  act(() => button('scale').click());
  const original = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(
    (option) => option.textContent?.includes('gallery.preview.player.original')
  )!;
  act(() => original.click());
  const viewport = host.querySelector<HTMLElement>('[data-ui="gallery.preview.player.viewport"]')!;
  dragViewport(viewport, [100, 100], [60, 70]);
  expect(viewport.scrollLeft).toBe(40);
  expect(viewport.scrollTop).toBe(30);
  await act(async () => video.click());
  expect(play).not.toHaveBeenCalled();
  act(() => button('scale').click());
  const fit = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((option) =>
    option.textContent?.includes('gallery.preview.player.fit')
  )!;
  act(() => fit.click());
  expect(host.querySelector('[data-ui="gallery.preview.player.centralPlay"]')).toBeNull();
  act(() => root.render(<PreviewVideo src="blob:new-opening" />));
  const next = host.querySelector('video')!;
  Object.defineProperty(next, 'duration', { configurable: true, value: 10 });
  act(() => next.dispatchEvent(new Event('loadedmetadata')));
  expect(host.querySelector('[data-ui="gallery.preview.player.centralPlay"]')).not.toBeNull();
});

it('does not play for fitted drag/cancel, prepared video or a blocked transition', async () => {
  const video = mount();
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  dragViewport(video, [10, 0], [30, 0], 'pointercancel');
  await act(async () => video.click());
  expect(play).not.toHaveBeenCalled();
  act(() => root.render(<PreviewVideo src="blob:clip" spacePlayback="blocked" />));
  await act(async () => video.click());
  expect(play).not.toHaveBeenCalled();
  act(() => root.render(<PreviewVideo src="blob:clip" prepare />));
  expect(host.querySelector('[data-ui="gallery.preview.player.centralPlay"]')).toBeNull();
  await act(async () => video.click());
  expect(play).not.toHaveBeenCalled();
});

it('stops frame updates on buffering/pause/end and reads seek/rate directly without extrapolation', () => {
  vi.useFakeTimers();
  const cancelFrame = vi.spyOn(globalThis, 'cancelAnimationFrame');
  const video = mount();
  Object.defineProperty(video, 'paused', { configurable: true, writable: true, value: false });
  const range = host.querySelector<HTMLInputElement>('[aria-label="gallery.preview.player.seek"]')!;
  act(() => video.dispatchEvent(new Event('play')));
  video.currentTime = 3.2;
  act(() => vi.advanceTimersByTime(32));
  expect(range.valueAsNumber).toBeCloseTo(3.2);
  act(() => video.dispatchEvent(new Event('waiting')));
  video.currentTime = 5;
  act(() => vi.advanceTimersByTime(64));
  expect(range.valueAsNumber).toBeCloseTo(3.2);
  act(() => video.dispatchEvent(new Event('playing')));
  act(() => vi.advanceTimersByTime(32));
  expect(range.valueAsNumber).toBe(5);
  for (const event of ['pause', 'ended']) {
    video.currentTime += 0.25;
    const stoppedAt = video.currentTime;
    act(() => video.dispatchEvent(new Event(event)));
    expect(range.valueAsNumber).toBe(stoppedAt);
    video.currentTime += 1;
    act(() => vi.advanceTimersByTime(32));
    expect(range.valueAsNumber).toBe(stoppedAt);
  }
  video.playbackRate = 2;
  video.currentTime = 16;
  act(() => {
    video.dispatchEvent(new Event('ratechange'));
    video.dispatchEvent(new Event('play'));
  });
  act(() => vi.advanceTimersByTime(32));
  expect(range.valueAsNumber).toBe(16);
  const beforeReplacement = cancelFrame.mock.calls.length;
  act(() => root.render(<PreviewVideo src="blob:replacement" />));
  expect(cancelFrame.mock.calls.length).toBeGreaterThan(beforeReplacement);
  expect(
    host.querySelector<HTMLInputElement>('[aria-label="gallery.preview.player.seek"]')
      ?.valueAsNumber
  ).toBe(0);
  act(() => root.render(null));
  act(() => vi.advanceTimersByTime(64));
  expect(host.querySelector('video')).toBeNull();
});

it('auto-hides after pointer fullscreen entry and stays pinned after keyboard fullscreen entry', async () => {
  vi.useFakeTimers();
  const video = mount();
  const player = host.querySelector<HTMLElement>('[data-ui="gallery.preview.player"]')!;
  let activeFullscreen: Element | null = null;
  Object.defineProperty(document, 'fullscreenElement', {
    configurable: true,
    get: () => activeFullscreen,
  });
  Object.defineProperty(document, 'exitFullscreen', {
    configurable: true,
    value: vi.fn(() => {
      activeFullscreen = null;
      document.dispatchEvent(new Event('fullscreenchange'));
      return Promise.resolve();
    }),
  });
  Object.defineProperty(player, 'requestFullscreen', {
    configurable: true,
    value: vi.fn(() => {
      activeFullscreen = player;
      document.dispatchEvent(new Event('fullscreenchange'));
      return Promise.resolve();
    }),
  });
  try {
    act(() => video.dispatchEvent(new Event('play')));

    const enter = button('fullscreen');
    // jsdom has no hit testing and treats programmatic focus as keyboard focus.
    // The pointer is over the controls when the fullscreen session starts.
    const controls = enter.closest('[data-ui="gallery.preview.player.controls"]')!;
    const matchesControls = controls.matches.bind(controls);
    const hoverSpy = vi
      .spyOn(controls, 'matches')
      .mockImplementation((selector) => selector === ':hover' || matchesControls(selector));
    const nativeMatches = enter.matches.bind(enter);
    const focusVisibleSpy = vi
      .spyOn(enter, 'matches')
      .mockImplementation((selector) =>
        selector === ':focus-visible' ? false : nativeMatches(selector)
      );
    await act(async () => {
      enter.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      enter.focus();
      enter.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
      enter.click();
    });
    expect(document.activeElement).toBe(button('exitFullscreen'));
    // While the pointer remains over the controls, the bar stays visible.
    advance(2100);
    expect(controlsVisible()).toBe('true');
    // Moving the pointer onto the media outside the controls starts the 2000ms auto-hide timer.
    hoverSpy.mockRestore();
    pointer(video, 'pointermove');
    advance(1999);
    expect(controlsVisible()).toBe('true');
    advance(1);
    expect(controlsVisible()).toBe('false');
    focusVisibleSpy.mockRestore();

    await act(async () => {
      const exitButton = button('exitFullscreen');
      exitButton.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      exitButton.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
      exitButton.click();
    });
    expect(activeFullscreen).toBeNull();
    expect(document.activeElement).toBe(button('fullscreen'));

    const restored = button('fullscreen');
    await act(async () => {
      restored.focus();
      restored.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      restored.click();
    });
    expect(document.activeElement).toBe(button('exitFullscreen'));
    advance(3000);
    expect(controlsVisible()).toBe('true');

    await act(async () => {
      video.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      button('exitFullscreen').blur();
      video.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    });
    advance(1999);
    expect(controlsVisible()).toBe('true');
    advance(1);
    expect(controlsVisible()).toBe('false');
  } finally {
    Reflect.deleteProperty(document, 'fullscreenElement');
    Reflect.deleteProperty(document, 'exitFullscreen');
  }
});

it('supports Fit / Original (1:1) and drag-pan in modal windowed and fullscreen surfaces', () => {
  act(() =>
    root.render(
      <PreviewVideo
        src="blob:fragment-scale"
        surface="modal"
        videoSize={{ width: 640, height: 360 }}
        videoDataUi="gallery.videoReview.quickPreviewVideo"
      />
    )
  );
  const player = host.querySelector<HTMLElement>('[data-ui="gallery.preview.player"]')!;
  const viewport = host.querySelector<HTMLElement>('[data-ui="gallery.preview.player.viewport"]')!;
  const video = host.querySelector<HTMLVideoElement>(
    '[data-ui="gallery.videoReview.quickPreviewVideo"]'
  )!;
  Object.defineProperty(video, 'duration', { configurable: true, value: 10 });
  act(() => video.dispatchEvent(new Event('loadedmetadata')));

  // Default modal windowed state is Fit with contained videoSize.
  expect(viewport.getAttribute('data-scale')).toBe('fit');
  expect([video.style.width, video.style.height]).toEqual(['640px', '360px']);
  expect(player.getAttribute('data-theme')).toBeNull();

  // Switch to Original (1:1) in windowed modal: viewport locks height, video uses intrinsic size, drag-pan works.
  act(() => button('scale').click());
  const originalOption = [
    ...document.querySelectorAll<HTMLButtonElement>('[role="listbox"] [role="option"]'),
  ].find((item) => item.textContent?.includes('gallery.preview.player.original'))!;
  act(() => originalOption.click());
  expect(viewport.getAttribute('data-scale')).toBe('original');
  expect(viewport.style.height).toBe('360px');
  expect(viewport.className).toContain('overflow-auto');
  expect([video.style.width, video.style.height]).toEqual(['', '']);
  expect(video.className).toContain('max-w-none');

  dragViewport(viewport, [120, 90], [70, 50]);
  expect(viewport.scrollLeft).toBe(50);
  expect(viewport.scrollTop).toBe(40);

  // Enter fullscreen while in Original (1:1): dark theme applies and 1:1 mode persists in fullscreen.
  fullscreenPlayer();
  expect(player.getAttribute('data-theme')).toBe('dark');
  expect(viewport.getAttribute('data-scale')).toBe('original');
  expect(viewport.style.height).toBe('');
  expect(video.className).toContain('max-w-none');

  // Switch back to Fit in fullscreen.
  act(() => button('scale').click());
  const fitOption = [
    ...player.querySelectorAll<HTMLButtonElement>('[role="listbox"] [role="option"]'),
  ].find((item) => item.textContent?.includes('gallery.preview.player.fit'))!;
  act(() => fitOption.click());
  expect(viewport.getAttribute('data-scale')).toBe('fit');
  expect(video.className).toContain('object-contain');

  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
  act(() => document.dispatchEvent(new Event('fullscreenchange')));
  expect(player.getAttribute('data-theme')).toBeNull();
  expect([video.style.width, video.style.height]).toEqual(['640px', '360px']);
});

it('opens speed and scale portaled menus with independent non-wrapping width and viewport clamping', () => {
  const originalWidth = window.innerWidth;
  const originalHeight = window.innerHeight;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 720 });
  try {
    mount();
    const speedButton = button('speed');
    const scaleButton = button('scale');
    const speedShell = speedButton.closest<HTMLElement>('.sniptale-select-shell')!;
    const scaleShell = scaleButton.closest<HTMLElement>('.sniptale-select-shell')!;
    vi.spyOn(speedShell, 'getBoundingClientRect').mockReturnValue(new DOMRect(1180, 660, 60, 40));
    vi.spyOn(scaleShell, 'getBoundingClientRect').mockReturnValue(new DOMRect(1160, 660, 76, 40));

    act(() => speedButton.click());
    const speedMenu = document.querySelector<HTMLElement>('[role="listbox"]')!;
    expect(speedMenu).not.toBeNull();
    expect(speedMenu.className).toContain('sniptale-video-select-menu');
    expect(speedMenu.className).toContain('sniptale-video-select-menu-speed');
    expect(speedMenu.style.width).toBe('128px');
    expect(parseFloat(speedMenu.style.left) + 128).toBeLessThanOrEqual(1272);
    expect(parseFloat(speedMenu.style.top)).toBeLessThan(660);
    const speedLabels = [...speedMenu.querySelectorAll('[role="option"]')].map((node) =>
      node.textContent?.trim()
    );
    expect(speedLabels).toEqual(['0.5×', '0.75×', '1×', '1.25×', '1.5×', '2×']);
    expect(
      speedMenu.querySelector('[role="option"][aria-selected="true"] .sniptale-select-option-check')
    ).not.toBeNull();
    act(() => {
      speedMenu
        .querySelector<HTMLButtonElement>('[role="option"]')
        ?.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
        );
    });
    expect(document.querySelector('[role="listbox"]')).toBeNull();

    act(() => scaleButton.click());
    const scaleMenu = document.querySelector<HTMLElement>('[role="listbox"]')!;
    expect(scaleMenu).not.toBeNull();
    expect(scaleMenu.className).toContain('sniptale-video-select-menu');
    expect(scaleMenu.className).toContain('sniptale-video-select-menu-scale');
    const scaleMenuWidth = parseFloat(scaleMenu.style.width);
    expect(scaleMenuWidth).toBeGreaterThanOrEqual(184);
    expect(parseFloat(scaleMenu.style.left) + scaleMenuWidth).toBeLessThanOrEqual(1272);
    expect(parseFloat(scaleMenu.style.top)).toBeLessThan(660);
    act(() => {
      scaleMenu
        .querySelector<HTMLButtonElement>('[role="option"]')
        ?.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
        );
    });
    expect(document.querySelector('[role="listbox"]')).toBeNull();
  } finally {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: originalHeight });
  }
});

it('advances native playback seek fill and time readout on rAF without React commits and syncs pause and seek', () => {
  vi.useFakeTimers();
  const commits = vi.fn();
  act(() =>
    root.render(
      <Profiler id="native-player" onRender={commits}>
        <PreviewVideo src="blob:clip" />
      </Profiler>
    )
  );
  const video = host.querySelector('video')!;
  Object.defineProperty(video, 'duration', { configurable: true, value: 30 });
  Object.defineProperty(video, 'paused', { configurable: true, writable: true, value: false });
  act(() => video.dispatchEvent(new Event('loadedmetadata')));
  act(() => video.dispatchEvent(new Event('play')));
  const seek = host.querySelector<HTMLInputElement>('[aria-label="gallery.preview.player.seek"]')!;
  const readout = host.querySelector<HTMLElement>('[data-ui="gallery.preview.player.time"]')!;
  commits.mockClear();

  for (const [seconds, expectedFill, expectedReadout] of [
    [1.5, '5%', '0:01 / 0:30'],
    [3.75, '12.5%', '0:03 / 0:30'],
    [12.5, '41.67%', '0:12 / 0:30'],
  ] as const) {
    video.currentTime = seconds;
    act(() => vi.advanceTimersByTime(16));
    expect(seek.valueAsNumber).toBeCloseTo(seconds, 3);
    expect(seek.style.getPropertyValue('--sniptale-range-fill-ratio')).toBe(expectedFill);
    expect(seek.getAttribute('aria-valuetext')).toBe(expectedReadout);
    expect(readout.textContent).toBe(expectedReadout);
  }
  expect(commits).not.toHaveBeenCalled();

  act(() => {
    video.currentTime = 15;
    video.dispatchEvent(new Event('timeupdate'));
  });
  expect(seek.valueAsNumber).toBe(15);
  expect(seek.style.getPropertyValue('--sniptale-range-fill-ratio')).toBe('50%');
  expect(readout.textContent).toBe('0:15 / 0:30');
  expect(commits).not.toHaveBeenCalled();

  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(seek, '21');
    seek.dispatchEvent(new Event('input', { bubbles: true }));
    seek.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(video.currentTime).toBe(21);
  expect(seek.style.getPropertyValue('--sniptale-range-fill-ratio')).toBe('70%');
  expect(readout.textContent).toBe('0:21 / 0:30');
  expect(commits).not.toHaveBeenCalled();

  video.currentTime = 21.5;
  act(() => video.dispatchEvent(new Event('pause')));
  expect(seek.valueAsNumber).toBe(21.5);
  expect(readout.textContent).toBe('0:21 / 0:30');
  video.currentTime = 24;
  act(() => vi.advanceTimersByTime(64));
  expect(seek.valueAsNumber).toBe(21.5);
});

it('updates selected speed and scale menu options, supports keyboard navigation, and closes menus on Escape', () => {
  const video = mount();
  const speedButton = button('speed');
  act(() => speedButton.click());
  const speedMenu = document.querySelector<HTMLElement>(
    '[data-floating-ui-root="true"].sniptale-select-menu.sniptale-video-select-menu'
  )!;
  expect(speedMenu).not.toBeNull();
  const initialOptions = [...speedMenu.querySelectorAll<HTMLButtonElement>('[role="option"]')];
  const oneX = initialOptions.find((option) => option.textContent?.includes('1×'))!;
  const onePointFiveX = initialOptions.find((option) => option.textContent?.includes('1.5×'))!;
  expect(oneX.classList.contains('sniptale-select-option-selected')).toBe(true);
  expect(oneX.getAttribute('aria-selected')).toBe('true');
  expect(onePointFiveX.classList.contains('sniptale-select-option-selected')).toBe(false);

  act(() => {
    oneX.focus();
    oneX.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
    );
  });
  expect(document.activeElement).not.toBe(oneX);

  act(() => {
    onePointFiveX.click();
    video.dispatchEvent(new Event('ratechange'));
  });
  expect(video.playbackRate).toBe(1.5);

  act(() => speedButton.click());
  const reopenedOptions = [
    ...document.querySelectorAll<HTMLButtonElement>(
      '[data-floating-ui-root="true"].sniptale-video-select-menu [role="option"]'
    ),
  ];
  const updatedOneX = reopenedOptions.find((option) => option.textContent?.includes('1×'))!;
  const updatedOnePointFiveX = reopenedOptions.find((option) =>
    option.textContent?.includes('1.5×')
  )!;
  expect(updatedOneX.classList.contains('sniptale-select-option-selected')).toBe(false);
  expect(updatedOnePointFiveX.classList.contains('sniptale-select-option-selected')).toBe(true);
  expect(updatedOnePointFiveX.querySelector('.sniptale-select-option-check')).not.toBeNull();
  act(() => {
    updatedOnePointFiveX.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
  });
  expect(document.querySelector('[role="listbox"]')).toBeNull();

  const scaleButton = button('scale');
  act(() => scaleButton.click());
  const scaleOptions = [
    ...document.querySelectorAll<HTMLButtonElement>(
      '[data-floating-ui-root="true"].sniptale-video-select-menu-scale [role="option"]'
    ),
  ];
  const fitOption = scaleOptions.find((option) =>
    option.textContent?.includes('gallery.preview.player.fit')
  )!;
  const originalOption = scaleOptions.find((option) =>
    option.textContent?.includes('gallery.preview.player.original')
  )!;
  expect(fitOption.classList.contains('sniptale-select-option-selected')).toBe(true);
  expect(originalOption.classList.contains('sniptale-select-option-selected')).toBe(false);
  act(() => originalOption.click());
  act(() => scaleButton.click());
  const updatedScaleOptions = [
    ...document.querySelectorAll<HTMLButtonElement>(
      '[data-floating-ui-root="true"].sniptale-video-select-menu-scale [role="option"]'
    ),
  ];
  const updatedOriginal = updatedScaleOptions.find((option) =>
    option.textContent?.includes('gallery.preview.player.original')
  )!;
  expect(updatedOriginal.classList.contains('sniptale-select-option-selected')).toBe(true);
  act(() => {
    updatedOriginal.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
  });
});

it('keeps Space native in inputs and summaries and controls playback on player buttons', async () => {
  mount();
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  act(() => root.render(<PreviewVideo src="blob:clip" spacePlayback="enabled" />));
  const input = document.createElement('input');
  input.type = 'text';
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = 'Projects';
  details.append(summary);
  host.append(input, details);
  const press = (target: HTMLElement) => {
    target.focus();
    const event = new KeyboardEvent('keydown', {
      code: 'Space',
      key: ' ',
      bubbles: true,
      cancelable: true,
    });
    act(() => target.dispatchEvent(event));
    return event;
  };
  expect(press(input).defaultPrevented).toBe(false);
  expect(press(summary).defaultPrevented).toBe(false);
  expect(play).not.toHaveBeenCalled();
  await act(async () => {
    expect(press(button('scale')).defaultPrevented).toBe(true);
  });
  expect(play).toHaveBeenCalledOnce();
});

it('opens an explicit comparison at original size and keeps Fit as the ordinary default', () => {
  const change = vi.fn();
  act(() =>
    root.render(
      <PreviewVideo
        surface="modal"
        src="blob:a"
        initialFit={false}
        onFitChange={change}
        videoSize={{ width: 320, height: 180 }}
      />
    )
  );
  const viewport = host.querySelector<HTMLElement>('[data-ui="gallery.preview.player.viewport"]')!;
  expect(viewport.dataset['scale']).toBe('original');
  expect(viewport.style.height).toBe('180px');
  const video = host.querySelector('video')!;
  Object.defineProperty(video, 'duration', { configurable: true, value: 4 });
  act(() => video.dispatchEvent(new Event('loadedmetadata')));
  act(() => button('scale').click());
  const fit = [
    ...document.querySelectorAll<HTMLButtonElement>('[role="listbox"] [role="option"]'),
  ].find((item) => item.textContent?.includes('gallery.preview.player.fit'))!;
  act(() => fit.click());
  expect(change).toHaveBeenCalledWith(true);
  expect(viewport.dataset['scale']).toBe('fit');
  act(() => root.render(<PreviewVideo surface="modal" src="blob:b" />));
  expect(
    host.querySelector('[data-ui="gallery.preview.player.viewport"]')?.getAttribute('data-scale')
  ).toBe('fit');
});
