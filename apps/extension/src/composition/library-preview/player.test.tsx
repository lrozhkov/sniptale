// @vitest-environment jsdom
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LibraryNavigation } from './navigation';
import { LibraryMediaPlayer } from './player';
vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));
let container: HTMLDivElement;
let root: Root;
let video: HTMLVideoElement;
const control = (key: string) =>
  container.querySelector<HTMLButtonElement>(`[aria-label="${key}"]`)!;
function space(target: HTMLElement) {
  const event = new KeyboardEvent('keydown', { code: 'Space', bubbles: true, cancelable: true });
  act(() => target.dispatchEvent(event));
  return event;
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (
    this: HTMLMediaElement
  ) {
    Object.defineProperty(this, 'paused', { configurable: true, value: false });
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (
    this: HTMLMediaElement
  ) {
    Object.defineProperty(this, 'paused', { configurable: true, value: true });
    this.dispatchEvent(new Event('pause'));
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root.render(
      <LibraryMediaPlayer src="blob:preview" filename="Recording">
        <span>Loading</span>
      </LibraryMediaPlayer>
    )
  );
  video = container.querySelector('video')!;
  Object.defineProperty(video, 'error', { value: null, configurable: true });
  Object.defineProperty(video, 'duration', { value: 4, configurable: true });
  Object.defineProperty(video, 'readyState', { value: 1, configurable: true });
  act(() => video.dispatchEvent(new Event('loadedmetadata')));
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it('owns Space from a focused action and pauses the same preview without moving focus', () => {
  const action = document.createElement('button');
  container.append(action);
  action.focus();
  const nativeKey = vi.fn();
  action.addEventListener('keydown', nativeKey);
  expect(space(action).defaultPrevented).toBe(true);
  expect(video.paused).toBe(false);
  expect(control('videoEditor.timeline.pause')).not.toBeNull();
  expect(space(action).defaultPrevented).toBe(true);
  expect(video.paused).toBe(true);
  expect(document.activeElement).toBe(action);
  expect(nativeKey).not.toHaveBeenCalled();
});
it('seeks and mutes through product controls while enlarging only the picture', () => {
  const seek = control('videoEditor.sidebar.mediaPreviewSeek');
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(seek, '2');
    seek.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(video.currentTime).toBe(2);
  act(() => control('videoEditor.sidebar.mediaPreviewMute').click());
  expect(video.muted).toBe(true);
  const zoom = control('videoEditor.sidebar.mediaPreviewZoomLabel');
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(zoom, '2');
    zoom.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(
    container.querySelector<HTMLElement>('[data-ui="library-media-picture"]')!.style.width
  ).toBe('200%');
  expect(video.style.transform).toBe('');
  expect(
    container.querySelector('[data-ui="library-media-picture"] [data-ui="library-media-transport"]')
  ).toBeNull();
});
it('keeps a failed Play retryable', async () => {
  vi.mocked(video.play).mockRejectedValueOnce(new Error('denied'));
  await act(async () => control('videoEditor.timeline.play').click());
  expect(container.querySelector('[role="alert"]')).not.toBeNull();
  await act(async () => control('videoEditor.timeline.play').click());
  expect(video.paused).toBe(false);
  expect(container.querySelector('[role="alert"]')).toBeNull();
});
it('pauses the media when its selected recording leaves the surface', () => {
  space(container);
  vi.mocked(video.pause).mockClear();
  act(() => root.render(<div>Another recording</div>));
  expect(video.pause).toHaveBeenCalledOnce();
  expect(space(container).defaultPrevented).toBe(false);
});

it.each([Infinity, NaN])(
  'probes decodable media with unknown duration %s before enabling playback',
  async (duration) => {
    Object.defineProperty(video, 'duration', { value: duration, configurable: true });
    act(() => video.dispatchEvent(new Event('loadedmetadata')));
    expect(control('videoEditor.timeline.play').disabled).toBe(true);
    expect(control('videoEditor.sidebar.mediaPreviewSeek').disabled).toBe(true);
    expect(container.querySelector('[data-ui="library-media-transport"]')?.textContent).toContain(
      '—'
    );
    await act(async () => control('videoEditor.timeline.play').click());
    expect(video.play).not.toHaveBeenCalled();
    Object.defineProperty(video, 'duration', { value: 3.25, configurable: true });
    act(() => video.dispatchEvent(new Event('durationchange')));
    expect(control('videoEditor.sidebar.mediaPreviewSeek').disabled).toBe(false);
    expect(control('videoEditor.sidebar.mediaPreviewSeek').getAttribute('max')).toBe('3.25');
  }
);

it('does not admit playback before metadata or after decode failure', () => {
  Object.defineProperty(video, 'readyState', { value: 0, configurable: true });
  act(() => video.dispatchEvent(new Event('loadedmetadata')));
  expect(control('videoEditor.timeline.play').disabled).toBe(true);
  Object.defineProperty(video, 'readyState', { value: 1, configurable: true });
  Object.defineProperty(video, 'error', { value: { code: 3 }, configurable: true });
  act(() => video.dispatchEvent(new Event('error')));
  expect(control('videoEditor.timeline.play').disabled).toBe(true);
  expect(container.querySelector('[role="alert"]')).not.toBeNull();
});

it('pans the enlarged preview and releases its pointer when cancelled', () => {
  const viewport = container.querySelector<HTMLDivElement>('[data-ui="library-media-viewport"]')!;
  const capture = vi.fn();
  const release = vi.fn();
  viewport.setPointerCapture = capture;
  viewport.hasPointerCapture = () => true;
  viewport.releasePointerCapture = release;
  const pointer = (type: string, x: number, y: number) => {
    const event = new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: x,
      clientY: y,
    });
    Object.defineProperty(event, 'pointerId', { value: 7 });
    act(() => viewport.dispatchEvent(event));
  };
  pointer('pointerdown', 100, 100);
  expect(capture).not.toHaveBeenCalled();
  const zoom = control('videoEditor.sidebar.mediaPreviewZoomLabel');
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(zoom, '2');
    zoom.dispatchEvent(new Event('change', { bubbles: true }));
  });
  viewport.scrollLeft = 40;
  viewport.scrollTop = 60;
  pointer('pointerdown', 100, 100);
  expect(capture).toHaveBeenCalledWith(7);
  expect(viewport.style.cursor).toBe('grabbing');
  pointer('pointermove', 70, 80);
  expect(viewport.scrollLeft).toBe(70);
  expect(viewport.scrollTop).toBe(80);
  pointer('pointercancel', 70, 80);
  expect(release).toHaveBeenCalledWith(7);
  expect(viewport.style.cursor).toBe('grab');
  pointer('pointermove', 30, 30);
  expect(viewport.scrollLeft).toBe(70);
});

it('places fullscreen Close after playback and exits through the browser owner', () => {
  const frame = container.querySelector('[data-ui="library-media-player"]');
  const exit = vi.fn(async () => undefined);
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => frame });
  Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exit });
  act(() => document.dispatchEvent(new Event('fullscreenchange')));
  const transport = container.querySelector('[data-ui="library-media-transport"]')!;
  const close = transport.querySelectorAll<HTMLButtonElement>('button');
  const exitButton = close[close.length - 1]!;
  expect(exitButton.dataset['ui']).toBe('library-media-fullscreen-close');
  act(() => exitButton.click());
  expect(exit).toHaveBeenCalledOnce();
  Reflect.deleteProperty(document, 'fullscreenElement');
  Reflect.deleteProperty(document, 'exitFullscreen');
});

it('restores keyboard focus to the fullscreen trigger after leaving fullscreen', () => {
  const frame = container.querySelector('[data-ui="library-media-player"]');
  control('videoEditor.stage.enterFullscreen').focus();
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: frame });
  act(() => document.dispatchEvent(new Event('fullscreenchange')));
  control('videoEditor.stage.exitFullscreen').focus();
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
  act(() => document.dispatchEvent(new Event('fullscreenchange')));
  expect(document.activeElement).toBe(control('videoEditor.stage.enterFullscreen'));
  Reflect.deleteProperty(document, 'fullscreenElement');
});

it('probes missing recording duration before Play and returns to the first frame', () => {
  Object.defineProperty(video, 'duration', { configurable: true, value: Infinity });
  act(() => video.dispatchEvent(new Event('loadedmetadata')));
  expect(video.currentTime).toBe(Number.MAX_SAFE_INTEGER);
  expect(control('videoEditor.timeline.play').disabled).toBe(true);
  expect(video.play).not.toHaveBeenCalled();
  Object.defineProperty(video, 'duration', { configurable: true, value: 42 });
  act(() => video.dispatchEvent(new Event('durationchange')));
  expect(video.currentTime).toBe(0);
  expect(control('videoEditor.sidebar.mediaPreviewSeek').disabled).toBe(false);
  expect(control('videoEditor.timeline.play').disabled).toBe(false);
});

it('requests decoded data and permits a paused seek before the first Play', () => {
  expect(video.preload).toBe('auto');
  expect(video.play).not.toHaveBeenCalled();
  const seek = control('videoEditor.sidebar.mediaPreviewSeek');
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(seek, '3');
    seek.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(video.currentTime).toBe(3);
  expect(video.paused).toBe(true);
  expect(video.play).not.toHaveBeenCalled();
});

it('leaves Space available to native actions when previewing an image', () => {
  act(() =>
    root.render(
      <LibraryMediaPlayer src="blob:image" filename="Image" kind="image">
        Loading
      </LibraryMediaPlayer>
    )
  );
  const action = document.createElement('button');
  container.append(action);
  const nativeKey = vi.fn();
  action.addEventListener('keydown', nativeKey);
  action.focus();
  expect(space(action).defaultPrevented).toBe(false);
  expect(nativeKey).toHaveBeenCalledOnce();
});

it.each(['image', 'video'] as const)(
  'reports a %s decoding failure separately from playback actions',
  (kind) => {
    act(() =>
      root.render(
        <LibraryMediaPlayer src={`blob:${kind}`} filename="Selected" kind={kind}>
          <span>Loading</span>
        </LibraryMediaPlayer>
      )
    );
    act(() =>
      container.querySelector(kind === 'image' ? 'img' : 'video')!.dispatchEvent(new Event('error'))
    );
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      kind === 'image'
        ? 'videoEditor.sidebar.mediaPreviewImageDecodeFailed'
        : 'videoEditor.sidebar.mediaPreviewVideoDecodeFailed'
    );
    act(() =>
      root.render(
        <LibraryMediaPlayer src="blob:next" filename="Next" kind={kind}>
          <span>Loading</span>
        </LibraryMediaPlayer>
      )
    );
    expect(container.querySelector('[role="alert"]')).toBeNull();
  }
);

it('adjusts volume, preserves it across mute and recovers from zero volume', () => {
  const volume = control('videoEditor.sidebar.mediaPreviewVolume');
  const change = (value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        volume,
        value
      );
      volume.dispatchEvent(new Event('change', { bubbles: true }));
    });
  change('0.35');
  expect(video.volume).toBe(0.35);
  act(() => control('videoEditor.sidebar.mediaPreviewMute').click());
  expect(video.muted).toBe(true);
  expect(video.volume).toBe(0.35);
  act(() => control('videoEditor.sidebar.mediaPreviewUnmute').click());
  expect(video.volume).toBe(0.35);
  change('0');
  act(() => control('videoEditor.sidebar.mediaPreviewUnmute').click());
  expect(video.volume).toBe(1);
  expect(video.muted).toBe(false);
  act(() => control('videoEditor.sidebar.mediaPreviewMute').click());
  change('0.5');
  expect(video.muted).toBe(false);
  expect(video.volume).toBe(0.5);
  expect(volume.getAttribute('aria-valuetext')).toBe('50%');
});

it('offers numeric seek only with a custom frame-selection timeline', () => {
  expect(container.querySelector('input[type=number]')).toBeNull();
  act(() =>
    root.render(
      <LibraryMediaPlayer
        src="blob:preview"
        filename="Recording"
        renderTimeline={() => <div>Frames</div>}
      >
        Loading
      </LibraryMediaPlayer>
    )
  );
  const position = control('videoEditor.app.sourcePosition');
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      position,
      '1.25'
    );
    position.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(video.currentTime).toBe(1.25);
});

it('provides image zoom and fit without playback or volume controls', () => {
  act(() =>
    root.render(
      <LibraryMediaPlayer src="blob:image" filename="Image" kind="image">
        Loading
      </LibraryMediaPlayer>
    )
  );
  expect(control('videoEditor.sidebar.mediaPreviewVolume')).toBeNull();
  expect(container.textContent).not.toContain('videoEditor.sidebar.mediaPreviewImageZoomHint');
  expect(control('videoEditor.sidebar.mediaPreviewSeek')).toBeNull();
  const zoom = control('videoEditor.sidebar.mediaPreviewImageZoomLabel');
  expect(zoom.disabled).toBe(true);
  act(() => container.querySelector('img')!.dispatchEvent(new Event('load')));
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(zoom, '2');
    zoom.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const fit = [...container.querySelectorAll('button')].find(
    (button) => button.textContent === 'videoEditor.sidebar.mediaPreviewFit'
  )!;
  act(() => fit.click());
  expect(
    container.querySelector<HTMLElement>('[data-ui="library-media-picture"]')!.style.width
  ).toBe('100%');
  expect(fit.getAttribute('aria-pressed')).toBe('true');
});

it('fits natural image pixels, follows resize, zooms with modified wheel and resets a new source', () => {
  let resize = () => {};
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect() {}
    }
  );
  act(() => root.render(<div />));
  act(() =>
    root.render(
      <LibraryMediaPlayer src="blob:large" filename="Large" kind="image">
        Loading
      </LibraryMediaPlayer>
    )
  );
  const viewport = container.querySelector<HTMLDivElement>('[data-ui="library-media-viewport"]')!;
  Object.defineProperties(viewport, {
    clientWidth: { configurable: true, value: 600 },
    clientHeight: { configurable: true, value: 300 },
  });
  const image = container.querySelector('img')!;
  Object.defineProperties(image, { naturalWidth: { value: 1200 }, naturalHeight: { value: 600 } });
  act(() => {
    resize();
    image.dispatchEvent(new Event('load'));
  });
  expect(image.style.width).toBe('600px');
  expect(image.style.height).toBe('300px');
  const zoom = control('videoEditor.sidebar.mediaPreviewImageZoomLabel');
  expect(zoom.getAttribute('min')).toBe('0.5');
  const plain = new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true });
  act(() => viewport.dispatchEvent(plain));
  expect(plain.defaultPrevented).toBe(false);
  const wheel = new WheelEvent('wheel', {
    deltaY: -100,
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  act(() => viewport.dispatchEvent(wheel));
  expect(wheel.defaultPrevented).toBe(true);
  expect(Number.parseFloat(image.style.width)).toBeGreaterThan(600);
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(zoom, '1');
    zoom.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(image.style.width).toBe('1200px');
  Object.defineProperty(viewport, 'clientWidth', { configurable: true, value: 450 });
  act(() => resize());
  expect(image.style.width).toBe('1200px');
  const fit = [...container.querySelectorAll('button')].find(
    (button) => button.textContent === 'videoEditor.sidebar.mediaPreviewFit'
  )!;
  act(() => fit.click());
  Object.defineProperty(viewport, 'clientWidth', { configurable: true, value: 300 });
  act(() => resize());
  expect(image.style.width).toBe('300px');
  expect(image.style.height).toBe('150px');
  act(() =>
    root.render(
      <LibraryMediaPlayer src="blob:small" filename="Small" kind="image">
        Loading
      </LibraryMediaPlayer>
    )
  );
  const small = container.querySelector('img')!;
  expect(control('videoEditor.sidebar.mediaPreviewImageZoomLabel').disabled).toBe(true);
  Object.defineProperties(small, { naturalWidth: { value: 100 }, naturalHeight: { value: 50 } });
  act(() => small.dispatchEvent(new Event('load')));
  expect(small.style.width).toBe('100px');
  expect(small.style.height).toBe('50px');
  expect(fit.getAttribute('aria-pressed')).toBe('true');
  act(() => small.dispatchEvent(new Event('error')));
  expect(control('videoEditor.sidebar.mediaPreviewImageZoomLabel').disabled).toBe(true);
});

it('keeps centered image pixels anchored when zoom crosses letterbox margins', () => {
  let resize = () => {};
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect() {}
    }
  );
  act(() => root.render(<div />));
  act(() =>
    root.render(
      <LibraryMediaPlayer src="blob:square" filename="Square" kind="image">
        Loading
      </LibraryMediaPlayer>
    )
  );
  const viewport = container.querySelector<HTMLDivElement>('[data-ui="library-media-viewport"]')!;
  Object.defineProperties(viewport, { clientWidth: { value: 600 }, clientHeight: { value: 600 } });
  vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 600));
  const picture = container.querySelector('img')!;
  Object.defineProperties(picture, { naturalWidth: { value: 400 }, naturalHeight: { value: 400 } });
  vi.spyOn(picture, 'getBoundingClientRect').mockImplementation(() => {
    const width = Number.parseFloat(picture.style.width) || 400;
    const height = Number.parseFloat(picture.style.height) || 400;
    return new DOMRect(
      Math.max(0, (600 - width) / 2) - viewport.scrollLeft,
      Math.max(0, (600 - height) / 2) - viewport.scrollTop,
      width,
      height
    );
  });
  act(() => {
    resize();
    picture.dispatchEvent(new Event('load'));
  });
  const zoom = control('videoEditor.sidebar.mediaPreviewImageZoomLabel');
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(zoom, '2');
    zoom.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(picture.style.width).toBe('800px');
  expect(viewport.scrollLeft).toBe(100);
  expect(viewport.scrollTop).toBe(100);
  const fit = [...container.querySelectorAll('button')].find(
    (button) => button.textContent === 'videoEditor.sidebar.mediaPreviewFit'
  )!;
  act(() => fit.click());
  expect(viewport.scrollLeft).toBe(0);
  expect(viewport.scrollTop).toBe(0);
  act(() =>
    viewport.dispatchEvent(
      new WheelEvent('wheel', {
        deltaY: -240,
        ctrlKey: true,
        clientX: 300,
        clientY: 300,
        cancelable: true,
      })
    )
  );
  const bounds = picture.getBoundingClientRect();
  expect((300 - bounds.left) / bounds.width).toBeCloseTo(0.5);
  expect((300 - bounds.top) / bounds.height).toBeCloseTo(0.5);
});

it('keeps image zoom, native pixels and Fit consistent through fullscreen transitions', () => {
  let resize = () => {};
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect() {}
    }
  );
  act(() => root.render(<div />));
  act(() =>
    root.render(
      <LibraryMediaPlayer src="blob:controls" filename="Large image" kind="image">
        Loading
      </LibraryMediaPlayer>
    )
  );
  expect(control('gallery.preview.zoomIn').disabled).toBe(true);
  const viewport = container.querySelector<HTMLDivElement>('[data-ui="library-media-viewport"]')!;
  Object.defineProperties(viewport, {
    clientWidth: { configurable: true, value: 600 },
    clientHeight: { configurable: true, value: 300 },
  });
  const image = container.querySelector('img')!;
  Object.defineProperties(image, { naturalWidth: { value: 1200 }, naturalHeight: { value: 600 } });
  act(() => {
    resize();
    image.dispatchEvent(new Event('load'));
  });
  expect(control('gallery.preview.zoomOut').disabled).toBe(true);
  act(() => control('gallery.preview.zoomIn').click());
  expect(image.style.width).toBe('750px');
  act(() => control('gallery.preview.zoomOut').click());
  expect(image.style.width).toBe('600px');
  const native = [...container.querySelectorAll('button')].find(
    (button) => button.textContent === '100%'
  )!;
  act(() => native.click());
  expect(image.style.width).toBe('1200px');
  expect(native.getAttribute('aria-pressed')).toBe('true');
  const frame = container.querySelector('[data-ui="library-media-player"]');
  try {
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: frame });
    act(() => document.dispatchEvent(new Event('fullscreenchange')));
    expect(document.activeElement).toBe(control('videoEditor.stage.exitFullscreen'));
    Object.defineProperty(viewport, 'clientWidth', { configurable: true, value: 1000 });
    Object.defineProperty(viewport, 'clientHeight', { configurable: true, value: 500 });
    act(() => resize());
    expect(image.style.width).toBe('1200px');
    const fit = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === 'videoEditor.sidebar.mediaPreviewFit'
    )!;
    act(() => fit.click());
    expect(image.style.width).toBe('1000px');
    expect(control('gallery.preview.zoomOut').disabled).toBe(true);
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
    act(() => document.dispatchEvent(new Event('fullscreenchange')));
    expect(document.activeElement).toBe(control('videoEditor.stage.enterFullscreen'));
    act(() => image.dispatchEvent(new Event('error')));
    expect(control('gallery.preview.zoomIn').disabled).toBe(true);
  } finally {
    Reflect.deleteProperty(document, 'fullscreenElement');
  }
});

it('keeps consumer form actions inside fullscreen without intercepting their native Space', () => {
  act(() =>
    root.render(
      <LibraryMediaPlayer
        src="blob:preview"
        filename="Recording"
        footer={<button>Save step</button>}
      >
        Loading
      </LibraryMediaPlayer>
    )
  );
  const frame = container.querySelector('[data-ui="library-media-player"]')!;
  const footer = container.querySelector('[data-ui="library-media-footer"]')!;
  const action = footer.querySelector('button')!;
  expect(frame.contains(footer)).toBe(true);
  expect(container.querySelector('[data-ui="library-media-picture"]')!.contains(footer)).toBe(
    false
  );
  const nativeKey = vi.fn();
  action.addEventListener('keydown', nativeKey);
  action.focus();
  expect(space(action).defaultPrevented).toBe(false);
  expect(nativeKey).toHaveBeenCalledTimes(1);
  expect(video.paused).toBe(true);
  try {
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: frame });
    act(() => document.dispatchEvent(new Event('fullscreenchange')));
    expect(frame.contains(action)).toBe(true);
    action.focus();
    expect(space(action).defaultPrevented).toBe(false);
    expect(nativeKey).toHaveBeenCalledTimes(2);
  } finally {
    Reflect.deleteProperty(document, 'fullscreenElement');
  }
});

it('retains the source on StrictMode effect replay and releases the detached video', () => {
  act(() =>
    root.render(
      <StrictMode>
        <LibraryMediaPlayer src="blob:clip" filename="Clip">
          <span>Loading</span>
        </LibraryMediaPlayer>
      </StrictMode>
    )
  );
  const clip = container.querySelector('video')!;
  expect(clip.getAttribute('src')).toBe('blob:clip');
  act(() => root.render(null));
  expect(clip.hasAttribute('src')).toBe(false);
});

it('labels the compact library icon and keeps full navigation available for audio', () => {
  const change = vi.fn();
  const render = (compact: boolean) =>
    act(() =>
      root.render(
        <LibraryNavigation
          compact={compact}
          includeAudio
          category="all"
          presetId={null}
          savedViews={[]}
          onCategoryChange={change}
          onPresetChange={vi.fn()}
        />
      )
    );
  render(true);
  const buttons = container.querySelectorAll<HTMLButtonElement>('nav button');
  expect(buttons[0]!.title).toBe('gallery.preview.folderAll');
  expect(buttons[1]!.title).toBe('');
  act(() => buttons[1]!.click());
  expect(change).toHaveBeenLastCalledWith('image');
  render(false);
  expect(container.querySelector('nav button')?.hasAttribute('title')).toBe(false);
  act(() => container.querySelectorAll<HTMLButtonElement>('nav button')[3]!.click());
  expect(change).toHaveBeenLastCalledWith('audio');
});
