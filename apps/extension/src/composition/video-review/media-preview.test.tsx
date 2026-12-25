// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryFilterItem } from '../../features/media-hub/library-filters';
import type { AcquiredBackground } from '../background-resources/acquisition';
import { MediaSearchTools, useMediaBrowser, type MediaControls } from './media-browser';
import { useMediaPreview, useMediaUrl } from './media-preview';

const io = vi.hoisted(() => ({
  prepareBackgroundImage: vi.fn<(file: File, signal?: AbortSignal) => Promise<File>>(),
  readLibraryBackground:
    vi.fn<(mediaId: string, signal?: AbortSignal) => Promise<AcquiredBackground>>(),
  getMediaAssetBlob: vi.fn<(assetId: string) => Promise<Blob | undefined>>(),
}));

vi.mock('../../workflows/background-images/intake', () => ({
  prepareBackgroundImage: io.prepareBackgroundImage,
}));
vi.mock('../background-resources/acquisition', () => ({
  readLibraryBackground: io.readLibraryBackground,
}));
vi.mock('../persistence/media-library', () => ({
  getMediaAssetBlob: io.getMediaAssetBlob,
}));
vi.mock('../../platform/i18n', () => ({
  formatDateTime: (value: number) => `date:${value}`,
  formatNumber: (value: number) => String(value),
  translate: (key: string) => key,
  useAppLocale: () => 'en',
}));

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(reason?: unknown): void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface TestMediaRow {
  id: string;
  filename: string;
  facts?: LibraryFilterItem;
}

function makeFacts(overrides: Partial<LibraryFilterItem> = {}): LibraryFilterItem {
  const now = Date.now();
  return {
    filename: 'sample.mp4',
    mimeType: 'video/mp4',
    size: 2048,
    width: 1280,
    height: 720,
    duration: 30,
    createdAt: now,
    updatedAt: now,
    tags: [],
    ...overrides,
  };
}

let host: HTMLDivElement;
let root: Root;
let createUrlMock: ReturnType<typeof vi.fn<(obj: Blob | MediaSource) => string>>;
let revokeUrlMock: ReturnType<typeof vi.fn<(url: string) => void>>;
let previousCreateUrl: PropertyDescriptor | undefined;
let previousRevokeUrl: PropertyDescriptor | undefined;
let rafQueue: FrameRequestCallback[];
let urlSeq: number;

function queryRequired<T extends HTMLElement>(selector: string, scope: ParentNode = host): T {
  const node = scope.querySelector<T>(selector);
  if (!node) throw new Error(`Expected element matching ${selector}`);
  return node;
}

async function flushRaf() {
  const pending = rafQueue.splice(0, rafQueue.length);
  await act(async () => {
    for (const callback of pending) callback(0);
  });
}

async function chooseSelectOption(ariaLabel: string, optionLabel: string) {
  const trigger = queryRequired<HTMLButtonElement>(`button[aria-label="${ariaLabel}"]`);
  await act(async () => {
    trigger.click();
  });
  const option = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(
    (node) => node.textContent?.trim() === optionLabel
  );
  if (!option) {
    throw new Error(`Expected option "${optionLabel}" for select "${ariaLabel}"`);
  }
  await act(async () => {
    option.click();
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

  rafQueue = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    rafQueue.push(callback);
    return rafQueue.length;
  });

  urlSeq = 0;
  createUrlMock = vi.fn<(obj: Blob | MediaSource) => string>(() => `blob:media-${++urlSeq}`);
  revokeUrlMock = vi.fn<(url: string) => void>();
  previousCreateUrl = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
  previousRevokeUrl = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createUrlMock });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeUrlMock });

  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  host.remove();
  if (previousCreateUrl) {
    Object.defineProperty(URL, 'createObjectURL', previousCreateUrl);
  } else {
    Reflect.deleteProperty(URL, 'createObjectURL');
  }
  if (previousRevokeUrl) {
    Object.defineProperty(URL, 'revokeObjectURL', previousRevokeUrl);
  } else {
    Reflect.deleteProperty(URL, 'revokeObjectURL');
  }
  vi.unstubAllGlobals();
});

describe('useMediaUrl', () => {
  interface UrlSnapshot {
    url: string | undefined;
    blob: Blob | undefined;
    failed: boolean;
    fail: () => void;
  }

  function UrlProbe(props: {
    id: string;
    image: boolean;
    local: boolean;
    file?: File;
    onSnapshot(snapshot: UrlSnapshot): void;
  }) {
    const result = useMediaUrl(props.id, props.image, props.local, props.file);
    props.onSnapshot(result);
    return (
      <div
        data-url={result.url ?? ''}
        data-failed={String(result.failed)}
        data-has-blob={String(Boolean(result.blob))}
      />
    );
  }

  it('skips loading when neither local nor file is provided', async () => {
    let latest!: UrlSnapshot;
    await act(async () => {
      root.render(
        <UrlProbe
          id="remote-1"
          image
          local={false}
          onSnapshot={(snapshot) => (latest = snapshot)}
        />
      );
    });

    expect(latest.url).toBeUndefined();
    expect(latest.blob).toBeUndefined();
    expect(latest.failed).toBe(false);
    expect(io.readLibraryBackground).not.toHaveBeenCalled();
    expect(io.prepareBackgroundImage).not.toHaveBeenCalled();
    expect(io.getMediaAssetBlob).not.toHaveBeenCalled();
    expect(createUrlMock).not.toHaveBeenCalled();
  });

  it('loads local library images, aborts previous requests on id change, and revokes object URLs', async () => {
    const file1 = new File(['one'], 'one.png', { type: 'image/png' });
    const file2 = new File(['two'], 'two.png', { type: 'image/png' });
    const signals: Array<AbortSignal | undefined> = [];
    io.readLibraryBackground.mockImplementation(async (mediaId, signal) => {
      signals.push(signal);
      return { file: mediaId === 'img-1' ? file1 : file2, originMediaId: mediaId };
    });

    let latest!: UrlSnapshot;
    await act(async () => {
      root.render(
        <UrlProbe id="img-1" image local onSnapshot={(snapshot) => (latest = snapshot)} />
      );
    });

    expect(io.readLibraryBackground).toHaveBeenCalledWith('img-1', expect.any(AbortSignal));
    expect(createUrlMock).toHaveBeenCalledWith(file1);
    expect(latest.url).toBe('blob:media-1');
    expect(latest.blob).toBe(file1);
    expect(latest.failed).toBe(false);
    expect(signals[0]?.aborted).toBe(false);

    await act(async () => {
      root.render(
        <UrlProbe id="img-2" image local onSnapshot={(snapshot) => (latest = snapshot)} />
      );
    });

    expect(signals[0]?.aborted).toBe(true);
    expect(revokeUrlMock).toHaveBeenCalledWith('blob:media-1');
    expect(latest.url).toBe('blob:media-2');
    expect(latest.blob).toBe(file2);

    await act(async () => {
      root.render(null);
    });

    expect(signals[1]?.aborted).toBe(true);
    expect(revokeUrlMock).toHaveBeenCalledWith('blob:media-2');
  });

  it('loads library video bytes and local uploads', async () => {
    const localVideo = new Blob(['video-bytes'], { type: 'video/mp4' });
    const uploadedImage = new File(['raw-img'], 'upload.svg', { type: 'image/svg+xml' });
    const normalizedImage = new File(['png-img'], 'upload.png', { type: 'image/png' });
    const uploadedAudio = new File(['raw-aud'], 'clip.wav', { type: 'audio/wav' });

    io.getMediaAssetBlob.mockResolvedValue(localVideo);
    io.prepareBackgroundImage.mockResolvedValue(normalizedImage);

    let latest!: UrlSnapshot;
    await act(async () => {
      root.render(
        <UrlProbe id="vid-1" image={false} local onSnapshot={(snapshot) => (latest = snapshot)} />
      );
    });

    expect(io.getMediaAssetBlob).toHaveBeenCalledWith('vid-1');
    expect(latest.url).toBe('blob:media-1');
    expect(latest.blob).toBe(localVideo);

    await act(async () => {
      root.render(
        <UrlProbe
          id="upload-img"
          image
          local={false}
          file={uploadedImage}
          onSnapshot={(snapshot) => (latest = snapshot)}
        />
      );
    });

    expect(revokeUrlMock).toHaveBeenCalledWith('blob:media-1');
    expect(io.prepareBackgroundImage).toHaveBeenCalledWith(uploadedImage, expect.any(AbortSignal));
    expect(latest.url).toBe('blob:media-2');
    expect(latest.blob).toBe(normalizedImage);

    await act(async () => {
      root.render(
        <UrlProbe
          id="upload-aud"
          image={false}
          local={false}
          file={uploadedAudio}
          onSnapshot={(snapshot) => (latest = snapshot)}
        />
      );
    });

    expect(revokeUrlMock).toHaveBeenCalledWith('blob:media-2');
    expect(io.prepareBackgroundImage).toHaveBeenCalledTimes(1);
    expect(io.getMediaAssetBlob).toHaveBeenCalledTimes(1);
    expect(latest.url).toBe('blob:media-3');
    expect(latest.blob).toBe(uploadedAudio);
  });

  it('marks failed on missing blob, loader rejection, and manual fail() while preserving URL cleanup', async () => {
    io.getMediaAssetBlob.mockResolvedValueOnce(undefined);
    let latest!: UrlSnapshot;
    await act(async () => {
      root.render(
        <UrlProbe id="missing" image={false} local onSnapshot={(snapshot) => (latest = snapshot)} />
      );
    });

    expect(latest.failed).toBe(true);
    expect(latest.url).toBeUndefined();
    expect(createUrlMock).not.toHaveBeenCalled();

    io.readLibraryBackground.mockRejectedValueOnce(new Error('storage offline'));
    await act(async () => {
      root.render(
        <UrlProbe id="broken-img" image local onSnapshot={(snapshot) => (latest = snapshot)} />
      );
    });

    expect(latest.failed).toBe(true);
    expect(latest.url).toBeUndefined();
    expect(revokeUrlMock).not.toHaveBeenCalled();

    const goodBlob = new Blob(['ok'], { type: 'audio/mp3' });
    io.getMediaAssetBlob.mockResolvedValueOnce(goodBlob);
    await act(async () => {
      root.render(
        <UrlProbe
          key="manual-fail"
          id="good-aud"
          image={false}
          local
          onSnapshot={(snapshot) => (latest = snapshot)}
        />
      );
    });

    expect(latest.url).toBe('blob:media-1');
    expect(latest.failed).toBe(false);

    await act(async () => {
      latest.fail();
    });

    expect(latest.failed).toBe(true);
    expect(latest.url).toBeUndefined();
    expect(latest.blob).toBe(goodBlob);

    await act(async () => {
      root.render(null);
    });
    expect(revokeUrlMock).toHaveBeenCalledWith('blob:media-1');
  });

  it('ignores late resolutions and rejections after cancellation without creating or revoking URLs', async () => {
    const pendingPrepare = createDeferred<File>();
    let capturedPrepareSignal: AbortSignal | undefined;
    io.prepareBackgroundImage.mockImplementation((_file, signal) => {
      capturedPrepareSignal = signal;
      return pendingPrepare.promise;
    });

    const upload = new File(['img'], 'late.png', { type: 'image/png' });
    let latest!: UrlSnapshot;
    await act(async () => {
      root.render(
        <UrlProbe
          id="late-resolve"
          image
          local={false}
          file={upload}
          onSnapshot={(snapshot) => (latest = snapshot)}
        />
      );
    });

    await act(async () => {
      root.render(null);
    });
    expect(capturedPrepareSignal?.aborted).toBe(true);

    await act(async () => {
      pendingPrepare.resolve(upload);
      await pendingPrepare.promise;
    });
    expect(createUrlMock).not.toHaveBeenCalled();
    expect(revokeUrlMock).not.toHaveBeenCalled();

    const pendingRead = createDeferred<AcquiredBackground>();
    const readyFile = new File(['ready'], 'ready.png', { type: 'image/png' });
    let firstReadSignal: AbortSignal | undefined;
    io.readLibraryBackground
      .mockImplementationOnce((_id, signal) => {
        firstReadSignal = signal;
        return pendingRead.promise;
      })
      .mockResolvedValueOnce({ file: readyFile, originMediaId: 'img-ok' });

    await act(async () => {
      root.render(
        <UrlProbe id="img-abort" image local onSnapshot={(snapshot) => (latest = snapshot)} />
      );
    });
    await act(async () => {
      root.render(
        <UrlProbe id="img-ok" image local onSnapshot={(snapshot) => (latest = snapshot)} />
      );
    });

    expect(firstReadSignal?.aborted).toBe(true);
    expect(latest.url).toBe('blob:media-1');
    expect(latest.failed).toBe(false);

    await act(async () => {
      pendingRead.reject(new Error('aborted late'));
      await pendingRead.promise.catch(() => undefined);
    });

    expect(latest.url).toBe('blob:media-1');
    expect(latest.failed).toBe(false);
  });
});

describe('useMediaPreview', () => {
  function PreviewHarness(props: {
    items: readonly TestMediaRow[];
    local: boolean;
    singleAction?: boolean;
    onInsert(id: string): void;
  }) {
    const preview = useMediaPreview(
      props.items,
      (item) => item.facts,
      props.local,
      props.singleAction
    );
    return (
      <div>
        <button type="button" data-close-preview onClick={preview.close}>
          Close
        </button>
        <div data-cards>
          {props.items.map((item) =>
            preview.card(
              item,
              <button
                type="button"
                data-insert={item.id}
                data-details={preview.details(item)}
                onClick={() => props.onInsert(item.id)}
              >
                {item.filename}
              </button>
            )
          )}
        </div>
        <div data-preview-pane>
          {preview.render((item) => (
            <div data-thumb={item.id}>Thumb {item.filename}</div>
          ))}
        </div>
      </div>
    );
  }

  it('opens image, audio and video previews with fallback on error', async () => {
    const imageFile = new File(['png'], 'photo.png', { type: 'image/png' });
    const audioBlob = new Blob(['mp3'], { type: 'audio/mpeg' });
    const videoBlob = new Blob(['mp4'], { type: 'video/mp4' });
    const rawBlob = new Blob(['raw'], { type: 'application/octet-stream' });

    io.readLibraryBackground.mockResolvedValue({ file: imageFile, originMediaId: 'img-1' });
    io.getMediaAssetBlob.mockImplementation(async (assetId) => {
      if (assetId === 'aud-1') return audioBlob;
      if (assetId === 'vid-1') return videoBlob;
      if (assetId === 'raw-1') return rawBlob;
      return undefined;
    });

    const items: TestMediaRow[] = [
      {
        id: 'img-1',
        filename: 'photo.png',
        facts: makeFacts({
          filename: 'photo.png',
          mimeType: 'image/png',
          size: 2048,
          width: 1920,
          height: 1080,
          duration: null,
          createdAt: 1000,
        }),
      },
      {
        id: 'aud-1',
        filename: 'voice.mp3',
        facts: makeFacts({
          filename: 'voice.mp3',
          mimeType: 'audio/mpeg',
          size: 512,
          width: null,
          height: null,
          duration: 65.25,
          createdAt: 2000,
        }),
      },
      {
        id: 'vid-1',
        filename: 'clip.mp4',
        facts: makeFacts({
          filename: 'clip.mp4',
          mimeType: 'video/mp4',
          size: 4096,
          width: 1280,
          height: 720,
          duration: 12.5,
          createdAt: 3000,
        }),
      },
      {
        id: 'raw-1',
        filename: 'mystery',
        facts: makeFacts({
          filename: 'mystery',
          mimeType: 'application/octet-stream',
          size: 100,
          width: null,
          height: null,
          duration: null,
          createdAt: 4000,
        }),
      },
      {
        id: 'missing-1',
        filename: 'unindexed.bin',
      },
    ];

    const onInsert = vi.fn();
    await act(async () => {
      root.render(<PreviewHarness items={items} local onInsert={onInsert} />);
    });

    expect(queryRequired('[data-insert="img-1"]').getAttribute('data-details')).toBe(
      'photo.png · date:1000 · 1920 × 1080 · 2 shared.bytes.kb'
    );
    expect(queryRequired('[data-insert="aud-1"]').getAttribute('data-details')).toBe(
      'voice.mp3 · date:2000 · 512 shared.bytes.b'
    );
    expect(queryRequired('[data-insert="missing-1"]').getAttribute('data-details')).toBe(
      'unindexed.bin'
    );
    expect(queryRequired('[data-preview-pane]').childElementCount).toBe(0);

    // Calling close before any preview opens is safe.
    await act(async () => {
      queryRequired<HTMLButtonElement>('[data-close-preview]').click();
    });
    await flushRaf();

    // Image preview
    const imgEye = queryRequired<HTMLButtonElement>(
      'button[aria-label="gallery.videoReview.mediaPreview · photo.png"]'
    );
    await act(async () => {
      imgEye.click();
    });
    expect(onInsert).not.toHaveBeenCalled();

    const img = queryRequired<HTMLImageElement>('[data-preview-pane] img');
    expect(img.getAttribute('src')).toBe('blob:media-1');
    expect(img.alt).toBe('photo.png');
    expect(queryRequired('[data-preview-pane] h3').textContent).toBe('photo.png');
    const imgDl = queryRequired('[data-preview-pane] dl').textContent;
    expect(imgDl).toContain('PNG');
    expect(imgDl).toContain('1920 × 1080');
    expect(imgDl).not.toContain('gallery.app.facetTitle.duration');

    await act(async () => {
      img.dispatchEvent(new Event('error'));
    });
    expect(host.querySelector('[data-preview-pane] img')).toBeNull();
    expect(queryRequired('[data-thumb="img-1"]').textContent).toBe('Thumb photo.png');

    // Audio preview
    const audEye = queryRequired<HTMLButtonElement>(
      'button[aria-label="gallery.videoReview.mediaPreview · voice.mp3"]'
    );
    await act(async () => {
      audEye.click();
    });
    const audio = queryRequired<HTMLAudioElement>('[data-preview-pane] audio');
    expect(audio.getAttribute('src')).toBe('blob:media-2');
    expect(audio.controls).toBe(true);
    const audDl = queryRequired('[data-preview-pane] dl').textContent;
    expect(audDl).toContain('MP3');
    expect(audDl).toContain('1:05.250');
    expect(audDl).not.toContain('gallery.app.facetTitle.resolution');

    await act(async () => {
      audio.dispatchEvent(new Event('error'));
    });
    expect(host.querySelector('[data-preview-pane] audio')).toBeNull();
    expect(queryRequired('[data-thumb="aud-1"]').textContent).toBe('Thumb voice.mp3');

    // Video preview
    const vidEye = queryRequired<HTMLButtonElement>(
      'button[aria-label="gallery.videoReview.mediaPreview · clip.mp4"]'
    );
    await act(async () => {
      vidEye.click();
    });
    const video = queryRequired<HTMLVideoElement>('[data-preview-pane] video');
    expect(video.getAttribute('src')).toBe('blob:media-3');
    expect(video.controls).toBe(true);
    expect(video.preload).toBe('metadata');
    const vidDl = queryRequired('[data-preview-pane] dl').textContent;
    expect(vidDl).toContain('MP4');
    expect(vidDl).toContain('1280 × 720');
    expect(vidDl).toContain('0:12.500');

    await act(async () => {
      video.dispatchEvent(new Event('error'));
    });
    expect(host.querySelector('[data-preview-pane] video')).toBeNull();
    expect(queryRequired('[data-thumb="vid-1"]').textContent).toBe('Thumb clip.mp4');

    // Null-format metadata omits format row
    const rawEye = queryRequired<HTMLButtonElement>(
      'button[aria-label="gallery.videoReview.mediaPreview · mystery"]'
    );
    await act(async () => {
      rawEye.click();
    });
    const rawDl = queryRequired('[data-preview-pane] dl').textContent;
    expect(rawDl).not.toContain('gallery.app.facetTitle.format');

    // Missing metadata renders empty dl and thumbnail fallback when asset blob is unavailable
    const missingEye = queryRequired<HTMLButtonElement>(
      'button[aria-label="gallery.videoReview.mediaPreview · unindexed.bin"]'
    );
    await act(async () => {
      missingEye.click();
    });
    expect(queryRequired('[data-preview-pane] h3').textContent).toBe('unindexed.bin');
    expect(host.querySelectorAll('[data-preview-pane] dt')).toHaveLength(0);
    expect(queryRequired('[data-thumb="missing-1"]').textContent).toBe('Thumb unindexed.bin');

    // Closing clears preview and restores focus to the last trigger button via rAF
    await act(async () => {
      queryRequired<HTMLButtonElement>('[data-close-preview]').click();
    });
    expect(queryRequired('[data-preview-pane]').childElementCount).toBe(0);
    await flushRaf();
    expect(document.activeElement).toBe(missingEye);
    expect(onInsert).not.toHaveBeenCalled();
  });

  it('omits the eye button in singleAction mode and keeps thumbnail fallback when local is false', async () => {
    const items: TestMediaRow[] = [
      {
        id: 'img-remote',
        filename: 'remote.png',
        facts: makeFacts({ filename: 'remote.png', mimeType: 'image/png' }),
      },
    ];

    await act(async () => {
      root.render(<PreviewHarness items={items} local={false} singleAction onInsert={vi.fn()} />);
    });
    expect(host.querySelector('.review-media-eye')).toBeNull();

    await act(async () => {
      root.render(
        <PreviewHarness items={items} local={false} singleAction={false} onInsert={vi.fn()} />
      );
    });
    const eye = queryRequired<HTMLButtonElement>('.review-media-eye');
    await act(async () => {
      eye.click();
    });
    expect(queryRequired('[data-thumb="img-remote"]').textContent).toBe('Thumb remote.png');
    expect(io.readLibraryBackground).not.toHaveBeenCalled();
  });
});

describe('useMediaBrowser and MediaSearchTools', () => {
  interface BrowserHarnessProps {
    items: readonly TestMediaRow[];
    timed: boolean;
    options?: Array<{ value: string; label: string }>;
    resetScroll?: () => void;
    onControls?(controls: MediaControls): void;
    onViewChangeSpy?(id: string): void;
  }

  function BrowserHarness(props: BrowserHarnessProps) {
    const options = props.options ?? [
      { value: 'all', label: 'All items' },
      { value: 'fav', label: 'Favorites' },
    ];
    const [viewId, setViewId] = useState(options[0]?.value ?? '');
    const browser = useMediaBrowser(props.items, (item) => item.facts, props.timed);
    props.onControls?.(browser.controls);
    return (
      <div>
        <MediaSearchTools
          viewId={viewId}
          onViewChange={(next) => {
            setViewId(next);
            props.onViewChangeSpy?.(next);
          }}
          options={options}
          controls={browser.controls}
          {...(props.resetScroll ? { resetScroll: props.resetScroll } : {})}
        >
          <input type="search" aria-label="Search media" />
        </MediaSearchTools>
        <ul data-rows>
          {browser.rows.map((row) => (
            <li key={row.id} data-row-id={row.id}>
              {row.filename}
            </li>
          ))}
        </ul>
      </div>
    );
  }

  const rowIds = () =>
    [...host.querySelectorAll<HTMLElement>('[data-row-id]')].map((node) => node.dataset['rowId']);

  it('filters by date, format, duration and saved view', async () => {
    const now = Date.now();
    const oldTime = now - 400 * 86_400_000;
    const resetScroll = vi.fn();
    const onViewChangeSpy = vi.fn();
    let latestControls!: MediaControls;

    const items: TestMediaRow[] = [
      {
        id: 'today-mp4-short',
        filename: 'short.mp4',
        facts: makeFacts({
          filename: 'short.mp4',
          mimeType: 'video/mp4',
          createdAt: now,
          updatedAt: now,
          duration: 25,
        }),
      },
      {
        id: 'today-mp4-long',
        filename: 'long.mp4',
        facts: makeFacts({
          filename: 'long.mp4',
          mimeType: 'video/mp4',
          createdAt: now - 1000,
          updatedAt: now - 1000,
          duration: 180,
        }),
      },
      {
        id: 'old-webm',
        filename: 'archive.webm',
        facts: makeFacts({
          filename: 'archive.webm',
          mimeType: 'video/webm',
          createdAt: oldTime,
          updatedAt: oldTime,
          duration: 40,
        }),
      },
      {
        id: 'no-format',
        filename: 'blobdata',
        facts: makeFacts({
          filename: 'blobdata',
          mimeType: 'application/octet-stream',
          createdAt: now - 2000,
          updatedAt: now - 2000,
          duration: 15,
        }),
      },
      {
        id: 'no-metadata',
        filename: 'unindexed.raw',
      },
    ];

    await act(async () => {
      root.render(
        <BrowserHarness
          items={items}
          timed
          resetScroll={resetScroll}
          onControls={(controls) => (latestControls = controls)}
          onViewChangeSpy={onViewChangeSpy}
        />
      );
    });

    expect(rowIds()).toContain('no-metadata');
    expect(rowIds()).toHaveLength(5);
    expect(latestControls.formats).toEqual(['mp4', 'webm']);

    const filterToggle = queryRequired<HTMLButtonElement>(
      'button[aria-label="gallery.videoReview.mediaFilters"]'
    );
    const panelId = filterToggle.getAttribute('aria-controls');
    expect(panelId).toBeTruthy();
    const panel = queryRequired<HTMLDivElement>(`#${CSS.escape(panelId!)}`);
    expect(filterToggle.getAttribute('aria-expanded')).toBe('false');
    expect(filterToggle.getAttribute('data-filtered')).toBeNull();
    expect(panel.hidden).toBe(true);
    expect(host.querySelector('.review-media-count')).toBeNull();

    await act(async () => {
      filterToggle.click();
    });
    expect(filterToggle.getAttribute('aria-expanded')).toBe('true');
    expect(panel.hidden).toBe(false);

    await chooseSelectOption('gallery.app.facetTitle.created', 'gallery.app.facetDate.today');
    expect(rowIds()).toEqual(['today-mp4-short', 'today-mp4-long', 'no-format']);
    expect(filterToggle.getAttribute('data-filtered')).toBe('true');
    expect(queryRequired('.review-media-count').textContent).toBe('1');

    await chooseSelectOption('gallery.app.facetTitle.format', 'MP4');
    expect(rowIds()).toEqual(['today-mp4-short', 'today-mp4-long']);
    expect(queryRequired('.review-media-count').textContent).toBe('2');

    await chooseSelectOption(
      'gallery.app.facetTitle.duration',
      'gallery.app.facetDuration.under-minute'
    );
    expect(rowIds()).toEqual(['today-mp4-short']);
    expect(queryRequired('.review-media-count').textContent).toBe('3');

    await chooseSelectOption('settings.editor.backgrounds.filter', 'Favorites');
    expect(onViewChangeSpy).toHaveBeenLastCalledWith('fav');
    expect(queryRequired('.review-media-count').textContent).toBe('4');
    expect(resetScroll).toHaveBeenCalledTimes(4);

    // Selected format remains in available formats even if current items no longer contain it.
    await act(async () => {
      root.render(
        <BrowserHarness
          items={[items[2]!]}
          timed
          resetScroll={resetScroll}
          onControls={(controls) => (latestControls = controls)}
          onViewChangeSpy={onViewChangeSpy}
        />
      );
    });
    expect(latestControls.formats).toEqual(['mp4', 'webm']);

    // Switching to image mode hides duration filter and isolates filter state per group.
    await act(async () => {
      root.render(
        <BrowserHarness
          items={items}
          timed={false}
          resetScroll={resetScroll}
          onControls={(controls) => (latestControls = controls)}
          onViewChangeSpy={onViewChangeSpy}
        />
      );
    });
    expect(host.querySelector('button[aria-label="gallery.app.facetTitle.duration"]')).toBeNull();
    expect(queryRequired('.review-media-count').textContent).toBe('1');

    // Switching back to timed mode restores the timed filters.
    await act(async () => {
      root.render(
        <BrowserHarness
          items={items}
          timed
          resetScroll={resetScroll}
          onControls={(controls) => (latestControls = controls)}
          onViewChangeSpy={onViewChangeSpy}
        />
      );
    });
    expect(queryRequired('.review-media-count').textContent).toBe('4');
    expect(rowIds()).toEqual(['today-mp4-short']);

    const resetButton = [...panel.querySelectorAll<HTMLButtonElement>('button')].find(
      (node) => node.textContent === 'gallery.app.facetResetAll'
    );
    expect(resetButton).toBeDefined();
    await act(async () => {
      resetButton!.click();
    });

    expect(onViewChangeSpy).toHaveBeenLastCalledWith('all');
    expect(resetScroll).toHaveBeenCalledTimes(5);
    expect(host.querySelector('.review-media-count')).toBeNull();
    expect(filterToggle.getAttribute('data-filtered')).toBeNull();
    expect(rowIds()).toHaveLength(5);
  });

  it('sorts across all sort orders including none and tolerates items without metadata', async () => {
    const resetScroll = vi.fn();
    const items: TestMediaRow[] = [
      {
        id: 'c10',
        filename: 'Clip 10.mp4',
        facts: makeFacts({
          filename: 'Clip 10.mp4',
          createdAt: 200,
          updatedAt: 500,
          size: 300,
        }),
      },
      {
        id: 'c2',
        filename: 'Clip 2.mp4',
        facts: makeFacts({
          filename: 'Clip 2.mp4',
          createdAt: 300,
          updatedAt: 100,
          size: 100,
        }),
      },
      {
        id: 'alpha',
        filename: 'Alpha.mp4',
        facts: makeFacts({
          filename: 'Alpha.mp4',
          createdAt: 100,
          updatedAt: 400,
          size: 500,
        }),
      },
      {
        id: 'unindexed',
        filename: 'NoMeta.mp4',
      },
    ];

    await act(async () => {
      root.render(<BrowserHarness items={items} timed resetScroll={resetScroll} />);
    });

    const sortTrigger = () =>
      queryRequired<HTMLButtonElement>('button[aria-label="gallery.app.sortLabel"]');
    const indexedIds = () => rowIds().filter((id) => id !== 'unindexed');

    // Default sort is newest
    expect(indexedIds()).toEqual(['c2', 'c10', 'alpha']);
    expect(sortTrigger().title).toBe('gallery.app.sortLabel · gallery.app.sortNewest');

    await chooseSelectOption('gallery.app.sortLabel', 'gallery.app.sortOldest');
    expect(indexedIds()).toEqual(['alpha', 'c10', 'c2']);
    expect(sortTrigger().title).toBe('gallery.app.sortLabel · gallery.app.sortOldest');

    await chooseSelectOption('gallery.app.sortLabel', 'gallery.app.sortNameAsc');
    expect(indexedIds()).toEqual(['alpha', 'c2', 'c10']);

    await chooseSelectOption('gallery.app.sortLabel', 'gallery.app.sortNameDesc');
    expect(indexedIds()).toEqual(['c10', 'c2', 'alpha']);

    await chooseSelectOption('gallery.app.sortLabel', 'gallery.app.sortSizeDesc');
    expect(indexedIds()).toEqual(['alpha', 'c10', 'c2']);

    await chooseSelectOption('gallery.app.sortLabel', 'gallery.app.sortRecentlyModified');
    expect(indexedIds()).toEqual(['c10', 'alpha', 'c2']);

    await chooseSelectOption('gallery.app.sortLabel', 'gallery.videoReview.sortNone');
    expect(rowIds()).toEqual(['c10', 'c2', 'alpha', 'unindexed']);
    expect(resetScroll).toHaveBeenCalledTimes(6);
  });

  it('keeps filter and sort controls available without saved views or resetScroll callback', async () => {
    const items: TestMediaRow[] = [
      {
        id: 'img-1',
        filename: 'a.png',
        facts: makeFacts({ filename: 'a.png', mimeType: 'image/png' }),
      },
    ];

    await act(async () => {
      root.render(<BrowserHarness items={items} timed={false} options={[]} />);
    });

    const filterToggle = queryRequired<HTMLButtonElement>(
      'button[aria-label="gallery.videoReview.mediaFilters"]'
    );
    await act(async () => {
      filterToggle.click();
    });

    expect(
      host.querySelector('[data-ui="gallery.videoReview.presentationLibrary.filter"]')
    ).toBeNull();
    expect(queryRequired('button[aria-label="gallery.app.sortLabel"]')).not.toBeNull();

    await chooseSelectOption('gallery.app.facetTitle.format', 'PNG');
    await chooseSelectOption('gallery.app.sortLabel', 'gallery.app.sortOldest');
    expect(queryRequired('.review-media-count').textContent).toBe('1');
  });
});
