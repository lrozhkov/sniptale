// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
const mocks = vi.hoisted(() => ({ favicon: vi.fn() }));
vi.mock('../../workflows/browser-frame/favicon', () => ({
  acquireWindowHeaderFavicon: mocks.favicon,
}));
import { renderQuickActionHeader } from './header';
const raster =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAYAAAC56t6BAAAAFElEQVR4AWKS8Mj5D8JMDFAAZwAAAAD//238wugAAAAGSURBVAMATl0DnQxeRbkAAAAASUVORK5CYII=';
let fail = false;
const revoke = vi.fn(),
  draw = vi.fn();
class RasterImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  set src(value: string) {
    if (value)
      queueMicrotask(() => {
        if (fail) this.onerror?.();
        else this.onload?.();
      });
  }
}
beforeEach(() => {
  vi.clearAllMocks();
  fail = false;
  mocks.favicon.mockResolvedValue(null);
  vi.stubGlobal('Image', RasterImage);
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:header');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(revoke);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: draw,
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(raster);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it('renders local artwork and does not acquire a favicon without explicit enable', async () => {
  await expect(
    renderQuickActionHeader({
      header: DEFAULT_WINDOW_HEADER,
      source: { width: 1280, height: 560 },
      faviconWebsite: 'https://example.test',
    })
  ).resolves.toEqual({ dataUrl: raster });
  expect(mocks.favicon).not.toHaveBeenCalled();
  expect(draw).toHaveBeenCalledOnce();
  expect(revoke).toHaveBeenCalledWith('blob:header');
});
it.each([
  ['auto', { width: 280, height: 180 }, 18],
  ['original', { width: 280, height: 180 }, 86],
  ['original', { width: 1800, height: 1440 }, 86],
] as const)('rasterizes %s at the expected height for %j', async (scaleMode, source, height) => {
  vi.mocked(HTMLCanvasElement.prototype.toDataURL).mockImplementation(function (
    this: HTMLCanvasElement
  ) {
    expect({ width: this.width, height: this.height }).toEqual({ width: source.width, height });
    return raster;
  });
  await expect(
    renderQuickActionHeader({ header: { ...DEFAULT_WINDOW_HEADER, scaleMode }, source })
  ).resolves.toEqual({ dataUrl: raster });
});
it('omits unavailable favicon and still completes the configured header', async () => {
  mocks.favicon.mockRejectedValue(new Error('unavailable'));
  await expect(
    renderQuickActionHeader({
      header: { ...DEFAULT_WINDOW_HEADER, faviconEnabled: true },
      source: { width: 1280, height: 560 },
      faviconWebsite: 'https://example.test',
    })
  ).resolves.toEqual({ dataUrl: raster });
  expect(mocks.favicon).toHaveBeenCalledWith(
    'https://example.test',
    expect.any(AbortSignal),
    expect.any(Function),
    undefined
  );
});
it('releases the object URL after raster failure and allows an explicit retry', async () => {
  fail = true;
  const input = { header: DEFAULT_WINDOW_HEADER, source: { width: 1280, height: 560 } };
  await expect(renderQuickActionHeader(input)).rejects.toThrow('rasterization');
  expect(revoke).toHaveBeenCalledOnce();
  fail = false;
  await expect(renderQuickActionHeader(input)).resolves.toEqual({ dataUrl: raster });
  expect(revoke).toHaveBeenCalledTimes(2);
});

it('finishes the header after the optional favicon budget even when acquisition ignores abort', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  let release!: (value: null) => void;
  mocks.favicon.mockReturnValue(
    new Promise<null>((resolve) => {
      release = resolve;
    })
  );
  const rendering = renderQuickActionHeader({
    header: { ...DEFAULT_WINDOW_HEADER, faviconEnabled: true },
    source: { width: 1280, height: 560 },
    faviconWebsite: 'https://example.test',
  });
  let completed = false;
  void rendering.then(() => {
    completed = true;
  });
  try {
    await vi.advanceTimersByTimeAsync(2000);
    expect(completed).toBe(true);
    expect(draw).toHaveBeenCalledOnce();
    expect(mocks.favicon.mock.calls[0]![1].aborted).toBe(true);
  } finally {
    release(null);
    await rendering;
    vi.useRealTimers();
  }
});

it.each([true, false, undefined])(
  'allows redirected acquisition only with a background guard receipt: %s',
  async (ready) => {
    mocks.favicon.mockImplementation(async (_website, _signal, ensureGuard) => {
      await ensureGuard();
      return null;
    });
    await expect(
      renderQuickActionHeader({
        header: { ...DEFAULT_WINDOW_HEADER, faviconEnabled: true },
        source: { width: 1280, height: 560 },
        faviconWebsite: 'https://example.test',
        ...(ready === undefined ? {} : { faviconRedirectGuardReady: ready }),
      })
    ).resolves.toEqual({ dataUrl: raster });
    const callback = mocks.favicon.mock.calls[0]![2];
    if (ready) await expect(callback()).resolves.toBeUndefined();
    else await expect(callback()).rejects.toThrow('guard was not installed');
  }
);

it('forwards the optional browser metadata hint without accessing tabs from offscreen', async () => {
  await renderQuickActionHeader({
    header: { ...DEFAULT_WINDOW_HEADER, faviconEnabled: true },
    source: { width: 1280, height: 560 },
    faviconWebsite: 'https://example.test',
    faviconHintUrl: 'https://example.test/brand.svg',
  });
  expect(mocks.favicon).toHaveBeenCalledWith(
    'https://example.test',
    expect.any(AbortSignal),
    expect.any(Function),
    'https://example.test/brand.svg'
  );
});
