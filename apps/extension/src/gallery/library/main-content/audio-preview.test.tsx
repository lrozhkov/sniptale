// @vitest-environment jsdom

import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMediaItem } from '../actions/test-support/index';
import type { GalleryItem } from '../items';
import { AudioPreviewPlayer, AudioTransport } from '../audio-transport';
import { GalleryAudioButton, GalleryAudioPreview } from './audio-preview';

const { readSourceMock, translateMock } = vi.hoisted(() => ({
  readSourceMock: vi.fn<(mediaId: string) => Promise<{ file: File }>>(),
  translateMock: vi.fn((key: string) => key),
}));

vi.mock('../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/i18n')>()),
  translate: translateMock,
}));

vi.mock('../../../composition/persistence/projects/library-asset-binding', () => ({
  readLibraryAudioBindingSource: readSourceMock,
}));

interface AudioController {
  element: HTMLAudioElement;
  setDuration: (value: number) => void;
  setTime: (value: number) => void;
  failNextPlay: (error: unknown) => void;
  triggerEnded: () => void;
  triggerError: () => void;
  playMock: ReturnType<typeof vi.fn<() => Promise<void>>>;
  pauseMock: ReturnType<typeof vi.fn<() => void>>;
}

function attachAudioController(element: HTMLAudioElement, initialDuration = 120): AudioController {
  let paused = true;
  let ended = false;
  let duration = initialDuration;
  let currentTime = 0;
  let volume = 1;
  let muted = false;
  let playbackRate = 1;
  let nextPlayError: unknown = null;

  Object.defineProperties(element, {
    paused: { configurable: true, get: () => paused },
    ended: { configurable: true, get: () => ended },
    duration: { configurable: true, get: () => duration },
    currentTime: {
      configurable: true,
      get: () => currentTime,
      set: (value: number) => {
        currentTime = value;
        element.dispatchEvent(new Event('timeupdate'));
      },
    },
    volume: {
      configurable: true,
      get: () => volume,
      set: (value: number) => {
        volume = value;
        element.dispatchEvent(new Event('volumechange'));
      },
    },
    muted: {
      configurable: true,
      get: () => muted,
      set: (value: boolean) => {
        muted = value;
        element.dispatchEvent(new Event('volumechange'));
      },
    },
    playbackRate: {
      configurable: true,
      get: () => playbackRate,
      set: (value: number) => {
        playbackRate = value;
        element.dispatchEvent(new Event('ratechange'));
      },
    },
  });

  const playMock = vi.fn(async () => {
    if (nextPlayError !== null) {
      const error = nextPlayError;
      nextPlayError = null;
      throw error;
    }
    paused = false;
    ended = false;
    element.dispatchEvent(new Event('play'));
  });

  const pauseMock = vi.fn(() => {
    paused = true;
    element.dispatchEvent(new Event('pause'));
  });

  element.play = playMock;
  element.pause = pauseMock;

  return {
    element,
    setDuration(value: number) {
      duration = value;
      element.dispatchEvent(new Event('durationchange'));
    },
    setTime(value: number) {
      currentTime = value;
      element.dispatchEvent(new Event('timeupdate'));
    },
    failNextPlay(error: unknown) {
      nextPlayError = error;
    },
    triggerEnded() {
      ended = true;
      paused = true;
      element.dispatchEvent(new Event('ended'));
    },
    triggerError() {
      element.dispatchEvent(new Event('error'));
    },
    playMock,
    pauseMock,
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createAudioSource(id: string) {
  return { file: new File(['wav'], `${id}.wav`, { type: 'audio/wav' }) };
}

function createAudioTrack(id: string, filename: string, withEntityId = true): GalleryItem {
  const item = createMediaItem({
    id,
    kind: 'audio',
    filename,
    mimeType: 'audio/wav',
  });
  if (!withEntityId) delete item.entityId;
  return item;
}

function setRangeValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (!setter) throw new Error('Expected native HTMLInputElement value setter');
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function scrubPointer(seek: HTMLInputElement, type: 'pointerdown' | 'pointerup' | 'pointercancel') {
  act(() => {
    seek.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        pointerId: 1,
        pointerType: 'mouse',
        buttons: type === 'pointerdown' ? 1 : 0,
      })
    );
  });
}

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

const originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');

let container: HTMLDivElement | null = null;
let root: Root | null = null;
let createdAudios: AudioController[] = [];
let nextAudioDuration = 120;
let createObjectUrlMock = vi.fn<(blob: Blob) => string>();
let revokeObjectUrlMock = vi.fn<(url: string) => void>();

function render(node: ReactNode) {
  act(() => {
    root?.render(node);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  createdAudios = [];
  nextAudioDuration = 120;

  let blobIndex = 0;
  createObjectUrlMock = vi.fn(() => `blob:audio-${++blobIndex}`);
  revokeObjectUrlMock = vi.fn();

  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: createObjectUrlMock,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: revokeObjectUrlMock,
  });

  vi.stubGlobal(
    'Audio',
    vi.fn(function FakeAudio(url?: string) {
      const element = document.createElement('audio');
      if (url) element.src = url;
      const controller = attachAudioController(element, nextAudioDuration);
      createdAudios.push(controller);
      return element;
    })
  );

  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();

  if (originalCreateObjectURL) {
    Object.defineProperty(URL, 'createObjectURL', originalCreateObjectURL);
  } else {
    Reflect.deleteProperty(URL, 'createObjectURL');
  }
  if (originalRevokeObjectURL) {
    Object.defineProperty(URL, 'revokeObjectURL', originalRevokeObjectURL);
  } else {
    Reflect.deleteProperty(URL, 'revokeObjectURL');
  }
});

it('plays a track from pending to active transport, updates progress, and stops on toggle or close', async () => {
  const track1 = createAudioTrack('audio-1', 'intro.wav', true);
  const track2 = createAudioTrack('audio-2', 'outro.wav', false);
  const onRowClick = vi.fn();
  const deferred1 = createDeferred<{ file: File }>();
  readSourceMock.mockImplementationOnce(() => deferred1.promise);

  render(
    <GalleryAudioPreview items={[track1, track2]} disabled={false} navigationContext="all">
      <div onClick={onRowClick}>
        <GalleryAudioButton id="audio-1" name="intro.wav" compact={false} duration="02:00" />
      </div>
      <GalleryAudioButton id="audio-2" name="outro.wav" compact duration="00:45" />
    </GalleryAudioPreview>
  );

  const buttons = container!.querySelectorAll<HTMLButtonElement>(
    '[data-ui="gallery.audio.toggle"]'
  );
  expect(buttons).toHaveLength(2);
  expect(buttons[0]!.getAttribute('aria-pressed')).toBe('false');
  expect(buttons[0]!.getAttribute('aria-label')).toBe('gallery.videoReview.musicPlay · intro.wav');
  expect(buttons[0]!.querySelector('svg.lucide-play')).not.toBeNull();
  expect(container!.querySelector('[data-ui="gallery.audio.transport"]')).toBeNull();

  act(() => buttons[0]!.click());
  expect(onRowClick).not.toHaveBeenCalled();
  expect(buttons[0]!.getAttribute('aria-pressed')).toBe('true');
  expect(buttons[0]!.getAttribute('aria-label')).toBe('gallery.videoReview.musicStop · intro.wav');
  expect(buttons[0]!.querySelector('svg.lucide-loader-circle')).not.toBeNull();
  expect(container!.querySelector('[data-ui="gallery.audio.transport"]')).toBeNull();

  await act(async () => {
    deferred1.resolve(createAudioSource('audio-1'));
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(buttons[0]!.querySelector('svg.lucide-square')).not.toBeNull();
  const transport = container!.querySelector('[data-ui="gallery.audio.transport"]');
  expect(transport?.getAttribute('aria-label')).toBe('intro.wav');
  expect(container!.textContent).toContain('00:00 / 02:00');

  const audio1 = createdAudios[0]!;
  act(() => audio1.setTime(30));
  expect(container!.textContent).toContain('00:30 / 02:00');
  const progressBar = container!.querySelector<HTMLElement>('span[style*="width"]');
  expect(progressBar?.style.width).toBe('25%');

  const closeButton = transport!.querySelector<HTMLButtonElement>(
    'button[aria-label="common.actions.close"]'
  );
  act(() => closeButton!.click());
  expect(audio1.pauseMock).toHaveBeenCalledTimes(1);
  expect(revokeObjectUrlMock).toHaveBeenCalledWith('blob:audio-1');
  expect(container!.querySelector('[data-ui="gallery.audio.transport"]')).toBeNull();
  expect(buttons[0]!.getAttribute('aria-pressed')).toBe('false');

  nextAudioDuration = Number.NaN;
  readSourceMock.mockResolvedValueOnce(createAudioSource('audio-2'));
  act(() => buttons[1]!.click());
  await flushMicrotasks();

  const compactTransport = container!.querySelector('[data-ui="gallery.audio.transport"]');
  expect(compactTransport?.getAttribute('aria-label')).toBe('outro.wav');
  expect(compactTransport?.textContent).toContain('−−:−−');
  const seek = compactTransport!.querySelector<HTMLInputElement>(
    'input[aria-label="gallery.preview.audioSeek"]'
  );
  expect(seek?.disabled).toBe(true);

  act(() => buttons[1]!.click());
  expect(container!.querySelector('[data-ui="gallery.audio.transport"]')).toBeNull();
  expect(buttons[1]!.getAttribute('aria-pressed')).toBe('false');
});

it('switches between tracks and ignores stale load failures', async () => {
  const track1 = createAudioTrack('audio-1', 'first.wav');
  const track2 = createAudioTrack('audio-2', 'second.wav');
  const deferred1 = createDeferred<{ file: File }>();
  const deferred2 = createDeferred<{ file: File }>();
  readSourceMock
    .mockImplementationOnce(() => deferred1.promise)
    .mockImplementationOnce(() => deferred2.promise)
    .mockRejectedValueOnce(new Error('missing bytes'));

  render(
    <GalleryAudioPreview items={[track1, track2]} disabled={false} navigationContext="all">
      <GalleryAudioButton id="audio-1" name="first.wav" compact={false} duration="01:00" />
      <GalleryAudioButton id="audio-2" name="second.wav" compact={false} duration="01:30" />
    </GalleryAudioPreview>
  );

  const buttons = container!.querySelectorAll<HTMLButtonElement>(
    '[data-ui="gallery.audio.toggle"]'
  );
  act(() => buttons[0]!.click());
  act(() => buttons[1]!.click());

  await act(async () => {
    deferred1.reject(new Error('stale failure'));
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(container!.querySelector('[role="alert"]')).toBeNull();

  await act(async () => {
    deferred2.resolve(createAudioSource('audio-2'));
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(
    container!.querySelector('[data-ui="gallery.audio.transport"]')?.getAttribute('aria-label')
  ).toBe('second.wav');

  act(() => buttons[0]!.click());
  await flushMicrotasks();

  expect(createdAudios[0]!.pauseMock).toHaveBeenCalledTimes(1);
  expect(revokeObjectUrlMock).toHaveBeenCalledWith('blob:audio-1');
  expect(container!.querySelector('[data-ui="gallery.audio.transport"]')).toBeNull();
  const alert = container!.querySelector('[role="alert"]');
  expect(alert?.textContent).toBe('gallery.videoReview.speechAuditionFailed');
  expect(container!.textContent).not.toContain('01:00');
  expect(container!.textContent).toContain('01:30');
});

it('cleans up playback on navigation change, item removal, disabled mode, and unmount', async () => {
  const track1 = createAudioTrack('audio-1', 'clip-a.wav');
  const track2 = createAudioTrack('audio-2', 'clip-b.wav');
  readSourceMock.mockImplementation(async (id) => createAudioSource(id));

  const renderPreview = (items: readonly GalleryItem[], disabled: boolean, nav: string) =>
    render(
      <GalleryAudioPreview items={items} disabled={disabled} navigationContext={nav}>
        <GalleryAudioButton id="audio-1" name="clip-a.wav" compact={false} duration="00:30" />
        <GalleryAudioButton id="audio-2" name="clip-b.wav" compact={false} duration="00:45" />
      </GalleryAudioPreview>
    );

  renderPreview([track1, track2], false, 'all');
  const buttons = () =>
    container!.querySelectorAll<HTMLButtonElement>('[data-ui="gallery.audio.toggle"]');

  act(() => buttons()[0]!.click());
  await flushMicrotasks();
  expect(container!.querySelector('[data-ui="gallery.audio.transport"]')).not.toBeNull();

  renderPreview([track1, track2], false, 'favorites');
  expect(createdAudios[0]!.pauseMock).toHaveBeenCalledTimes(1);
  expect(revokeObjectUrlMock).toHaveBeenCalledWith('blob:audio-1');
  expect(container!.querySelector('[data-ui="gallery.audio.transport"]')).toBeNull();

  readSourceMock.mockRejectedValueOnce(new Error('unavailable'));
  act(() => buttons()[0]!.click());
  await flushMicrotasks();
  expect(container!.querySelector('[role="alert"]')).not.toBeNull();

  renderPreview([track1, track2], false, 'recent');
  expect(container!.querySelector('[role="alert"]')).toBeNull();

  act(() => buttons()[0]!.click());
  await flushMicrotasks();
  expect(container!.querySelector('[data-ui="gallery.audio.transport"]')).not.toBeNull();

  renderPreview([track2], false, 'recent');
  expect(createdAudios[1]!.pauseMock).toHaveBeenCalledTimes(1);
  expect(container!.querySelector('[data-ui="gallery.audio.transport"]')).toBeNull();

  act(() => buttons()[1]!.click());
  await flushMicrotasks();
  expect(container!.querySelector('[data-ui="gallery.audio.transport"]')).not.toBeNull();

  renderPreview([track2], true, 'recent');
  expect(createdAudios[2]!.pauseMock).toHaveBeenCalledTimes(1);
  expect(container!.querySelector('[data-ui="gallery.audio.transport"]')).toBeNull();
  expect(buttons()).toHaveLength(0);
  expect(container!.textContent).toContain('00:30');
  expect(container!.textContent).toContain('00:45');

  renderPreview([track2], false, 'recent');
  act(() => buttons()[1]!.click());
  await flushMicrotasks();
  const lastAudio = createdAudios[3]!;
  expect(container!.querySelector('[data-ui="gallery.audio.transport"]')).not.toBeNull();

  act(() => {
    root?.unmount();
  });
  root = null;
  expect(lastAudio.pauseMock).toHaveBeenCalledTimes(1);
  expect(revokeObjectUrlMock).toHaveBeenCalledWith('blob:audio-4');
});

it('handles pause, resume, AbortError, playback rejection, error event, and ended state', async () => {
  const audio = attachAudioController(document.createElement('audio'), 120);
  await act(async () => {
    await audio.element.play();
  });
  const onClose = vi.fn();

  render(<AudioTransport audio={audio.element} name="track.wav" onClose={onClose} />);

  const pauseButton = () =>
    container!.querySelector<HTMLButtonElement>('button[aria-label="gallery.preview.audioPause"]');
  const playButton = () =>
    container!.querySelector<HTMLButtonElement>('button[aria-label="gallery.preview.audioPlay"]');

  expect(pauseButton()).not.toBeNull();
  act(() => pauseButton()!.click());
  expect(audio.pauseMock).toHaveBeenCalledTimes(1);
  expect(playButton()).not.toBeNull();

  audio.failNextPlay(new DOMException('aborted', 'AbortError'));
  act(() => playButton()!.click());
  await flushMicrotasks();
  expect(container!.querySelector('[role="alert"]')).toBeNull();

  audio.failNextPlay(new Error('decode failed'));
  act(() => playButton()!.click());
  await flushMicrotasks();
  expect(container!.querySelector('[role="alert"]')?.textContent).toBe(
    'gallery.videoReview.speechAuditionFailed'
  );

  act(() => playButton()!.click());
  await flushMicrotasks();
  expect(container!.querySelector('[role="alert"]')).toBeNull();
  expect(pauseButton()).not.toBeNull();

  act(() => audio.triggerError());
  expect(container!.querySelector('[role="alert"]')?.textContent).toBe(
    'gallery.videoReview.speechAuditionFailed'
  );

  act(() => audio.triggerEnded());
  expect(playButton()).not.toBeNull();
});

it('seeks with range input and keyboard arrows clamped to bounds', () => {
  const audio = attachAudioController(document.createElement('audio'), Number.NaN);
  render(<AudioTransport audio={audio.element} name="seekable.wav" />);

  const seek = () =>
    container!.querySelector<HTMLInputElement>('input[aria-label="gallery.preview.audioSeek"]')!;

  expect(seek().disabled).toBe(true);
  expect(container!.textContent).toContain('−−:−−');

  act(() => audio.setDuration(120));
  expect(seek().disabled).toBe(false);
  expect(seek().max).toBe('120');
  expect(container!.textContent).toContain('02:00');

  setRangeValue(seek(), '42');
  expect(audio.element.currentTime).toBe(42);
  expect(seek().getAttribute('aria-valuetext')).toBe('00:42 / 02:00');

  const right = new KeyboardEvent('keydown', {
    key: 'ArrowRight',
    bubbles: true,
    cancelable: true,
  });
  act(() => seek().dispatchEvent(right));
  expect(right.defaultPrevented).toBe(true);
  expect(audio.element.currentTime).toBe(47);

  const left = new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true });
  act(() => seek().dispatchEvent(left));
  expect(left.defaultPrevented).toBe(true);
  expect(audio.element.currentTime).toBe(42);

  act(() => audio.setTime(118));
  act(() =>
    seek().dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
    )
  );
  expect(audio.element.currentTime).toBe(120);

  act(() => audio.setTime(2));
  act(() =>
    seek().dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true })
    )
  );
  expect(audio.element.currentTime).toBe(0);

  const other = new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true });
  act(() => seek().dispatchEvent(other));
  expect(other.defaultPrevented).toBe(false);
  expect(audio.element.currentTime).toBe(0);
});

it('scrubs silently, seeks once on release and respects pause, cancellation and the end', async () => {
  vi.useFakeTimers();
  try {
    const settle = () =>
      act(() => {
        vi.advanceTimersByTime(150);
      });
    const audio = attachAudioController(document.createElement('audio'), 60);
    render(<AudioTransport audio={audio.element} name="scrub.wav" />);
    const seek = container!.querySelector<HTMLInputElement>(
      'input[aria-label="gallery.preview.audioSeek"]'
    )!;
    await act(async () => {
      await audio.element.play();
    });
    scrubPointer(seek, 'pointerdown');
    expect(audio.element.paused).toBe(false);
    act(() => {
      vi.advanceTimersByTime(16);
    });
    expect(audio.element.volume).toBeGreaterThan(0);
    expect(audio.element.volume).toBeLessThan(1);
    settle();
    setRangeValue(seek, '18');
    setRangeValue(seek, '30');
    expect(audio.element.paused).toBe(true);
    expect(audio.element.currentTime).toBe(0);
    expect(seek.getAttribute('aria-valuetext')).toBe('00:30 / 01:00');
    scrubPointer(seek, 'pointerup');
    settle();
    expect(audio.element.volume).toBe(1);
    expect(audio.element.currentTime).toBe(30);
    expect(audio.element.paused).toBe(false);
    scrubPointer(seek, 'pointerdown');
    setRangeValue(seek, '10');
    scrubPointer(seek, 'pointercancel');
    settle();
    expect(audio.element.currentTime).toBe(30);
    expect(audio.element.paused).toBe(false);
    scrubPointer(seek, 'pointerdown');
    setRangeValue(seek, '60');
    scrubPointer(seek, 'pointerup');
    settle();
    expect(audio.element.paused).toBe(true);
    scrubPointer(seek, 'pointerdown');
    setRangeValue(seek, '10');
    scrubPointer(seek, 'pointerup');
    settle();
    expect(audio.element.currentTime).toBe(10);
    expect(audio.element.paused).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

it('displays the released position even before the decoder publishes the new time', () => {
  const audio = attachAudioController(document.createElement('audio'), 60);
  let requested = 0;
  Object.defineProperty(audio.element, 'currentTime', {
    configurable: true,
    get: () => 5,
    set: (v: number) => {
      requested = v;
    },
  });
  Object.defineProperty(audio.element, 'seeking', {
    configurable: true,
    get: () => requested !== 0,
  });
  render(<AudioTransport audio={audio.element} name="delayed.wav" />);
  const seek = container!.querySelector<HTMLInputElement>(
    'input[aria-label="gallery.preview.audioSeek"]'
  )!;
  scrubPointer(seek, 'pointerdown');
  setRangeValue(seek, '26');
  scrubPointer(seek, 'pointerup');
  act(() => audio.element.dispatchEvent(new Event('timeupdate')));
  expect(requested).toBe(26);
  expect(seek.value).toBe('26');
  Object.defineProperty(audio.element, 'currentTime', { value: 26 });
  Object.defineProperty(audio.element, 'seeking', { value: false });
  act(() => audio.element.dispatchEvent(new Event('seeked')));
  expect(seek.value).toBe('26');
});

it('selects playback rate from the shared player menu and manages volume and mute transitions', () => {
  const audio = attachAudioController(document.createElement('audio'), 60);
  render(<AudioTransport audio={audio.element} name="controls.wav" />);

  const rateButton = () =>
    container!.querySelector<HTMLButtonElement>(
      'button[aria-label="gallery.preview.player.speed"]'
    )!;
  expect(
    container!.querySelector('[data-ui="gallery.preview.player.playToggle"]')?.className
  ).toContain('sniptale-player-btn-primary');
  for (const expected of [1.5, 0.75, 2, 0.5, 1.25, 1]) {
    audio.element.preservesPitch = false;
    act(() => rateButton().click());
    const option = [
      ...document.querySelectorAll<HTMLButtonElement>('[role="listbox"] [role="option"]'),
    ].find((item) => item.textContent?.trim() === expected + '×');
    expect(option).toBeDefined();
    act(() => option!.click());
    expect(audio.element.playbackRate).toBe(expected);
    expect(audio.element.preservesPitch).toBe(true);
    expect(rateButton().textContent).toContain(expected + '×');
  }

  const muteButton = () =>
    container!.querySelector<HTMLButtonElement>('button[aria-label="gallery.preview.player.mute"]');
  const unmuteButton = () =>
    container!.querySelector<HTMLButtonElement>(
      'button[aria-label="gallery.preview.player.unmute"]'
    );
  const volume = () =>
    container!.querySelector<HTMLInputElement>(
      'input[aria-label="gallery.preview.player.volume"]'
    )!;

  act(() => muteButton()!.click());
  expect(audio.element.muted).toBe(true);
  expect(unmuteButton()).not.toBeNull();
  expect(volume().value).toBe('0');

  setRangeValue(volume(), '0.35');
  expect(audio.element.volume).toBeCloseTo(0.35, 2);
  expect(audio.element.muted).toBe(false);
  expect(muteButton()).not.toBeNull();

  setRangeValue(volume(), '0');
  expect(audio.element.volume).toBe(0);
  expect(unmuteButton()).not.toBeNull();

  act(() => unmuteButton()!.click());
  expect(audio.element.muted).toBe(false);
  expect(audio.element.volume).toBe(1);
  expect(muteButton()).not.toBeNull();
});

it('renders AudioPreviewPlayer with header, duration/error forwarding, and trash restrictions', () => {
  const onDuration = vi.fn();
  const onError = vi.fn();

  render(
    <AudioPreviewPlayer
      src="blob:preview-1"
      name="voice-note.wav"
      trashMode
      onDuration={onDuration}
      onError={onError}
    />
  );

  const audio = container!.querySelector('audio');
  if (!(audio instanceof HTMLAudioElement)) throw new Error('Expected audio element');
  expect(audio.getAttribute('src')).toBe('blob:preview-1');
  expect(audio.getAttribute('preload')).toBe('metadata');
  expect(audio.getAttribute('controlslist')).toBe('nodownload');

  const transport = container!.querySelector('[data-ui="gallery.audio.transport"]');
  expect(transport?.className).toContain('max-w-xl');
  expect(transport?.textContent).toContain('voice-note.wav');
  expect(transport?.querySelector('button[aria-label="common.actions.close"]')).toBeNull();

  const blockedMenu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  act(() => audio.dispatchEvent(blockedMenu));
  expect(blockedMenu.defaultPrevented).toBe(true);

  Object.defineProperty(audio, 'duration', { configurable: true, get: () => 95 });
  act(() => audio.dispatchEvent(new Event('durationchange', { bubbles: true })));
  expect(onDuration).toHaveBeenCalledWith(95);

  act(() => audio.dispatchEvent(new Event('error')));
  expect(onError).toHaveBeenCalledTimes(1);
  expect(container!.querySelector('[role="alert"]')).not.toBeNull();

  render(
    <AudioPreviewPlayer
      src="blob:preview-1"
      name="voice-note.wav"
      trashMode={false}
      onDuration={undefined}
      onError={onError}
    />
  );

  expect(audio.getAttribute('controlslist')).toBeNull();
  const allowedMenu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  act(() => audio.dispatchEvent(allowedMenu));
  expect(allowedMenu.defaultPrevented).toBe(false);
  act(() => audio.dispatchEvent(new Event('durationchange', { bubbles: true })));
  expect(onDuration).toHaveBeenCalledTimes(1);
});
