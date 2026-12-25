// @vitest-environment jsdom
import { act, createRef, useState, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { previousInstant } from '../../features/video/review/montage/clock';
import type { SequenceRange } from '../../features/video/review/montage/model';
import { ReviewPresentationContext, type ReviewPresentationSource } from './review-resources';
import { InsertMonitorContext, SequenceInsertPreview } from './sequence-insert-preview';

type FrameStepper = (time: number, direction: -1 | 1, duration: number) => Promise<number>;

const mocks = vi.hoisted(() => ({
  getMediaAssetBlob: vi.fn<(id: string) => Promise<Blob | null>>(),
  readLibraryBackground: vi.fn<(id: string, signal?: AbortSignal) => Promise<{ file: File }>>(),
  prepareBackgroundImage: vi.fn<(file: File, signal?: AbortSignal) => Promise<File>>(),
  openInsertFrames: vi.fn<(blob: Blob, signal: AbortSignal) => Promise<FrameStepper>>(),
}));

vi.mock('../persistence/media-library', () => ({
  getMediaAssetBlob: mocks.getMediaAssetBlob,
}));
vi.mock('../background-resources/acquisition', () => ({
  readLibraryBackground: mocks.readLibraryBackground,
}));
vi.mock('../../workflows/background-images/intake', () => ({
  prepareBackgroundImage: mocks.prepareBackgroundImage,
}));
vi.mock('./insert-frame-step', () => ({
  openInsertFrames: mocks.openInsertFrames,
}));
vi.mock('../../platform/i18n', () => ({
  formatDateTime: (value: number) => String(value),
  translate: (key: string) => key,
  useAppLocale: () => 'en',
}));

type PreviewProps = ComponentProps<typeof SequenceInsertPreview>;

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeRect(width: number, height = 32): DOMRect {
  return {
    x: 0,
    y: 0,
    width,
    height,
    top: 0,
    left: 0,
    right: width,
    bottom: height,
    toJSON: () => ({}),
  };
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (!setter) throw new Error('HTMLInputElement value setter missing');
  setter.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function dispatchKey(target: EventTarget, key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    key,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

const sampleBlob = new Blob(['video-bytes'], { type: 'video/webm' });
const sampleImage = new File(['image-bytes'], 'still.png', { type: 'image/png' });
const sampleDataUrl = 'data:image/png;base64,iVBORw0KGgo=';

let objectUrlCounter = 0;
let originalCreateObjectURL: PropertyDescriptor | undefined;
let originalRevokeObjectURL: PropertyDescriptor | undefined;
let originalFullscreenElement: PropertyDescriptor | undefined;
let originalExitFullscreen: PropertyDescriptor | undefined;
let fullscreenElementValue: Element | null = null;

let mediaState = {
  paused: true,
  ended: false,
  seeking: false,
};
let playMock: ReturnType<typeof vi.fn<(this: HTMLMediaElement) => Promise<void>>>;
let pauseMock: ReturnType<typeof vi.fn<(this: HTMLMediaElement) => void>>;

let rafId = 0;
let rafQueue = new Map<number, FrameRequestCallback>();

function flushRaf(timestamp = 16) {
  const batch = [...rafQueue.entries()];
  rafQueue.clear();
  for (const [, callback] of batch) {
    callback(timestamp);
  }
}

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

interface MountOptions {
  props?: Partial<PreviewProps>;
  monitorTarget?: HTMLElement | null;
  useMonitor?: boolean;
  insideDialog?: boolean;
  connection?: ReviewPresentationSource | null;
  headerButton?: boolean;
}

function mountPreview(options: MountOptions = {}) {
  const container = document.createElement('div');
  const dialog = options.insideDialog ? document.createElement('dialog') : null;
  const monitorTarget = options.useMonitor
    ? (options.monitorTarget ?? document.createElement('div'))
    : null;
  const header = options.headerButton ? document.createElement('div') : null;
  const headerButton = options.headerButton ? document.createElement('button') : null;
  if (header && headerButton) {
    header.className = 'review-preset-header';
    header.append(headerButton);
    container.append(header);
  }
  const host = document.createElement('div');
  if (dialog) {
    dialog.open = true;
    dialog.append(host);
    container.append(dialog);
  } else {
    container.append(host);
  }
  if (monitorTarget && !monitorTarget.isConnected) {
    container.append(monitorTarget);
  }
  document.body.append(container);

  const root: Root = createRoot(host);
  const onChangeSpy = vi.fn<(next: SequenceRange) => void>();
  const onBackSpy = vi.fn<() => void>();
  const activateSpy = vi.fn<(active: boolean) => void>();
  const lane = createRef<HTMLDivElement>();

  let currentProps: PreviewProps = {
    mediaId: 'media-1',
    still: undefined,
    file: undefined,
    duration: 10,
    range: { start: 0, end: 10 },
    disabled: false,
    limit: undefined,
    trimTargets: [],
    destination: <span data-testid="dest">Destination</span>,
    onChange: onChangeSpy,
    onBack: onBackSpy,
    ...options.props,
  };

  let setControlledRange: ((next: SequenceRange) => void) | null = null;
  let currentConnection = options.connection ?? null;

  function Harness({ props }: { props: PreviewProps }) {
    const [range, setRange] = useState<SequenceRange>(props.range);
    setControlledRange = setRange;
    const content = (
      <SequenceInsertPreview
        {...props}
        range={range}
        onChange={(next) => {
          setRange(next);
          props.onChange(next);
        }}
      />
    );
    const withMonitor = options.useMonitor ? (
      <InsertMonitorContext.Provider
        value={{
          target: monitorTarget,
          lane,
          duration: props.duration,
          active: false,
          activate: activateSpy,
        }}
      >
        {content}
      </InsertMonitorContext.Provider>
    ) : (
      content
    );
    return currentConnection ? (
      <ReviewPresentationContext.Provider value={currentConnection}>
        {withMonitor}
      </ReviewPresentationContext.Provider>
    ) : (
      withMonitor
    );
  }

  async function render(next?: Partial<PreviewProps>) {
    if (next) {
      currentProps = { ...currentProps, ...next };
      if (next.range && setControlledRange) {
        const nextRange = next.range;
        await act(async () => {
          setControlledRange?.(nextRange);
        });
      }
    }
    await act(async () => {
      root.render(<Harness props={currentProps} />);
    });
  }

  async function unmount() {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  }

  return {
    container,
    host,
    dialog,
    monitorTarget,
    headerButton,
    onChangeSpy,
    onBackSpy,
    activateSpy,
    render,
    unmount,
    screen: () =>
      container.querySelector<HTMLElement>('[data-ui="gallery.videoReview.insertMonitor"]'),
    playerFrame: () =>
      container.querySelector<HTMLDivElement>('[data-ui="gallery.preview.player"]'),
    video: () => container.querySelector<HTMLVideoElement>('video'),
    image: () => container.querySelector<HTMLImageElement>('.review-source-picture img'),
    status: () => container.querySelector<HTMLElement>('[role="status"]'),
    alert: () => container.querySelector<HTMLElement>('[role="alert"]'),
    grip: (edge: 'start' | 'end') =>
      container.querySelector<HTMLInputElement>(`.review-source-range input[data-edge="${edge}"]`),
    seekSlider: () =>
      container.querySelector<HTMLInputElement>('input[aria-label="gallery.preview.player.seek"]'),
    playButton: () =>
      container.querySelector<HTMLButtonElement>('[data-ui="gallery.preview.player.playToggle"]'),
    resetButton: () =>
      container.querySelector<HTMLButtonElement>(
        'button[aria-label="gallery.videoReview.insertReset"]'
      ),
    fullscreenButton: () =>
      container.querySelector<HTMLButtonElement>(
        'button[aria-label="gallery.preview.player.fullscreen"], ' +
          'button[aria-label="gallery.preview.player.exitFullscreen"]'
      ),
    durationInput: () =>
      container.querySelector<HTMLInputElement>(
        'input[aria-label="gallery.app.facetTitle.duration"]'
      ),
    timeReadout: () =>
      container.querySelector<HTMLElement>('[data-ui="gallery.preview.player.time"]'),
    setConnection: (next: ReviewPresentationSource | null) => {
      currentConnection = next;
    },
  };
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  objectUrlCounter = 0;
  originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
  originalRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: vi.fn(() => `blob:preview-${++objectUrlCounter}`),
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: vi.fn(),
  });

  originalFullscreenElement = Object.getOwnPropertyDescriptor(document, 'fullscreenElement');
  originalExitFullscreen = Object.getOwnPropertyDescriptor(document, 'exitFullscreen');
  fullscreenElementValue = null;
  Object.defineProperty(document, 'fullscreenElement', {
    configurable: true,
    get: () => fullscreenElementValue,
  });

  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private readonly callback: IntersectionObserverCallback) {}
      observe() {
        this.callback(
          [{ isIntersecting: true } as IntersectionObserverEntry],
          this as unknown as IntersectionObserver
        );
      }
      disconnect() {}
    }
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );

  rafId = 0;
  rafQueue = new Map();
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn((callback: FrameRequestCallback) => {
      const id = ++rafId;
      rafQueue.set(id, callback);
      return id;
    })
  );
  vi.stubGlobal(
    'cancelAnimationFrame',
    vi.fn((id: number) => {
      rafQueue.delete(id);
    })
  );

  mediaState = { paused: true, ended: false, seeking: false };
  playMock = vi.fn(function (this: HTMLMediaElement) {
    mediaState.paused = false;
    mediaState.ended = false;
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  });
  pauseMock = vi.fn(function (this: HTMLMediaElement) {
    mediaState.paused = true;
    this.dispatchEvent(new Event('pause'));
  });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(playMock);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(pauseMock);
  vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockImplementation(() => mediaState.paused);
  vi.spyOn(HTMLMediaElement.prototype, 'ended', 'get').mockImplementation(() => mediaState.ended);
  vi.spyOn(HTMLMediaElement.prototype, 'seeking', 'get').mockImplementation(
    () => mediaState.seeking
  );

  mocks.getMediaAssetBlob.mockReset().mockResolvedValue(sampleBlob);
  mocks.readLibraryBackground.mockReset().mockResolvedValue({ file: sampleImage });
  mocks.prepareBackgroundImage.mockReset().mockResolvedValue(sampleImage);
  mocks.openInsertFrames.mockReset();
});

afterEach(() => {
  if (originalCreateObjectURL) {
    Object.defineProperty(URL, 'createObjectURL', originalCreateObjectURL);
  }
  if (originalRevokeObjectURL) {
    Object.defineProperty(URL, 'revokeObjectURL', originalRevokeObjectURL);
  }
  if (originalFullscreenElement) {
    Object.defineProperty(document, 'fullscreenElement', originalFullscreenElement);
  } else {
    delete (document as unknown as Record<string, unknown>)['fullscreenElement'];
  }
  if (originalExitFullscreen) {
    Object.defineProperty(document, 'exitFullscreen', originalExitFullscreen);
  } else {
    delete (document as unknown as Record<string, unknown>)['exitFullscreen'];
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('SequenceInsertPreview', () => {
  it('mounts into monitor portal, dialog portal, or inline host and hands focus from preset header', async () => {
    const blobLoad = deferred<Blob | null>();
    mocks.getMediaAssetBlob.mockReturnValueOnce(blobLoad.promise);

    const monitor = mountPreview({ useMonitor: true, headerButton: true });
    try {
      monitor.headerButton!.focus();
      expect(document.activeElement).toBe(monitor.headerButton);
      await monitor.render();

      expect(monitor.activateSpy).toHaveBeenCalledWith(true);
      expect(monitor.monitorTarget!.contains(monitor.screen()!)).toBe(true);
      expect(monitor.screen()!.classList.contains('review-source-standalone')).toBe(false);
      expect(monitor.status()?.textContent).toBe('common.states.loading');
      expect(monitor.screen()!.textContent).toContain('Destination');

      await act(async () => {
        blobLoad.resolve(sampleBlob);
        await blobLoad.promise;
      });

      expect(monitor.video()?.getAttribute('src')).toBe('blob:preview-1');
      expect(document.activeElement).toBe(monitor.video());
    } finally {
      await monitor.unmount();
    }
    expect(monitor.activateSpy).toHaveBeenLastCalledWith(false);

    const standalone = mountPreview({ insideDialog: true });
    try {
      await standalone.render();
      await flushMicrotasks();
      expect(standalone.dialog!.contains(standalone.screen()!)).toBe(true);
      expect(standalone.host.contains(standalone.screen()!)).toBe(false);
      expect(standalone.screen()!.classList.contains('review-source-standalone')).toBe(true);
    } finally {
      await standalone.unmount();
    }

    const inline = mountPreview();
    try {
      await inline.render();
      await flushMicrotasks();
      expect(inline.host.contains(inline.screen()!)).toBe(true);
      expect(inline.screen()!.classList.contains('review-source-standalone')).toBe(false);
    } finally {
      await inline.unmount();
    }
  });

  it('handles local errors, media element errors, uploaded files, and connected remote posters', async () => {
    mocks.getMediaAssetBlob.mockRejectedValueOnce(new Error('missing-asset'));
    const failedLoad = mountPreview();
    try {
      await failedLoad.render();
      await flushMicrotasks();
      expect(failedLoad.video()).toBeNull();
      expect(failedLoad.status()?.textContent).toBe('gallery.videoReview.insertUnavailable');
    } finally {
      await failedLoad.unmount();
    }

    const elementError = mountPreview();
    try {
      await elementError.render();
      await flushMicrotasks();
      const video = elementError.video()!;
      expect(video).not.toBeNull();
      await act(async () => {
        video.dispatchEvent(new Event('error'));
      });
      expect(elementError.video()).toBeNull();
      expect(elementError.status()?.textContent).toBe('gallery.videoReview.insertUnavailable');
    } finally {
      await elementError.unmount();
    }

    const connection: ReviewPresentationSource = {
      list: vi.fn<ReviewPresentationSource['list']>(async () => [[], []]),
      thumbnail: vi.fn(async () => sampleDataUrl),
    };
    const remote = mountPreview({ connection });
    try {
      await remote.render();
      await flushMicrotasks();
      expect(remote.video()).toBeNull();
      expect(connection.thumbnail).toHaveBeenCalledWith('media-1', true);
      expect(remote.screen()!.textContent).toContain('gallery.videoReview.insertPoster');
      expect(remote.image()?.getAttribute('src')).toMatch(/^blob:preview-/);
    } finally {
      await remote.unmount();
    }

    const upload = new File(['local-upload'], 'upload.webm', { type: 'video/webm' });
    const uploadedWhileConnected = mountPreview({ connection, props: { file: upload } });
    try {
      await uploadedWhileConnected.render();
      await flushMicrotasks();
      expect(uploadedWhileConnected.video()?.getAttribute('src')).toMatch(/^blob:preview-/);
    } finally {
      await uploadedWhileConnected.unmount();
    }
  });

  it('supports still image modes, remote still poster, image failure, and duration editing', async () => {
    const stillLibrary = mountPreview({
      props: {
        still: { libraryId: 'still-lib-1' },
        duration: 5,
        range: { start: 0, end: 5 },
      },
    });
    try {
      await stillLibrary.render();
      await flushMicrotasks();
      expect(mocks.readLibraryBackground).toHaveBeenCalledWith(
        'still-lib-1',
        expect.any(AbortSignal)
      );
      expect(stillLibrary.video()).toBeNull();
      expect(stillLibrary.image()?.getAttribute('src')).toMatch(/^blob:preview-/);
      expect(stillLibrary.resetButton()).toBeNull();
      expect(stillLibrary.screen()!.style.getPropertyValue('--trim-start')).toBe('');

      const durationField = stillLibrary.durationInput()!;
      expect(durationField).not.toBeNull();
      await act(async () => {
        durationField.focus();
        dispatchKey(durationField, 'ArrowUp');
      });
      expect(stillLibrary.onChangeSpy).toHaveBeenLastCalledWith({ start: 0, end: 5.1 });

      await act(async () => {
        durationField.focus();
        setInputValue(durationField, '12.5');
        dispatchKey(durationField, 'Enter');
      });
      expect(stillLibrary.onChangeSpy).toHaveBeenLastCalledWith({ start: 0, end: 12.5 });

      await stillLibrary.render({ limit: 8 });
      expect(stillLibrary.durationInput()).toBeNull();
    } finally {
      await stillLibrary.unmount();
    }

    const stillUpload = mountPreview({
      props: {
        still: { file: sampleImage },
        duration: 4,
        range: { start: 0, end: 4 },
      },
    });
    try {
      await stillUpload.render();
      await flushMicrotasks();
      expect(mocks.prepareBackgroundImage).toHaveBeenCalledWith(
        sampleImage,
        expect.any(AbortSignal)
      );
      const img = stillUpload.image()!;
      await act(async () => {
        img.dispatchEvent(new Event('error'));
      });
      expect(stillUpload.image()).toBeNull();
      expect(stillUpload.status()?.textContent).toBe('gallery.videoReview.insertUnavailable');
    } finally {
      await stillUpload.unmount();
    }

    const connection: ReviewPresentationSource = {
      list: vi.fn<ReviewPresentationSource['list']>(async () => [[], []]),
      thumbnail: vi.fn(async () => sampleDataUrl),
    };
    const remoteStill = mountPreview({
      connection,
      props: {
        still: { libraryId: 'still-remote-1' },
        duration: 4,
        range: { start: 0, end: 4 },
      },
    });
    try {
      await remoteStill.render();
      await flushMicrotasks();
      expect(connection.thumbnail).toHaveBeenCalledWith('still-remote-1');
      expect(remoteStill.screen()!.textContent).toContain('gallery.videoReview.insertPoster');
    } finally {
      await remoteStill.unmount();
    }
  });

  it('drives live playback, rAF trim looping, EOF restart, resume, pause, and disabled stop', async () => {
    const view = mountPreview({
      props: {
        duration: 10,
        range: { start: 2, end: 6 },
      },
    });
    try {
      await view.render();
      await flushMicrotasks();
      const video = view.video()!;
      expect(video.loop).toBe(false);

      await act(async () => {
        video.currentTime = 4.5;
        video.dispatchEvent(new Event('loadedmetadata'));
      });
      expect(video.currentTime).toBe(0);

      // Ignore spurious play while still paused.
      mediaState.paused = true;
      await act(async () => {
        video.dispatchEvent(new Event('play'));
      });
      expect(view.playButton()?.getAttribute('aria-label')).toBe('gallery.preview.player.play');

      // Start playback from before start -> restarts at range.start (2).
      await act(async () => {
        video.click();
      });
      expect(playMock).toHaveBeenCalledTimes(1);
      expect(video.currentTime).toBe(2);
      expect(view.playButton()?.getAttribute('aria-label')).toBe('gallery.preview.player.pause');

      // Below start clamps back to start.
      await act(async () => {
        video.currentTime = 1.25;
        flushRaf();
      });
      expect(video.currentTime).toBe(2);

      // Inside range updates readout.
      await act(async () => {
        video.currentTime = 4.25;
        flushRaf();
      });
      expect(view.timeReadout()?.textContent).toBe('0:04.250');

      // Seeking skips clamping and time updates.
      mediaState.seeking = true;
      await act(async () => {
        video.currentTime = 7.5;
        flushRaf();
      });
      expect(video.currentTime).toBe(7.5);
      expect(view.timeReadout()?.textContent).toBe('0:04.250');

      // Reaching end loops back to start without pausing.
      mediaState.seeking = false;
      await act(async () => {
        video.currentTime = 6;
        flushRaf();
      });
      expect(video.currentTime).toBe(2);
      expect(pauseMock).not.toHaveBeenCalled();

      // Reaching EOF fires pause + ended while playback is requested -> keeps playing and restarts.
      await act(async () => {
        mediaState.paused = true;
        mediaState.ended = true;
        video.currentTime = 10;
        video.dispatchEvent(new Event('pause'));
        video.dispatchEvent(new Event('ended'));
      });
      expect(playMock).toHaveBeenCalledTimes(2);
      expect(video.currentTime).toBe(2);
      expect(view.playButton()?.getAttribute('aria-label')).toBe('gallery.preview.player.pause');

      // Spurious pause event while not paused is ignored.
      await act(async () => {
        video.dispatchEvent(new Event('pause'));
      });
      expect(view.playButton()?.getAttribute('aria-label')).toBe('gallery.preview.player.pause');

      // Clicking video pauses and clamps displayed time to duration.
      await act(async () => {
        video.currentTime = 12;
        video.click();
      });
      expect(pauseMock).toHaveBeenCalledTimes(1);
      expect(view.playButton()?.getAttribute('aria-label')).toBe('gallery.preview.player.play');
      expect(view.timeReadout()?.textContent).toBe('0:10.000');

      // Resuming inside [start, end) does not reset currentTime to start.
      await act(async () => {
        setInputValue(view.seekSlider()!, '3.5');
      });
      expect(video.currentTime).toBe(3.5);
      await act(async () => {
        view.playButton()!.click();
      });
      expect(video.currentTime).toBe(3.5);

      // Disabling during playback pauses the video and stops the rAF loop.
      await view.render({ disabled: true });
      expect(pauseMock).toHaveBeenCalled();
      expect(rafQueue.size).toBe(0);

      // Click while disabled does nothing.
      const callsBeforeDisabledClick = playMock.mock.calls.length;
      await act(async () => {
        video.click();
      });
      expect(playMock).toHaveBeenCalledTimes(callsBeforeDisabledClick);
    } finally {
      await view.unmount();
    }

    // Whole-file playback enables native loop and does not force-seek at end in rAF.
    const whole = mountPreview({
      props: {
        duration: 8,
        range: { start: 0, end: 8 },
      },
    });
    try {
      await whole.render();
      await flushMicrotasks();
      const video = whole.video()!;
      expect(video.loop).toBe(true);
      await act(async () => {
        video.click();
      });
      await act(async () => {
        video.currentTime = 8;
        flushRaf();
      });
      expect(video.currentTime).toBe(8);
    } finally {
      await whole.unmount();
    }
  });

  it('ignores AbortError and unmounted play rejections, and fails preview on real play errors', async () => {
    const view = mountPreview({ props: { duration: 10, range: { start: 1, end: 5 } } });
    try {
      await view.render();
      await flushMicrotasks();
      const video = view.video()!;

      playMock.mockImplementationOnce(() =>
        Promise.reject(new DOMException('aborted', 'AbortError'))
      );
      await act(async () => {
        video.click();
      });
      await flushMicrotasks();
      expect(view.video()).not.toBeNull();
      expect(view.status()).toBeNull();

      playMock.mockImplementationOnce(() =>
        Promise.reject(new DOMException('blocked', 'NotAllowedError'))
      );
      await act(async () => {
        video.click();
      });
      await flushMicrotasks();
      expect(view.video()).toBeNull();
      expect(view.status()?.textContent).toBe('gallery.videoReview.insertUnavailable');
    } finally {
      await view.unmount();
    }

    const pendingPlay = deferred<void>();
    const unmounting = mountPreview();
    await unmounting.render();
    await flushMicrotasks();
    playMock.mockImplementationOnce(() => pendingPlay.promise);
    await act(async () => {
      unmounting.video()!.click();
    });
    await unmounting.unmount();
    await act(async () => {
      pendingPlay.reject(new Error('late-rejection'));
      await Promise.resolve();
    });
  });

  it('handles trim handle dragging', async () => {
    const view = mountPreview({
      props: {
        duration: 10,
        range: { start: 1, end: 6 },
        trimTargets: [4],
      },
    });
    try {
      await view.render();
      await flushMicrotasks();
      const endGrip = view.grip('end')!;
      const startGrip = view.grip('start')!;
      vi.spyOn(endGrip.parentElement!, 'getBoundingClientRect').mockReturnValue(makeRect(200));

      // Snaps end drag near target length 4 (start=1, target end=5).
      await act(async () => {
        endGrip.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, altKey: false }));
        setInputValue(endGrip, '5.1');
        endGrip.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
      });
      expect(view.onChangeSpy).toHaveBeenLastCalledWith({ start: 1, end: 5 });

      // Pointermove with Alt bypasses snapping; pointercancel clears gesture.
      await act(async () => {
        endGrip.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, altKey: false }));
        endGrip.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, altKey: true }));
        setInputValue(endGrip, '5.12');
        endGrip.dispatchEvent(new MouseEvent('pointercancel', { bubbles: true }));
      });
      expect(view.onChangeSpy).toHaveBeenLastCalledWith({ start: 1, end: 5.12 });

      // Blur clears active gesture so subsequent change does not snap.
      await act(async () => {
        endGrip.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, altKey: false }));
        endGrip.focus();
        endGrip.blur();
        setInputValue(endGrip, '5.05');
      });
      expect(view.onChangeSpy).toHaveBeenLastCalledWith({ start: 1, end: 5.05 });

      // Float round-off guard for end edge: 0.1 + 0.2 > 0.3 -> previousInstant(0.1 + 0.2).
      await view.render({ range: { start: 0.1, end: 1 }, trimTargets: [0.2, 0.3] });
      await act(async () => {
        endGrip.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, altKey: false }));
        setInputValue(endGrip, '0.31');
        endGrip.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
      });
      expect(view.onChangeSpy).toHaveBeenLastCalledWith({
        start: 0.1,
        end: previousInstant(0.1 + 0.2),
      });

      // Float round-off guard for start edge: 1 - 0.3 has 1 - 0.7 > 0.3 -> 1 - previousInstant(0.3).
      await view.render({ range: { start: 0.1, end: 1 }, trimTargets: [0.3] });
      await act(async () => {
        startGrip.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, altKey: false }));
        setInputValue(startGrip, '0.69');
        startGrip.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
      });
      expect(view.onChangeSpy).toHaveBeenLastCalledWith({
        start: 1 - previousInstant(0.3),
        end: 1,
      });

      // Limit clamping shifts opposite edge for both start and end edits.
      await view.render({
        range: { start: 3, end: 6 },
        limit: 3,
        trimTargets: [],
      });
      await act(async () => {
        setInputValue(startGrip, '1');
      });
      expect(view.onChangeSpy).toHaveBeenLastCalledWith({ start: 1, end: 4 });

      await act(async () => {
        setInputValue(endGrip, '8');
      });
      expect(view.onChangeSpy).toHaveBeenLastCalledWith({ start: 5, end: 8 });
    } finally {
      await view.unmount();
    }
  });

  it('controls reset button disabled state and resets range and playhead on click', async () => {
    const view = mountPreview({
      props: {
        duration: 10,
        range: { start: 0, end: 10 },
      },
    });
    try {
      await view.render();
      await flushMicrotasks();
      expect(view.resetButton()!.disabled).toBe(true);

      await view.render({ range: { start: 0, end: 4 }, limit: 4 });
      expect(view.resetButton()!.disabled).toBe(true);

      await view.render({ range: { start: 2, end: 6 }, limit: undefined });
      expect(view.resetButton()!.disabled).toBe(false);

      await act(async () => {
        view.video()!.click();
      });
      await act(async () => {
        view.resetButton()!.click();
      });
      expect(view.onChangeSpy).toHaveBeenLastCalledWith({ start: 0, end: 10 });
      expect(view.video()!.currentTime).toBe(0);
      expect(view.timeReadout()?.textContent).toBe('0:00.000');
      expect(view.resetButton()!.disabled).toBe(true);
    } finally {
      await view.unmount();
    }
  });

  it('handles Space, KeyI, KeyO, Escape, and fullscreen toggle and failure alert', async () => {
    const view = mountPreview({
      props: {
        duration: 10,
        range: { start: 1, end: 8 },
      },
    });
    try {
      await view.render();
      await flushMicrotasks();
      const video = view.video()!;
      const startGrip = view.grip('start')!;
      const frame = view.playerFrame()!;

      // Space on video toggles play/pause; repeat and modifier keys are ignored.
      await act(async () => {
        dispatchKey(video, ' ', { repeat: true });
        dispatchKey(video, ' ', { ctrlKey: true });
        dispatchKey(video, 'a');
      });
      expect(playMock).not.toHaveBeenCalled();

      await act(async () => {
        dispatchKey(video, ' ');
      });
      expect(playMock).toHaveBeenCalledTimes(1);

      // Space on range input toggles playback; repeat is ignored.
      await act(async () => {
        dispatchKey(startGrip, ' ', { repeat: true });
      });
      expect(pauseMock).not.toHaveBeenCalled();

      await act(async () => {
        dispatchKey(startGrip, ' ');
      });
      expect(pauseMock).toHaveBeenCalledTimes(1);

      // Seek to 3.5 -> KeyI sets start to 3.5, then seek to 6.5 -> KeyO sets end to 6.5.
      await act(async () => {
        setInputValue(view.seekSlider()!, '3.5');
      });
      await act(async () => {
        dispatchKey(view.screen()!, 'i', { code: 'KeyI' });
      });
      expect(view.onChangeSpy).toHaveBeenLastCalledWith({ start: 3.5, end: 8 });

      await act(async () => {
        setInputValue(view.seekSlider()!, '6.5');
      });
      await act(async () => {
        dispatchKey(view.screen()!, 'o', { code: 'KeyO' });
      });
      expect(view.onChangeSpy).toHaveBeenLastCalledWith({ start: 3.5, end: 6.5 });

      // Out-of-bounds KeyI (time > end - min) and KeyO (time < start + min) do not emit changes.
      const callsBeforeBounds = view.onChangeSpy.mock.calls.length;
      await act(async () => {
        setInputValue(view.seekSlider()!, '9');
      });
      await act(async () => {
        dispatchKey(view.screen()!, 'i', { code: 'KeyI' });
      });
      await act(async () => {
        setInputValue(view.seekSlider()!, '1');
      });
      await act(async () => {
        dispatchKey(view.screen()!, 'o', { code: 'KeyO' });
      });
      expect(view.onChangeSpy).toHaveBeenCalledTimes(callsBeforeBounds);

      // Fullscreen failure renders alert; re-entering clears alert.
      const requestFullscreen = vi
        .fn<() => Promise<void>>()
        .mockRejectedValueOnce(new Error('fs-denied'))
        .mockImplementationOnce(async () => {
          fullscreenElementValue = frame;
          document.dispatchEvent(new Event('fullscreenchange'));
        });
      const exitFullscreen = vi.fn<() => Promise<void>>(async () => {
        fullscreenElementValue = null;
        document.dispatchEvent(new Event('fullscreenchange'));
      });
      Object.defineProperty(frame, 'requestFullscreen', {
        configurable: true,
        value: requestFullscreen,
      });
      Object.defineProperty(document, 'exitFullscreen', {
        configurable: true,
        value: exitFullscreen,
      });

      await act(async () => {
        view.fullscreenButton()!.click();
      });
      await flushMicrotasks();
      expect(view.alert()?.textContent).toBe('gallery.videoReview.fullscreenFailed');

      await act(async () => {
        view.fullscreenButton()!.click();
      });
      await flushMicrotasks();
      expect(view.alert()).toBeNull();
      expect(frame.getAttribute('data-fullscreen')).toBe('true');

      // Escape exits fullscreen instead of calling onBack.
      await act(async () => {
        dispatchKey(view.screen()!, 'Escape');
      });
      await flushMicrotasks();
      expect(exitFullscreen).toHaveBeenCalledTimes(1);
      expect(view.onBackSpy).not.toHaveBeenCalled();

      // Re-enter and exit via fullscreen button.
      requestFullscreen.mockImplementationOnce(async () => {
        fullscreenElementValue = frame;
        document.dispatchEvent(new Event('fullscreenchange'));
      });
      await act(async () => {
        view.fullscreenButton()!.click();
      });
      await flushMicrotasks();
      await act(async () => {
        view.fullscreenButton()!.click();
      });
      await flushMicrotasks();
      expect(exitFullscreen).toHaveBeenCalledTimes(2);

      // Escape when not fullscreen and enabled calls onBack.
      await act(async () => {
        dispatchKey(view.screen()!, 'Escape');
      });
      expect(view.onBackSpy).toHaveBeenCalledTimes(1);

      // Escape when disabled does not call onBack.
      await view.render({ disabled: true });
      await act(async () => {
        dispatchKey(view.screen()!, 'Escape');
      });
      expect(view.onBackSpy).toHaveBeenCalledTimes(1);
    } finally {
      await view.unmount();
    }
  });

  it('steps frames via Arrow keys', async () => {
    const firstStep = deferred<number>();
    const secondStep = deferred<number>();
    const stepper = vi
      .fn<FrameStepper>()
      .mockReturnValueOnce(firstStep.promise)
      .mockReturnValueOnce(secondStep.promise)
      .mockResolvedValueOnce(1.2)
      .mockResolvedValueOnce(5.8)
      .mockRejectedValueOnce(new Error('decode-error'));
    let capturedSignal: AbortSignal | undefined;
    mocks.openInsertFrames.mockImplementation(async (_blob, signal) => {
      capturedSignal = signal;
      return stepper;
    });

    const view = mountPreview({
      props: {
        duration: 10,
        range: { start: 1, end: 6 },
      },
    });
    try {
      await view.render();
      await flushMicrotasks();
      const video = view.video()!;
      const startGrip = view.grip('start')!;
      const endGrip = view.grip('end')!;

      // Modified arrow key is ignored.
      await act(async () => {
        dispatchKey(video, 'ArrowRight', { altKey: true });
      });
      expect(mocks.openInsertFrames).not.toHaveBeenCalled();

      // Two consecutive ArrowRight presses on playhead chain and suppress stale first commit.
      await act(async () => {
        video.currentTime = 2;
        dispatchKey(video, 'ArrowRight');
        dispatchKey(video, 'ArrowRight');
      });
      expect(mocks.openInsertFrames).toHaveBeenCalledTimes(1);

      await act(async () => {
        firstStep.resolve(2.04);
        await firstStep.promise;
      });
      expect(video.currentTime).toBe(2);

      await act(async () => {
        secondStep.resolve(2.08);
        await secondStep.promise;
      });
      expect(stepper).toHaveBeenNthCalledWith(1, 2, 1, 10);
      expect(stepper).toHaveBeenNthCalledWith(2, 2.04, 1, 10);
      expect(video.currentTime).toBe(2.08);

      // Stepping start and end grips edits the corresponding trim edges.
      await act(async () => {
        dispatchKey(startGrip, 'ArrowRight');
      });
      await flushMicrotasks();
      expect(view.onChangeSpy).toHaveBeenLastCalledWith({ start: 1.2, end: 6 });

      await act(async () => {
        dispatchKey(endGrip, 'ArrowLeft');
      });
      await flushMicrotasks();
      expect(view.onChangeSpy).toHaveBeenLastCalledWith({ start: 1.2, end: 5.8 });

      // Stepper failure falls back to ±1/30s clamped to [0, duration].
      await act(async () => {
        video.currentTime = 3;
        dispatchKey(video, 'ArrowLeft');
      });
      await flushMicrotasks();
      expect(video.currentTime).toBeCloseTo(3 - 1 / 30, 6);

      // Seek cancels an in-flight frame step.
      const cancelledBySeek = deferred<number>();
      stepper.mockReturnValueOnce(cancelledBySeek.promise);
      await act(async () => {
        dispatchKey(video, 'ArrowRight');
        setInputValue(view.seekSlider()!, '4.5');
      });
      await act(async () => {
        cancelledBySeek.resolve(9.9);
        await cancelledBySeek.promise;
      });
      expect(video.currentTime).toBe(4.5);

      // Changing disabled aborts lifetime signal and prevents stale step commit.
      const cancelledByAbort = deferred<number>();
      stepper.mockReturnValueOnce(cancelledByAbort.promise);
      await act(async () => {
        dispatchKey(startGrip, 'ArrowRight');
      });
      const callsBeforeAbort = view.onChangeSpy.mock.calls.length;
      await view.render({ disabled: true });
      expect(capturedSignal?.aborted).toBe(true);
      await act(async () => {
        cancelledByAbort.resolve(3.3);
        await cancelledByAbort.promise;
      });
      expect(view.onChangeSpy).toHaveBeenCalledTimes(callsBeforeAbort);
    } finally {
      await view.unmount();
    }
  });
});
